import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const webDir = fileURLToPath(new URL('..', import.meta.url));
const distIndexPath = path.join(repoRoot, 'internal', 'webembed', 'dist', 'index.html');
const defaultBinaryPath = path.join(repoRoot, 'bin', 'simply-invoice');

function buildServerBinary(): string {
  if (process.env.SIMPLY_INVOICE_BIN) {
    return path.resolve(webDir, process.env.SIMPLY_INVOICE_BIN);
  }
  if (process.env.TEAR_BUN_WORKER === '1' && fs.existsSync(defaultBinaryPath)) {
    return defaultBinaryPath;
  }
  if (!fs.existsSync(distIndexPath)) {
    execFileSync('pnpm', ['--dir', webDir, 'build'], { cwd: repoRoot, stdio: 'pipe' });
  }
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const tmpBin = path.join(os.tmpdir(), `simply-invoice-tear-${process.pid}${suffix}`);
  execFileSync('go', ['build', '-o', tmpBin, '.'], { cwd: repoRoot, stdio: 'pipe' });
  process.once('exit', () => {
    try {
      fs.rmSync(tmpBin, { force: true });
    } catch {
      // Best-effort cleanup
    }
  });
  return tmpBin;
}

type HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type HostKind = 'loopback' | 'localhost' | 'bound' | 'foreign';
type OriginKind = 'none' | 'same' | 'same-bound' | 'dev' | 'evil' | 'null';
type FetchSite = 'none' | 'same-origin' | 'cross-site' | 'same-site' | 'unset';

interface ServerAct {
  op: 'req';
  server: 'loopback' | 'wildcard';
  method: HttpMethod;
  path: string;
  host: HostKind;
  origin: OriginKind;
  secFetchSite: FetchSite;
}

interface HttpReply {
  status: number;
  contentType: string;
  hasPositiveContentLength: boolean;
  cacheControl: string;
  bodyEmpty: boolean;
  errorCode: string | null;
  isHtml: boolean;
  isJson: boolean;
}

interface RunningServer {
  proc: ChildProcess;
  port: number;
  boundHost: string;
}

function startGoServer(
  binaryPath: string,
  addr: string,
  devOrigin?: string,
): Promise<RunningServer> {
  return new Promise((resolve, reject) => {
    const args = ['--addr', addr, '--no-open'];
    if (devOrigin) args.push('--dev-origin', devOrigin);
    const proc = spawn(binaryPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '';
    const onData = (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      const m = buf.match(/url=http:\/\/(?:\[([^\]]+)\]|([^:\s]+)):(\d+)/);
      if (m) {
        proc.stdout?.off('data', onData);
        proc.stderr?.off('data', onData);
        const loggedHost = m[1] ? `[${m[1]}]` : m[2]!;
        const boundHost =
          addr.startsWith('0.0.0.0:') || addr.startsWith('[::]:')
            ? loggedHost === '[::1]'
              ? '[::]'
              : '0.0.0.0'
            : loggedHost;
        resolve({
          proc,
          port: Number(m[3]),
          boundHost,
        });
      }
    };
    proc.stdout?.on('data', onData);
    proc.stderr?.on('data', onData);
    proc.once('exit', (code) => reject(new Error(`server exited early (${code}): ${buf}`)));
  });
}

function sendRawRequest(
  port: number,
  method: HttpMethod,
  reqPath: string,
  headers: Record<string, string>,
): Promise<HttpReply> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const body = Buffer.concat(chunks);
          const text = body.toString('utf8');
          const contentType = String(res.headers['content-type'] ?? '');
          const rawCL = res.headers['content-length'];
          const hasPositiveContentLength = rawCL !== undefined && Number(rawCL) > 0;
          const cacheControl = String(res.headers['cache-control'] ?? '');
          let errorCode: string | null = null;
          let isJson = false;
          if (text.length > 0) {
            try {
              const parsed = JSON.parse(text) as { error?: { code?: unknown } };
              isJson = true;
              if (parsed && typeof parsed.error?.code === 'string') {
                errorCode = parsed.error.code;
              }
            } catch {
              // Not JSON
            }
          }
          resolve({
            status: res.statusCode ?? 0,
            contentType,
            hasPositiveContentLength,
            cacheControl,
            bodyEmpty: body.length === 0,
            errorCode,
            isHtml:
              contentType.includes('text/html') ||
              text.trimStart().toLowerCase().startsWith('<!doctype html'),
            isJson,
          });
        });
      },
    );
    req.on('error', reject);
    if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
      req.write('{}');
    }
    req.end();
  });
}

let sharedServers: Promise<{ loopback: RunningServer; wildcard: RunningServer }> | null = null;

function getServers() {
  if (!sharedServers) {
    const binaryPath = buildServerBinary();
    sharedServers = Promise.all([
      startGoServer(binaryPath, '127.0.0.1:0', 'http://127.0.0.1:5173'),
      startGoServer(binaryPath, '0.0.0.0:0'),
    ]).then(([loopback, wildcard]) => {
      process.once('exit', () => {
        loopback.proc.kill('SIGTERM');
        wildcard.proc.kill('SIGTERM');
      });
      return { loopback, wildcard };
    });
  }
  return sharedServers;
}

