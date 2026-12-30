import {
  Modal,
  Notice,
  Platform,
  Plugin,
  type App,
} from 'obsidian';
import { exchangeBaiduCode } from './baidu/auth.ts';
import { BaiduCloudProvider } from './baidu/client.ts';
import { CloudActionModal } from './cloud-action-modal.ts';
import { exportPairingCode, importPairingCode, type ShareableConfig } from './config-share.ts';
import { md5Hex, sha256Hex } from './hash.ts';
import { isSyncablePath } from './paths.ts';
import { ObsidianHttpRequester } from './obsidian-http.ts';
import { normalizeQuarkCookie, QuarkQrLogin, type QuarkQrPollResult, type QuarkQrSession } from './quark/login.ts';
import { QuarkCloudProvider } from './quark/client.ts';
import { createQrDataUrl } from './qr-image.ts';
import {
  buildLocalFileIndex,
  buildRemoteList,
  downloadSelectedRemoteFiles,
  downloadSingleRemoteFile,
  RemoteListModal,
  type BatchDownloadItem,
  type LocalFileStat,
  type RemoteListEntry,
  type RemoteListLocalFile,
} from './remote-list.ts';
import {
  freshRemoteListCache,
  LOCAL_INDEX_HASH_BUDGET_BYTES,
  makeRemoteListCacheKey,
  type RemoteListCache,
} from './remote-list-cache.ts';
import { openExternalUrl } from './open-external.ts';
import { copyText } from './platform.ts';
import { SyncProgressNotice } from './progress-notice.ts';
import { resolveRibbonAction } from './progress-notice-core.ts';
import { prepareResume, type ResumeState } from './resume.ts';
import { DualCloudSyncSettingTab } from './settings.ts';
import {
  executeSync,
  prepareSync,
  runSync,
  type SyncHooks,
  type VaultIO,
} from './sync-engine.ts';
import { runInteractiveSync, type InteractiveSyncSession } from './sync-modals.ts';
import type { StoredSyncOperation } from './sync-engine.ts';
import type { UploadSession, UploadSessionHooks } from './upload-session.ts';
import { createVaultIO as createVaultIOFromAdapter } from './vault-io.ts';
import { DEFAULT_SYNC_MODE, getSyncModeDefinition, isSyncMode, type SyncMode } from './sync-modes.ts';
import type {
  AccountInfo,
  CloudObject,
  CloudProvider,
  DualCloudSettings,
  ProviderId,
  ProviderSyncState,
  SyncLogEntry,
  SyncSummary,
} from './types.ts';

const SECRET_KEYS = {
  baiduSecret: 'dual-cloud-sync-baidu-secret',
  baiduTokens: 'dual-cloud-sync-baidu-tokens',
  quarkCookie: 'dual-cloud-sync-quark-cookie',
} as const;

function normalizeResumeState(saved: unknown): ResumeState | undefined {
  if (!saved || typeof saved !== 'object') return undefined;
  const raw = saved as Partial<ResumeState>;
  const uploads: ResumeState['uploads'] = {};
  for (const [key, session] of Object.entries(raw.uploads ?? {})) {
    if (session && typeof session === 'object'
      && (session.provider === 'baidu' || session.provider === 'quark')
      && typeof session.path === 'string'
      && typeof session.fingerprint === 'string'
      && typeof session.size === 'number') {
      uploads[key] = session as UploadSession;
    }
  }
  const cp = raw.checkpoint;
  const operations = cp && typeof cp === 'object' && Array.isArray(cp.operations)
    ? cp.operations.filter((op): op is StoredSyncOperation =>
      !!op && typeof op === 'object'
      && typeof (op as StoredSyncOperation).kind === 'string'
      && typeof (op as StoredSyncOperation).path === 'string'
      && typeof (op as StoredSyncOperation).action === 'string')
    : [];
  const knownPaths = cp && typeof cp === 'object' && Array.isArray(cp.knownPaths)
    ? cp.knownPaths.filter((path): path is string => typeof path === 'string')
    : undefined;
  const checkpoint = cp && typeof cp === 'object' && typeof cp.fingerprint === 'string'
    && Array.isArray(cp.pendingPaths) && operations.length > 0
    ? {
      fingerprint: cp.fingerprint,
      pendingPaths: cp.pendingPaths,
      ...(knownPaths ? { knownPaths } : {}),
      operations,
      completed: Number(cp.completed) || 0,
      total: Number(cp.total) || operations.length,
      startedAt: Number(cp.startedAt) || Date.now(),
      updatedAt: Number(cp.updatedAt) || Date.now(),
    }
    : undefined;
  const verifiedAt = typeof raw.verifiedAt === 'number' && Number.isFinite(raw.verifiedAt)
    ? raw.verifiedAt : undefined;
  return checkpoint || verifiedAt !== undefined || Object.keys(uploads).length > 0
    ? { uploads, ...(verifiedAt !== undefined ? { verifiedAt } : {}), checkpoint }
    : undefined;
}

function normalizeProviderState(saved: unknown): ProviderSyncState {
  const raw = (saved ?? {}) as Partial<ProviderSyncState> & { eventCache?: unknown };
  const snapshots: ProviderSyncState['snapshots'] = {};
  for (const [key, value] of Object.entries(raw.snapshots ?? {})) {
    const entry = value as { hash?: unknown; size?: unknown } | null;
    if (entry && typeof entry.hash === 'string' && /^[a-f\d]{64}$/i.test(entry.hash)) {
      snapshots[key] = { hash: entry.hash.toLowerCase(), size: Number(entry.size) || 0 };
    }
  }
  const resume = normalizeResumeState(raw.resume);
  return {
    initialSyncConfirmed: Boolean(raw.initialSyncConfirmed),
    lastSyncedAt: typeof raw.lastSyncedAt === 'number' ? raw.lastSyncedAt : null,
    snapshots,
    pendingConflictNotice: Array.isArray(raw.pendingConflictNotice)
      ? raw.pendingConflictNotice.filter((item): item is string => typeof item === 'string')
      : [],
    ...(resume ? { resume } : {}),
  };
}

