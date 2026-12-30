import { sha256Hex } from './hash.ts';
import { toTaskItem, type MirrorOperation, type MirrorPlan } from './mirror.ts';
import { isSyncablePath } from './paths.ts';
import { DEFAULT_SYNC_MODE, type SyncMode } from './sync-modes.ts';
import type { CheckpointProgress, PreparedSync, StoredSyncOperation } from './sync-engine.ts';
import type { CloudObject, ProviderId, ProviderSyncState } from './types.ts';
import type { UploadSession } from './upload-session.ts';

export interface ResumePathExpectation {
  path: string;
  /** Expected local file metadata at the start of this pass (null if absent). */
  local?: { size: number; mtime?: number } | null;
  /** Expected cloud object metadata at the start of this pass (null if absent). */
  remote?: { size: number; updatedAt?: number } | null;
}

export interface ResumeCheckpoint {
  /** Configuration fingerprint (mode, device, exclusions, provider/root). */
  fingerprint: string;
  /** Lightweight expectations for paths still referenced by `operations`. */
  pendingPaths: ResumePathExpectation[];
  /** All syncable local + cloud paths seen when this pass was planned. */
  knownPaths?: string[];
  /** Operations still pending after the last successful file (no cachedBytes). */
  operations: StoredSyncOperation[];
  completed: number;
  total: number;
  startedAt: number;
  updatedAt: number;
}

export interface ResumeState {
  checkpoint?: ResumeCheckpoint;
  /** Latest timestamp at which a per-file checkpoint was verified and persisted. */
  verifiedAt?: number;
  /** In-flight multipart uploads that can resume from uploaded parts/chunks. */
  uploads: Record<string, UploadSession>;
}

export interface ResumeFingerprintInput {
  provider: ProviderId;
  mode: SyncMode;
  deviceId: string;
  configDir: string;
  excludePatterns: readonly string[];
  maxFileBytes: number;
}

/** Configuration fingerprint; stays stable while individual files are applied. */
export async function computeResumeFingerprint(input: ResumeFingerprintInput): Promise<string> {
  const payload = {
    provider: input.provider,
    mode: input.mode,
    deviceId: input.deviceId,
    configDir: input.configDir,
    excludePatterns: [...input.excludePatterns],
    maxFileBytes: input.maxFileBytes,
  };
  return sha256Hex(new TextEncoder().encode(JSON.stringify(payload)));
}

export function stripCachedBytes(operations: readonly MirrorOperation[]): StoredSyncOperation[] {
  return operations.map((op) => {
    const { cachedBytes: _cachedBytes, ...stored } = op;
    return stored;
  });
}

export function computePendingPaths(
  operations: readonly StoredSyncOperation[],
  scanEntries: readonly { path: string; size: number; mtime?: number }[],
  scanRemote: readonly CloudObject[],
): ResumePathExpectation[] {
  const localByPath = new Map(scanEntries.map((file) => [file.path, file]));
  const remoteByPath = new Map(scanRemote.map((object) => [object.path, object]));
  const seen = new Set<string>();
  const expectations: ResumePathExpectation[] = [];
  for (const op of operations) {
    if (seen.has(op.path)) continue;
    seen.add(op.path);
    const local = localByPath.get(op.path);
    const remote = remoteByPath.get(op.path);
    expectations.push({
      path: op.path,
      local: local ? { size: local.size, mtime: local.mtime } : null,
      remote: remote ? { size: remote.size, updatedAt: remote.updatedAt } : null,
    });
  }
  return expectations;
}

function sameLightEntry(
  current: { size: number; mtime?: number; updatedAt?: number } | undefined,
  expected: { size: number; mtime?: number; updatedAt?: number } | null | undefined,
): boolean {
  if (!current && !expected) return true;
  if (!current || !expected) return false;
  if (current.size !== expected.size) return false;
  if (expected.mtime !== undefined && current.mtime !== expected.mtime) return false;
  if (expected.updatedAt !== undefined && current.updatedAt !== expected.updatedAt) return false;
  return true;
}

/**
 * Detect additions, deletions or edits outside the pending queue. When any exist,
 * the interrupted queue must fall back to full reconciliation so a newly created
 * note is synced in the very next pass instead of waiting for another round.
 */
