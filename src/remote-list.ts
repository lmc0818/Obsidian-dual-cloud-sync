import { Modal, Notice, type App } from 'obsidian';
import { formatPercent, percentOf } from './progress-notice-core.ts';
import {
  buildRemoteList,
  downloadSelectedRemoteFiles,
  downloadSingleRemoteFile,
  enumerateFolders,
  filesInFolder,
  type BatchDownloadItem,
  type BatchDownloadProgress,
  type BatchDownloadSummary,
  type LocalFileStat,
  type LocalIndexOptions,
  type RemoteFolderEntry,
  type RemoteListEntry,
  type SingleDownloadResult,
} from './remote-list-core.ts';

export {
  buildLocalFileIndex,
  buildRemoteList,
  downloadSelectedRemoteFiles,
  downloadSingleRemoteFile,
  enumerateFolders,
  filesInFolder,
  type BatchDownloadItem,
  type BatchDownloadProgress,
  type BatchDownloadSummary,
  type LocalFileStat,
  type LocalIndexOptions,
  type RemoteFolderEntry,
  type RemoteListEntry,
  type RemoteListLocalFile,
  type SingleDownloadOptions,
  type SingleDownloadResult,
} from './remote-list-core.ts';

export interface BatchDownloadHooks {
  shouldCancel: () => boolean;
  onProgress: (progress: BatchDownloadProgress) => void;
}

export interface RemoteListModalOptions {
  app: App;
  entries: RemoteListEntry[];
  /** Show a loading placeholder immediately and fill entries when the cloud scan finishes. */
  loading?: boolean;
  loadingText?: string;
  cacheLabel?: string;
  onRefresh?: () => void | Promise<void>;
  onDownload: (path: string, localHash: string | null) => Promise<SingleDownloadResult>;
  onDownloadBatch?: (items: BatchDownloadItem[], hooks: BatchDownloadHooks) => Promise<BatchDownloadSummary>;
  onChanged?: () => void | Promise<void>;
  /** Return to the cloud action chooser (sync vs. remote list). */
  onBackToAction?: () => void;
}

export class RemoteListModal extends Modal {
  private entries: RemoteListEntry[];
  private folders: RemoteFolderEntry[];
  private readonly onDownload: RemoteListModalOptions['onDownload'];
  private readonly onDownloadBatch?: RemoteListModalOptions['onDownloadBatch'];
  private readonly onChanged?: RemoteListModalOptions['onChanged'];
  private readonly onBackToAction?: RemoteListModalOptions['onBackToAction'];
  private readonly onRefresh?: RemoteListModalOptions['onRefresh'];
  private readonly selected = new Set<string>();
  private query = '';
  private onlyDownloadable = false;
  /** Empty string means the cloud root; otherwise a folder path relative to the provider root. */
  private currentDir = '';
  private batchRunning = false;
  private batchCancelled = false;
  private progress: BatchDownloadProgress | null = null;
  private loading: boolean;
  private loadingText: string;
  private loadError: string | undefined;
  private cacheLabel: string | undefined;

  constructor(options: RemoteListModalOptions) {
    super(options.app);
    this.entries = [...options.entries].sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
    this.folders = enumerateFolders(this.entries);
    this.onDownload = options.onDownload;
    this.onDownloadBatch = options.onDownloadBatch;
    this.onChanged = options.onChanged;
    this.onBackToAction = options.onBackToAction;
    this.onRefresh = options.onRefresh;
    this.loading = options.loading ?? false;
    this.loadingText = options.loadingText ?? '正在读取云端文件清单…';
    this.cacheLabel = options.cacheLabel;
  }

  /** Update the in-window progress text while the cloud directory tree is being scanned. */
  setLoading(loading: boolean, text?: string): void {
    this.loading = loading;
    this.loadError = undefined;
    if (text !== undefined) this.loadingText = text;
    if (this.contentEl) this.render();
  }

