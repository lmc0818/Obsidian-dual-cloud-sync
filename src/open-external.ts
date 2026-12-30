export type ExternalOpenMethod = 'shell' | 'external' | 'window' | 'anchor' | 'none';

export interface ExternalOpenOptions {
  /** True in Obsidian's Capacitor mobile app; never attempts Electron access. */
  isMobileApp?: boolean;
}

interface ElectronShell {
  shell?: {
    openExternal?: (url: string) => unknown;
  };
}

type RequireFn = (id: string) => unknown;

function electronShell(): ElectronShell | undefined {
  // Obsidian's CommonJS plugin loader exposes `require('electron')` to plugins,
  // while `window.require` is often undefined in the renderer.
  const loaders: Array<() => unknown> = [
    () => (typeof require === 'function' ? (require as RequireFn)('electron') : undefined),
    () => (globalThis as unknown as { require?: RequireFn }).require?.('electron'),
    () => (window as unknown as { require?: RequireFn }).require?.('electron'),
  ];
  for (const load of loaders) {
    try {
      const mod = load() as ElectronShell | undefined;
      if (typeof mod?.shell?.openExternal === 'function') return mod;
    } catch {
      // Try the next loader.
    }
  }
  return undefined;
}

/**
 * Open an HTTPS URL in the OS default browser (desktop) or the system / in-app
 * browser (mobile). Electron's shell.openExternal is used only on desktop where
 * it bypasses Obsidian's window-open handler; mobile WebViews never touch it.
 */
export async function openExternalUrl(
  url: string,
  options: ExternalOpenOptions = {},
): Promise<ExternalOpenMethod> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') throw new Error('仅允许打开 HTTPS 链接');

  const shell = options.isMobileApp === true ? undefined : electronShell();
  if (shell?.shell?.openExternal) {
    try {
      const result = await shell.shell.openExternal(url);
      if (result !== false) return 'shell';
    } catch {
      // Fall through to browser APIs.
    }
  }

  // Desktop Obsidian recognizes `_external` as "open in the OS browser".
  // Mobile Obsidian handles `_blank` via the system browser or Web viewer.
  const preferredTarget = options.isMobileApp === true ? '_blank' : '_external';
  try {
    const popup = window.open(url, preferredTarget);
    if (popup) return 'external';
  } catch {
    // Fall through to _blank.
  }

  try {
    const popup = window.open(url, '_blank');
    if (popup) return 'window';
  } catch {
    // Fall through to anchor click.
  }

  try {
    const link = document.createElement('a');
    link.href = url;
    link.target = preferredTarget;
    link.rel = 'noopener noreferrer';
    link.click();
    return 'anchor';
  } catch {
    return 'none';
  }
}
