import { sha256Hex } from './hash.ts';
import {
  conflictCopyPath,
  isSyncablePath,
  pathKey,
  validateVaultPath,
} from './paths.ts';
import type { SyncMode } from './sync-modes.ts';
import type { CloudObject, MirrorSnapshot } from './types.ts';

export type SyncActionLabel =
  | '上传'
  | '下载'
  | '删除本地'
  | '删除云端'
  | '创建冲突副本'
  | '创建云端冲突副本';

export interface SyncTaskItem {
  path: string;
  action: SyncActionLabel;
  localPath: string;
  remotePath: string;
}

export interface MirrorLocalFile {
  path: string;
  hash: string;
  md5?: string;
  size: number;
  mtime?: number;
}

export interface MirrorOperation {
  kind: 'upload' | 'download' | 'delete-local' | 'delete-remote'
    | 'write-local-conflict' | 'write-remote-conflict';
  path: string;
  /** Conflict copy target path (local or cloud). */
  targetPath?: string;
  /** Where the payload bytes come from; omitted for delete operations. */
  payload?: 'local' | 'remote';
  /** Cached remote bytes already fetched while planning (for conflict copies). */
  cachedBytes?: Uint8Array;
  /** Expected local hash for atomic local write/delete; null when no local file expected. */
  expectedLocalHash: string | null;
  /** Hash of remote content to commit as baseline after download (computed at apply if unknown). */
  expectedRemoteHash?: string;
  action: SyncActionLabel;
  message: string;
}

export interface MirrorPlan {
  operations: MirrorOperation[];
  tasks: SyncTaskItem[];
  nextSnapshots: Record<string, MirrorSnapshot>;
  skipped: Array<{ path: string; reason: string }>;
  conflicts: string[];
  errors: string[];
}

