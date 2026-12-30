import { Modal, type App } from 'obsidian';
import { formatPercent, percentOf } from './progress-notice-core.ts';
import {
  DEFAULT_SYNC_MODE,
  SYNC_MODES,
  getSyncModeDefinition,
  type SyncMode,
} from './sync-modes.ts';
import {
  SyncCancelledError,
  type ApplyProgress,
  type PreparedSync,
  type ScanProgress,
  type SyncHooks,
  type SyncTaskItem,
} from './sync-engine.ts';
import type { SyncSummary } from './types.ts';

function div(parent: HTMLElement, cls: string, text?: string): HTMLDivElement {
  return parent.createDiv({ cls, ...(text !== undefined ? { text } : {}) });
}

function setupModal(modal: Modal): void {
  // Obsidian 1.14 provides the native close button on modalEl; contentEl is NOT .modal.
  modal.modalEl.addClass('dcs-sync-modal-shell');
  modal.contentEl.addClass('dcs-sync-modal');
}

abstract class DcsModal extends Modal {
  private shown = false;

  get isVisible(): boolean {
    return this.shown;
  }

  onOpen(): void {
    this.shown = true;
    setupModal(this);
  }

  onClose(): void {
    this.shown = false;
    this.contentEl.empty();
  }
}

function head(parent: HTMLElement, title: string, backLabel?: string, onBack?: () => void): HTMLElement {
  const row = div(parent, 'dcs-sync-head');
  const left = div(row, 'dcs-sync-head-left');
  if (backLabel && onBack) {
    const back = left.createEl('button', { cls: 'dcs-sync-back', text: backLabel });
    back.onclick = onBack;
  }
  return left.createEl('strong', { text: title });
}

function foot(parent: HTMLElement): HTMLDivElement {
  return div(parent, 'dcs-sync-foot');
}

class SyncConfirmModal extends DcsModal {
  private mode: SyncMode;
  private thisTimeOnly = false;
  private confirmed = false;
  private returned = false;

  constructor(
    app: App,
    private readonly remoteDirLabel: string,
    defaultMode: SyncMode,
    private readonly onConfirm: (mode: SyncMode, thisTimeOnly: boolean) => void,
    private readonly onCancel: () => void,
    private readonly onBack?: () => void,
  ) {
    super(app);
    this.mode = defaultMode;
  }

  private goBack(): void {
    this.returned = true;
    this.close();
    this.onBack?.();
  }

  onOpen(): void {
    super.onOpen();
    const { contentEl } = this;
    head(contentEl, '同步确认', this.onBack ? '← 返回入口' : undefined, this.onBack ? () => this.goBack() : undefined);

    const body = div(contentEl, 'dcs-sync-body');
    div(body, 'dcs-sync-hint', `远程目录：${this.remoteDirLabel}`);

    const grid = div(body, 'dcs-sync-confirm-grid');
    const left = div(grid, 'dcs-sync-modes');
    div(left, 'dcs-sync-rule-title', '同步方式');
    const options = div(left, 'dcs-sync-options');

    const right = div(grid, 'dcs-sync-rules');
    div(right, 'dcs-sync-rule-title', '同步规则');
    const ruleList = div(right, 'dcs-sync-rule-list');
    const cta = foot(contentEl);
    const label = cta.createEl('label', { cls: 'dcs-sync-checkbox' });
    const checkbox = label.createEl('input');
    checkbox.type = 'checkbox';
    checkbox.checked = this.thisTimeOnly;
    label.createSpan({ text: '选择仅对本次生效' });
    checkbox.onchange = () => { this.thisTimeOnly = checkbox.checked; };
    const buttons = div(cta, 'dcs-sync-actions');
    buttons.createEl('button', { text: this.onBack ? '返回入口' : '取消' }).onclick = () => {
      if (this.onBack) this.goBack();
      else this.close();
    };
    const confirm = buttons.createEl('button', { cls: 'mod-cta', text: '' });
    confirm.onclick = () => {
      this.confirmed = true;
      this.close();
      this.onConfirm(this.mode, this.thisTimeOnly);
    };

    const render = () => {
      options.empty();
      for (const definition of SYNC_MODES) {
        const row = div(options, `dcs-sync-option${definition.id === this.mode ? ' is-selected' : ''}`);
        row.createSpan({ cls: 'dcs-sync-dot' });
        row.createSpan({ text: definition.label });
        row.onclick = () => {
          this.mode = definition.id;
          render();
        };
      }
      ruleList.empty();
      for (const [leftText, rightText] of getSyncModeDefinition(this.mode).rules) {
        const line = div(ruleList, 'dcs-sync-rule-line');
        line.createEl('strong', { text: leftText });
        line.createEl('br');
        line.createEl('em', { text: rightText });
      }
      div(ruleList, 'dcs-sync-rule-warn', getSyncModeDefinition(this.mode).warning);
      confirm.setText(getSyncModeDefinition(this.mode).cta);
    };
    render();

    const note = div(body, 'dcs-sync-note');
    div(note, '', '判断依据：与上次同步记录比较本地内容哈希并核对云端文件；云端保持与本地一致的真实目录和文件名。「仅发送」与「仅接收」不会删除对方独有文件，未同步的变更下一次仍会重新判断。');
    div(note, 'dcs-sync-rule-warn', '⚠ 同步可能修改或删除文件，建议先手动备份重要笔记。冲突会保留在 .dual-cloud-sync-conflicts/；首次同步需处理所有文件，耗时可能较长。');
  }