function emptyProviderState(): ProviderSyncState {
  return {
    initialSyncConfirmed: false,
    lastSyncedAt: null,
    snapshots: {},
    pendingConflictNotice: [],
  };
}

export const DEFAULT_SETTINGS: DualCloudSettings = {
  provider: 'baidu',
  deviceId: '',
  deviceName: 'Obsidian',
  baidu: { appKey: '', secretKey: '', remoteBasePath: '/apps/obsidian-dual-sync' },
  quark: { remoteDirName: 'Obsidian Dual Sync' },
  syncOnStartup: false,
  autoSyncIntervalMinutes: 0,
  syncOnModifyDebounceSeconds: 0,
  maxFileBytes: 50 * 1024 * 1024,
  confirmBeforeFirstSync: true,
  syncMode: DEFAULT_SYNC_MODE,
  excludePatterns: [],
  states: { baidu: emptyProviderState(), quark: emptyProviderState() },
  logs: [],
};

interface StoredBaiduTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export class CredentialsStore {
  constructor(private readonly plugin: Plugin) {}

  private safeGet(key: string): string | undefined {
    try {
      return this.plugin.app.secretStorage?.getSecret(key) ?? undefined;
    } catch {
      return undefined;
    }
  }

  private safeSet(key: string, value: string): void {
    if (!this.plugin.app.secretStorage) {
      throw new Error('当前 Obsidian 版本不支持 SecretStorage，请升级到 1.11.4 或更高版本');
    }
    this.plugin.app.secretStorage.setSecret(key, value);
  }

  private safeDelete(key: string): void {
    try {
      this.plugin.app.secretStorage?.setSecret(key, '');
    } catch {
      // Ignore cleanup failures on unsupported platforms.
    }
  }

  getBaiduSecret(): string {
    return this.safeGet(SECRET_KEYS.baiduSecret) ?? '';
  }

  async setBaiduSecret(value: string): Promise<void> {
    this.safeSet(SECRET_KEYS.baiduSecret, value);
  }

  getBaiduTokens(): StoredBaiduTokens | undefined {
    const raw = this.safeGet(SECRET_KEYS.baiduTokens);
    if (!raw) return undefined;
    try {
      const parsed = JSON.parse(raw) as Partial<StoredBaiduTokens>;
      if (typeof parsed.accessToken === 'string' && typeof parsed.refreshToken === 'string'
        && typeof parsed.expiresAt === 'number') {
        return parsed as StoredBaiduTokens;
      }
    } catch {
      // Ignore corrupted secret payload.
    }
    return undefined;
  }

  async setBaiduTokens(tokens: StoredBaiduTokens): Promise<void> {
    this.safeSet(SECRET_KEYS.baiduTokens, JSON.stringify(tokens));
  }

  getQuarkCookie(): string {
    return this.safeGet(SECRET_KEYS.quarkCookie) ?? '';
  }

  async setQuarkCookie(cookie: string): Promise<void> {
    this.safeSet(SECRET_KEYS.quarkCookie, cookie);
  }

  clearQuarkCookie(): void {
    this.safeDelete(SECRET_KEYS.quarkCookie);
  }
}

export default class DualCloudSyncPlugin extends Plugin {
  settings!: DualCloudSettings;
  credentials!: CredentialsStore;
  private readonly http = new ObsidianHttpRequester();
  private intervalTimer: number | null = null;
  private debounceTimer: number | null = null;
  private syncChain: Promise<void> = Promise.resolve();
  private applyingRemote = false;
  private qrSession: QuarkQrSession | null = null;
  private qrLogin: QuarkQrLogin | null = null;
  private activeSyncSession: InteractiveSyncSession | null = null;
  private ribbonIcon: HTMLElement | null = null;
  private syncStatusBar: HTMLElement | null = null;
  private remoteListCache: RemoteListCache<RemoteListEntry[]> | null = null;
  private loadingRemoteList = false;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.credentials = new CredentialsStore(this);
    this.migrateLegacySecrets();
    if (!this.settings.deviceId) {
      this.settings.deviceId = crypto.randomUUID();
      await this.saveSettings();
    }

    const triggerManualSync = () => { void this.syncNow(true); };
    const openCloudRibbon = () => this.openCloudRibbon();

    this.ribbonIcon = this.addRibbonIcon('cloud', 'Dual Cloud Sync：选择同步或查看远端清单', openCloudRibbon);

    // Nutstore-style bottom-right status bar progress; click to open the sync window.
    this.syncStatusBar = this.addStatusBarItem();
    this.syncStatusBar.addClass('dcs-status-sync');
    this.syncStatusBar.setText('☁ 双云同步');
    this.syncStatusBar.setAttribute('title', '点击查看同步进度');
    this.syncStatusBar.addEventListener('click', openCloudRibbon);

    this.addCommand({
      id: 'cloud-actions',
      name: '选择同步或查看远端清单',
      callback: openCloudRibbon,
    });
    this.addCommand({
      id: 'sync-now',
      name: '立即执行同步',
      callback: triggerManualSync,
    });
    this.addCommand({
      id: 'view-logs',
      name: '查看同步日志',
      callback: () => this.showLogModal(),
    });
    this.addCommand({
      id: 'view-remote-list',
      name: '查看云端文件清单（按需下载）',
      callback: () => { void this.showRemoteListModal(); },
    });
    this.addCommand({
      id: 'test-connection',
      name: '测试云盘连接',
      callback: () => {
        void this.testConnection()
          .then((info) => new Notice(`连接成功：${info.displayName ?? info.accountId ?? '云盘账号'}`))
          .catch((error: unknown) => new Notice(`连接失败：${error instanceof Error ? error.message : String(error)}`));
      },
    });

