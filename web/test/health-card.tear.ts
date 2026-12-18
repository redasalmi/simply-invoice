import { fileURLToPath } from 'node:url';
import { assert, choice, host, test, type Choice } from '@anomaly/tear/mbt';
import type { HealthResponse } from '../src/lib/api';

const solidClientPath = fileURLToPath(
  new URL('../node_modules/solid-js/dist/solid.js', import.meta.url),
);
const solidClient = await import(solidClientPath);
Bun.plugin({
  name: 'solid-browser-client',
  setup(build) {
    build.module('solid-js', () => ({ exports: solidClient, loader: 'object' }));
  },
});

const {
  affects,
  createEffect,
  createErrorBoundary,
  createLoadingBoundary,
  createMemo,
  createRoot,
  flush,
  isPending,
  refresh,
} = solidClient;

const { fetchHealth } = await import('../src/lib/api');

type CardAct =
  | { op: 'reload' }
  | { op: 'click-retry' }
  | { op: 'resolve-oldest'; ok: boolean }
  | { op: 'resolve-newest'; ok: boolean };

interface CardSnap {
  view: 'loading' | 'ok' | 'error';
  uptimeMs: number | null;
  errorText: string | null;
  pending: boolean;
  inFlight: number;
  totalRequests: number;
  latestRequestOutcome: 'pending' | 'ok' | 'error';
}

interface PendingReq {
  seq: number;
  resolve: (res: Response) => void;
  reject: (err: unknown) => void;
}

class HealthCardApp {
  origFetch: typeof globalThis.fetch;
  dispose!: () => void;
  queue: PendingReq[] = [];
  nextSeq = 0;
  outcomes = new Map<number, 'pending' | 'ok' | 'error'>();
  plantBug: boolean;

  view: 'loading' | 'ok' | 'error' = 'loading';
  uptimeMs: number | null = null;
  errorText: string | null = null;
  pendingFlag = false;
  resetFn: (() => void) | null = null;
  reloadFn!: () => void;

  constructor(plantBug = false) {
    this.plantBug = plantBug;
    this.origFetch = globalThis.fetch;
    globalThis.fetch = (() => {
      const seq = ++this.nextSeq;
      this.outcomes.set(seq, 'pending');
      return new Promise<Response>((resolve, reject) => {
        this.queue.push({ seq, resolve, reject });
      });
    }) as typeof globalThis.fetch;

    createRoot((d: () => void) => {
      this.dispose = d;
      // Mirrors web/src/routes/home.tsx HealthCard exactly
      const health = createMemo(() => fetchHealth());

      this.reloadFn = () => {
        affects(health);
        void refresh(health);
      };

      const viewMemo = createErrorBoundary(
        () =>
          createLoadingBoundary(
            () => {
              const data = health() as HealthResponse;
              return { kind: 'ok' as const, uptimeMs: data.uptimeMs };
            },
            () => ({ kind: 'loading' as const }),
          ),
        (err: () => unknown, reset: () => void) => {
          this.resetFn = reset;
          return { kind: 'error' as const, message: String(err()) };
        },
      );

      // Mirrors the Refresh button in home.tsx, which calls isPending(() => health())
      // OUTSIDE <Errored> and <Loading>!
      createEffect(
        () => isPending(() => health()),
        (p: boolean) => {
          this.pendingFlag = p;
        },
      );

      createEffect(
        () => {
          const inner = viewMemo();
          return typeof inner === 'function' ? inner() : inner;
        },
        (val: { kind: string; uptimeMs?: number; message?: string }) => {
          if (val.kind === 'ok') {
            this.view = 'ok';
            this.uptimeMs = val.uptimeMs ?? null;
            this.errorText = null;
            this.resetFn = null;
          } else if (val.kind === 'error') {
            this.view = 'error';
            this.errorText = val.message ?? 'error';
          } else {
            this.view = 'loading';
          }
        },
      );
    });
    flush();
  }

  async settle() {
    for (let i = 0; i < 6; i++) {
      await Promise.resolve();
      flush();
    }
  }