  onClose(): void {
    super.onClose();
    if (!this.confirmed && !this.returned) this.onCancel();
  }
}

class SyncScanModal extends DcsModal {
  private scanTitleEl!: HTMLElement;
  private pathEl!: HTMLDivElement;
  private countEl!: HTMLElement;
  private fillEl!: HTMLDivElement;
  private doneEl!: HTMLDivElement;
  private leftEl!: HTMLDivElement;
  private itemsEl!: HTMLDivElement;
  private lastProgress: ScanProgress | null = null;

  constructor(app: App, private readonly onStop: () => void, private readonly onBack?: () => void) {
    super(app);
  }

  private goBack(): void {
    this.close();
    this.onBack?.();
  }

  onOpen(): void {
    super.onOpen();
    const { contentEl } = this;
    this.scanTitleEl = head(contentEl, '正在扫描本地文件…',
      this.onBack ? '← 返回入口' : undefined, this.onBack ? () => this.goBack() : undefined);

    const body = div(contentEl, 'dcs-sync-body');
    this.pathEl = div(body, 'dcs-sync-path', '准备扫描…');
    const progressHead = div(body, 'dcs-sync-progress-head');
    progressHead.createSpan({ text: '扫描进度' });
    this.countEl = progressHead.createEl('b', { text: '0 / 0' });
    const track = div(body, 'dcs-sync-track');
    this.fillEl = div(track, 'dcs-sync-fill');
    this.fillEl.setCssStyles({ width: '0%' });
    div(body, 'dcs-sync-hint', '按当前已发现对象计算，扫描中会继续发现新文件；返回入口或隐藏窗口不会中断同步，可点云朵图标恢复进度。');

    const stats = div(body, 'dcs-sync-stats');
    const statDone = div(stats, 'dcs-sync-stat');
    this.doneEl = div(statDone, 'dcs-sync-stat-num', '0');
    div(statDone, 'dcs-sync-stat-label', '已扫描项目');
    const statLeft = div(stats, 'dcs-sync-stat');
    this.leftEl = div(statLeft, 'dcs-sync-stat-num is-secondary', '0');
    div(statLeft, 'dcs-sync-stat-label', '待扫描项目');
    const statItems = div(stats, 'dcs-sync-stat');
    this.itemsEl = div(statItems, 'dcs-sync-stat-num is-secondary', '0');
    div(statItems, 'dcs-sync-stat-label', '已发现项目');

    const actions = foot(contentEl);
    actions.addClass('dcs-sync-end');
    actions.createEl('button', { cls: 'mod-warning', text: '停止同步' }).onclick = () => this.onStop();
    actions.createEl('button', { text: '仅隐藏窗口' }).onclick = () => this.close();

    if (this.lastProgress) this.update(this.lastProgress);
  }