    this.registerVaultEvents();
    this.addSettingTab(new DualCloudSyncSettingTab(this.app, this));
    this.rescheduleAutoSync();

    if (this.settings.syncOnStartup) {
      window.setTimeout(() => { void this.syncNow(false); }, 3000);
    }
  }

  onunload(): void {
    this.clearTimers();
    this.syncStatusBar?.remove();
    this.syncStatusBar = null;
  }

  private clearTimers(): void {
    if (this.intervalTimer !== null) window.clearInterval(this.intervalTimer);
    if (this.debounceTimer !== null) window.clearTimeout(this.debounceTimer);
    this.intervalTimer = null;
    this.debounceTimer = null;
  }

  private async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) as Partial<DualCloudSettings> | null;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...(saved ?? {}),
      baidu: { ...DEFAULT_SETTINGS.baidu, ...(saved?.baidu ?? {}) },
      quark: { ...DEFAULT_SETTINGS.quark, ...(saved?.quark ?? {}) },
      states: {
        baidu: normalizeProviderState(saved?.states?.baidu),
        quark: normalizeProviderState(saved?.states?.quark),
      },
      logs: Array.isArray(saved?.logs) ? saved.logs.slice(-100) : [],
      syncMode: isSyncMode(saved?.syncMode) ? saved.syncMode : DEFAULT_SYNC_MODE,
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  /**
   * Per-file baseline checkpoints are persisted with a 1s throttle so a large
   * pass does not rewrite data.json for every single file. `flush()` guarantees
   * the last completed file is saved when sync ends, fails, or is cancelled.
   */
  private createCheckpointWriter(): { onCheckpoint: () => Promise<void>; flush: () => Promise<void> } {
    let lastWrite = 0;
    let pending = false;
    let writing: Promise<void> = Promise.resolve();
    const flush = async (): Promise<void> => {
      if (!pending) return writing;
      pending = false;
      lastWrite = Date.now();
      writing = writing.catch(() => undefined).then(() => this.saveSettings());
      return writing;
    };
    return {
      onCheckpoint: async () => {
        pending = true;
        if (Date.now() - lastWrite >= 1000) await flush();
      },
      flush,
    };
  }

  private createUploadSessionHooks(
    providerId: ProviderId,
    checkpoint: { onCheckpoint: () => Promise<void> },
  ): UploadSessionHooks {
    const state = this.settings.states[providerId];
    return {
      getUploadSession: (path) => state.resume?.uploads[path],
      onUploadSessionChange: async (path, session) => {
        if (!state.resume) state.resume = { uploads: {} };
        if (session) state.resume.uploads[path] = session;
        else delete state.resume.uploads[path];
        await checkpoint.onCheckpoint();
      },
    };
  }

  /** Move any plaintext credentials from older versions into SecretStorage. */
  private migrateLegacySecrets(): void {
    const legacy = this.settings as DualCloudSettings & {
      secretKey?: string;
      accessToken?: string;
      refreshToken?: string;
      tokenExpiresAt?: number;
      cookie?: string;
    };
    try {
      if (legacy.secretKey && !this.credentials.getBaiduSecret()) {
        this.credentials.setBaiduSecret(legacy.secretKey);
      }
      if (legacy.accessToken && legacy.refreshToken && !this.credentials.getBaiduTokens()) {
        this.credentials.setBaiduTokens({
          accessToken: legacy.accessToken,
          refreshToken: legacy.refreshToken,
          expiresAt: legacy.tokenExpiresAt ?? Date.now(),
        });
      }
      if (legacy.cookie && !this.credentials.getQuarkCookie()) {
        const normalized = normalizeQuarkCookie(legacy.cookie);
        if (normalized) this.credentials.setQuarkCookie(normalized);
      }
    } catch {
      // Migration is best-effort; settings UI will surface SecretStorage errors.
    }
    delete legacy.secretKey;
    delete legacy.accessToken;
    delete legacy.refreshToken;
    delete legacy.tokenExpiresAt;
    delete legacy.cookie;
  }

  private registerVaultEvents(): void {
    const onLocalChange = () => {
      if (this.applyingRemote || this.settings.syncOnModifyDebounceSeconds <= 0) return;
      if (this.debounceTimer !== null) window.clearTimeout(this.debounceTimer);
      this.debounceTimer = window.setTimeout(() => {
        this.debounceTimer = null;
        void this.syncNow(false);
      }, this.settings.syncOnModifyDebounceSeconds * 1000);
    };
    this.registerEvent(this.app.vault.on('modify', onLocalChange));
    this.registerEvent(this.app.vault.on('create', onLocalChange));
    this.registerEvent(this.app.vault.on('delete', onLocalChange));
    this.registerEvent(this.app.vault.on('rename', onLocalChange));
  }

  rescheduleAutoSync(): void {
    if (this.intervalTimer !== null) window.clearInterval(this.intervalTimer);
    this.intervalTimer = null;
    const minutes = this.settings.autoSyncIntervalMinutes;
    if (minutes > 0) {
      this.intervalTimer = window.setInterval(() => {
        void this.syncNow(false);
      }, minutes * 60 * 1000);
    }
  }

  private createProvider(
    providerId: ProviderId = this.settings.provider,
    onListProgress?: (files: number, directories: number) => void,
    sessionHooks?: UploadSessionHooks,
  ): CloudProvider {
    if (providerId === 'baidu') {
      const tokens = this.credentials.getBaiduTokens();
      if (!tokens) throw new Error('请先完成百度网盘授权');
      return new BaiduCloudProvider(this.http, {
        appKey: this.settings.baidu.appKey,
        secretKey: this.credentials.getBaiduSecret(),
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        tokenExpiresAt: tokens.expiresAt,
        remoteBasePath: this.settings.baidu.remoteBasePath,
        onTokenRefreshed: async (refreshed) => {
          await this.credentials.setBaiduTokens(refreshed);
        },
        onListProgress,
        ...sessionHooks,
        credentialFingerprint: md5Hex(new TextEncoder().encode(
          `baidu:${this.settings.baidu.appKey}:${this.settings.baidu.remoteBasePath}`,
        )).slice(0, 16),
      });
    }
    const cookie = this.credentials.getQuarkCookie();
    if (!cookie) throw new Error('请先扫码登录或粘贴夸克网盘 Cookie');
    return new QuarkCloudProvider(this.http, {
      cookie,
      remoteDirName: this.settings.quark.remoteDirName,
      onCookieRefreshed: async (refreshed) => {
        await this.credentials.setQuarkCookie(refreshed);
      },
      onListProgress,
      ...sessionHooks,
      credentialFingerprint: md5Hex(new TextEncoder().encode(`quark:${cookie}`)).slice(0, 16),
    });
  }

  async testConnection(): Promise<AccountInfo> {
    return this.createProvider().checkConnection();
  }

  /** Remove legacy objects/ and events/ folders left by the content-addressed layout. */
  async cleanupLegacyCloudLayout(): Promise<void> {
    const provider = this.createProvider(this.settings.provider);
    await provider.ensureRoot();
    await provider.delete('objects');
    await provider.delete('events');
    this.appendLog(this.settings.provider, 'info', '已清理云端旧版 objects/ 与 events/ 目录');
    await this.saveSettings();
  }

  async connectBaidu(code: string): Promise<void> {
    if (!this.settings.baidu.appKey.trim() || !this.credentials.getBaiduSecret()) {
      throw new Error('请先填写 AppKey 与 AppSecret');
    }
    const tokens = await exchangeBaiduCode(code, this.settings.baidu.appKey, this.credentials.getBaiduSecret(), this.http);
    await this.credentials.setBaiduTokens({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
    });
    await this.createProvider('baidu').checkConnection();
  }

  async startQuarkQrLogin(onSuccess?: () => void): Promise<QuarkQrSession> {
    this.qrLogin = new QuarkQrLogin(this.http);
    this.qrSession = await this.qrLogin.createSession();
    new QuarkQrLoginModal(this.app, this, this.qrSession, onSuccess).open();
    return this.qrSession;
  }

  async pollQuarkQrStatus(session: QuarkQrSession): Promise<QuarkQrPollResult> {
    if (!this.qrLogin) throw new Error('请先生成夸克登录二维码');
    return this.qrLogin.poll(session);
  }

  async approveQuarkQrTicket(serviceTicket: string): Promise<void> {
    if (!this.qrLogin) throw new Error('请先生成夸克登录二维码');
    const cookie = await this.qrLogin.exchangeTicket(serviceTicket);
    await this.credentials.setQuarkCookie(cookie);
    new Notice('夸克扫码登录成功');
  }

  async pollQuarkQrOnce(session: QuarkQrSession): Promise<void> {
    const result = await this.pollQuarkQrStatus(session);
    if (result.state === 'approved') {
      await this.approveQuarkQrTicket(result.serviceTicket);
    } else if (result.state === 'expired') {
      new Notice('夸克二维码已过期，请重新生成');
    } else if (result.state === 'cancelled') {
      new Notice('夸克扫码已取消');
    }
  }

  async confirmQuarkQrLogin(): Promise<string | undefined> {
    if (!this.qrLogin || !this.qrSession) throw new Error('请先生成夸克登录二维码');
    const result = await this.qrLogin.poll(this.qrSession);
    if (result.state !== 'approved') {
      new Notice(result.state === 'pending' ? '尚未在夸克 App 中确认扫码' : '二维码已失效，请重新生成');
      return undefined;
    }
    const sessionCookie = await this.qrLogin.exchangeTicket(result.serviceTicket);
    await this.credentials.setQuarkCookie(sessionCookie);
    return sessionCookie;
  }

  async connectQuarkCookie(raw: string): Promise<void> {
    const normalized = normalizeQuarkCookie(raw);
    if (!normalized) throw new Error('Cookie 中未找到有效的夸克会话字段（__pus / __puus）');
    const provider = new QuarkCloudProvider(this.http, {
      cookie: normalized,
      remoteDirName: this.settings.quark.remoteDirName,
    });
    await provider.checkConnection();
    await this.credentials.setQuarkCookie(normalized);
  }

  /** Build a portable config snapshot. Device ID and DAG sync state stay local. */
  async buildShareableConfig(): Promise<ShareableConfig> {
    const tokens = this.credentials.getBaiduTokens();
    return {
      version: 1,
      provider: this.settings.provider,
      baidu: {
        appKey: this.settings.baidu.appKey,
        secretKey: this.credentials.getBaiduSecret(),
        remoteBasePath: this.settings.baidu.remoteBasePath,
        accessToken: tokens?.accessToken ?? '',
        refreshToken: tokens?.refreshToken ?? '',
        tokenExpiresAt: tokens?.expiresAt ?? 0,
      },
      quark: {
        cookie: this.credentials.getQuarkCookie(),
        remoteDirName: this.settings.quark.remoteDirName,
      },
      sync: {
        syncOnStartup: this.settings.syncOnStartup,
        autoSyncIntervalMinutes: this.settings.autoSyncIntervalMinutes,
        syncOnModifyDebounceSeconds: this.settings.syncOnModifyDebounceSeconds,
        maxFileBytes: this.settings.maxFileBytes,
        confirmBeforeFirstSync: this.settings.confirmBeforeFirstSync,
        excludePatterns: [...this.settings.excludePatterns],
      },
      exportedAt: Date.now(),
    };
  }

  async exportConfigPairingCode(password: string): Promise<string> {
    return exportPairingCode(await this.buildShareableConfig(), password);
  }

  /** Apply shared credentials and sync preferences without touching local state or device identity. */
  async importConfigPairingCode(code: string, password: string): Promise<ShareableConfig> {
    const config = await importPairingCode(code, password);
    this.settings.provider = config.provider;
    this.settings.baidu.appKey = config.baidu.appKey;
    this.settings.baidu.remoteBasePath = config.baidu.remoteBasePath;
    this.settings.quark.remoteDirName = config.quark.remoteDirName;
    this.settings.syncOnStartup = config.sync.syncOnStartup;
    this.settings.autoSyncIntervalMinutes = config.sync.autoSyncIntervalMinutes;
    this.settings.syncOnModifyDebounceSeconds = config.sync.syncOnModifyDebounceSeconds;
    this.settings.maxFileBytes = config.sync.maxFileBytes;
    this.settings.confirmBeforeFirstSync = config.sync.confirmBeforeFirstSync;
    this.settings.excludePatterns = [...config.sync.excludePatterns];
    if (config.baidu.secretKey) await this.credentials.setBaiduSecret(config.baidu.secretKey);
    if (config.baidu.accessToken && config.baidu.refreshToken) {
      await this.credentials.setBaiduTokens({
        accessToken: config.baidu.accessToken,
        refreshToken: config.baidu.refreshToken,
        expiresAt: config.baidu.tokenExpiresAt,
      });
    }
    if (config.quark.cookie) await this.credentials.setQuarkCookie(config.quark.cookie);
    await this.saveSettings();
    this.rescheduleAutoSync();
    return config;
  }

  async syncNow(manual: boolean): Promise<void> {
    if (manual && this.activeSyncSession?.isActive()) {
      this.activeSyncSession.reveal();
      return;
    }
    const providerId = this.settings.provider;
    const state = this.settings.states[providerId];
    if (!manual && this.settings.confirmBeforeFirstSync && !state.initialSyncConfirmed) {
      this.appendLog(providerId, 'info', '首次同步需手动执行；自动同步已跳过，请先在测试库手动确认首次同步');
      await this.saveSettings();
      return;
    }
    if (manual) {
      await this.runManualSync(providerId);
      return;
    }
    const task = this.syncChain.then(() => this.performSilentSync(providerId));
    this.syncChain = task.then(() => undefined, () => undefined);
    await task;
  }

  private engineBase(providerId: ProviderId, mode: SyncMode, provider?: CloudProvider) {
    return {
      provider: provider ?? this.createProvider(providerId),
      state: this.settings.states[providerId],
      io: this.createVaultIO(),
      deviceId: this.settings.deviceId,
      excludePatterns: this.settings.excludePatterns,
      maxFileBytes: this.settings.maxFileBytes,
      mode,
      now: Date.now(),
    };
  }

  private reportSyncResult(
    providerId: ProviderId,
    summary: SyncSummary,
    mode: SyncMode,
    manual: boolean,
  ): void {
    this.invalidateRemoteListCache();
    const message = `同步完成（${getSyncModeDefinition(mode).label}）：上传 ${summary.uploaded}`
      + `，下载 ${summary.downloaded}，删除 ${summary.deleted}`
      + `，冲突副本 ${summary.conflicts.length}`
      + `，跳过 ${summary.skipped.length}，错误 ${summary.errors.length}（${summary.durationMs} ms）`;
    this.appendLog(providerId, summary.errors.length > 0 ? 'error' : 'info', message);
    for (const error of summary.errors) this.appendLog(providerId, 'error', error);
    if (manual) new Notice(summary.errors.length > 0 ? `同步存在错误：${summary.errors[0]}` : message);
  }

  /** Manual sync uses the four-step confirmation flow; automatic sync stays silent. */
  private async runManualSync(providerId: ProviderId): Promise<void> {
    const remoteDirLabel = providerId === 'baidu'
      ? `${this.settings.baidu.remoteBasePath || '/'}`
      : `${this.settings.quark.remoteDirName || 'Obsidian Dual Sync'}/`;

    if (!this.syncStatusBar) return;
    const progressNotice = new SyncProgressNotice(this.syncStatusBar);
    progressNotice.show('等待确认同步…');
    const checkpoint = this.createCheckpointWriter();
    const sessionHooks = this.createUploadSessionHooks(providerId, checkpoint);
    try {
      await runInteractiveSync({
        app: this.app,
        remoteDirLabel,
        defaultMode: this.settings.syncMode,
        onBack: () => this.openCloudActionModal(),
        prepare: (hooks, mode) => {
          const tracked: SyncHooks = {
            shouldCancel: hooks.shouldCancel,
            onPlan: hooks.onPlan,
            onScan: (progress) => {
              hooks.onScan?.(progress);
              progressNotice.updateScan(progress);
            },
            onApply: (progress) => {
              hooks.onApply?.(progress);
              progressNotice.updateApply(progress);
            },
            onCheckpoint: checkpoint.onCheckpoint,
          };
          const task = this.syncChain.then(async () => {
            const provider = this.createProvider(providerId, undefined, sessionHooks);
            await provider.ensureRoot();
            const base = this.engineBase(providerId, mode, provider);
            const resumed = await prepareResume({
              ...base,
              onScan: tracked.onScan,
              onPlan: tracked.onPlan,
              onCheckpoint: tracked.onCheckpoint,
            });
            if (resumed) {
              this.appendLog(providerId, 'info', `已从上次中断处继续同步（剩余 ${resumed.tasks.length} 项）`);
              return resumed;
            }
            return prepareSync({ ...base, ...tracked });
          });
          this.syncChain = task.then(() => undefined, () => undefined);
          return task;
        },
        execute: async (prepared, hooks) => {
          const tracked: SyncHooks = {
            shouldCancel: hooks.shouldCancel,
            onScan: (progress) => {
              hooks.onScan?.(progress);
              progressNotice.updateScan(progress);
            },
            onApply: (progress) => {
              hooks.onApply?.(progress);
              progressNotice.updateApply(progress);
            },
            onCheckpoint: checkpoint.onCheckpoint,
          };
          this.applyingRemote = true;
          try {
            return await executeSync(prepared, tracked);
          } finally {
            this.applyingRemote = false;
            await checkpoint.flush();
          }
        },
        onFinish: async (summary, mode, thisTimeOnly) => {
          if (!thisTimeOnly && this.settings.syncMode !== mode) {
            this.settings.syncMode = mode;
          }
          this.reportSyncResult(providerId, summary, mode, true);
          if (mode === 'upload-list-only') {
            this.appendLog(providerId, 'info', '已生成云端文件清单，可在「查看云端文件清单（按需下载）」中点选下载正文');
          }
          await this.saveSettings();
          if (mode === 'upload-list-only') void this.showRemoteListModal();
        },
        onError: async (error) => {
          const text = error instanceof Error ? error.message : String(error);
          this.appendLog(providerId, 'error', `同步失败：${text}`);
          new Notice(`同步失败：${text}；已完成文件的进度已保存，下次同步将从此继续`);
          await checkpoint.flush();
          await this.saveSettings();
        },
        onCancelled: async () => {
          this.appendLog(providerId, 'warn', '同步已由用户停止，已完成文件的进度已保存，下次同步将从此继续');
          new Notice('已停止同步，已完成文件的进度已保存，下次同步将从此继续');
          await checkpoint.flush();
          await this.saveSettings();
        },
      }, (session) => {
        this.activeSyncSession = session;
        this.updateRibbonTooltip(true);
      });
    } finally {
      await checkpoint.flush();
      progressNotice.hide();
      this.activeSyncSession = null;
      this.updateRibbonTooltip(false);
    }
  }

  private async performSilentSync(providerId: ProviderId): Promise<void> {
    try {
      const checkpoint = this.createCheckpointWriter();
      const provider = this.createProvider(providerId, undefined, this.createUploadSessionHooks(providerId, checkpoint));
      await provider.ensureRoot();
      this.applyingRemote = true;
      let summary: SyncSummary;
      try {
        const base = {
          ...this.engineBase(providerId, this.settings.syncMode, provider),
          onCheckpoint: checkpoint.onCheckpoint,
        };
        const resumed = await prepareResume(base);
        if (resumed) {
          this.appendLog(providerId, 'info', `已从上次中断处继续自动同步（剩余 ${resumed.tasks.length} 项）`);
          summary = await executeSync(resumed, { onCheckpoint: checkpoint.onCheckpoint });
        } else {
          summary = await runSync(base);
        }
      } finally {
        this.applyingRemote = false;
        await checkpoint.flush();
      }
      this.reportSyncResult(providerId, summary, this.settings.syncMode, false);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      this.appendLog(providerId, 'error', `同步失败：${text}`);
    }
    await this.saveSettings();
  }

  private appendLog(provider: ProviderId, level: SyncLogEntry['level'], message: string): void {
    this.settings.logs.push({ at: Date.now(), provider, level, message });
    if (this.settings.logs.length > 100) this.settings.logs = this.settings.logs.slice(-100);
  }

  showLogModal(): void {
    new SyncLogModal(this.app, [...this.settings.logs].reverse()).open();
  }

  /**
   * Ribbon click entry: during an active sync, reopen the ongoing progress modal;
   * once sync finishes, show the chooser (sync vs. remote file list).
   */
  openCloudRibbon(): void {
    const session = this.activeSyncSession;
    if (resolveRibbonAction(session?.isActive() ?? false) === 'reveal-sync' && session?.reveal()) {
      return;
    }
    this.openCloudActionModal();
  }

  private updateRibbonTooltip(syncActive: boolean): void {
    this.ribbonIcon?.setAttribute(
      'aria-label',
      syncActive
        ? 'Dual Cloud Sync：查看正在同步的进度'
        : 'Dual Cloud Sync：选择同步或查看远端清单',
    );
  }

  /** Ribbon click entry: pick sync or remote file list instead of starting sync directly. */
  openCloudActionModal(): void {
    new CloudActionModal({
      app: this.app,
      provider: this.settings.provider,
      modeLabel: getSyncModeDefinition(this.settings.syncMode).label,
      syncActive: this.activeSyncSession?.isActive() ?? false,
      lastSyncedLabel: () => {
        const state = this.settings.states[this.settings.provider];
        return state.lastSyncedAt
          ? new Date(state.lastSyncedAt).toLocaleString() : '尚未同步';
      },
      onSelectProvider: async (provider) => {
        if (provider === this.settings.provider) return;
        const previous = this.settings.provider;
        this.settings.provider = provider;
        try {
          await this.saveSettings();
          new Notice(`已切换同步后端：${provider === 'baidu' ? '百度网盘' : '夸克网盘'}；两套云端状态与同步基线彼此隔离`);
        } catch (error) {
          this.settings.provider = previous;
          const text = error instanceof Error ? error.message : String(error);
          new Notice(`切换同步后端失败：${text}`);
          this.openCloudActionModal();
        }
      },
      onOpenSettings: () => this.openPluginSettings(),
      onSelect: (action) => {
        if (action === 'sync') void this.syncNow(true);
        else void this.showRemoteListModal();
      },
    }).open();
  }

  /** Open this plugin's own settings tab directly from the cloud action chooser. */
  openPluginSettings(): void {
    const setting = (this.app as unknown as {
      setting?: { open(): void; openTabById(id: string): void };
    }).setting;
    if (!setting) {
      new Notice('无法直接打开插件设置，请在「设置 → 第三方插件」中手动打开 Dual Cloud Sync');
      return;
    }
    setting.open();
    setting.openTabById(this.manifest.id);
  }

  /** Invalidate the cached browse-only listing when sync or download changes remote/local state. */
  private invalidateRemoteListCache(): void {
    this.remoteListCache = null;
  }

  private remoteListCacheKey(providerId: ProviderId): string {
    const root = providerId === 'baidu'
      ? this.settings.baidu.remoteBasePath
      : this.settings.quark.remoteDirName;
    const credential = providerId === 'baidu'
      ? (this.credentials.getBaiduTokens()?.accessToken ?? '')
      : this.credentials.getQuarkCookie();
    return makeRemoteListCacheKey(providerId, root, credential);
  }

  /**
   * Build a lightweight local index for the cloud listing. Only candidate files whose contents
   * could differ from the cloud copy are read and hashed, bounded by a fixed byte budget.
   */
  private async collectLocalFileIndex(
    remote: readonly CloudObject[],
    baseline: Record<string, ProviderSyncState['snapshots'][string]>,
    lastSyncedAt: number | null,
  ): Promise<RemoteListLocalFile[]> {
    const io = this.createVaultIO();
    const entries = await io.listFiles();
    const stats: LocalFileStat[] = [];
    for (const file of entries) {
      if (!isSyncablePath(file.path, file.size, io.configDir, this.settings.excludePatterns, this.settings.maxFileBytes)) continue;
      stats.push({ path: file.path, size: file.size, mtime: file.mtime });
    }
    return buildLocalFileIndex(stats, remote, baseline, lastSyncedAt, {
      maxHashBytes: LOCAL_INDEX_HASH_BUDGET_BYTES,
      read: (path) => io.read(path),
    });
  }

  /** Show cloud file names only; download individual file contents on demand. */
  async showRemoteListModal(): Promise<void> {
    const providerId = this.settings.provider;
    const state = this.settings.states[providerId];
    const cacheKey = this.remoteListCacheKey(providerId);
    const cached = freshRemoteListCache(this.remoteListCache, cacheKey);
    let progressSink: ((files: number, directories: number) => void) | undefined;
    let provider: CloudProvider;
    try {
      provider = this.createProvider(providerId, (files, directories) => {
        progressSink?.(files, directories);
      });
    } catch (error) {
      new Notice(`读取云端清单失败：${error instanceof Error ? error.message : String(error)}`);
      return;
    }

    let modal: RemoteListModal | undefined;
    const load = async (): Promise<void> => {
      const view = modal;
      if (!view || this.loadingRemoteList) return;
      this.loadingRemoteList = true;
      progressSink = (files, directories) => {
        view.setLoadingText(`正在读取云端文件清单… 已扫描 ${files} 个文件 / ${directories} 个目录`);
      };
      view.setLoading(true, '正在读取云端文件清单…');
      try {
        await provider.ensureRoot();
        view.setLoadingText('正在读取云端文件清单… 正在扫描云端目录');
        const remote = await provider.listAll({ tolerant: true });
        view.setLoadingText(`正在比对本地文件… 云端 ${remote.length} 个文件`);
        const local = await this.collectLocalFileIndex(remote, state.snapshots, state.lastSyncedAt);
        const entries = buildRemoteList(
          remote, local, state.snapshots, this.app.vault.configDir, this.settings.excludePatterns,
        );
        const at = Date.now();
        this.remoteListCache = { key: cacheKey, at, value: entries };
        view.setEntries(entries, `清单缓存 ${new Date(at).toLocaleTimeString()}，点「↻ 刷新清单」获取最新`);
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        view.setLoadError(text);
        new Notice(`读取云端清单失败：${text}`);
      } finally {
        this.loadingRemoteList = false;
        progressSink = undefined;
      }
    };

    modal = new RemoteListModal({
      app: this.app,
      entries: cached?.value ?? [],
      loading: !cached,
      cacheLabel: cached ? `清单缓存 ${new Date(cached.at).toLocaleTimeString()}，点「↻ 刷新清单」获取最新` : undefined,
      onRefresh: () => { void load(); },
      onDownload: async (path) => {
        this.applyingRemote = true;
        try {
          const io = this.createVaultIO();
          let currentHash: string | null = null;
          try {
            currentHash = await sha256Hex(await io.read(path));
          } catch {
            currentHash = null;
          }
          const result = await downloadSingleRemoteFile({
            provider,
            io,
            state,
            path,
            configDir: this.app.vault.configDir,
            excludePatterns: this.settings.excludePatterns,
            localHash: currentHash,
          });
          this.invalidateRemoteListCache();
          return result;
        } finally {
          this.applyingRemote = false;
        }
      },
      onDownloadBatch: async (items, hooks) => {
        this.applyingRemote = true;
        try {
          const io = this.createVaultIO();
          const preciseItems: BatchDownloadItem[] = [];
          for (const item of items) {
            if (item.inSync) {
              preciseItems.push(item);
              continue;
            }
            let currentHash: string | null = null;
            try {
              currentHash = await sha256Hex(await io.read(item.path));
            } catch {
              currentHash = null;
            }
            preciseItems.push({ ...item, localHash: currentHash });
          }
          const summary = await downloadSelectedRemoteFiles({
            provider,
            io,
            state,
            items: preciseItems,
            configDir: this.app.vault.configDir,
            excludePatterns: this.settings.excludePatterns,
            shouldCancel: hooks.shouldCancel,
            onProgress: hooks.onProgress,
          });
          this.invalidateRemoteListCache();
          return summary;
        } finally {
          this.applyingRemote = false;
        }
      },
      onChanged: async () => { await this.saveSettings(); },
      onBackToAction: () => this.openCloudActionModal(),
    });
    modal.open();
    if (!cached) await load();
  }

  private createVaultIO(): VaultIO {
    return createVaultIOFromAdapter(
      this.app.vault.adapter,
      this.app.vault.configDir,
      async () => this.app.vault.getFiles().map((file) => ({
        path: file.path,
        size: file.stat.size,
        mtime: file.stat.mtime,
      })),
    );
  }
}