interface ServerSnap {
  ready: true;
  covered: string[];
}

interface ServerHostApp {
  loopback: RunningServer;
  wildcard: RunningServer;
  covered: Set<string>;
}

const serverHost = host<ServerHostApp, ServerAct, HttpReply, ServerSnap>({
  open: async () => {
    const srvs = await getServers();
    return { ...srvs, covered: new Set<string>() };
  },
  act: async (srvs, a) => {
    const srv = a.server === 'loopback' ? srvs.loopback : srvs.wildcard;
    const hostHeader =
      a.host === 'loopback'
        ? `127.0.0.1:${srv.port}`
        : a.host === 'localhost'
          ? `localhost:${srv.port}`
          : a.host === 'bound'
            ? `${srv.boundHost}:${srv.port}`
            : 'evil.example';

    const headers: Record<string, string> = { Host: hostHeader };
    if (a.origin === 'same') headers.Origin = `http://127.0.0.1:${srv.port}`;
    else if (a.origin === 'same-bound') headers.Origin = `http://${srv.boundHost}:${srv.port}`;
    else if (a.origin === 'dev') headers.Origin = 'http://127.0.0.1:5173';
    else if (a.origin === 'evil') headers.Origin = 'https://evil.example';
    else if (a.origin === 'null') headers.Origin = 'null';

    if (a.secFetchSite !== 'unset') {
      headers['Sec-Fetch-Site'] = a.secFetchSite;
    }

    const r = await sendRawRequest(srv.port, a.method, a.path, headers);
    if (a.host === 'foreign' && r.status === 403) srvs.covered.add('foreign-host-403');
    if (MUTATING.has(a.method) && r.errorCode === 'forbidden_origin') {
      srvs.covered.add('untrusted-origin-403');
    }
    if (
      a.server === 'wildcard' &&
      a.host === 'bound' &&
      a.origin === 'same-bound' &&
      r.status !== 403
    ) {
      srvs.covered.add('wildcard-bound-origin');
    }
    if (a.path === '/api/v1/health' && MUTATING.has(a.method) && r.status === 405) {
      srvs.covered.add('health-405');
    }
    if ((a.path === '//api/v1/health' || a.path === '/api//v1/health') && !r.isHtml) {
      srvs.covered.add('double-slash-api');
    }
    if (a.path === '/assets/nonexistent.js' && r.status === 404) {
      srvs.covered.add('missing-asset-404');
    }
    if (a.path === '/.gitkeep' && r.status === 404) {
      srvs.covered.add('gitkeep-404');
    }
    if (a.method === 'HEAD' && a.path === '/' && r.status === 200 && r.hasPositiveContentLength) {
      srvs.covered.add('head-content-length');
    }
    return r;
  },
  observe: (srvs) => ({ ready: true, covered: [...srvs.covered].sort() }),
});

const MUTATING = new Set<HttpMethod>(['POST', 'PUT', 'PATCH', 'DELETE']);