  setLoadingText(text: string): void {
    this.loadingText = text;
    if (this.loading && this.contentEl) this.render();
  }

  setLoadError(message: string): void {
    this.loading = false;
    this.loadError = message;
    if (this.contentEl) this.render();
  }

  /** Replace the displayed entries once loading finishes, preserving the current folder. */
  setEntries(entries: readonly RemoteListEntry[], cacheLabel?: string): void {
    this.loading = false;
    this.loadError = undefined;
    this.entries = [...entries].sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
    this.folders = enumerateFolders(this.entries);
    this.cacheLabel = cacheLabel;
    if (this.contentEl) this.render();
  }

  onOpen(): void {
    super.onOpen();
    this.render();
  }

  private static parentOf(path: string): string {
    const index = path.lastIndexOf('/');
    return index < 0 ? '' : path.slice(0, index);
  }

  /** Folders shown for the current directory, or matching folders during a global search. */
  private visibleFolders(): RemoteFolderEntry[] {
    const needle = this.query.trim().toLowerCase();
    return this.folders.filter((folder) => {
      if (this.onlyDownloadable && folder.downloadableCount === 0) return false;
      if (needle) {
        return folder.path.toLowerCase().includes(needle)
          || this.entries.some((e) => e.path.startsWith(`${folder.path}/`) && e.path.toLowerCase().includes(needle));
      }
      return RemoteListModal.parentOf(folder.path) === this.currentDir;
    });
  }

  private breadcrumbs(): Array<{ label: string; path: string }> {
    const crumbs = [{ label: '云端根目录', path: '' }];
    if (!this.currentDir) return crumbs;
    let prefix = '';
    for (const part of this.currentDir.split('/')) {
      prefix = prefix ? `${prefix}/${part}` : part;
      crumbs.push({ label: part, path: prefix });
    }
    return crumbs;
  }

  /** File rows shown for the current directory, or matching files during a global search. */
  private visibleEntries(): RemoteListEntry[] {
    const needle = this.query.trim().toLowerCase();
    return this.entries.filter((entry) => {
      if (this.onlyDownloadable && entry.status === 'in-sync') return false;
      if (needle) return entry.path.toLowerCase().includes(needle);
      return RemoteListModal.parentOf(entry.path) === this.currentDir;
    });
  }

