export type ExternalOpenMethod = 'shell' | 'external' | 'window' | 'anchor' | 'none';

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
 * Open an HTTPS URL in the OS default browser.
 * Electron's shell.openExternal bypasses Obsidian's window-open handler, which
 * can block window.open / <a target="_blank"> inside plugin modals.
 */
export async function openExternalUrl(url: string): Promise<ExternalOpenMethod> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') throw new Error('仅允许打开 HTTPS 链接');

  const shell = electronShell();
  if (shell?.shell?.openExternal) {
    try {
      const result = await shell.shell.openExternal(url);
      if (result !== false) return 'shell';
    } catch {
      // Fall through to browser APIs.
    }
  }

  // Obsidian's window.open handler recognizes `_external` as "open in the OS browser".
  try {
    const popup = window.open(url, '_external');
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
    link.target = '_external';
    link.rel = 'noopener noreferrer';
    link.click();
    return 'anchor';
  } catch {
    return 'none';
  }
}
