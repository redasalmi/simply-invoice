import { affects, createMemo, Errored, isPending, Loading, refresh } from 'solid-js';
import { Button, buttonVariants } from '~/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '~/components/ui/dialog';
import { RefreshIcon } from '~/components/ui/icons';
import { fetchHealth } from '~/lib/api';
import { cn } from '~/lib/cn';

function HealthCard() {
  const health = createMemo(() => fetchHealth());

  const reload = () => {
    affects(health);
    void refresh(health);
  };

  return (
    <section class="rounded-xl border border-border bg-card p-6 text-card-foreground shadow-xs">
      <div class="flex items-center justify-between gap-4">
        <div>
          <h2 class="text-base font-semibold">Go Backend Connection</h2>
          <p class="text-sm text-muted-foreground">
            Live check against <code class="font-mono text-xs">/api/v1/health</code> via Solid 2.0
            async <code class="font-mono text-xs">createMemo</code>.
          </p>
        </div>

        <Button variant="outline" size="sm" onClick={reload}>
          <RefreshIcon class={cn(isPending(() => health()) && 'animate-spin')} />
          <span>{isPending(() => health()) ? 'Checking…' : 'Refresh'}</span>
        </Button>
      </div>

      <div class="mt-5">
        <Errored
          fallback={(err, reset) => (
            <div class="flex items-center justify-between gap-4 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm">
              <span>Failed to reach Go backend: {String(err())}</span>
              <Button variant="outline" size="sm" onClick={reset}>
                Retry
              </Button>
            </div>
          )}
        >
          <Loading
            fallback={
              <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div class="h-16 animate-pulse rounded-lg bg-muted" />
                <div class="h-16 animate-pulse rounded-lg bg-muted" />
                <div class="h-16 animate-pulse rounded-lg bg-muted" />
                <div class="h-16 animate-pulse rounded-lg bg-muted" />
              </div>
            }
          >
            <dl class="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div class="rounded-lg border border-border bg-background p-3.5">
                <dt class="text-xs font-medium text-muted-foreground">Status</dt>
                <dd class="mt-1 flex items-center gap-2 text-sm font-semibold">
                  <span class="size-2 rounded-full bg-emerald-500" />
                  <span>{health().status}</span>
                </dd>
              </div>
              <div class="rounded-lg border border-border bg-background p-3.5">
                <dt class="text-xs font-medium text-muted-foreground">Service</dt>
                <dd class="mt-1 font-mono text-sm font-medium">{health().app}</dd>
              </div>
              <div class="rounded-lg border border-border bg-background p-3.5">
                <dt class="text-xs font-medium text-muted-foreground">Version</dt>
                <dd class="mt-1 font-mono text-sm font-medium">{health().version}</dd>
              </div>
              <div class="rounded-lg border border-border bg-background p-3.5">
                <dt class="text-xs font-medium text-muted-foreground">Uptime</dt>
                <dd class="mt-1 font-mono text-sm font-medium">{health().uptimeMs} ms</dd>
              </div>
            </dl>
          </Loading>
        </Errored>
      </div>
    </section>
  );
}

export default function HomePage() {
  return (
    <div class="space-y-6">
      <header class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p class="mt-1 text-sm text-muted-foreground">
            Go + SolidJS v2 single-executable foundation is running.
          </p>
        </div>

        <Dialog>
          <DialogTrigger class={buttonVariants({ variant: 'primary', size: 'md' })}>
            Stack Diagnostics
          </DialogTrigger>
          <DialogContent>
            <DialogTitle>Phase 0 Smoke Verification</DialogTitle>
            <DialogDescription>
              This modal is rendered with Kobalte v2, styled with Tailwind v4 OKLCH semantic tokens,
              and uses the bundled Inter Variable font.
            </DialogDescription>
            <ul class="mt-4 space-y-2 text-sm text-foreground">
              <li>• Go chi HTTP server + localhost Host/Origin guard</li>
              <li>• SolidJS v2 native async createMemo + Loading/Errored</li>
              <li>• @solidjs/router v2 typed routing + Go SPA fallback</li>
              <li>• Kobalte v2 accessible dialog (Escape / backdrop dismiss)</li>
            </ul>
          </DialogContent>
        </Dialog>
      </header>

      <HealthCard />
    </div>
  );
}
