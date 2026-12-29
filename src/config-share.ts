/** Encrypted device-to-device config handoff (pairing code). */

export const CONFIG_PREFIX = 'DCSYNC:v1:';
const PBKDF2_ITERATIONS = 600_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const MIN_TAG_BYTES = 16;
const MAX_CODE_LENGTH = 65_536;

export interface ShareableConfig {
  version: 1;
  provider: 'baidu' | 'quark';
  baidu: {
    appKey: string;
    secretKey: string;
    remoteBasePath: string;
    accessToken: string;
    refreshToken: string;
    tokenExpiresAt: number;
  };
  quark: {
    cookie: string;
    remoteDirName: string;
  };
  sync: {
    syncOnStartup: boolean;
    autoSyncIntervalMinutes: number;
    syncOnModifyDebounceSeconds: number;
    maxFileBytes: number;
    confirmBeforeFirstSync: boolean;
    excludePatterns: string[];
  };
  exportedAt: number;
}

function subtle(): SubtleCrypto {
  const api = globalThis.crypto;
  if (!api?.subtle) throw new Error('当前运行环境不支持 Web Crypto（需要 HTTPS 或 Obsidian 1.11.4+）');
  return api.subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  let binary: string;
  try {
    binary = atob(value);
  } catch {
    throw new Error('配对码 Base64 格式无效，请检查是否完整复制');
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await subtle().importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return subtle().deriveKey(
    { name: 'PBKDF2', salt: salt.slice().buffer as ArrayBuffer, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Encrypt a validated config payload using a user-supplied password or PIN. */
export async function exportPairingCode(config: ShareableConfig, password: string): Promise<string> {
  const secret = password.trim();
  if (secret.length < 6) throw new Error('配对保护密码至少需要 6 个字符');
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveKey(secret, salt);
  const plain = new TextEncoder().encode(JSON.stringify(config));
  const cipher = new Uint8Array(await subtle().encrypt(
    { name: 'AES-GCM', iv: iv.slice().buffer as ArrayBuffer },
    key,
    plain.slice().buffer as ArrayBuffer,
  ));
  const packed = new Uint8Array(salt.length + iv.length + cipher.length);
  packed.set(salt, 0);
  packed.set(iv, salt.length);
  packed.set(cipher, salt.length + iv.length);
  return CONFIG_PREFIX + bytesToBase64(packed);
}

/** Decrypt and strictly validate a pairing code produced by this plugin. */
export async function importPairingCode(code: string, password: string): Promise<ShareableConfig> {
  const clean = code.trim();
  const secret = password.trim();
  if (!clean.startsWith(CONFIG_PREFIX)) {
    throw new Error('无效的配对码：必须以 DCSYNC:v1: 开头');
  }
  if (secret.length < 6) throw new Error('配对保护密码至少需要 6 个字符');
  const payload = clean.slice(CONFIG_PREFIX.length);
  if (payload.length > MAX_CODE_LENGTH) throw new Error('配对码过长，已拒绝解析');
  const packed = base64ToBytes(payload);
  const minimum = SALT_BYTES + IV_BYTES + MIN_TAG_BYTES;
  if (packed.length < minimum) throw new Error('配对码内容不完整，已拒绝导入');
  const salt = packed.subarray(0, SALT_BYTES);
  const iv = packed.subarray(SALT_BYTES, SALT_BYTES + IV_BYTES);
  const cipher = packed.subarray(SALT_BYTES + IV_BYTES);
  const key = await deriveKey(secret, salt);
  let plain: ArrayBuffer;
  try {
    plain = await subtle().decrypt(
      { name: 'AES-GCM', iv: iv.slice().buffer as ArrayBuffer },
      key,
      cipher.slice().buffer as ArrayBuffer,
    );
  } catch {
    throw new Error('解密失败：配对码已损坏或保护密码不正确');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(plain)) as unknown;
  } catch {
    throw new Error('配对码解密后的配置不是有效 JSON');
  }
  return validateShareableConfig(parsed);
}

function asString(value: unknown, field: string, maxLength = 4096): string {
  if (typeof value !== 'string' || value.length > maxLength) {
    throw new Error(`配对配置字段无效：${field}`);
  }
  return value;
}

function asBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`配对配置字段无效：${field}`);
  return value;
}

function asInt(value: unknown, field: string, min: number, max: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) {
    throw new Error(`配对配置字段无效：${field}`);
  }
  return value as number;
}

/** Reject unknown shapes, oversized values and injected device/sync state. */
export function validateShareableConfig(input: unknown): ShareableConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('配对配置格式无效');
  }
  const root = input as Record<string, unknown>;
  if (root.version !== 1) throw new Error('不支持的配对配置版本');
  if (root.provider !== 'baidu' && root.provider !== 'quark') throw new Error('配对配置的云盘后端无效');
  const baidu = root.baidu as Record<string, unknown> | undefined;
  const quark = root.quark as Record<string, unknown> | undefined;
  const sync = root.sync as Record<string, unknown> | undefined;
  if (!baidu || typeof baidu !== 'object' || !quark || typeof quark !== 'object'
    || !sync || typeof sync !== 'object') {
    throw new Error('配对配置缺少必要分组');
  }
  const patterns = sync.excludePatterns;
  if (!Array.isArray(patterns) || patterns.length > 100
    || patterns.some((p) => typeof p !== 'string' || p.length > 256)) {
    throw new Error('配对配置的排除规则无效');
  }
  return {
    version: 1,
    provider: root.provider,
    baidu: {
      appKey: asString(baidu.appKey, 'baidu.appKey', 256),
      secretKey: asString(baidu.secretKey, 'baidu.secretKey', 512),
      remoteBasePath: asString(baidu.remoteBasePath, 'baidu.remoteBasePath', 512),
      accessToken: asString(baidu.accessToken, 'baidu.accessToken', 4096),
      refreshToken: asString(baidu.refreshToken, 'baidu.refreshToken', 4096),
      tokenExpiresAt: asInt(baidu.tokenExpiresAt, 'baidu.tokenExpiresAt', 0, Number.MAX_SAFE_INTEGER),
    },
    quark: {
      cookie: asString(quark.cookie, 'quark.cookie', 8192),
      remoteDirName: asString(quark.remoteDirName, 'quark.remoteDirName', 256),
    },
    sync: {
      syncOnStartup: asBoolean(sync.syncOnStartup, 'sync.syncOnStartup'),
      autoSyncIntervalMinutes: asInt(sync.autoSyncIntervalMinutes, 'sync.autoSyncIntervalMinutes', 0, 1440),
      syncOnModifyDebounceSeconds: asInt(sync.syncOnModifyDebounceSeconds, 'sync.syncOnModifyDebounceSeconds', 0, 600),
      maxFileBytes: asInt(sync.maxFileBytes, 'sync.maxFileBytes', 1024 * 1024, 1024 * 1024 * 1024),
      confirmBeforeFirstSync: asBoolean(sync.confirmBeforeFirstSync, 'sync.confirmBeforeFirstSync'),
      excludePatterns: [...patterns],
    },
    exportedAt: asInt(root.exportedAt, 'exportedAt', 0, Number.MAX_SAFE_INTEGER),
  };
}