  async respond(which: 'oldest' | 'newest', ok: boolean) {
    if (this.queue.length === 0) return;
    const item = which === 'oldest' ? this.queue.shift()! : this.queue.pop()!;
    this.outcomes.set(item.seq, ok ? 'ok' : 'error');
    if (ok) {
      item.resolve(
        new Response(
          JSON.stringify({
            status: 'ok',
            app: 'simply-invoice',
            version: 'dev',
            uptimeMs: item.seq * 100,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    } else {
      item.resolve(
        new Response(
          JSON.stringify({
            error: { code: 'unavailable', message: `fail #${item.seq}` },
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    }
    await this.settle();
  }

  async reload() {
    this.reloadFn();
    await this.settle();
  }

  async clickRetry() {
    if (this.plantBug) {
      return;
    }
    if (this.resetFn) {
      this.resetFn();
      await this.settle();
    }
  }

  snapshot(): CardSnap {
    return {
      view: this.view,
      uptimeMs: this.uptimeMs,
      errorText: this.errorText,
      pending: this.pendingFlag,
      inFlight: this.queue.length,
      totalRequests: this.nextSeq,
      latestRequestOutcome: this.outcomes.get(this.nextSeq) ?? 'pending',
    };
  }

  close() {
    this.dispose();
    globalThis.fetch = this.origFetch;
  }
}

const cardHost = host<HealthCardApp, CardAct, { before: CardSnap; after: CardSnap }, CardSnap>({
  open: (ctx) => new HealthCardApp(ctx.bug === 'drop-retry-refetch'),
  act: async (app, a) => {
    const before = app.snapshot();
    switch (a.op) {
      case 'reload':
        await app.reload();
        break;
      case 'click-retry':
        await app.clickRetry();
        break;
      case 'resolve-oldest':
        await app.respond('oldest', a.ok);
        break;
      case 'resolve-newest':
        await app.respond('newest', a.ok);
        break;
    }
    return { before, after: app.snapshot() };
  },
  observe: (app) => app.snapshot(),
  close: (app) => app.close(),
});

export default test<CardAct, undefined, { card: typeof cardHost }>({
  id: 'health-card-async',
  bug: 'drop-retry-refetch',
  maxSteps: 12,
  cover: {
    'reached-error': 20,
    'reached-ok': 20,
    'concurrent-in-flight': 5,
  },
  hosts: { card: cardHost },
  choices(w): Choice<CardAct>[] {
    const s = w.snapshots.card;
    const out: Choice<CardAct>[] = [choice<CardAct>({ op: 'reload' }, 2)];
    if (s.view === 'error') {
      out.push(choice<CardAct>({ op: 'click-retry' }, 3));
    }
    if (s.inFlight > 0) {
      out.push(
        choice<CardAct>({ op: 'resolve-oldest', ok: true }, 2),
        choice<CardAct>({ op: 'resolve-oldest', ok: false }, 2),
      );
      if (s.inFlight > 1) {
        out.push(
          choice<CardAct>({ op: 'resolve-newest', ok: true }, 2),
          choice<CardAct>({ op: 'resolve-newest', ok: false }),
        );
      }
    }
    return out;
  },
  act(w, a) {
    w.hosts.card.send(a);
  },
  reply(_w, sent, rawReply) {
    const a = sent.action;
    const { before, after } = rawReply as { before: CardSnap; after: CardSnap };

    // Clicking "Retry" on the <Errored> fallback must trigger a new fetchHealth() request.
    if (a.op === 'click-retry') {
      assert(
        after.totalRequests > before.totalRequests,
        'retry-triggers-refetch',
        `clicking Retry (reset) did not trigger a new fetchHealth() call (totalRequests stayed ${after.totalRequests}, view=${after.view})`,
      );
    }

    // Clicking "Refresh" while in the error view (with no in-flight request) must start a new fetch!
    if (a.op === 'reload' && before.view === 'error' && before.inFlight === 0) {
      assert(
        after.totalRequests > before.totalRequests,
        'refresh-from-error-refetches',
        `clicking Refresh while errored did not trigger a new fetchHealth() call (totalRequests stayed ${after.totalRequests}, view=${after.view})`,
      );
    }
  },
  check(w) {
    const s = w.snapshots.card;
    if (s.view === 'error') w.collect('reached-error');
    if (s.view === 'ok') w.collect('reached-ok');
    if (s.inFlight > 1) w.collect('concurrent-in-flight');

    // When all in-flight requests have completed, the spinner must stop.
    if (s.inFlight === 0) {
      assert(!s.pending, 'spinner-stops-when-idle', `inFlight=0 but isPending() is still true`);
    }

    // When all in-flight requests have completed and the latest initiated request succeeded,
    // the card must show ok with that request's uptime (not stale or stuck in error).
    if (s.inFlight === 0 && s.latestRequestOutcome === 'ok') {
      assert(
        s.view === 'ok',
        'recovered-after-success',
        `latest request #${s.totalRequests} succeeded, but view is still ${s.view} (${s.errorText})`,
      );
      if (s.view === 'ok') {
        assert(
          s.uptimeMs === s.totalRequests * 100,
          'no-stale-health-value',
          `expected latest uptimeMs=${s.totalRequests * 100}, got ${s.uptimeMs}`,
        );
      }
    }
  },
});