  private selectedItems(): BatchDownloadItem[] {
    const byPath = new Map(this.entries.map((entry) => [entry.path, entry]));
    const items: BatchDownloadItem[] = [];
    for (const path of this.selected) {
      const entry = byPath.get(path);
      if (!entry) continue;
      items.push({
        path: entry.path,
        localHash: entry.status === 'only-cloud' ? null : (entry.localHash ?? null),
        inSync: entry.status === 'in-sync',
      });
    }
    return items.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl('h3', { text: '云端文件清单 · 按需下载' });

    if (this.batchRunning && this.progress) {
      this.renderProgress(contentEl, this.progress);
      return;
    }

    if (this.loading || this.loadError) {
      const state = contentEl.createDiv('dual-cloud-sync-hint');
      state.setText(this.loadError ? `读取云端清单失败：${this.loadError}` : this.loadingText);
      const actions = contentEl.createDiv('dcs-sync-task-tools dcs-remote-tools');
      if (this.onRefresh) {
        const refreshBtn = actions.createEl('button', {
          cls: 'dcs-remote-refresh',
          text: '↻ 重新加载',
        });
        refreshBtn.onclick = () => { void this.onRefresh?.(); };
      }
      if (this.onBackToAction) {
        const actionBtn = actions.createEl('button', {
          cls: 'dcs-remote-back-action',
          text: '← 返回选择（同步 / 清单）',
        });
        actionBtn.onclick = () => {
          this.close();
          this.onBackToAction?.();
        };
      }
      return;
    }

    const visibleFolders = this.visibleFolders();
    const visibleEntries = this.visibleEntries();
    const downloadable = visibleEntries.filter((entry) => entry.status !== 'in-sync').length;
    const searching = !!this.query.trim();
    const location = searching ? '全局搜索'
      : this.currentDir ? `当前目录：${this.currentDir}` : '当前位置：云端根目录';

    const parent = RemoteListModal.parentOf(this.currentDir);
    const goUp = () => {
      if (searching) {
        this.query = '';
        this.render();
        return;
      }
      if (!this.currentDir) return;
      this.currentDir = parent;
      this.render();
    };
    const goRoot = () => {
      this.currentDir = '';
      this.query = '';
      this.render();
    };
    const canGoUp = !!this.currentDir || searching;

    const nav = contentEl.createDiv('dcs-remote-nav');
    const crumbs = nav.createDiv('dcs-remote-crumbs');
    this.breadcrumbs().forEach((crumb, index) => {
      if (index > 0) crumbs.createSpan({ cls: 'dcs-remote-crumb-sep', text: ' / ' });
      const item = crumbs.createEl('button', { cls: 'dcs-remote-crumb', text: crumb.label });
      item.disabled = crumb.path === this.currentDir && !searching;
      item.onclick = () => {
        this.currentDir = crumb.path;
        this.query = '';
        this.render();
      };
    });
    if (this.onBackToAction) {
      const actionBtn = nav.createEl('button', {
        cls: 'dcs-remote-back-action',
        text: '← 返回选择（同步 / 清单）',
      });
      actionBtn.title = '返回选择：立即同步 或 查看远端文件清单';
      actionBtn.onclick = () => {
        this.close();
        this.onBackToAction?.();
      };
    }

    const hintEl = contentEl.createDiv('dual-cloud-sync-hint');
    const cacheNote = this.cacheLabel ? `【${this.cacheLabel}】` : '';
    hintEl.setText(
      `${cacheNote}${location}（${visibleFolders.length} 个文件夹、${visibleEntries.length} 个直接文件，其中 ${downloadable} 个可下载；云端合计 ${this.entries.length} 个文件）。点「📁 ..」或文件夹上方的「← 返回上一级」回退，点「⌂ 返回根目录」直达根目录，点文件夹「进入」逐层查看，点「← 返回选择（同步 / 清单）」回到云朵入口；勾选多个文件夹或任意多个文件后一次下载；本地已有不同内容时会另存冲突副本，不静默覆盖。`,
    );

    const tools = contentEl.createDiv('dcs-sync-task-tools dcs-remote-tools');
    if (this.onRefresh) {
      const refreshBtn = tools.createEl('button', { cls: 'dcs-remote-refresh', text: '↻ 刷新清单' });
      refreshBtn.title = '重新扫描云端目录并更新本地比对状态';
      refreshBtn.onclick = () => { void this.onRefresh?.(); };
    }
    const search = tools.createEl('input');
    search.type = 'text';
    search.placeholder = '按文件名或文件夹搜索（全局）…';
    search.value = this.query;

    const onlyLabel = tools.createEl('label', { cls: 'dcs-remote-checkbox' });
    const onlyBox = onlyLabel.createEl('input', { type: 'checkbox' });
    onlyBox.checked = this.onlyDownloadable;
    onlyLabel.createSpan({ text: '仅显示可下载' });

    const folderHead = contentEl.createDiv('dcs-remote-section-head');
    const folderTitle = folderHead.createSpan({
      text: searching
        ? `文件夹（全局匹配 ${visibleFolders.length} 个，含子目录）`
        : `文件夹（当前目录 ${visibleFolders.length} 个，含子目录）`,
    });
    const folderNav = folderHead.createDiv('dcs-remote-folder-nav');
    const backBtn = folderNav.createEl('button', { cls: 'dcs-remote-back', text: '← 返回上一级' });
    backBtn.disabled = !canGoUp;
    backBtn.title = searching ? '清空搜索并返回当前目录'
      : this.currentDir ? `返回 ${parent || '云端根目录'}` : '已在云端根目录';
    backBtn.onclick = goUp;
    const rootBtn = folderNav.createEl('button', { cls: 'dcs-remote-root', text: '⌂ 返回根目录' });
    rootBtn.disabled = !canGoUp;
    rootBtn.title = '回到云端根目录';
    rootBtn.onclick = goRoot;
    const folderTools = folderHead.createDiv('dcs-remote-section-tools');
    folderTools.createEl('button', { text: '全选文件夹' }).onclick = () => {
      for (const folder of this.visibleFolders()) {
        for (const path of filesInFolder(this.entries, folder.path)) this.selected.add(path);
      }
      this.render();
    };
    folderTools.createEl('button', { text: '清空选择' }).onclick = () => {
      this.selected.clear();
      this.render();
    };

    const folderList = contentEl.createDiv('dcs-remote-folders');
    const table = contentEl.createDiv('dcs-sync-table');
    const thead = table.createDiv('dcs-sync-thead dcs-remote-thead');
    thead.createSpan({ text: '' });
    thead.createSpan({ text: '云端路径' });
    thead.createSpan({ text: '大小' });
    thead.createSpan({ text: '状态' });
    thead.createSpan({ text: '操作' });
    const list = table.createDiv('dcs-sync-task-list');
    const count = contentEl.createDiv('dcs-sync-task-count');

    const drawFolders = () => {
      folderList.empty();
      const folderHeadRow = folderList.createDiv('dcs-remote-folder-thead');
      folderHeadRow.createSpan({ text: '名称' });
      folderHeadRow.createSpan({ text: '文件概况' });
      folderHeadRow.createSpan({ text: '操作' });

      const upRow = folderList.createDiv('dcs-remote-folder-row dcs-remote-folder-up');
      if (!canGoUp) upRow.addClass('is-disabled');
      upRow.title = canGoUp
        ? (searching ? '清空搜索并返回当前目录' : `返回 ${parent || '云端根目录'}`)
        : '已在云端根目录';
      const upName = upRow.createDiv('dcs-remote-folder-up-name');
      upName.createSpan({ cls: 'dcs-remote-folder-icon', text: '📁' });
      upName.createSpan({ cls: 'dcs-remote-folder-name', text: '..' });
      upRow.createSpan({
        cls: 'dcs-remote-folder-desc',
        text: searching ? '清空搜索，回到当前目录'
          : this.currentDir ? `返回 ${parent || '云端根目录'}/` : '已在云端根目录',
      });
      const upOps = upRow.createDiv('dcs-remote-folder-ops');
      const upBtn = upOps.createEl('button', { cls: 'dcs-remote-folder-open', text: '上一级' });
      upBtn.disabled = !canGoUp;
      upBtn.onclick = (event) => {
        event.stopPropagation();
        goUp();
      };
      upRow.onclick = () => {
        if (canGoUp) goUp();
      };

      const visible = this.visibleFolders();
      if (visible.length === 0) {
        folderList.createDiv('dcs-remote-folder-empty').setText(
          searching ? '没有匹配的文件夹' : '本层没有子文件夹，点「📁 ..」可回到上层目录',
        );
        return;
      }
      for (const folder of visible.slice(0, 200)) {
        const row = folderList.createDiv('dcs-remote-folder-row');
        const label = row.createEl('label', { cls: 'dcs-remote-checkbox dcs-remote-folder-label' });
        const box = label.createEl('input', { type: 'checkbox' });
        const paths = filesInFolder(this.entries, folder.path);
        const picked = paths.filter((path) => this.selected.has(path)).length;
        box.checked = picked === paths.length && paths.length > 0;
        box.indeterminate = picked > 0 && picked < paths.length;
        box.onchange = () => {
          if (box.checked) for (const path of paths) this.selected.add(path);
          else for (const path of paths) this.selected.delete(path);
          this.render();
        };
        label.createSpan({ cls: 'dcs-remote-folder-icon', text: '📁' });
        const shortName = folder.path.split('/').pop() || folder.path;
        const name = label.createSpan({ cls: 'dcs-remote-folder-name', text: `${shortName}/` });
        name.title = `进入 ${folder.path}/`;
        const enter = () => {
          this.currentDir = folder.path;
          this.query = '';
          this.render();
        };
        name.onclick = enter;
        row.createSpan({
          cls: 'dcs-remote-folder-desc',
          text: `${folder.fileCount} 个文件 · ${formatBytes(folder.totalSize)}`,
        });
        const ops = row.createDiv('dcs-remote-folder-ops');
        const openBtn = ops.createEl('button', { cls: 'dcs-remote-folder-open', text: '进入' });
        openBtn.title = `进入 ${folder.path}/`;
        openBtn.onclick = enter;
        const quick = ops.createEl('button', {
          text: `下载此文件夹${folder.downloadableCount > 0 ? `（${folder.downloadableCount}）` : ''}`,
        });
        quick.disabled = folder.downloadableCount === 0;
        quick.onclick = () => {
          void this.runBatch(
            paths.map((path) => this.itemForPath(path)),
            true,
          );
        };
      }
      if (visible.length > 200) {
        folderList.createDiv('dcs-remote-folder-empty').setText(`仅显示前 200 个文件夹，共 ${visible.length} 个`);
      }
    };

    const drawFiles = () => {
      const rows = this.visibleEntries();
      list.empty();
      if (rows.length === 0) {
        list.createDiv('dcs-sync-task-row is-empty').setText('没有匹配的文件');
      } else {
        for (const entry of rows.slice(0, 500)) {
          const row = list.createDiv('dcs-sync-task-row dcs-remote-row');
          const label = row.createEl('label', { cls: 'dcs-remote-checkbox' });
          const box = label.createEl('input', { type: 'checkbox' });
          box.checked = this.selected.has(entry.path);
          box.onchange = () => {
            if (box.checked) this.selected.add(entry.path);
            else this.selected.delete(entry.path);
            this.render();
          };
          row.createSpan({ cls: 'dcs-sync-cell-path', text: entry.path });
          row.createSpan({ cls: 'dcs-remote-size', text: formatBytes(entry.size) });
          const statusText = entry.status === 'only-cloud' ? '仅云端'
            : entry.status === 'differs' ? '内容可能不同' : '本地已一致';
          row.createSpan({ cls: `dcs-remote-status is-${entry.status}`, text: statusText });
          const button = row.createEl('button', {
            cls: entry.status === 'in-sync' ? '' : 'mod-cta',
            text: entry.status === 'differs' ? '下载并留存冲突副本' : '下载此文件',
          });
          button.disabled = entry.status === 'in-sync';
          button.onclick = () => {
            void this.handleDownload(entry, button);
          };
        }
        if (rows.length > 500) list.createDiv('dcs-sync-task-row is-empty').setText(`仅显示前 500 项，共 ${rows.length} 项`);
      }
      count.setText(searching
        ? `全局搜索 ${rows.length} 项 · 已勾选 ${this.selected.size} 项（跨目录累计）`
        : `本层 ${rows.length} 项 · 已勾选 ${this.selected.size} 项（跨目录累计）`);
    };

    const refreshSummary = () => {
      const folders = this.visibleFolders();
      const files = this.visibleEntries();
      const downloadable = files.filter((entry) => entry.status !== 'in-sync').length;
      const isSearching = !!this.query.trim();
      const loc = isSearching ? '全局搜索'
        : this.currentDir ? `当前目录：${this.currentDir}` : '当前位置：云端根目录';
      hintEl.setText(
        `${loc}（${folders.length} 个文件夹、${files.length} 个直接文件，其中 ${downloadable} 个可下载；云端合计 ${this.entries.length} 个文件）。点「📁 ..」或文件夹上方的「← 返回上一级」回退，点「⌂ 返回根目录」直达根目录，点文件夹「进入」逐层查看，点「← 返回选择（同步 / 清单）」回到云朵入口；勾选多个文件夹或任意多个文件后一次下载；本地已有不同内容时会另存冲突副本，不静默覆盖。`,
      );
      folderTitle.setText(isSearching
        ? `文件夹（全局匹配 ${folders.length} 个，含子目录）`
        : `文件夹（当前目录 ${folders.length} 个，含子目录）`);
    };

    search.oninput = () => {
      this.query = search.value;
      refreshSummary();
      drawFolders();
      drawFiles();
    };
    onlyBox.onchange = () => {
      this.onlyDownloadable = onlyBox.checked;
      refreshSummary();
      drawFolders();
      drawFiles();
    };

    const actions = contentEl.createDiv('dcs-modal-row dcs-remote-actions');
    const batchBtn = actions.createEl('button', { cls: 'mod-cta' });
    const refreshSelection = () => {
      const items = this.selectedItems();
      const transferable = items.filter((item) => !item.inSync).length;
      batchBtn.setText(`下载所选（${transferable} 个文件）`);
      batchBtn.disabled = transferable === 0;
    };
    refreshSelection();

    batchBtn.onclick = () => {
      void this.runBatch(this.selectedItems(), false);
    };
    actions.createEl('button', { text: '全选筛选结果' }).onclick = () => {
      for (const entry of this.visibleEntries()) this.selected.add(entry.path);
      refreshSelection();
      drawFolders();
      drawFiles();
    };
    actions.createEl('button', { text: '关闭' }).onclick = () => this.close();

    drawFolders();
    drawFiles();
  }

