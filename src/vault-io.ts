import { sha256Hex } from './hash.ts';
import { TEMP_DIR, tempWritePath } from './paths.ts';
import type { VaultIO } from './sync-engine.ts';
import type { DataAdapter } from 'obsidian';

export type VaultFileStat = { path: string; size: number; mtime?: number };

/** VaultIO backed by Obsidian's DataAdapter, with atomic replace and conflict-safe writes. */
export function createVaultIO(
  adapter: DataAdapter,
  configDir: string,
  listFiles: () => Promise<VaultFileStat[]>,
): VaultIO {
  const hashOf = async (path: string): Promise<string | null> => {
    try {
      if (!(await adapter.exists(path))) return null;
      return await sha256Hex(new Uint8Array(await adapter.readBinary(path)));
    } catch {
      return null;
    }
  };
  return {
    configDir,
    listFiles,
    read: async (path) => new Uint8Array(await adapter.readBinary(path)),
    writeAtomic: async (path, data, expectedHash) => {
      await ensureDirectory(adapter, TEMP_DIR);
      const nonce = Math.random().toString(36).slice(2, 12);
      const tempPath = tempWritePath(path, nonce);
      await adapter.writeBinary(tempPath, toArrayBuffer(data));
      const current = await hashOf(path);
      if (current !== expectedHash) {
        await adapter.remove(tempPath).catch(() => undefined);
        return false;
      }
      if (current !== null) await adapter.remove(path);
      await ensureDirectory(adapter, path.slice(0, path.lastIndexOf('/')));
      await adapter.rename(tempPath, path);
      return true;
    },
    remove: async (path, expectedHash) => {
      const current = await hashOf(path);
      if (current !== expectedHash) return false;
      if (current !== null) await adapter.remove(path);
      return true;
    },
  };
}

/** Obsidian's mkdir creates one level at a time and throws when the folder already exists. */
async function ensureDirectory(adapter: DataAdapter, dirPath: string): Promise<void> {
  if (!dirPath) return;
  let current = '';
  for (const part of dirPath.split('/')) {
    current = current ? `${current}/${part}` : part;
    if (await adapter.exists(current)) continue;
    try {
      await adapter.mkdir(current);
    } catch (error) {
      if (!(await adapter.exists(current))) {
        throw new Error(
          `无法创建目录 ${current}：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
}

function toArrayBuffer(data: Uint8Array): ArrayBuffer {
  return data.slice().buffer;
}
