import type { JSX } from '@solidjs/web';
import { For } from 'solid-js';
import {
  BriefcaseIcon,
  BuildingIcon,
  FileTextIcon,
  HomeIcon,
  PercentIcon,
  SettingsIcon,
  UsersIcon,
} from '~/components/ui/icons';
import { cn } from '~/lib/cn';

interface NavItem {
  label: string;
  href: string;
  icon: () => JSX.Element;
}

const navItems: readonly NavItem[] = [
  { label: 'Dashboard', href: '/', icon: () => <HomeIcon /> },
  { label: 'Invoices', href: '/invoices', icon: () => <FileTextIcon /> },
  { label: 'Companies', href: '/companies', icon: () => <BuildingIcon /> },
  { label: 'Customers', href: '/customers', icon: () => <UsersIcon /> },
  { label: 'Services', href: '/services', icon: () => <BriefcaseIcon /> },
  { label: 'Taxes', href: '/taxes', icon: () => <PercentIcon /> },
  { label: 'Settings', href: '/settings', icon: () => <SettingsIcon /> },
];

export function AppShell(props: { children?: JSX.Element }) {
  return (
    <div class="flex min-h-dvh bg-background text-foreground">
      <aside class="flex w-60 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
        <div class="flex h-14 items-center gap-2.5 border-b border-sidebar-border px-4">
          <div class="flex size-7 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground">
            SI
          </div>
          <span class="text-sm font-semibold tracking-tight">Simply Invoice</span>
        </div>

        <nav aria-label="Primary" class="flex-1 space-y-1 p-3">
          <For each={navItems}>
            {(item) => (
              <a
                href={item.href}
                class={cn(
                  'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors',
                  'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  'aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground',
                )}
              >
                {item.icon()}
                <span>{item.label}</span>
              </a>
            )}
          </For>
        </nav>

        <div class="border-t border-sidebar-border px-4 py-3 text-xs text-muted-foreground">
          Phase 0 · Single-Binary Skeleton
        </div>
      </aside>

      <main class="flex-1 overflow-y-auto">
        <div class="mx-auto max-w-5xl px-6 py-8">{props.children}</div>
      </main>
    </div>
  );
}
