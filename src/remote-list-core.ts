import { md5Hex, sha256Hex } from './hash.ts';
import { conflictCopyPath, isSyncablePath, pathKey, validateVaultPath } from './paths.ts';
import type { VaultIO } from './sync-engine.ts';
import type { CloudObject, ProviderSyncState } from './types.ts';

export interface RemoteListEntry {
  path: string;
  size: number;
  updatedAt?: number;
  /** only-cloud: local copy absent; in-sync: content matches; differs: local copy exists but may differ. */
  status: 'only-cloud' | 'in-sync' | 'differs';
  /** SHA-256 of the local file when it exists, used to avoid silent overwrite. */
  localHash?: string;
}

export interface RemoteListLocalFile {
  path: string;
  /** Optional: listing can use a lightweight path/size index and compute hashes only when needed. */
  hash?: string;
  md5?: string;
  size: number;
}

export interface SingleDownloadOptions {
  provider: CloudProviderLike;
  io: VaultIO;
  state: ProviderSyncState;
  path: string;
  configDir: string;
  excludePatterns: readonly string[];
  localHash?: string | null;
  now?: number;
}

export type SingleDownloadResult = 'downloaded' | 'unchanged' | 'conflict';

export interface RemoteFolderEntry {
  /** Folder path relative to provider root, using '/' and no trailing slash. */
  path: string;
  depth: number;
  fileCount: number;
  downloadableCount: number;
  totalSize: number;
}

export interface BatchDownloadItem {
  path: string;
  localHash?: string | null;
  /** Skip transferring a file whose local bytes already match the cloud copy. */
  inSync?: boolean;
}

export interface BatchDownloadProgress {
  completed: number;
  total: number;
  currentPath: string;
  downloaded: number;
  unchanged: number;
  conflict: number;
  failed: number;
}

export interface BatchDownloadSummary extends BatchDownloadProgress {
  cancelled: boolean;
  errors: Array<{ path: string; message: string }>;
  /** Final outcome keyed by cloud path, for refreshing list statuses. */
  results: Record<string, SingleDownloadResult>;
}

export interface BatchDownloadOptions {
  provider: CloudProviderLike;
  io: VaultIO;
  state: ProviderSyncState;
  items: readonly BatchDownloadItem[];
  configDir: string;
  excludePatterns: readonly string[];
  now?: number;
  shouldCancel?: () => boolean;
  onProgress?: (progress: BatchDownloadProgress) => void;
}

interface CloudProviderLike {
  read(relativePath: string): Promise<Uint8Array>;
}

function isConflictCopyName(name: string): boolean {
  return /\s\(conflict-[a-f\d]{8}\)(?:\.[^/]+)?$/i.test(name);
}

function isEligible(path: string, configDir: string, excludePatterns: readonly string[]): boolean {
  try {
    validateVaultPath(path);
  } catch {
    return false;
  }
  const name = path.split('/').pop() ?? '';
  if (isConflictCopyName(name)) return false;
  return isSyncablePath(path, 0, configDir, excludePatterns, Number.MAX_SAFE_INTEGER);
}

/** Build a cloud-only listing (no file contents are downloaded). */
export function buildRemoteList(
  remote: readonly CloudObject[],
  local: readonly RemoteListLocalFile[],
  baseline: Record<string, ProviderSyncState['snapshots'][string]>,
  configDir: string,
  excludePatterns: readonly string[],
): RemoteListEntry[] {
  const localByKey = new Map<string, RemoteListLocalFile>();
  for (const file of local) {
    if (isEligible(file.path, configDir, excludePatterns)) localByKey.set(pathKey(file.path), file);
  }
  const entries: RemoteListEntry[] = [];
  for (const object of remote) {
    if (object.path.startsWith('objects/') || object.path.startsWith('events/')) continue;
    if (!isEligible(object.path, configDir, excludePatterns)) continue;
    const key = pathKey(object.path);
    const localFile = localByKey.get(key);
    const base = baseline[key];
    let status: RemoteListEntry['status'];
    if (!localFile) status = 'only-cloud';
    else {
      const md5Matches = !!object.hash && !!localFile.md5
        && object.hash.toLowerCase() === localFile.md5.toLowerCase();
      // A lightweight index has no hashes: fall back to the baseline size/mtime verdict.
      const baselineMatches = !!base && base.size === localFile.size
        && (!localFile.hash || base.hash === localFile.hash);
      status = localFile.size === object.size && (md5Matches || baselineMatches)
        ? 'in-sync' : 'differs';
    }
    const localHash = localFile ? (localFile.hash ?? base?.hash) : undefined;
    entries.push({
      path: object.path,
      size: object.size,
      updatedAt: object.updatedAt,
      status,
      ...(localHash ? { localHash } : {}),
    });
  }
  return entries.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
}

export interface LocalFileStat {
  path: string;
  size: number;
  mtime?: number;
}

export interface LocalIndexOptions {
  /** Stop hashing once the cumulative read budget is reached; remaining files fall back to stat-only. */
  maxHashBytes?: number;
  read: (path: string) => Promise<Uint8Array>;
}

/**
 * Build a lightweight local index for the remote listing. Only files that match a cloud path by size
 * and could actually differ from the baseline are read and hashed; everything else uses stat() only.
 */
