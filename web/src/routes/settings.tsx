import { For } from 'solid-js';
import { type ThemePreference, useTheme } from '~/lib/theme';
import { cn } from '~/lib/cn';

const themeOptions: readonly { value: ThemePreference; label: string; description: string }[] = [
  { value: 'system', label: 'System', description: 'Follow your OS light/dark preference' },
  { value: 'light', label: 'Light', description: 'Always use the light color scheme' },
  { value: 'dark', label: 'Dark', description: 'Always use the dark color scheme' },
];

export default function SettingsPage() {
  const { preference, systemTheme, setPreference } = useTheme();

  return (
    <div class="space-y-6">
      <header>
        <h1 class="text-2xl font-semibold tracking-tight">Settings</h1>
        <p class="mt-1 text-sm text-muted-foreground">
          Appearance preferences are active now; database folder selection and table preferences
          arrive in Phases 1 &amp; 2.
        </p>
      </header>

      <section class="rounded-xl border border-border bg-card p-6 text-card-foreground shadow-xs">
        <h2 class="text-base font-semibold">Appearance</h2>
        <p class="mt-1 text-sm text-muted-foreground">
          Choose how Simply Invoice adapts to your display theme.
        </p>

        <fieldset class="mt-4">
          <legend class="sr-only">Color scheme preference</legend>
          <div class="grid gap-3 sm:grid-cols-3">
            <For each={themeOptions}>
              {(option) => (
                <button
                  type="button"
                  aria-pressed={preference() === option.value ? 'true' : 'false'}
                  onClick={() => setPreference(option.value)}
                  class={cn(
                    'flex flex-col items-start rounded-lg border p-4 text-left transition-colors cursor-pointer',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    preference() === option.value
                      ? 'border-primary bg-accent text-accent-foreground'
                      : 'border-border bg-background hover:bg-accent/50',
                  )}
                >
                  <span class="text-sm font-medium">
                    {option.value === 'system'
                      ? `${option.label} (Currently ${systemTheme()})`
                      : option.label}
                  </span>
                  <span class="mt-1 text-xs text-muted-foreground">{option.description}</span>
                </button>
              )}
            </For>
          </div>
        </fieldset>
      </section>
    </div>
  );
}
