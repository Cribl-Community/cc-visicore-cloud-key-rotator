import { useSyncExternalStore } from 'react';

export type HostTheme = 'light' | 'dark';

/** Applies the Cribl shell's theme to this document. Returns a teardown fn. */
export function installThemeBridge(onTheme?: (theme: HostTheme) => void): () => void {
  const onMessage = (event: MessageEvent) => {
    if (event.source !== window.parent) return; // any frame can post to yours
    const data = event.data as { type?: string; theme?: HostTheme } | null;
    if (data?.type !== 'CRIBL_APP_LAYOUT') return;
    if (data.theme !== 'light' && data.theme !== 'dark') return;
    document.body.classList.toggle('dark', data.theme === 'dark');
    onTheme?.(data.theme);
  };

  window.addEventListener('message', onMessage);
  return () => window.removeEventListener('message', onMessage);
}

// The theme, kept for the few places React needs it as a value (illustrations). Everything else
// follows the `.dark` class through design tokens.
let currentTheme: HostTheme = 'light';
const listeners = new Set<() => void>();

export function setHostTheme(theme: HostTheme): void {
  if (theme === currentTheme) return;
  currentTheme = theme;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useHostTheme(): HostTheme {
  return useSyncExternalStore(subscribe, () => currentTheme);
}