  private renderProgress(parent: HTMLElement, progress: BatchDownloadProgress): void {
    const percent = formatPercent(percentOf(progress.completed, progress.total));
    parent.createDiv('dual-cloud-sync-hint').setText(
      '正在批量下载所选文件；已下载的文件会立即更新同步基线，可随时停止，剩余文件不会被删除。',
    );
    const head = parent.createDiv('dcs-sync-progress-head');
    head.createSpan({ text: '正在同步文件' });
    head.createSpan({ text: `${percent}%` });
    const track = parent.createDiv('dcs-sync-progress-track');
    const fill = track.createDiv('dcs-sync-fill');
    fill.style.width = `${percent}%`;
    parent.createDiv('dcs-remote-progress-line').setText(
      `已完成 ${progress.completed} / ${progress.total} 项 · 下载 ${progress.downloaded} · 跳过 ${progress.unchanged} · 冲突副本 ${progress.conflict} · 失败 ${progress.failed}`,
    );
    parent.createDiv('dcs-remote-progress-current').setText(
      progress.currentPath ? `当前：${progress.currentPath}` : '正在整理结果…',
    );
    parent.createDiv('dcs-modal-row').createEl('button', { text: '停止下载' }).onclick = () => {
      this.batchCancelled = true;
    };
  }

