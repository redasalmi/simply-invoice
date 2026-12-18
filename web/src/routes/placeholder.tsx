export function PlaceholderPage(props: { title: string; phase: string; description: string }) {
  return (
    <div class="space-y-4">
      <header>
        <h1 class="text-2xl font-semibold tracking-tight">{props.title}</h1>
        <p class="mt-1 text-sm text-muted-foreground">{props.description}</p>
      </header>
      <div class="rounded-xl border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">
        Scheduled for <span class="font-medium text-foreground">{props.phase}</span> in{' '}
        <code class="font-mono text-xs">PLAN.md</code>.
      </div>
    </div>
  );
}
