import type { ResumeState } from './resume.ts';
import type { SyncMode } from './sync-modes.ts';

export type ProviderId = 'baidu' | 'quark';

export interface BaiduSettings {
  appKey: string;
  secretKey: string;
  remoteBasePath: string;
}

export interface QuarkSettings {
  remoteDirName: string;
}

export interface DualCloudSettings {
  provider: ProviderId;
  deviceId: string;
  deviceName: string;
  baidu: BaiduSettings;
  quark: QuarkSettings;
  /** Sync triggers */
  syncOnStartup: boolean;
  autoSyncIntervalMinutes: number;
  syncOnModifyDebounceSeconds: number;
  /** Safety */
  maxFileBytes: number;
  confirmBeforeFirstSync: boolean;
  syncMode: SyncMode;
  excludePatterns: string[];
  /** Persisted DAG sync state, isolated per provider */
  states: Record<ProviderId, ProviderSyncState>;
  logs: SyncLogEntry[];
}

export interface MirrorSnapshot {
  /** SHA-256 of the last synced plaintext content. */
  hash: string;
  size: number;
  /** Optional MD5 for providers exposing remote MD5 (e.g. Baidu); absent in older baselines. */
  md5?: string;
}

export interface ProviderSyncState {
  initialSyncConfirmed: boolean;
  lastSyncedAt: number | null;
  /** pathKey -> last synced content hash and size (local baseline for mirror sync). */
  snapshots: Record<string, MirrorSnapshot>;
  pendingConflictNotice: string[];
  /** Persisted resume checkpoint and in-flight multipart upload sessions. */
  resume?: ResumeState;
}

export interface SyncLogEntry {
  at: number;
  provider: ProviderId;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface CloudObject {
  /** Full path inside the provider root, using '/' */
  path: string;
  size: number;
  updatedAt?: number;
  /** Provider-reported MD5 (hex), when available; avoids re-downloading unchanged files. */
  hash?: string;
}

export interface HttpRequest {
  url: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  /** Expected response body; defaults to 'text' */
  responseKind?: 'text' | 'arraybuffer';
  /** Whether to throw on >=400 status; defaults to true */
  throw?: boolean;
  timeoutMs?: number;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  data: Uint8Array;
  text(): string;
  json(): unknown;
}

export interface HttpRequester {
  request(request: HttpRequest): Promise<HttpResponse>;
}

export interface AccountInfo {
  accountId?: string;
  displayName?: string;
}

export interface CloudProvider {
  readonly id: ProviderId;
  checkConnection(): Promise<AccountInfo>;
  /** Ensure the configured root folder exists; returns its provider-native identifier. */
  ensureRoot(): Promise<string>;
  /**
   * Recursively list all files (not directories) under the provider root.
   * `tolerant` (default true) retries transient pagination changes for both sync and browsing.
   */
  listAll(options?: { tolerant?: boolean }): Promise<CloudObject[]>;
  /** Read a file by its path relative to the provider root. */
  read(relativePath: string): Promise<Uint8Array>;
  /**
   * Write a file by its path relative to the provider root.
   * By default implementations refuse to overwrite differing content; pass overwrite=true
   * for real-file mirror updates.
   */
  write(relativePath: string, content: Uint8Array, options?: { overwrite?: boolean }): Promise<void>;
  /** Delete a file or directory by its path relative to the provider root. */
  delete(relativePath: string): Promise<void>;
}

export interface SyncSummary {
  provider: ProviderId;
  uploaded: number;
  downloaded: number;
  deleted: number;
  conflicts: string[];
  skipped: Array<{ path: string; reason: string }>;
  errors: string[];
  durationMs: number;
}
