import { createSignal, onSettled } from 'solid-js';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

const STORAGE_KEY = 'color-scheme';

function readStoredPreference(): ThemePreference {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === 'light' || raw === 'dark') {
      return raw;
    }
  } catch {
    // Ignore storage access errors.
  }
  return 'system';
}

function applyMetaColorScheme(pref: ThemePreference): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content = pref === 'system' ? 'light dark' : pref;
  }
}

function readSystemTheme(): ResolvedTheme {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function useTheme() {
  const initialPreference = readStoredPreference();
  const [preference, setPreferenceSignal] = createSignal<ThemePreference>(initialPreference);
  const [systemTheme, setSystemTheme] = createSignal<ResolvedTheme>(readSystemTheme());
  applyMetaColorScheme(initialPreference);

  const setPreference = (next: ThemePreference) => {
    setPreferenceSignal(next);
    applyMetaColorScheme(next);
    try {
      if (next === 'system') {
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, next);
      }
    } catch {
      // Theme is still applied even if persistence is unavailable.
    }
  };

  const handleMediaChange = (event: MediaQueryListEvent) => {
    setSystemTheme(event.matches ? 'dark' : 'light');
  };

  const handleStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) {
      const synced = readStoredPreference();
      setPreferenceSignal(synced);
      applyMetaColorScheme(synced);
    }
  };

  onSettled(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', handleMediaChange);
    window.addEventListener('storage', handleStorage);

    return () => {
      media.removeEventListener('change', handleMediaChange);
      window.removeEventListener('storage', handleStorage);
    };
  });

  return {
    preference,
    systemTheme,
    setPreference,
  };
}
