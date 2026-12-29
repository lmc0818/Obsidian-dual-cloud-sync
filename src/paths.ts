import { md5Hex, sha256Hex } from './hash.ts';

export const CONFLICT_DIR = '.dual-cloud-sync-conflicts';
export const TEMP_DIR = '.dual-cloud-sync-tmp';
export const DEFAULT_EXCLUDES = [
  '.trash/',
  '.git/',
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
  '*.tmp',
  '*.part',
];

const RESERVED_WINDOWS_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const HASH_PATTERN = /^[a-f\d]{64}$/i;
const SAFE_ID_PATTERN = /^[\w-]{1,128}$/;

export function hasAsciiControl(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

/** Return a normalized relative vault path or throw on traversal / reserved names. */
export function validateVaultPath(input: string): string {
  if (typeof input !== 'string' || !input || input.startsWith('/') || input.startsWith('\\')) {
    throw new Error('无效的同步路径');
  }
  if (input.includes('\\')) throw new Error('同步路径不能包含 Windows 路径分隔符');
  const parts = input.split('/');
  for (const part of parts) {
    if (
      part.length === 0 ||
      part === '.' ||
      part === '..' ||
      /[<>:"|?*]/.test(part) ||
      hasAsciiControl(part) ||
      /[ .]$/.test(part) ||
      RESERVED_WINDOWS_NAMES.test(part.normalize('NFKC').split('.')[0].trimEnd())
    ) {
      throw new Error(`同步路径包含非法片段：${part}`);
    }
  }
  const top = parts[0].normalize('NFKC').toLowerCase();
  if (top === CONFLICT_DIR || top === TEMP_DIR) {
    throw new Error('同步路径不能指向本地冲突或临时目录');
  }
  return input;
}

/** Case/NFKC-insensitive key used to avoid duplicate or aliasing paths on Windows. */
export function pathKey(path: string): string {
  return path.replace(/\\/g, '/').normalize('NFKC').toLowerCase();
}

export function isConfigPath(path: string, configDir: string): boolean {
  const key = pathKey(path);
  const configKey = pathKey(configDir).replace(/\/$/, '');
  return !configKey || key === configKey || key.startsWith(`${configKey}/`);
}

function globToRegExp(pattern: string, dirOnly: boolean): RegExp {
  // Patterns without a path separator match names at any depth (e.g. *.tmp).
  const matchAcrossDirectories = !pattern.includes('/');
  let body = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === '*') {
      if (pattern[i + 1] === '*') {
        i += 1;
        if (pattern[i + 1] === '/') {
          i += 1;
          body += '(?:.*/)?';
        } else {
          body += '.*';
        }
      } else {
        body += matchAcrossDirectories ? '.*' : '[^/]*';
      }
    } else if (char === '?') {
      body += matchAcrossDirectories ? '.' : '[^/]';
    } else if ('\\^$+{}.()[]|'.includes(char)) {
      body += `\\${char}`;
    } else {
      body += char;
    }
  }
  return new RegExp(`^${body}${dirOnly ? '(?:/|$)' : '$'}`);
}

export function isExcludedPath(
  path: string,
  configDir: string,
  excludePatterns: readonly string[] = [],
): boolean {
  if (isConfigPath(path, configDir)) return true;
  const normalized = validateVaultPath(path);
  const key = pathKey(normalized);
  for (const raw of [...DEFAULT_EXCLUDES, ...excludePatterns]) {
    const pattern = raw.trim().replace(/^\/+|\/+$/g, '');
    if (!pattern) continue;
    const dirOnly = raw.trim().endsWith('/');
    if (globToRegExp(pattern, dirOnly).test(normalized) || globToRegExp(pattern, dirOnly).test(key)) {
      return true;
    }
  }
  return false;
}

export function isSyncablePath(
  path: string,
  size: number,
  configDir: string,
  excludePatterns: readonly string[],
  maxFileBytes: number,
): boolean {
  if (!Number.isSafeInteger(size) || size < 0 || size > maxFileBytes) return false;
  try {
    return !isExcludedPath(path, configDir, excludePatterns);
  } catch {
    return false;
  }
}

/** Deterministic, filesystem-safe directory key for a vault path's event files. */
export async function eventDirectoryKey(path: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(pathKey(validateVaultPath(path))));
}

export function objectBlobPath(sha256: string): string {
  if (!HASH_PATTERN.test(sha256)) throw new Error('对象哈希无效');
  return `objects/${sha256.slice(0, 2)}/${sha256}.blob`;
}

export function eventObjectPath(dirKey: string, eventId: string): string {
  if (!/^[a-f\d]{64}$/i.test(dirKey) || !HASH_PATTERN.test(eventId)) throw new Error('事件路径无效');
  return `events/${dirKey}/${eventId}.json`;
}

export function isEventPath(relativePath: string): boolean {
  return /^events\/[a-f\d]{64}\/[a-f\d]{64}\.json$/i.test(relativePath);
}

export function isObjectPath(relativePath: string): boolean {
  return /^objects\/[a-f\d]{2}\/[a-f\d]{64}\.blob$/i.test(relativePath);
}

/** Local path for a preserved conflict copy; never synced back to the cloud. */
export function conflictCopyPath(path: string, tag: string): string {
  validateVaultPath(path);
  if (!/^[a-f\d]{8}(?:[a-f\d]{56})?$/i.test(tag)) throw new Error('冲突编号无效');
  const dot = path.lastIndexOf('.');
  const slash = path.lastIndexOf('/');
  const hasExtension = dot > slash + 1;
  const stem = hasExtension ? path.slice(0, dot) : path;
  const extension = hasExtension ? path.slice(dot) : '';
  const suffix = ` (conflict-${tag.slice(0, 8)})`;
  return `${CONFLICT_DIR}/${stem}${suffix}${extension}`;
}

/** Flat staging path inside TEMP_DIR; also accepts conflict-copy targets in reserved namespaces. */
export function tempWritePath(path: string, nonce: string): string {
  if (typeof path !== 'string' || !path || path.startsWith('/') || path.includes('\\') || hasAsciiControl(path)) {
    throw new Error('无效的临时文件路径');
  }
  if (!SAFE_ID_PATTERN.test(nonce)) throw new Error('临时文件标识无效');
  const key = md5Hex(new TextEncoder().encode(pathKey(path))).slice(0, 16);
  return `${TEMP_DIR}/${key}-${nonce}.tmp`;
}
