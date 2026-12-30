import { md5Hex, sha256Hex } from '../src/hash.ts';
import type { VaultIO } from '../src/sync-engine.ts';
import type {
  AccountInfo,
  CloudObject,
  CloudProvider,
  ProviderSyncState,
} from '../src/types.ts';

export const enc = (text: string) => new TextEncoder().encode(text);
export const dec = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

export function emptyState(): ProviderSyncState {
  return {
    initialSyncConfirmed: false,
    lastSyncedAt: null,
    snapshots: {},
    pendingConflictNotice: [],
  };
}

export class MemoryCloud implements CloudProvider {
  readonly id = 'baidu' as const;
  readonly files = new Map<string, Uint8Array>();
  readonly updatedAt = new Map<string, number>();
  readCalls = 0;
  omitHash = false;
  now = 1000;

  async checkConnection(): Promise<AccountInfo> { return { accountId: 'test-account' }; }
  async ensureRoot(): Promise<string> { return '/sync'; }
  async listAll(): Promise<CloudObject[]> {
    return Array.from(this.files, ([path, data]) => ({
      path,
      size: data.byteLength,
      updatedAt: this.updatedAt.get(path),
      hash: this.omitHash ? undefined : md5Hex(data),
    }));
  }
  async read(relativePath: string): Promise<Uint8Array> {
    this.readCalls += 1;
    const data = this.files.get(relativePath);
    if (!data) throw new Error(`missing cloud object: ${relativePath}`);
    return data.slice();
  }
  async write(relativePath: string, content: Uint8Array, options?: { overwrite?: boolean }): Promise<void> {
    if (this.files.has(relativePath) && !options?.overwrite) return;
    this.files.set(relativePath, content.slice());
    this.updatedAt.set(relativePath, this.now);
  }
  async delete(relativePath: string): Promise<void> {
    for (const key of [...this.files.keys()]) {
      if (key === relativePath || key.startsWith(`${relativePath}/`)) {
        this.files.delete(key);
        this.updatedAt.delete(key);
      }
    }
  }
}

export class MemoryVault implements VaultIO {
  readonly configDir = '.obsidian';
  readonly files = new Map<string, Uint8Array>();
  readonly mtimes = new Map<string, number>();
  readCalls = 0;
  now = 1000;

  async listFiles(): Promise<Array<{ path: string; size: number; mtime?: number }>> {
    return Array.from(this.files, ([path, data]) => ({
      path,
      size: data.byteLength,
      mtime: this.mtimes.get(path),
    }));
  }
  async read(path: string): Promise<Uint8Array> {
    this.readCalls += 1;
    const data = this.files.get(path);
    if (!data) throw new Error(`missing local file: ${path}`);
    return data.slice();
  }
  async writeAtomic(path: string, data: Uint8Array, expectedHash: string | null): Promise<boolean> {
    const current = this.files.get(path);
    const currentHash = current ? await sha256Hex(current) : null;
    if (currentHash !== expectedHash) return false;
    this.files.set(path, data.slice());
    this.mtimes.set(path, this.now);
    return true;
  }
  async remove(path: string, expectedHash: string | null): Promise<boolean> {
    const current = this.files.get(path);
    const currentHash = current ? await sha256Hex(current) : null;
    if (currentHash !== expectedHash) return false;
    this.files.delete(path);
    this.mtimes.delete(path);
    return true;
  }

  /** Test helper that simulates editing a file at a specific logical timestamp. */
  set(path: string, text: string, now = this.now): void {
    this.files.set(path, enc(text));
    this.mtimes.set(path, now);
  }
}
