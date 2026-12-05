import { Desktop, Moon, Sun } from '@phosphor-icons/react';
import { useCallback, useEffect, useState } from 'react';

import {
    applyTheme,
    readThemePreference,
    resolveTheme,
    storeThemePreference,
    watchSystemTheme,
    type ThemePreference,
} from '../lib/theme';

const OPTIONS: Array<{ value: ThemePreference; label: string; icon: typeof Sun }> = [
    { value: 'light', label: 'Terang', icon: Sun },
    { value: 'dark', label: 'Gelap', icon: Moon },
    { value: 'system', label: 'Ikut sistem', icon: Desktop },
];

/**
 * Three-state theme switch (terang / gelap / ikut sistem). Rendered as a
 * segmented control rather than a menu: the current mode is visible at a glance
 * and each state is one click away on touch.
 */
export function ThemeToggle() {
    const [preference, setPreference] = useState<ThemePreference>(() => readThemePreference());
    const [resolved, setResolved] = useState(() => resolveTheme(readThemePreference()));

    // `system` has to keep tracking the OS while the page stays open.
    useEffect(() => {
        const sync = () => {
            applyTheme(preference);
            setResolved(resolveTheme(preference));
        };

        sync();

        return watchSystemTheme(preference, sync);
    }, [preference]);

    const choose = useCallback((next: ThemePreference) => {
        storeThemePreference(next);
        setPreference(next);
        setResolved(resolveTheme(next));
    }, []);

    return (
        <div
            role="group"
            aria-label="Mode tampilan"
            className="inline-flex items-center rounded-md bg-subtle p-0.5 ring ring-kumo-hairline"
        >
            {OPTIONS.map((option) => {
                const Icon = option.icon;
                const active = preference === option.value;

                return (
                    <button
                        key={option.value}
                        type="button"
                        onClick={() => choose(option.value)}
                        aria-pressed={active}
                        aria-label={option.label}
                        title={option.label}
                        className={`flex size-6 items-center justify-center rounded transition-colors ${
                            active
                                ? 'bg-surface text-fg shadow-[var(--shadow-btn-secondary)]'
                                : 'text-kumo-subtle hover:text-fg'
                        }`}
                    >
                        <Icon size={13} aria-hidden="true" />
                    </button>
                );
            })}
            <span className="sr-only" aria-live="polite">
                Mode {resolved === 'dark' ? 'gelap' : 'terang'}
            </span>
        </div>
    );
}