export async function buildLocalFileIndex(
  files: readonly LocalFileStat[],
  remote: readonly CloudObject[],
  baseline: Record<string, ProviderSyncState['snapshots'][string]>,
  lastSyncedAt: number | null,
  options: LocalIndexOptions,
): Promise<RemoteListLocalFile[]> {
  const maxHashBytes = options.maxHashBytes ?? 128 * 1024 * 1024;
  const remoteByKey = new Map(remote.map((object) => [pathKey(object.path), object]));
  const result: RemoteListLocalFile[] = [];
  let hashedBytes = 0;
  for (const file of files) {
    const key = pathKey(file.path);
    const object = remoteByKey.get(key);
    const base = baseline[key];
    const modifiedSinceSync = lastSyncedAt !== null
      && file.mtime !== undefined && file.mtime > lastSyncedAt;
    const needsHash = !!object
      && file.size === object.size
      && (!base || base.size !== file.size || modifiedSinceSync)
      && hashedBytes + file.size <= maxHashBytes;
    if (!needsHash) {
      result.push({ path: file.path, size: file.size });
      continue;
    }
    try {
      const bytes = await options.read(file.path);
      hashedBytes += bytes.byteLength;
      result.push({
        path: file.path,
        hash: await sha256Hex(bytes),
        md5: md5Hex(bytes),
        size: bytes.byteLength,
      });
    } catch {
      result.push({ path: file.path, size: file.size });
    }
  }
  return result;
}

/** Download one cloud file on demand, never silently overwriting a differing local file. */
export async function downloadSingleRemoteFile(options: SingleDownloadOptions): Promise<SingleDownloadResult> {
  const { provider, io, state, path, configDir, excludePatterns, localHash, now = Date.now() } = options;
  validateVaultPath(path);
  if (!isSyncablePath(path, 0, configDir, excludePatterns, Number.MAX_SAFE_INTEGER)) {
    throw new Error(`不允许下载该路径：${path}`);
  }
  const bytes = await provider.read(path);
  const hash = await sha256Hex(bytes);
  const key = pathKey(path);

  if (localHash) {
    if (localHash === hash) {
      state.snapshots[key] = { hash, size: bytes.byteLength };
      return 'unchanged';
    }
    const tag = (await sha256Hex(new TextEncoder().encode(`${localHash}:${hash}:${path}:${now}`))).slice(0, 8);
    const copyPath = conflictCopyPath(path, tag);
    const applied = await io.writeAtomic(copyPath, bytes, null);
    if (!applied) throw new Error(`冲突副本写入失败：${copyPath}`);
    return 'conflict';
  }

  const applied = await io.writeAtomic(path, bytes, null);
  if (!applied) throw new Error(`下载写入失败（本地文件已变化）：${path}`);
  state.snapshots[key] = { hash, size: bytes.byteLength };
  return 'downloaded';
}

/** Derive every ancestor folder from the cloud file listing, without contacting the provider. */
export function enumerateFolders(entries: readonly RemoteListEntry[]): RemoteFolderEntry[] {
  const folders = new Map<string, RemoteFolderEntry>();
  for (const entry of entries) {
    const segments = entry.path.split('/').slice(0, -1);
    let prefix = '';
    for (const segment of segments) {
      prefix = prefix ? `${prefix}/${segment}` : segment;
      let folder = folders.get(prefix);
      if (!folder) {
        folder = {
          path: prefix,
          depth: prefix.split('/').length,
          fileCount: 0,
          downloadableCount: 0,
          totalSize: 0,
        };
        folders.set(prefix, folder);
      }
      folder.fileCount += 1;
      folder.totalSize += entry.size;
      if (entry.status !== 'in-sync') folder.downloadableCount += 1;
    }
  }
  return [...folders.values()].sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
}

/** Return all listed files inside a folder (including nested subfolders). */
export function filesInFolder(entries: readonly RemoteListEntry[], folderPath: string): string[] {
  const prefix = folderPath.replace(/\/+$/, '');
  return entries
    .filter((entry) => !prefix || entry.path.startsWith(`${prefix}/`))
    .map((entry) => entry.path);
}

/**
 * Download multiple selected cloud files sequentially to stay gentle on provider rate limits.
 * A failure on one file does not abort the remaining files; cancellation is checked between files.
 */
export async function downloadSelectedRemoteFiles(
  options: BatchDownloadOptions,
): Promise<BatchDownloadSummary> {
  const { provider, io, state, items, configDir, excludePatterns } = options;
  const now = options.now ?? Date.now();
  const seen = new Set<string>();
  const unique: BatchDownloadItem[] = [];
  for (const item of items) {
    const key = pathKey(item.path);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }

  const summary: BatchDownloadSummary = {
    total: unique.length,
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
    options.onProgress?.(snapshot);
  };

  for (let index = 0; index < unique.length; index += 1) {
    if (options.shouldCancel?.()) {
      summary.cancelled = true;
      summary.currentPath = '';
      report();
      break;
    }
    const item = unique[index];
    summary.currentPath = item.path;
    report();
    try {
      const result: SingleDownloadResult = item.inSync ? 'unchanged' : await downloadSingleRemoteFile({
        provider,
        io,
        state,
        path: item.path,
        configDir,
        excludePatterns,
        localHash: item.localHash ?? null,
        // Distinct timestamps guarantee unique conflict copy names when multiple files conflict.
        now: now + index,
      });
      summary.results[item.path] = result;
      if (result === 'downloaded') summary.downloaded += 1;
      else if (result === 'unchanged') summary.unchanged += 1;
      else summary.conflict += 1;
    } catch (error) {
      summary.failed += 1;
      summary.errors.push({
        path: item.path,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    summary.completed += 1;
    report();
  }
  summary.currentPath = '';
  report();
  return summary;
}