  update(progress: ScanProgress): void {
    this.lastProgress = progress;
    this.scanTitleEl.setText(progress.phase === 'local' ? '正在扫描本地文件…'
      : progress.phase === 'remote' ? '正在扫描远端目录…' : '正在比对文件…');
    const phaseText = progress.phase === 'local' ? '本地' : progress.phase === 'remote' ? '远端' : '比对';
    const pct = percentOf(progress.completed, progress.total);
    this.pathEl.setText(`[${phaseText}] ${progress.path}`);
    this.countEl.setText(`${progress.completed} / ${progress.total}`);
    this.fillEl.setCssStyles({ width: `${formatPercent(pct)}%` });
    this.doneEl.setText(String(progress.completed));
    this.leftEl.setText(String(Math.max(0, progress.total - progress.completed)));
    this.itemsEl.setText(String(progress.discovered));
  }
}

class SyncTasksModal extends DcsModal {
  private confirmed = false;
  private hidden = false;
  private returned = false;

  constructor(
    app: App,
    private readonly tasks: readonly SyncTaskItem[],
    private readonly onContinue: () => void,
    private readonly onCancel: () => void,
    private readonly onBack: () => void,
  ) {
    super(app);
  }

  private goBack(): void {
    this.returned = true;
    this.close();
    this.onBack();
  }

  onOpen(): void {
    super.onOpen();
    this.hidden = false;
    this.returned = false;
    const { contentEl } = this;
    head(contentEl, '同步任务列表', '← 返回上一步', () => this.goBack());

    const body = div(contentEl, 'dcs-sync-body');
    const tools = div(body, 'dcs-sync-task-tools');
    div(tools, 'dcs-sync-task-tab is-selected', `全部 (${this.tasks.length})`);
    const search = tools.createEl('input');
    search.type = 'text';
    search.placeholder = '按路径搜索…';

    const table = div(body, 'dcs-sync-table');
    const thead = div(table, 'dcs-sync-thead');
    thead.createSpan({ text: '✓' });
    thead.createSpan({ text: '操作' });
    thead.createSpan({ text: '本地路径' });
    thead.createSpan({ text: '远程路径' });
    const list = div(table, 'dcs-sync-task-list');
    const count = div(body, 'dcs-sync-task-count', `共 ${this.tasks.length} 项`);

    const render = (query: string) => {
      const q = query.trim().toLowerCase();
      const rows = this.tasks.filter((task) =>
        !q || task.path.toLowerCase().includes(q) || task.localPath.toLowerCase().includes(q)
        || task.remotePath.toLowerCase().includes(q) || task.action.toLowerCase().includes(q),
      );
      list.empty();
      if (rows.length === 0) {
        div(list, 'dcs-sync-task-row is-empty', '没有匹配的任务');
      } else {
        for (const task of rows.slice(0, 500)) {
          const row = div(list, 'dcs-sync-task-row');
          row.createSpan({ cls: 'dcs-sync-check', text: '✓' });
          row.createSpan({ cls: `dcs-sync-action is-${task.action}`, text: task.action });
          row.createSpan({ cls: 'dcs-sync-cell-path', text: task.localPath });
          row.createSpan({ cls: 'dcs-sync-cell-path', text: task.remotePath });
        }
        if (rows.length > 500) div(list, 'dcs-sync-task-row is-empty', `仅显示前 500 项，共 ${rows.length} 项`);
      }
      count.setText(q ? `筛选结果 ${rows.length} 项` : `共 ${this.tasks.length} 项`);
      continueBtn.setText(q ? `继续 (${rows.length})` : `继续 (${this.tasks.length})`);
    };
    search.oninput = () => render(search.value);

    const actions = foot(contentEl);
    actions.addClass('dcs-sync-end');
    actions.createEl('button', { text: '返回上一步' }).onclick = () => this.goBack();
    actions.createEl('button', { text: '隐藏' }).onclick = () => this.hide();
    actions.createEl('button', { text: '取消' }).onclick = () => this.close();
    const continueBtn = actions.createEl('button', { cls: 'mod-cta', text: `继续 (${this.tasks.length})` });
    continueBtn.onclick = () => {
      this.confirmed = true;
      this.close();
      this.onContinue();
    };
    render('');
  }

