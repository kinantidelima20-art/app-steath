/**
 * Theme preference for the console.
 *
 * The document switches mode through `data-mode` on `<html>`: Kumo's tokens are
 * defined for `[data-mode="dark"]`, and the UI Stacks theme block keys its dark
 * values off the same attribute (plus `.dark` for portability). `system` follows
 * `prefers-color-scheme` and keeps following it when the OS changes.
 */
export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'theme:mode';

const prefersDark = () => window.matchMedia('(prefers-color-scheme: dark)').matches;

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
    if (preference === 'system') {
        return prefersDark() ? 'dark' : 'light';
    }

    return preference;
}

/** Reads the stored preference; anything unrecognised falls back to `system`. */
export function readThemePreference(): ThemePreference {
    if (typeof window === 'undefined') {
        return 'system';
    }

    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);

    return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
}

/**
 * Applies the mode to `<html>`. `data-mode` drives Kumo's tokens; the `dark`
 * class keeps the UI Stacks theme selectors working unchanged.
 */
export function applyTheme(preference: ThemePreference): void {
    const resolved = resolveTheme(preference);
    const root = document.documentElement;

    root.dataset.mode = resolved;
    root.classList.toggle('dark', resolved === 'dark');
    root.style.colorScheme = resolved;

    // The browser chrome colour follows the canvas, so a light console does not
    // keep a dark address bar.
    document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', resolved === 'dark' ? '#141416' : '#ececee');
}

export function storeThemePreference(preference: ThemePreference): void {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
    applyTheme(preference);
}

/**
 * Keeps `system` in sync with the OS. Returns the unsubscribe function so the
 * toggle can drop the listener when it unmounts.
 */
export function watchSystemTheme(preference: ThemePreference, onChange: () => void): () => void {
    if (preference !== 'system') {
        return () => {};
    }

    const query = window.matchMedia('(prefers-color-scheme: dark)');
    query.addEventListener('change', onChange);

    return () => query.removeEventListener('change', onChange);
}