export interface MirrorPlanInput {
  local: readonly MirrorLocalFile[];
  remote: readonly CloudObject[];
  baseline: Record<string, MirrorSnapshot>;
  mode: SyncMode;
  configDir: string;
  excludePatterns: readonly string[];
  deviceId: string;
  now: number;
  lastSyncedAt?: number | null;
  /** Fetch remote bytes when content comparison or conflict preservation needs them. */
  readRemote: (path: string) => Promise<Uint8Array>;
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

function readHash(bytes: Uint8Array): Promise<string> {
  return sha256Hex(bytes);
}

function snapshotOf(hash: string, size: number): MirrorSnapshot {
  return { hash, size };
}

/** Reconcile a real-directory mirror: cloud paths equal vault paths. */
export async function buildMirrorPlan(input: MirrorPlanInput): Promise<MirrorPlan> {
  const { local, remote, baseline, mode, configDir, excludePatterns, deviceId, now, readRemote } = input;
  const localMap = new Map<string, MirrorLocalFile>();
  const remoteMap = new Map<string, CloudObject>();
  const skipped: MirrorPlan['skipped'] = [];
  const conflicts: string[] = [];

  for (const file of local) {
    if (!isEligible(file.path, configDir, excludePatterns)) continue;
    localMap.set(pathKey(file.path), file);
  }
  for (const object of remote) {
    if (object.path.startsWith('objects/') || object.path.startsWith('events/')) {
      skipped.push({ path: object.path, reason: '旧版对象目录已忽略，可在设置页清理' });
      continue;
    }
    if (!isEligible(object.path, configDir, excludePatterns)) {
      skipped.push({ path: object.path, reason: '云端保留非同步文件（非法路径或冲突副本）' });
      continue;
    }
    remoteMap.set(pathKey(object.path), object);
  }

  const keys = [...new Set([...localMap.keys(), ...remoteMap.keys(), ...Object.keys(baseline)])].sort();
  const operations: MirrorOperation[] = [];
  const nextSnapshots: Record<string, MirrorSnapshot> = {};

  for (const key of keys) {
    const localFile = localMap.get(key);
    const remoteFile = remoteMap.get(key);
    const base = baseline[key];
    if (!localFile && !remoteFile) {
      // Tracked path removed on both sides: drop from baseline.
      continue;
    }
    const canonical = localFile?.path ?? remoteFile!.path;
    const localChanged = !!localFile && (!base || localFile.hash !== base.hash || localFile.size !== base.size);
    let remoteHash: string | undefined;
    let cachedBytes: Uint8Array | undefined;

    // Provider MD5 (when present) proves content equality without downloading.
    const hashProvesEqual = !!remoteFile && !!localFile
      && !!remoteFile.hash && !!localFile.md5
      && remoteFile.hash.toLowerCase() === localFile.md5.toLowerCase();
    const remoteEditedSinceSync = !!remoteFile && !!base
      && remoteFile.updatedAt !== undefined
      && input.lastSyncedAt !== undefined && input.lastSyncedAt !== null
      && remoteFile.updatedAt > input.lastSyncedAt;
    const localUnchanged = !!base && !!localFile
      && localFile.hash === base.hash && localFile.size === base.size;
    const remoteUnchanged = !!base && !!remoteFile
      && remoteFile.size === base.size && !remoteEditedSinceSync;
    const bothUnchanged = localUnchanged && remoteUnchanged;
    const listOnly = mode === 'upload-list-only';
    // When both sides still match the committed baseline, no content hash or remote
    // download is needed: reuse the baseline hash directly.
    const needRemoteHash = !listOnly && !!remoteFile && !hashProvesEqual
      && (!bothUnchanged || mode === 'receive-restore') && (
      !base
      || remoteFile.size !== base.size
      || !!localFile
      || remoteEditedSinceSync
      || mode === 'receive-restore'
    );
    if (hashProvesEqual && localFile) {
      remoteHash = localFile.hash;
    } else if (remoteFile && needRemoteHash) {
      cachedBytes = await readRemote(remoteFile.path);
      remoteHash = await readHash(cachedBytes);
    } else if (remoteFile && base && remoteFile.size === base.size) {
      remoteHash = base.hash;
    }
    const remoteChanged = !!remoteFile && (!base || remoteFile.size !== base.size || (remoteHash !== undefined && remoteHash !== base.hash));

    const push = (op: MirrorOperation) => {
      operations.push(op);
      if (op.action === '创建冲突副本' || op.action === '创建云端冲突副本') {
        conflicts.push(op.targetPath ?? op.path);
      }
    };
    const add = (
      kind: MirrorOperation['kind'],
      action: SyncActionLabel,
      message: string,
      extra: Partial<MirrorOperation> = {},
    ) => {
      const op: MirrorOperation = {
        kind,
        path: canonical,
        expectedLocalHash: localFile?.hash ?? null,
        action,
        message,
        ...extra,
      };
      push(op);
    };
    const keepBase = () => {
      if (base) nextSnapshots[key] = base;
    };
    const clearBase = () => {
      delete nextSnapshots[key];
    };
    const setBase = (hash: string, size: number) => {
      nextSnapshots[key] = snapshotOf(hash, size);
    };

    if (localFile && remoteFile) {
      const equalHash = remoteHash !== undefined && localFile.hash === remoteHash
        && localFile.size === remoteFile.size;
      if (equalHash) {
        setBase(localFile.hash, localFile.size);
      } else if (mode === 'bidirectional') {
        if (!localChanged && remoteChanged) {
          add('download', '下载', `下载 ${canonical}`, { payload: 'remote', expectedRemoteHash: remoteHash });
          setBase(remoteHash ?? localFile.hash, remoteFile.size);
        } else if (localChanged && !remoteChanged) {
          add('upload', '上传', `上传 ${canonical}`, { payload: 'local' });
          setBase(localFile.hash, localFile.size);
        } else {
          const tag = await conflictTag(`${localFile.hash}:${remoteHash ?? ''}:${deviceId}:${now}`);
          const localConflict = conflictCopyPath(canonical, tag);
          const remoteConflict = mirrorConflictCopyPath(canonical, tag);
          const remoteTime = remoteFile.updatedAt ?? 0;
          const localTime = localFile.mtime ?? 0;
          const remoteWins = remoteTime > localTime;
          if (remoteWins) {
            add('write-local-conflict', '创建冲突副本', `保留本地冲突副本 ${localConflict}`, {
              targetPath: localConflict, payload: 'local', expectedLocalHash: localFile.hash,
            });
            add('write-remote-conflict', '创建云端冲突副本', `保留云端冲突副本 ${remoteConflict}`, {
              targetPath: remoteConflict, payload: 'local', expectedLocalHash: localFile.hash,
            });
            add('download', '下载', `下载云端版本 ${canonical}`, {
              payload: 'remote', cachedBytes, expectedRemoteHash: remoteHash,
            });
            setBase(remoteHash ?? localFile.hash, remoteFile.size);
          } else {
            add('write-local-conflict', '创建冲突副本', `保留云端冲突副本 ${localConflict}`, {
              targetPath: localConflict, payload: 'remote', cachedBytes, expectedLocalHash: localFile.hash,
            });
            add('write-remote-conflict', '创建云端冲突副本', `保留云端冲突副本 ${remoteConflict}`, {
              targetPath: remoteConflict, payload: 'remote', cachedBytes, expectedLocalHash: localFile.hash,
            });
            add('upload', '上传', `以本地版本覆盖 ${canonical}`, { payload: 'local' });
            setBase(localFile.hash, localFile.size);
          }
        }
      } else if (mode === 'send-only') {
        if (localChanged) {
          if (remoteChanged) {
            const tag = await conflictTag(`${localFile.hash}:${remoteHash ?? ''}:${deviceId}:${now}`);
            const remoteConflict = mirrorConflictCopyPath(canonical, tag);
            add('write-remote-conflict', '创建云端冲突副本', `仅发送：另存本地版本 ${remoteConflict}`, {
              targetPath: remoteConflict, payload: 'local', expectedLocalHash: localFile.hash,
            });
            keepBase();
          } else {
            add('upload', '上传', `上传 ${canonical}`, { payload: 'local' });
            setBase(localFile.hash, localFile.size);
          }
        } else {
          keepBase();
        }
      } else if (mode === 'send-overwrite') {
        if (remoteChanged && cachedBytes) {
          const tag = await conflictTag(`${localFile.hash}:${remoteHash ?? ''}:${deviceId}:${now}`);
          const localConflict = conflictCopyPath(canonical, tag);
          add('write-local-conflict', '创建冲突副本', `保存被覆盖的云端版本 ${localConflict}`, {
            targetPath: localConflict, payload: 'remote', cachedBytes, expectedLocalHash: localFile.hash,
          });
        }
        add('upload', '上传', `以本地为准覆盖 ${canonical}`, { payload: 'local' });
        setBase(localFile.hash, localFile.size);
      } else if (mode === 'receive-only') {
        if (remoteChanged) {
          if (localChanged) {
            const tag = await conflictTag(`${localFile.hash}:${remoteHash ?? ''}:${deviceId}:${now}`);
            const localConflict = conflictCopyPath(canonical, tag);
            add('write-local-conflict', '创建冲突副本', `仅接收：另存云端版本 ${localConflict}`, {
              targetPath: localConflict, payload: 'remote', cachedBytes, expectedLocalHash: localFile.hash,
            });
            keepBase();
          } else {
            add('download', '下载', `下载 ${canonical}`, {
              payload: 'remote', cachedBytes, expectedRemoteHash: remoteHash,
            });
            setBase(remoteHash ?? localFile.hash, remoteFile.size);
          }
        } else {
          keepBase();
        }
      } else if (mode === 'receive-restore') {
        if (localChanged) {
          const tag = await conflictTag(`${localFile.hash}:${remoteHash ?? ''}:${deviceId}:${now}`);
          const localConflict = conflictCopyPath(canonical, tag);
          add('write-local-conflict', '创建冲突副本', `保存被覆盖的本地版本 ${localConflict}`, {
            targetPath: localConflict, payload: 'local', expectedLocalHash: localFile.hash,
          });
        }
        add('download', '下载', `以云端为准还原 ${canonical}`, {
          payload: 'remote', cachedBytes, expectedRemoteHash: remoteHash,
        });
        setBase(remoteHash ?? localFile.hash, remoteFile.size);
      } else if (mode === 'upload-list-only') {
        // Upload side is authoritative; never pull remote bytes during this pass.
        if (localChanged) {
          add('upload', '上传', `上传 ${canonical}`, { payload: 'local' });
          setBase(localFile.hash, localFile.size);
        } else if (remoteChanged && base) {
          clearBase();
        } else {
          keepBase();
        }
      }
    } else if (localFile && !remoteFile) {
      if (base && !localChanged) {
        if (mode === 'bidirectional' || mode === 'receive-restore') {
          add('delete-local', '删除本地', `删除本地 ${canonical}`, { expectedLocalHash: localFile.hash });
          clearBase();
        } else if (mode === 'send-only' || mode === 'send-overwrite' || mode === 'upload-list-only') {
          add('upload', '上传', `重新上传 ${canonical}`, { payload: 'local' });
          setBase(localFile.hash, localFile.size);
        } else {
          keepBase();
        }
      } else if (mode === 'bidirectional' || mode === 'send-only' || mode === 'send-overwrite' || mode === 'upload-list-only') {
        add('upload', '上传', `上传 ${canonical}`, { payload: 'local' });
        setBase(localFile.hash, localFile.size);
      } else {
        // receive modes never publish local files; leave baseline unset until first receive.
        clearBase();
      }
    } else if (remoteFile && !localFile) {
      if (mode === 'bidirectional' || mode === 'send-overwrite') {
        if (base && !remoteChanged) {
          add('delete-remote', '删除云端', `删除云端 ${canonical}`);
          clearBase();
        } else {
          add('download', '下载', `下载 ${canonical}`, {
            payload: 'remote', cachedBytes, expectedRemoteHash: remoteHash,
          });
          setBase(remoteHash ?? '', remoteFile.size);
        }
      } else if (mode === 'receive-only' || mode === 'receive-restore') {
        add('download', '下载', `下载 ${canonical}`, {
          payload: 'remote', cachedBytes, expectedRemoteHash: remoteHash,
        });
        setBase(remoteHash ?? '', remoteFile.size);
      } else if (mode === 'upload-list-only') {
        if (base && remoteChanged) clearBase();
        else keepBase();
      } else {
        keepBase();
      }
    }
  }

  return {
    operations,
    tasks: operations.map(toTaskItem),
    nextSnapshots,
    skipped,
    conflicts,
    errors: [],
  };
}

export function toTaskItem(op: MirrorOperation): SyncTaskItem {
  const canonical = op.path;
  return {
    path: canonical,
    action: op.action,
    localPath: op.kind === 'write-local-conflict' ? (op.targetPath ?? canonical)
      : op.kind === 'delete-remote' ? '（本地已删除）' : canonical,
    remotePath: op.kind === 'write-remote-conflict' ? (op.targetPath ?? canonical)
      : op.kind === 'delete-local' ? '（云端已删除）' : canonical,
  };
}

/** Readable conflict copy path preserved inside the same cloud folder. */
export function mirrorConflictCopyPath(path: string, tag: string): string {
  validateVaultPath(path);
  if (!/^[a-f\d]{8}$/i.test(tag)) throw new Error('冲突标识无效');
  const slash = path.lastIndexOf('/');
  const dir = slash >= 0 ? path.slice(0, slash + 1) : '';
  const name = slash >= 0 ? path.slice(slash + 1) : path;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  return `${dir}${stem} (conflict-${tag})${ext}`;
}

async function conflictTag(seed: string): Promise<string> {
  return (await sha256Hex(new TextEncoder().encode(seed))).slice(0, 8);
}
