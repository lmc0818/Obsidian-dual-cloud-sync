import { plaintextCodec, type ContentCodec } from './crypto.ts';
import { md5Hex, sha256Hex } from './hash.ts';
import {
  buildMirrorPlan,
  type MirrorLocalFile,
  type MirrorPlan,
  type SyncActionLabel,
  type SyncTaskItem,
} from './mirror.ts';
import { isSyncablePath, pathKey } from './paths.ts';
import { DEFAULT_SYNC_MODE, type SyncMode } from './sync-modes.ts';
import type { CloudProvider, ProviderSyncState, SyncSummary } from './types.ts';

export type { SyncActionLabel, SyncTaskItem } from './mirror.ts';

export interface VaultIO {
  readonly configDir: string;
  listFiles(): Promise<Array<{ path: string; size: number; mtime?: number }>>;
  read(path: string): Promise<Uint8Array>;
  /** Write only if the file on disk still matches expectedHash; return false if it changed. */
  writeAtomic(path: string, data: Uint8Array, expectedHash: string | null): Promise<boolean>;
  /** Delete only if the file on disk still matches expectedHash; return false if it changed. */
  remove(path: string, expectedHash: string | null): Promise<boolean>;
}

export interface EngineOptions {
  provider: CloudProvider;
  state: ProviderSyncState;
  io: VaultIO;
  deviceId: string;
  excludePatterns: readonly string[];
  maxFileBytes: number;
  mode?: SyncMode;
  codec?: ContentCodec;
  now?: number;
}

export interface ScanProgress {
  phase: 'local' | 'remote' | 'compare';
  path: string;
  completed: number;
  total: number;
  discovered: number;
}

export interface ApplyProgress {
  path: string;
  action: SyncActionLabel;
  completed: number;
  total: number;
  message: string;
}

export interface SyncHooks {
  onScan?: (progress: ScanProgress) => void;
  onPlan?: (tasks: SyncTaskItem[]) => void;
  onApply?: (progress: ApplyProgress) => void;
  shouldCancel?: () => boolean;
}

export class SyncCancelledError extends Error {
  constructor(message = '同步已停止，本次同步基线未提交') {
    super(message);
    this.name = 'SyncCancelledError';
  }
}

export interface PreparedSync {
  readonly provider: CloudProvider;
  readonly state: ProviderSyncState;
  readonly io: VaultIO;
  readonly plan: MirrorPlan;
  readonly tasks: SyncTaskItem[];
  readonly startedAt: number;
  readonly now: number;
  /** Wall clock for production; injected logical clock for deterministic tests. */
  readonly clock: 'wall' | 'injected';
}

function checkCancel(hooks: SyncHooks): void {
  if (hooks.shouldCancel?.()) throw new SyncCancelledError();
}

/** Phase 1: scan vault + cloud, compare hashes, and produce a reviewable task list. */
export async function prepareSync(options: EngineOptions & SyncHooks): Promise<PreparedSync> {
  const startedAt = Date.now();
  const codec = options.codec ?? plaintextCodec;
  const now = options.now ?? startedAt;
  const { provider, state, io } = options;

  // 1. Scan local vault and hash eligible files (plaintext content-addressed baseline).
  const entries = await io.listFiles();
  const localFiles: MirrorLocalFile[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    checkCancel(options);
    const file = entries[index];
    options.onScan?.({
      phase: 'local',
      path: file.path,
      completed: index + 1,
      total: entries.length,
      discovered: localFiles.length,
    });
    if (!isSyncablePath(file.path, file.size, io.configDir, options.excludePatterns, options.maxFileBytes)) continue;
    const base = state.snapshots[pathKey(file.path)];
    // Incremental pass: a file whose size and mtime did not change since the last
    // successful sync keeps its baseline hash without reading the bytes again.
    const unchangedSinceSync = !!base
      && base.size === file.size
      && state.lastSyncedAt !== null
      && file.mtime !== undefined
      && file.mtime <= state.lastSyncedAt;
    if (unchangedSinceSync && codec.id === 'plaintext') {
      localFiles.push({
        path: file.path,
        hash: base.hash,
        size: file.size,
        mtime: file.mtime,
      });
      continue;
    }
    const bytes = await io.read(file.path);
    const hash = await codec.contentHash(bytes);
    localFiles.push({
      path: file.path,
      hash,
      md5: codec.id === 'plaintext' ? md5Hex(bytes) : undefined,
      size: bytes.byteLength,
      mtime: file.mtime,
    });
  }

  // 2. Fetch the real cloud directory tree.
  options.onScan?.({ phase: 'remote', path: '正在列出云端目录…', completed: 0, total: 0, discovered: 0 });
  const remote = await provider.listAll();
  checkCancel(options);
  options.onScan?.({
    phase: 'remote',
    path: `已列出云端目录（${remote.length} 个文件）`,
    completed: remote.length,
    total: remote.length,
    discovered: remote.length,
  });

  // 3. Reconcile real directory mirror (only downloads ambiguous files for hashing).
  let compares = 0;
  const plan = await buildMirrorPlan({
    local: localFiles,
    remote,
    baseline: state.snapshots,
    mode: options.mode ?? DEFAULT_SYNC_MODE,
    configDir: io.configDir,
    excludePatterns: options.excludePatterns,
    deviceId: options.deviceId,
    now,
    lastSyncedAt: state.lastSyncedAt,
    readRemote: async (path) => {
      checkCancel(options);
      compares += 1;
      options.onScan?.({ phase: 'compare', path, completed: compares, total: compares, discovered: remote.length });
      return provider.read(path);
    },
  });
  checkCancel(options);
  options.onPlan?.(plan.tasks);
  return { provider, state, io, plan, tasks: plan.tasks, startedAt, now, clock: options.now === undefined ? 'wall' : 'injected' };
}