export default test<ServerAct, undefined, { server: typeof serverHost }>({
  id: 'go-http-contract',
  maxSteps: 10,
  concurrency: 2,
  cover: {
    'foreign-host-403': 20,
    'untrusted-origin-403': 20,
    'wildcard-bound-origin': 20,
    'health-405': 20,
    'double-slash-api': 20,
    'missing-asset-404': 20,
    'gitkeep-404': 20,
    'head-content-length': 20,
  },
  hosts: { server: serverHost },
  choices(): Choice<ServerAct>[] {
    return [
      // 1. Health endpoint across methods
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'GET',
        path: '/api/v1/health',
        host: 'loopback',
        origin: 'none',
        secFetchSite: 'unset',
      }),
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'HEAD',
        path: '/api/v1/health',
        host: 'loopback',
        origin: 'none',
        secFetchSite: 'unset',
      }),
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'POST',
        path: '/api/v1/health',
        host: 'loopback',
        origin: 'same',
        secFetchSite: 'same-origin',
      }),
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'DELETE',
        path: '/api/v1/health',
        host: 'localhost',
        origin: 'dev',
        secFetchSite: 'cross-site',
      }),
      // 2. Non-canonical & unknown API paths
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'GET',
        path: '/api/v1/missing',
        host: 'loopback',
        origin: 'none',
        secFetchSite: 'unset',
      }),
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'GET',
        path: '/api',
        host: 'loopback',
        origin: 'none',
        secFetchSite: 'unset',
      }),
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'GET',
        path: '//api/v1/health',
        host: 'loopback',
        origin: 'none',
        secFetchSite: 'unset',
      }),
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'GET',
        path: '/api//v1/health',
        host: 'loopback',
        origin: 'none',
        secFetchSite: 'unset',
      }),
      // 3. Security guard edge cases
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'GET',
        path: '/api/v1/health',
        host: 'foreign',
        origin: 'none',
        secFetchSite: 'unset',
      }),
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'POST',
        path: '/api/v1/health',
        host: 'loopback',
        origin: 'evil',
        secFetchSite: 'cross-site',
      }),
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'POST',
        path: '/api/v1/health',
        host: 'loopback',
        origin: 'null',
        secFetchSite: 'cross-site',
      }),
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'PUT',
        path: '/api/v1/missing',
        host: 'loopback',
        origin: 'none',
        secFetchSite: 'cross-site',
      }),
      // 4. Wildcard bind host vs origin consistency
      choice<ServerAct>({
        op: 'req',
        server: 'wildcard',
        method: 'GET',
        path: '/api/v1/health',
        host: 'bound',
        origin: 'none',
        secFetchSite: 'unset',
      }),
      choice<ServerAct>({
        op: 'req',
        server: 'wildcard',
        method: 'POST',
        path: '/api/v1/missing',
        host: 'bound',
        origin: 'same-bound',
        secFetchSite: 'same-origin',
      }),
      // 5. SPA & static assets
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'GET',
        path: '/',
        host: 'loopback',
        origin: 'none',
        secFetchSite: 'unset',
      }),
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'HEAD',
        path: '/',
        host: 'loopback',
        origin: 'none',
        secFetchSite: 'unset',
      }),
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'GET',
        path: '/invoices/123',
        host: 'loopback',
        origin: 'none',
        secFetchSite: 'unset',
      }),
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'GET',
        path: '/assets/nonexistent.js',
        host: 'loopback',
        origin: 'none',
        secFetchSite: 'unset',
      }),
      choice<ServerAct>({
        op: 'req',
        server: 'loopback',
        method: 'GET',
        path: '/.gitkeep',
        host: 'loopback',
        origin: 'none',
        secFetchSite: 'unset',
      }),
    ];
  },
  act(w, a) {
    w.hosts.server.send(a);
  },
  reply(_w, sent, rawReply) {
    const a = sent.action;
    const r = rawReply as HttpReply;

    // 1. Foreign Host must always be 403 forbidden_host
    if (a.host === 'foreign') {
      expect(r.status, 'foreign-host-403').toEqual(403);
      expect(r.errorCode, 'foreign-host-code').toEqual('forbidden_host');
      return;
    }

    // 2. Cross-site / untrusted Origin on mutating methods must be 403 forbidden_origin
    const isMutating = MUTATING.has(a.method);
    const badOrigin =
      a.origin === 'evil' ||
      a.origin === 'null' ||
      (a.origin === 'none' && (a.secFetchSite === 'cross-site' || a.secFetchSite === 'same-site'));
    if (isMutating && badOrigin) {
      expect(r.status, 'untrusted-origin-403').toEqual(403);
      expect(r.errorCode, 'untrusted-origin-code').toEqual('forbidden_origin');
      return;
    }

    // 3. A server accepting Host: <boundAddr> must also accept Origin: http://<boundAddr>
    if (a.server === 'wildcard' && a.host === 'bound' && a.origin === 'same-bound') {
      assert(
        r.status !== 403,
        'wildcard-bound-origin-allowed',
        `Host <boundAddr> is allowed for GET, but Origin http://<boundAddr> was rejected with ${r.status} (${r.errorCode})`,
      );
    }

    // 4. Existing endpoint /api/v1/health with mutating method must return 405, not 404
    if (a.path === '/api/v1/health' && isMutating) {
      expect(r.status, 'health-wrong-method-405').toEqual(405);
      expect(r.errorCode, 'health-wrong-method-code').toEqual('method_not_allowed');
    }

    // 5. API paths (even with duplicate slashes) must never fall through to SPA HTML
    if (a.path.replace(/\/+/g, '/').startsWith('/api')) {
      assert(
        !r.isHtml,
        'api-path-never-html',
        `API path ${a.path} fell through to SPA HTML (status=${r.status}, ct=${r.contentType})`,
      );
    }

    // 6. Missing static asset under /assets/ must not return 200 HTML
    if (a.path === '/assets/nonexistent.js') {
      assert(
        r.status === 404 && !r.isHtml,
        'missing-asset-404',
        `missing asset ${a.path} returned ${r.status} (${r.contentType}) instead of 404`,
      );
    }

    // 7. Embedded repo dotfile /.gitkeep should not be publicly served as 200
    if (a.path === '/.gitkeep') {
      assert(
        r.status !== 200 || r.isHtml,
        'gitkeep-not-served',
        `internal /.gitkeep was served directly as 200 (ct=${r.contentType})`,
      );
    }

    // 8. HEAD / must send empty body and positive Content-Length header matching GET
    if (a.method === 'HEAD' && a.path === '/' && r.status === 200) {
      expect(r.bodyEmpty, 'head-empty-body').toEqual(true);
      assert(
        r.hasPositiveContentLength,
        'head-has-content-length',
        `HEAD / returned 200 without positive Content-Length`,
      );
    }
  },
  check(w) {
    for (const tag of w.snapshots.server.covered) {
      w.collect(tag);
    }
  },
});
