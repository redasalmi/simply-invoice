import { fileURLToPath } from 'node:url';
import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import type { ResolvedTheme, ThemePreference } from '../src/lib/theme';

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

const { createRoot, flush } = solidClient;
const { useTheme } = await import('../src/lib/theme');

type ThemeAct =
  | { op: 'mount' }
  | { op: 'unmount' }
  | { op: 'set'; pref: ThemePreference }
  | { op: 'os-theme'; theme: ResolvedTheme }
  | { op: 'other-tab-storage'; value: 'light' | 'dark' | 'invalid' | null }
  | { op: 'toggle-storage-error' };

interface ThemeSnap {
  mounted: boolean;
  preference: ThemePreference | null;
  systemTheme: ResolvedTheme | null;
  metaContent: string;
  storedRaw: string | null;
  osDark: boolean;
  storageThrows: boolean;
  mediaListeners: number;
  storageListeners: number;
  syncedMetaOnMount: boolean;
}

class ThemeEnv {
  metaContent = 'light dark';
  storage = new Map<string, string>();
  storageThrows = false;
  osDark = false;
  syncedMetaOnMount = false;
  mediaListeners = new Set<(e: MediaQueryListEvent) => void>();
  storageListeners = new Set<(e: StorageEvent) => void>();

  mounted: {
    dispose: () => void;
    preference: () => ThemePreference;
    systemTheme: () => ResolvedTheme;
    setPreference: (next: ThemePreference) => void;
  } | null = null;

  constructor() {
    this.installGlobals();
  }

  private installGlobals() {
    const getMeta = () => this.metaContent;
    const setMeta = (v: string) => {
      this.metaContent = v;
    };
    const storage = this.storage;
    const isThrowing = () => this.storageThrows;
    const isOsDark = () => this.osDark;
    const mediaListeners = this.mediaListeners;
    const storageListeners = this.storageListeners;

    (globalThis as Record<string, unknown>).document = {
      querySelector(selector: string) {
        if (selector === 'meta[name="color-scheme"]') {
          return {
            get content() {
              return getMeta();
            },
            set content(v: string) {
              setMeta(v);
            },
          };
        }
        return null;
      },
    };

    (globalThis as Record<string, unknown>).localStorage = {
      getItem(key: string) {
        if (isThrowing()) throw new Error('storage blocked');
        return storage.has(key) ? storage.get(key)! : null;
      },
      setItem(key: string, val: string) {
        if (isThrowing()) throw new Error('storage blocked');
        storage.set(key, val);
      },
      removeItem(key: string) {
        if (isThrowing()) throw new Error('storage blocked');
        storage.delete(key);
      },
    };

    (globalThis as Record<string, unknown>).window = {
      matchMedia(_query: string) {
        return {
          get matches() {
            return isOsDark();
          },
          addEventListener(type: string, fn: (e: MediaQueryListEvent) => void) {
            if (type === 'change') mediaListeners.add(fn);
          },
          removeEventListener(type: string, fn: (e: MediaQueryListEvent) => void) {
            if (type === 'change') mediaListeners.delete(fn);
          },
        };
      },
      addEventListener(type: string, fn: (e: StorageEvent) => void) {
        if (type === 'storage') storageListeners.add(fn);
      },
      removeEventListener(type: string, fn: (e: StorageEvent) => void) {
        if (type === 'storage') storageListeners.delete(fn);
      },
    };
  }

  mount() {
    if (this.mounted) return;
    const metaBefore = this.metaContent;
    let dispose!: () => void;
    const api = createRoot((d: () => void) => {
      dispose = d;
      return useTheme();
    });
    flush();
    this.mounted = { dispose, ...api };
    if (this.metaContent !== metaBefore) {
      this.syncedMetaOnMount = true;
    }
  }

  unmount() {
    if (!this.mounted) return;
    this.mounted.dispose();
    flush();
    this.mounted = null;
  }

  setOsTheme(theme: ResolvedTheme) {
    const nextDark = theme === 'dark';
    if (this.osDark === nextDark) return;
    this.osDark = nextDark;
    const ev = { matches: nextDark } as MediaQueryListEvent;
    for (const fn of this.mediaListeners) fn(ev);
    flush();
  }