/** Phase 2: apply real folder/file operations, then commit the local baseline. */
export async function executeSync(prepared: PreparedSync, hooks: SyncHooks = {}): Promise<SyncSummary> {
  const { provider, state, io, plan } = prepared;
  const summary: SyncSummary = {
    provider: provider.id,
    uploaded: 0,
    downloaded: 0,
    deleted: 0,
    conflicts: [],
    skipped: [...plan.skipped],
    errors: [...plan.errors],
    durationMs: 0,
  };
  if (summary.errors.length > 0) {
    summary.durationMs = Date.now() - prepared.startedAt;
    return summary;
  }

  const committed: Record<string, { hash: string; size: number }> = { ...plan.nextSnapshots };
  const snapshot = (hash: string, size: number) => ({ hash, size });
  let completed = 0;
  const total = plan.operations.length;
  const report = (path: string, action: SyncActionLabel, message: string) => {
    completed += 1;
    hooks.onApply?.({ path, action, completed, total, message });
  };

  for (const op of plan.operations) {
    checkCancel(hooks);
    const key = pathKey(op.path);
    const oldBase = state.snapshots[key];
    const restoreBase = () => {
      if (oldBase) committed[key] = oldBase;
      else delete committed[key];
    };
    const payload = op.payload
      ? (op.payload === 'local' ? await io.read(op.path) : (op.cachedBytes ?? await provider.read(op.path)))
      : undefined;

    if (op.kind === 'upload') {
      await provider.write(op.path, payload!, { overwrite: true });
      const hash = await sha256Hex(payload!);
      committed[key] = snapshot(hash, payload!.byteLength);
      summary.uploaded += 1;
      report(op.path, op.action, op.message);
    } else if (op.kind === 'download') {
      const applied = await io.writeAtomic(op.path, payload!, op.expectedLocalHash);
      if (applied) {
        committed[key] = snapshot(op.expectedRemoteHash ?? await sha256Hex(payload!), payload!.byteLength);
        summary.downloaded += 1;
      } else {
        restoreBase();
        summary.skipped.push({ path: op.path, reason: '扫描后本地文件被修改，已保留本地版本待下轮处理' });
      }
      report(op.path, op.action, op.message);
    } else if (op.kind === 'delete-local') {
      const removed = await io.remove(op.path, op.expectedLocalHash);
      if (removed) {
        delete committed[key];
        summary.deleted += 1;
      } else if (op.expectedLocalHash !== null) {
        restoreBase();
        summary.skipped.push({ path: op.path, reason: '扫描后本地文件被修改，已取消删除待下轮处理' });
      }
      report(op.path, op.action, op.message);
    } else if (op.kind === 'delete-remote') {
      await provider.delete(op.path);
      delete committed[key];
      summary.deleted += 1;
      report(op.path, op.action, op.message);
    } else if (op.kind === 'write-local-conflict') {
      const applied = await io.writeAtomic(op.targetPath!, payload!, null);
      if (!applied) throw new Error(`冲突副本写入失败：${op.targetPath}`);
      summary.conflicts.push(op.targetPath!);
      report(op.targetPath!, op.action, op.message);
    } else if (op.kind === 'write-remote-conflict') {
      await provider.write(op.targetPath!, payload!, { overwrite: true });
      summary.conflicts.push(op.targetPath!);
      report(op.targetPath!, op.action, op.message);
    }
  }

  // Commit baseline only when the full pass completed without cancellation or conflict-copy errors.
  state.snapshots = committed;
  // Commit at sync completion (or the injected test clock) so mtime and remote
  // updatedAt from the just-finished pass are not mistaken for later edits.
  state.lastSyncedAt = prepared.clock === 'injected' ? prepared.now : Date.now();
  state.initialSyncConfirmed = true;
  state.pendingConflictNotice = summary.conflicts;
  summary.durationMs = Date.now() - prepared.startedAt;
  return summary;
}

/** Convenience wrapper used by background syncs and unit tests. */
export async function runSync(options: EngineOptions & SyncHooks): Promise<SyncSummary> {
  return executeSync(await prepareSync(options), options);
}
