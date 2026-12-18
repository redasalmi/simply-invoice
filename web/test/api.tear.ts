import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import * as v from 'valibot';
import { ApiError, apiFetch } from '../src/lib/api';

const OkSchema = v.object({ ok: v.boolean() });
const VoidSchema = v.nullish(v.unknown());

type BodyKind = 'none' | 'json-string' | 'form-data' | 'url-params';
type RespKind = '200-ok' | '204-empty' | '400-envelope' | '400-null-fields' | '500-html';

interface ApiAct {
  op: 'call';
  method: 'GET' | 'POST' | 'DELETE';
  body: BodyKind;
  customContentType: boolean;
  resp: RespKind;
}

interface ApiReply {
  sentContentType: string | null;
  sentAccept: string | null;
  outcome: 'ok' | 'api-error' | 'other-error';
  errorStatus?: number;
  errorCode?: string;
  errorName?: string;
  errorMessage?: string;
}

class ApiHarness {
  nextResp: RespKind = '200-ok';
  lastContentType: string | null = null;
  lastAccept: string | null = null;
  covered = new Set<string>();
  origFetch: typeof globalThis.fetch;

  constructor() {
    this.origFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      this.lastContentType = headers.get('Content-Type');
      this.lastAccept = headers.get('Accept');

      switch (this.nextResp) {
        case '200-ok':
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        case '204-empty':
          return new Response(null, { status: 204 });
        case '400-envelope':
          return new Response(
            JSON.stringify({
              error: {
                code: 'validation_error',
                message: 'invalid input',
                fields: { name: 'required' },
              },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        case '400-null-fields':
          return new Response(
            JSON.stringify({
              error: {
                code: 'validation_error',
                message: 'invalid input',
                fields: null,
              },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        case '500-html':
          return new Response('<html>500</html>', {
            status: 500,
            headers: { 'Content-Type': 'text/html' },
          });
      }
    }) as typeof globalThis.fetch;
  }

  close() {
    globalThis.fetch = this.origFetch;
  }

  async run(a: ApiAct): Promise<ApiReply> {
    this.nextResp = a.resp;
    this.lastContentType = null;
    this.lastAccept = null;

    let body: BodyInit | undefined;
    if (a.body === 'json-string') {
      body = JSON.stringify({ name: 'Acme' });
    } else if (a.body === 'form-data') {
      const fd = new FormData();
      fd.append('logo', new Blob(['png'], { type: 'image/png' }), 'logo.png');
      body = fd;
    } else if (a.body === 'url-params') {
      body = new URLSearchParams({ a: '1' });
    }

    const headers: Record<string, string> = {};
    if (a.customContentType) headers['Content-Type'] = 'text/plain';

    const schema = a.resp === '204-empty' ? VoidSchema : OkSchema;

    try {
      await apiFetch('/api/v1/test', schema, {
        method: a.method,
        body,
        headers: Object.keys(headers).length ? headers : undefined,
      });
      if (a.body === 'form-data') this.covered.add('form-data-ok');
      if (a.body === 'url-params') this.covered.add('url-params-ok');
      if (a.resp === '204-empty') this.covered.add('no-content-204');
      return {
        sentContentType: this.lastContentType,
        sentAccept: this.lastAccept,
        outcome: 'ok',
      };
    } catch (err) {
      if (err instanceof ApiError) {
        if (a.resp === '400-null-fields' && err.code === 'validation_error') {
          this.covered.add('null-error-fields');
        }
        if (a.resp === '500-html' && err.code === 'request_failed') {
          this.covered.add('html-error-fallback');
        }
        return {
          sentContentType: this.lastContentType,
          sentAccept: this.lastAccept,
          outcome: 'api-error',
          errorStatus: err.status,
          errorCode: err.code,
          errorMessage: err.message,
        };
      }
      const e = err as Error;
      return {
        sentContentType: this.lastContentType,
        sentAccept: this.lastAccept,
        outcome: 'other-error',
        errorName: e?.name ?? 'Unknown',
        errorMessage: e?.message ?? String(err),
      };
    }
  }
}

const apiHost = host<ApiHarness, ApiAct, ApiReply, { ready: true; covered: string[] }>({
  open: () => new ApiHarness(),
  act: (h, a) => h.run(a),
  observe: (h) => ({ ready: true, covered: [...h.covered].sort() }),
  close: (h) => h.close(),
});

export default test<ApiAct, undefined, { api: typeof apiHost }>({
  id: 'api-fetch-contract',
  maxSteps: 10,
  cover: {
    'form-data-ok': 20,
    'url-params-ok': 20,
    'no-content-204': 20,
    'null-error-fields': 20,
    'html-error-fallback': 20,
  },
  hosts: { api: apiHost },
  choices(): Choice<ApiAct>[] {
    return [
      choice<ApiAct>({
        op: 'call',
        method: 'GET',
        body: 'none',
        customContentType: false,
        resp: '200-ok',
      }),
      choice<ApiAct>({
        op: 'call',
        method: 'POST',
        body: 'json-string',
        customContentType: false,
        resp: '200-ok',
      }),
      choice<ApiAct>({
        op: 'call',
        method: 'POST',
        body: 'json-string',
        customContentType: true,
        resp: '200-ok',
      }),
      choice<ApiAct>({
        op: 'call',
        method: 'POST',
        body: 'form-data',
        customContentType: false,
        resp: '200-ok',
      }),
      choice<ApiAct>({
        op: 'call',
        method: 'POST',
        body: 'url-params',
        customContentType: false,
        resp: '200-ok',
      }),
      choice<ApiAct>({
        op: 'call',
        method: 'DELETE',
        body: 'none',
        customContentType: false,
        resp: '204-empty',
      }),
      choice<ApiAct>({
        op: 'call',
        method: 'POST',
        body: 'json-string',
        customContentType: false,
        resp: '400-envelope',
      }),
      choice<ApiAct>({
        op: 'call',
        method: 'POST',
        body: 'json-string',
        customContentType: false,
        resp: '400-null-fields',
      }),
      choice<ApiAct>({
        op: 'call',
        method: 'GET',
        body: 'none',
        customContentType: false,
        resp: '500-html',
      }),
    ];
  },
  act(w, a) {
    w.hosts.api.send(a);
  },
  reply(_w, sent, rawReply) {
    const a = sent.action;
    const r = rawReply as ApiReply;

    expect(r.sentAccept, 'accept-json-default').toEqual('application/json');

    if (a.body === 'form-data' && !a.customContentType) {
      assert(
        r.sentContentType !== 'application/json',
        'form-data-not-json-content-type',
        `FormData upload was sent with Content-Type: ${String(r.sentContentType)} (breaks multipart boundary)`,
      );
    }

    if (a.body === 'url-params' && !a.customContentType) {
      assert(
        r.sentContentType !== 'application/json',
        'url-params-not-json-content-type',
        `URLSearchParams body was sent with Content-Type: ${String(r.sentContentType)}`,
      );
    }

    if (a.resp === '204-empty') {
      assert(
        r.outcome === 'ok',
        'no-content-204-succeeds',
        `204 No Content threw ${r.errorName}: ${r.errorMessage}`,
      );
    }

    if (a.resp === '400-envelope' || a.resp === '400-null-fields') {
      expect(r.outcome, 'error-is-api-error').toEqual('api-error');
      expect(r.errorStatus, 'error-status-400').toEqual(400);
      expect(r.errorCode, 'error-code-preserved').toEqual('validation_error');
    }

    if (a.resp === '500-html') {
      expect(r.outcome, 'html-error-is-api-error').toEqual('api-error');
      expect(r.errorStatus, 'html-error-status-500').toEqual(500);
      expect(r.errorCode, 'html-error-fallback-code').toEqual('request_failed');
    }
  },
  check(w) {
    for (const tag of w.snapshots.api.covered) {
      w.collect(tag);
    }
  },
});
