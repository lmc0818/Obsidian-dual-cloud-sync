/** Cross-platform UI helpers shared by desktop and mobile Obsidian. */
import { Modal, type App } from 'obsidian';

/**
 * Copy text with a textarea/execCommand fallback. Mobile WebViews can reject
 * navigator.clipboard even inside a secure context; callers should show the
 * copied text for manual selection when this returns false.
 */
export async function copyText(
  text: string,
  fallbackEl?: HTMLTextAreaElement | HTMLInputElement | null,
): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to selecting the text and issuing execCommand('copy').
  }
  try {
    if (typeof document === 'undefined') return false;
    const target = fallbackEl ?? document.createElement('textarea');
    const created = !fallbackEl;
    if (created) {
      target.value = text;
      target.setAttribute('readonly', '');
      target.style.position = 'fixed';
      target.style.top = '0';
      target.style.left = '0';
      target.style.opacity = '0';
      document.body.appendChild(target);
    }
    const selectable = target as HTMLTextAreaElement;
    selectable.focus();
    selectable.select();
    selectable.setSelectionRange?.(0, selectable.value.length);
    const ok = document.execCommand('copy');
    if (created) target.remove();
    return ok;
  } catch {
    return false;
  }
}

class ConfirmDialog extends Modal {
  private settled = false;

  constructor(
    app: App,
    private readonly message: string,
    private readonly confirmText: string,
    private readonly onResult: (ok: boolean) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText('请确认');
    this.contentEl.createDiv({ text: this.message, cls: 'dual-cloud-sync-hint' });
    const row = this.contentEl.createDiv('dcs-modal-row');
    row.createEl('button', { text: '取消' }).onclick = () => this.settle(false);
    row.createEl('button', { text: this.confirmText, cls: 'mod-warning' }).onclick = () => this.settle(true);
  }

  onClose(): void {
    super.onClose();
    this.settle(false);
  }

  private settle(ok: boolean): void {
    if (this.settled) return;
    this.settled = true;
    this.close();
    this.onResult(ok);
  }
}

/** Native Obsidian confirmation dialog (works on desktop and mobile). */
export function confirmAction(app: App, message: string, confirmText = '确定'): Promise<boolean> {
  return new Promise((resolve) => {
    new ConfirmDialog(app, message, confirmText, resolve).open();
  });
}