  private hide(): void {
    this.hidden = true;
    this.close();
  }

  onClose(): void {
    super.onClose();
    if (!this.confirmed && !this.hidden && !this.returned) this.onCancel();
  }
}

class SyncRunningModal extends DcsModal {
  private pathEl!: HTMLDivElement;
  private pctEl!: HTMLElement;
  private countEl!: HTMLDivElement;
  private actionEl!: HTMLDivElement;
  private fillEl!: HTMLDivElement;
  private streamEl!: HTMLDivElement;
  private lastProgress: ApplyProgress | null = null;
  private readonly rows: Array<{ action: string; message: string }> = [];

  constructor(app: App, private readonly onStop: () => void, private readonly onBack?: () => void) {
    super(app);
  }

  private goBack(): void {
    this.close();
    this.onBack?.();
  }

  onOpen(): void {
    super.onOpen();
    const { contentEl } = this;
    head(contentEl, '正在同步文件…',
      this.onBack ? '← 返回入口' : undefined, this.onBack ? () => this.goBack() : undefined);

    const body = div(contentEl, 'dcs-sync-body');
    this.pathEl = div(body, 'dcs-sync-path', '准备同步…');
    const progressHead = div(body, 'dcs-sync-progress-head');
    progressHead.createSpan({ text: '同步进度' });
    this.pctEl = progressHead.createEl('b', { text: '0.00%' });
    const track = div(body, 'dcs-sync-track');
    this.fillEl = div(track, 'dcs-sync-fill');
    this.fillEl.setCssStyles({ width: '0%' });
    const meta = div(body, 'dcs-sync-progress-meta');
    this.countEl = div(meta, '', '0 / 0 项');
    this.actionEl = div(meta, '', '准备同步…');
    this.streamEl = div(body, 'dcs-sync-stream');

    const actions = foot(contentEl);
    actions.addClass('dcs-sync-end');
    actions.createEl('button', { cls: 'mod-warning', text: '停止同步' }).onclick = () => this.onStop();
    actions.createEl('button', { text: '仅隐藏窗口' }).onclick = () => this.close();

    if (this.lastProgress) this.renderProgress(this.lastProgress);
    for (const row of this.rows) this.appendRow(row.action, row.message);
  }

  update(progress: ApplyProgress): void {
    this.lastProgress = progress;
    this.rows.push({ action: progress.action, message: progress.message });
    while (this.rows.length > 200) this.rows.shift();
    this.renderProgress(progress);
    this.appendRow(progress.action, progress.message);
    while (this.streamEl.children.length > 200) this.streamEl.removeChild(this.streamEl.firstElementChild!);
  }

  private renderProgress(progress: ApplyProgress): void {
    const pct = percentOf(progress.completed, progress.total);
    this.pathEl.setText(progress.path);
    this.pctEl.setText(`${formatPercent(pct)}%`);
    this.fillEl.setCssStyles({ width: `${formatPercent(pct)}%` });
    this.countEl.setText(`${progress.completed} / ${progress.total} 项`);
    this.actionEl.setText(progress.completed > 0 ? progress.action : '准备同步…');
  }

  private appendRow(action: string, message: string): void {
    const row = div(this.streamEl, 'dcs-sync-stream-row');
    row.createSpan({ cls: 'dcs-sync-stream-action', text: action });
    row.createSpan({ cls: 'dcs-sync-cell-path', text: message });
    this.streamEl.scrollTop = this.streamEl.scrollHeight;
  }
}