  private itemForPath(path: string): BatchDownloadItem {
    const entry = this.entries.find((item) => item.path === path);
    return {
      path,
      localHash: !entry || entry.status === 'only-cloud' ? null : (entry.localHash ?? null),
      inSync: entry?.status === 'in-sync',
    };
  }

  private async handleDownload(entry: RemoteListEntry, button: HTMLButtonElement): Promise<void> {
    const localHash = entry.status === 'only-cloud' ? null : (entry.localHash ?? null);
    button.disabled = true;
    button.setText('下载中…');
    try {
      const result = await this.onDownload(entry.path, localHash);
      this.applyResult(entry.path, result);
      new Notice(result === 'downloaded' ? `已下载：${entry.path}`
        : result === 'unchanged' ? `本地内容已一致：${entry.path}`
          : `本地已有不同内容，云端版本已存为冲突副本：${entry.path}`);
      await this.onChanged?.();
    } catch (error) {
      new Notice(`下载失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.render();
    }
  }

  private applyResult(path: string, result: SingleDownloadResult | 'failed'): void {
    const entry = this.entries.find((item) => item.path === path);
    if (!entry) return;
    if (result === 'downloaded' || result === 'unchanged') entry.status = 'in-sync';
    else if (result === 'conflict') entry.status = 'differs';
  }

  private async runBatch(items: BatchDownloadItem[], fromFolderButton: boolean): Promise<void> {
    const targets = items.filter((item) => !item.inSync);
    if (targets.length === 0) {
      new Notice('所选文件均已在本地保持一致，无需下载');
      return;
    }
    this.batchRunning = true;
    this.batchCancelled = false;
    this.progress = {
      completed: 0,
      total: targets.length,
      currentPath: '',
      downloaded: 0,
      unchanged: 0,
      conflict: 0,
      failed: 0,
    };
    this.render();

    try {
      const summary = await this.executeBatch(targets);
      for (const item of targets) {
        const result: SingleDownloadResult | 'failed' = Object.prototype.hasOwnProperty.call(summary.results, item.path)
          ? summary.results[item.path] : 'failed';
        this.applyResult(item.path, result);
        if (result === 'failed' || result === 'conflict') this.selected.add(item.path);
        else this.selected.delete(item.path);
      }
      await this.onChanged?.();
      const parts = [
        `下载 ${summary.downloaded}`,
        `跳过 ${summary.unchanged}`,
        `冲突副本 ${summary.conflict}`,
        `失败 ${summary.failed}`,
      ];
      new Notice(`批量下载${summary.cancelled ? '已停止' : '完成'}（${parts.join('，')}）`
        + (summary.errors.length ? `；首个错误：${summary.errors[0].message}` : ''));
    } finally {
      this.batchRunning = false;
      this.progress = null;
      this.render();
      if (fromFolderButton) this.selected.clear();
    }
  }

  private async executeBatch(targets: BatchDownloadItem[]): Promise<BatchDownloadSummary> {
    const hooks: BatchDownloadHooks = {
      shouldCancel: () => this.batchCancelled,
      onProgress: (progress) => {
        this.progress = progress;
        if (this.batchRunning) this.render();
      },
    };
    if (this.onDownloadBatch) return this.onDownloadBatch(targets, hooks);

    const summary: BatchDownloadSummary = {
      total: targets.length,
      completed: 0,
      currentPath: '',
      downloaded: 0,
      unchanged: 0,
      conflict: 0,
      failed: 0,
      cancelled: false,
      errors: [],
      results: {},
    };
    const report = () => {
      const snapshot: BatchDownloadProgress = {
        completed: summary.completed,
        total: summary.total,
        currentPath: summary.currentPath,
        downloaded: summary.downloaded,
        unchanged: summary.unchanged,
        conflict: summary.conflict,
        failed: summary.failed,
      };
      hooks.onProgress(snapshot);
    };
    for (const item of targets) {
      if (hooks.shouldCancel()) {
        summary.cancelled = true;
        break;
      }
      summary.currentPath = item.path;
      report();
      try {
        const result = await this.onDownload(item.path, item.localHash ?? null);
        summary.results[item.path] = result;
        if (result === 'downloaded') summary.downloaded += 1;
        else if (result === 'unchanged') summary.unchanged += 1;
        else summary.conflict += 1;
      } catch (error) {
        summary.failed += 1;
        summary.errors.push({ path: item.path, message: error instanceof Error ? error.message : String(error) });
      }
      summary.completed += 1;
      report();
    }
    summary.currentPath = '';
    report();
    return summary;
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}
