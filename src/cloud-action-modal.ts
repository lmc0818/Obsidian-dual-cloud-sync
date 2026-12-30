import { Modal, type App } from 'obsidian';
import type { ProviderId } from './types.ts';

export type CloudAction = 'sync' | 'remote-list';

export interface CloudActionModalOptions {
  app: App;
  provider: ProviderId;
  modeLabel: string;
  syncActive: boolean;
  lastSyncedLabel: string | (() => string);
  onSelectProvider?: (provider: ProviderId) => void | Promise<void>;
  onOpenSettings?: () => void | Promise<void>;
  onSelect: (action: CloudAction) => void | Promise<void>;
}

/** Ribbon entry point: choose between running sync and browsing the cloud file list. */
export class CloudActionModal extends Modal {
  private options: CloudActionModalOptions;
  private switching = false;
  private opened = false;

  constructor(options: CloudActionModalOptions) {
    super(options.app);
    this.options = options;
  }

  onOpen(): void {
    super.onOpen();
    this.opened = true;
    this.render();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('dcs-action-modal');
    const header = contentEl.createDiv('dcs-action-header');
    header.createEl('h3', { text: 'Dual Cloud Sync' });
    if (this.options.onOpenSettings) {
      header.createEl('button', {
        cls: 'dcs-action-settings-btn',
        text: '⚙ 后端配置',
      }).onclick = () => {
        this.close();
        void this.options.onOpenSettings?.();
      };
    }
    const providerRow = contentEl.createDiv('dcs-action-provider');
    providerRow.createSpan({ text: '同步后端' });
    const selector = providerRow.createEl('select', { cls: 'dcs-action-provider-select' });
    for (const [id, label] of [
      ['baidu', '百度网盘（官方 OpenAPI）'],
      ['quark', '夸克网盘（Web API）'],
    ] as const) {
      const option = selector.createEl('option');
      option.value = id;
      option.textContent = label;
    }
    selector.value = this.options.provider;
    selector.onchange = () => {
      const next = selector.value as ProviderId;
      if (this.switching || next === this.options.provider) return;
      this.switching = true;
      this.options.provider = next;
      // Never destroy the <select> inside its own change event: some Electron/WebView
      // builds crash when the popup element is detached mid-event. Defer both the
      // re-render and the host callback until after the event finishes dispatching.
      setTimeout(() => {
        this.switching = false;
        if (!this.opened) return;
        this.render();
        void this.options.onSelectProvider?.(next);
      }, 0);
    };
    const lastSyncedLabel = typeof this.options.lastSyncedLabel === 'function'
      ? this.options.lastSyncedLabel()
      : this.options.lastSyncedLabel;
    contentEl.createDiv('dual-cloud-sync-hint').setText(
      `同步方式：${this.options.modeLabel} · 上次同步：${lastSyncedLabel}；两套后端的同步基线彼此隔离。`,
    );

    const syncBtn = contentEl.createDiv('dcs-action-card');
    syncBtn.createDiv('dcs-action-title').setText(
      this.options.syncActive ? '恢复当前同步进度' : '立即同步',
    );
    syncBtn.createDiv('dcs-action-desc').setText(
      this.options.syncActive
        ? '重新打开正在运行的同步进度窗口，不会重复发起新一轮同步。'
        : '按当前同步方式执行：同步确认 → 扫描远端目录 → 同步任务列表 → 正在同步文件。',
    );
    syncBtn.onclick = () => this.choose('sync');

    const listBtn = contentEl.createDiv('dcs-action-card');
    listBtn.createDiv('dcs-action-title').setText('查看远端文件清单');
    listBtn.createDiv('dcs-action-desc').setText(
      '只读取云端文件名与大小，勾选多个文件夹或任意多个文件后按需下载正文，不自动拉取内容。',
    );
    listBtn.onclick = () => this.choose('remote-list');

    contentEl.createDiv('dcs-modal-row').createEl('button', { text: '取消' }).onclick = () => this.close();
  }

  onClose(): void {
    this.opened = false;
    this.contentEl.empty();
    super.onClose();
  }

  private choose(action: CloudAction): void {
    this.close();
    void this.options.onSelect(action);
  }
}