  otherTabStorage(value: 'light' | 'dark' | 'invalid' | null) {
    if (value === null) {
      this.storage.delete('color-scheme');
    } else {
      this.storage.set('color-scheme', value);
    }
    const ev = { key: 'color-scheme' } as StorageEvent;
    for (const fn of this.storageListeners) fn(ev);
    flush();
  }

  snapshot(): ThemeSnap {
    return {
      mounted: this.mounted !== null,
      preference: this.mounted ? this.mounted.preference() : null,
      systemTheme: this.mounted ? this.mounted.systemTheme() : null,
      metaContent: this.metaContent,
      storedRaw: this.storage.has('color-scheme') ? this.storage.get('color-scheme')! : null,
      osDark: this.osDark,
      storageThrows: this.storageThrows,
      mediaListeners: this.mediaListeners.size,
      storageListeners: this.storageListeners.size,
      syncedMetaOnMount: this.syncedMetaOnMount,
    };
  }
}

const themeHost = host<ThemeEnv, ThemeAct, ThemeSnap, ThemeSnap>({
  open: () => {
    const env = new ThemeEnv();
    env.mount();
    return env;
  },
  act: (env, a) => {
    switch (a.op) {
      case 'mount':
        env.mount();
        break;
      case 'unmount':
        env.unmount();
        break;
      case 'set':
        env.mounted?.setPreference(a.pref);
        flush();
        break;
      case 'os-theme':
        env.setOsTheme(a.theme);
        break;
      case 'other-tab-storage':
        env.otherTabStorage(a.value);
        break;
      case 'toggle-storage-error':
        env.storageThrows = !env.storageThrows;
        break;
    }
    return env.snapshot();
  },
  observe: (env) => env.snapshot(),
  close: (env) => env.unmount(),
});

export default test<ThemeAct, undefined, { theme: typeof themeHost }>({
  id: 'theme-sync',
  maxSteps: 12,
  cover: {
    'synced-meta-on-mount': 5,
    'unmounted-clean': 20,
    'storage-blocked': 20,
  },
  hosts: { theme: themeHost },
  choices(w): Choice<ThemeAct>[] {
    const s = w.snapshots.theme;
    const out: Choice<ThemeAct>[] = [
      choice<ThemeAct>({ op: 'os-theme', theme: 'light' }),
      choice<ThemeAct>({ op: 'os-theme', theme: 'dark' }),
      choice<ThemeAct>({ op: 'other-tab-storage', value: 'light' }),
      choice<ThemeAct>({ op: 'other-tab-storage', value: 'dark' }),
      choice<ThemeAct>({ op: 'other-tab-storage', value: null }),
      choice<ThemeAct>({ op: 'other-tab-storage', value: 'invalid' }),
      choice<ThemeAct>({ op: 'toggle-storage-error' }),
    ];
    if (s.mounted) {
      out.push(
        choice<ThemeAct>({ op: 'set', pref: 'system' }, 2),
        choice<ThemeAct>({ op: 'set', pref: 'light' }, 2),
        choice<ThemeAct>({ op: 'set', pref: 'dark' }, 2),
        choice<ThemeAct>({ op: 'unmount' }, 2),
      );
    } else {
      out.push(choice<ThemeAct>({ op: 'mount' }, 3));
    }
    return out;
  },
  act(w, a) {
    w.hosts.theme.send(a);
  },
  check(w) {
    const s = w.snapshots.theme;
    if (s.syncedMetaOnMount) w.collect('synced-meta-on-mount');
    if (s.storageThrows) w.collect('storage-blocked');
    if (!s.mounted && s.mediaListeners === 0 && s.storageListeners === 0) {
      w.collect('unmounted-clean');
    }
    if (s.mounted) {
      const expectedMeta = s.preference === 'system' ? 'light dark' : s.preference;
      expect(s.metaContent, 'meta-matches-preference').toEqual(expectedMeta);
      expect(s.systemTheme, 'system-theme-matches-os').toEqual(s.osDark ? 'dark' : 'light');
      expect(s.mediaListeners, 'one-media-listener').toEqual(1);
      expect(s.storageListeners, 'one-storage-listener').toEqual(1);
    } else {
      assert(
        s.mediaListeners === 0,
        'no-leaked-media-listeners',
        'media listener leaked on unmount',
      );
      assert(
        s.storageListeners === 0,
        'no-leaked-storage-listeners',
        'storage listener leaked on unmount',
      );
    }
  },
});