class QuarkQrLoginModal extends Modal {
  private timer: number | null = null;
  private closed = false;
  private busy = false;
  private statusEl!: HTMLDivElement;
  private imageEl!: HTMLImageElement;

  constructor(
    app: App,
    private readonly plugin: DualCloudSyncPlugin,
    private readonly session: QuarkQrSession,
    private readonly onSuccess?: () => void,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl('h3', { text: '夸克网盘扫码登录' });
    contentEl.createEl('p', {
      cls: 'dual-cloud-sync-hint',
      text: '请用夸克 App 扫描下方二维码并在手机端确认；确认后会自动完成登录，无需回到设置页。手机端可长按二维码保存后用夸克 App 从相册识别，或点「在浏览器打开」登录。',
    });

    const wrap = contentEl.createDiv('dcs-qr-wrap');
    this.imageEl = wrap.createEl('img', { cls: 'dcs-qr-image' });
    this.imageEl.alt = '夸克登录二维码';
    try {
      this.imageEl.src = createQrDataUrl(this.session.qrUrl);
    } catch {
      this.imageEl.detach();
    }
    this.statusEl = wrap.createDiv({ cls: 'dcs-qr-status', text: '等待夸克 App 扫码确认…' });
    const urlBox = contentEl.createEl('textarea', { cls: 'dcs-qr-url' });
    urlBox.value = this.session.qrUrl;
    urlBox.readOnly = true;
    urlBox.rows = 2;

    const actions = wrap.createDiv('dcs-qr-actions');
    actions.createEl('button', { text: '复制链接' }).onclick = async () => {
      const copied = await copyText(this.session.qrUrl, urlBox);
      if (copied) new Notice('夸克登录链接已复制');
      else {
        urlBox.select();
        new Notice('无法访问剪贴板，请手动全选下方链接复制');
      }
    };
    actions.createEl('button', { text: '在浏览器打开' }).onclick = async () => {
      const method = await openExternalUrl(this.session.qrUrl, { isMobileApp: Platform.isMobileApp });
      if (method === 'none') new Notice('无法自动打开浏览器，请复制链接手动打开');
    };
    actions.createEl('button', { text: '刷新二维码' }).onclick = () => {
      this.closed = true;
      this.stopTimer();
      this.close();
      void this.plugin.startQuarkQrLogin(this.onSuccess);
    };
    actions.createEl('button', { text: '取消并返回设置' }).onclick = () => this.close();

    void this.pollOnce();
    this.timer = window.setInterval(() => { void this.pollOnce(); }, 2000);
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  private setStatus(text: string, extraClass = ''): void {
    this.statusEl.setText(text);
    this.statusEl.className = `dcs-qr-status${extraClass ? ` ${extraClass}` : ''}`;
  }

  private async pollOnce(): Promise<void> {
    if (this.closed || this.busy) return;
    this.busy = true;
    try {
      const result = await this.plugin.pollQuarkQrStatus(this.session);
      if (result.state === 'approved') {
        this.stopTimer();
        this.setStatus('已在夸克 App 确认，正在兑换会话…', 'is-success');
        await this.plugin.approveQuarkQrTicket(result.serviceTicket);
        this.closed = true;
        this.close();
        this.onSuccess?.();
      } else if (result.state === 'pending') {
        this.setStatus('等待夸克 App 扫码确认…');
      } else if (result.state === 'expired') {
        this.stopTimer();
        this.setStatus('二维码已过期，请点「刷新二维码」', 'is-error');
      } else if (result.state === 'cancelled') {
        this.stopTimer();
        this.setStatus('登录已取消，请点「刷新二维码」重试', 'is-error');
      }
    } catch (error) {
      this.setStatus(
        `状态检查失败：${error instanceof Error ? error.message : String(error)}（稍后自动重试）`,
        'is-error',
      );
    } finally {
      this.busy = false;
    }
  }

  onClose(): void {
    this.closed = true;
    this.stopTimer();
    this.contentEl.empty();
  }
}

class SyncLogModal extends Modal {
  constructor(app: App, private readonly entries: SyncLogEntry[]) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl('h3', { text: 'Dual Cloud Sync 同步日志' });
    const pre = contentEl.createEl('pre', { cls: 'dual-cloud-sync-log' });
      pre.textContent = this.entries.length === 0
        ? '暂无日志记录'
        : this.entries.map((entry) => {
          const time = new Date(entry.at).toLocaleString();
          return `[${time}] [${entry.provider}/${entry.level}] ${entry.message}`;
        }).join('\n');
    contentEl.createDiv('dcs-modal-row').createEl('button', { text: '关闭' }).onclick = () => this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