function hasExternalChange(
  options: ResumePrepareInput,
  entries: readonly { path: string; size: number; mtime?: number }[],
  remote: readonly CloudObject[],
  checkpoint: ResumeCheckpoint,
): boolean {
  const localByPath = new Map(entries.map((file) => [file.path, file]));
  const pending = new Set(checkpoint.pendingPaths.map((entry) => entry.path));
  const currentPaths = new Set([...localByPath.keys(), ...remote.map((object) => object.path)]);

  if (Array.isArray(checkpoint.knownPaths)) {
    const known = new Set(checkpoint.knownPaths);
    if (currentPaths.size !== known.size) return true;
    for (const path of currentPaths) if (!known.has(path)) return true;
  }

  const trustedAt = Math.max(options.state.lastSyncedAt ?? 0, options.state.resume?.verifiedAt ?? 0);
  for (const [key, base] of Object.entries(options.state.snapshots)) {
    if (pending.has(key)) continue;
    const local = localByPath.get(key);
    if (!local) return true;
    if (local.size !== base.size) return true;
    if (local.mtime !== undefined && trustedAt > 0 && local.mtime > trustedAt) return true;
  }
  return false;
}

export interface ResumePrepareInput {
  provider: PreparedSync['provider'];
  state: ProviderSyncState;
  io: PreparedSync['io'];
  deviceId: string;
  excludePatterns: readonly string[];
  maxFileBytes: number;
  mode?: SyncMode;
  now?: number;
  onScan?: (progress: {
    phase: 'local' | 'remote' | 'compare';
    path: string;
    completed: number;
    total: number;
    discovered: number;
  }) => void;
  onPlan?: (tasks: PreparedSync['tasks']) => void;
  onCheckpoint?: (progress: CheckpointProgress) => void | Promise<void>;
}

/**
 * Try to resume a previously interrupted pass without re-hashing the vault or
 * re-downloading cloud content. Only lightweight directory metadata is read to
 * verify that every path in the remaining queue is unchanged since planning.
 */
export async function prepareResume(options: ResumePrepareInput): Promise<PreparedSync | null> {
  const { provider, state, io } = options;
  const checkpoint = state.resume?.checkpoint;
  const discard = async () => {
    if (state.resume) delete state.resume.checkpoint;
    await options.onCheckpoint?.({ completed: 0, total: checkpoint?.total ?? 0, remaining: [] });
    return null;
  };
  if (!checkpoint || !Array.isArray(checkpoint.operations)
    || checkpoint.operations.length === 0 || !Array.isArray(checkpoint.pendingPaths)) {
    return discard();
  }

  const mode = options.mode ?? DEFAULT_SYNC_MODE;
  const fingerprint = await computeResumeFingerprint({
    provider: provider.id,
    mode,
    deviceId: options.deviceId,
    configDir: io.configDir,
    excludePatterns: options.excludePatterns,
    maxFileBytes: options.maxFileBytes,
  });
  if (fingerprint !== checkpoint.fingerprint) return discard();

  const startedAt = Date.now();
  const now = options.now ?? startedAt;
  const allEntries = await io.listFiles();
  const entries = allEntries.filter((file) =>
    isSyncablePath(file.path, file.size, io.configDir, options.excludePatterns, options.maxFileBytes));
  options.onScan?.({
    phase: 'local', path: '正在校验上次中断位置…',
    completed: allEntries.length, total: allEntries.length, discovered: entries.length,
  });
  const remote = await provider.listAll();
  const localByPath = new Map(entries.map((file) => [file.path, file]));
  const remoteByPath = new Map(remote.map((object) => [object.path, object]));
  const intact = checkpoint.pendingPaths.every((expected) =>
    sameLightEntry(localByPath.get(expected.path), expected.local)
    && sameLightEntry(remoteByPath.get(expected.path), expected.remote));
  if (!intact) return discard();
  if (hasExternalChange(options, entries, remote, checkpoint)) return discard();

  const operations: MirrorOperation[] = checkpoint.operations.map((op) => ({ ...op }));
  const tasks = operations.map(toTaskItem);
  const plan: MirrorPlan = {
    operations,
    tasks,
    // Resume applies only the remaining operations; every untouched baseline
    // key is preserved verbatim.
    nextSnapshots: { ...state.snapshots },
    skipped: [],
    conflicts: [],
    errors: [],
  };
  options.onPlan?.(tasks);
  return {
    provider,
    state,
    io,
    plan,
    tasks,
    startedAt,
    now,
    clock: options.now === undefined ? 'wall' : 'injected',
    resumeFingerprint: fingerprint,
    resumeCheckpoint: checkpoint,
    knownPaths: checkpoint.knownPaths ?? [
      ...new Set([...entries.map((file) => file.path), ...remote.map((object) => object.path)]),
    ],
    scanEntries: entries,
    scanRemote: remote,
  };
}