export interface InteractiveSyncOptions {
  app: App;
  remoteDirLabel: string;
  defaultMode: SyncMode;
  /** Return to the ribbon action chooser from any step of the interactive flow. */
  onBack?: () => void;
  prepare: (hooks: SyncHooks, mode: SyncMode) => Promise<PreparedSync>;
  execute: (prepared: PreparedSync, hooks: SyncHooks) => Promise<SyncSummary>;
  onFinish: (summary: SyncSummary, mode: SyncMode, thisTimeOnly: boolean) => void | Promise<void>;
  onError: (error: unknown) => void | Promise<void>;
  onCancelled: () => void | Promise<void>;
}

export interface InteractiveSyncSession {
  /** Reopen the hidden modal of the ongoing sync, preserving progress and logs. */
  reveal(): boolean;
  /** Stop the ongoing sync from outside the modal. */
  stop(): void;
  /** True while the interactive sync flow is still active. */
  isActive(): boolean;
}

/** Run the four-step Nutstore-style sync flow: confirm -> scan -> task list -> apply. */
export async function runInteractiveSync(
  options: InteractiveSyncOptions,
  onSession?: (session: InteractiveSyncSession) => void,
): Promise<void> {
  let chosenMode: SyncMode = options.defaultMode ?? DEFAULT_SYNC_MODE;
  let thisTimeOnly = false;
  let cancelled = false;
  let phase: 'confirm' | 'scan' | 'tasks' | 'running' | 'done' = 'confirm';
  const holder: { modal: DcsModal | null } = { modal: null };

  const setModal = <T extends DcsModal>(modal: T): T => {
    holder.modal = modal;
    return modal;
  };
  const stop = () => {
    cancelled = true;
    holder.modal?.close();
  };
  const session: InteractiveSyncSession = {
    reveal() {
      if (phase === 'done' || !holder.modal) return false;
      if (!holder.modal.isVisible) holder.modal.open();
      return true;
    },
    stop,
    isActive() {
      return phase !== 'done';
    },
  };
  onSession?.(session);

  try {
    for (;;) {
      phase = 'confirm';
      const mode = await new Promise<SyncMode | null>((resolve) => {
        setModal(new SyncConfirmModal(
          options.app,
          options.remoteDirLabel,
          chosenMode,
          (selected, once) => {
            chosenMode = selected;
            thisTimeOnly = once;
            resolve(selected);
          },
          () => resolve(null),
          options.onBack,
        )).open();
      });
      if (!mode || cancelled) return;

      const scanModal = setModal(new SyncScanModal(options.app, stop, options.onBack));
      let runningModal: SyncRunningModal | null = null;
      const hooks: SyncHooks = {
        shouldCancel: () => cancelled,
        onScan: (progress) => scanModal.update(progress),
        onApply: (progress) => runningModal?.update(progress),
      };
      phase = 'scan';
      scanModal.open();

      const prepared = await options.prepare(hooks, mode);
      scanModal.close();
      if (cancelled) return;

      phase = 'tasks';
      const taskResult = await new Promise<'continue' | 'back' | 'cancel'>((resolve) => {
        setModal(new SyncTasksModal(
          options.app,
          prepared.tasks,
          () => resolve('continue'),
          () => resolve('cancel'),
          () => resolve('back'),
        )).open();
      });
      if (taskResult === 'back') continue;
      if (taskResult !== 'continue' || cancelled) {
        await options.onCancelled();
        return;
      }

      phase = 'running';
      runningModal = setModal(new SyncRunningModal(options.app, stop, options.onBack));
      runningModal.open();
      const summary = await options.execute(prepared, hooks);
      runningModal.close();
      if (cancelled) return;
      await options.onFinish(summary, chosenMode, thisTimeOnly);
      break;
    }
  } catch (error) {
    holder.modal?.close();
    if (error instanceof SyncCancelledError || cancelled) {
      await options.onCancelled();
    } else {
      await options.onError(error);
    }
  } finally {
    phase = 'done';
    holder.modal = null;
  }
}
