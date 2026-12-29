/** Cryptographic helpers shared by the sync DAG and both cloud providers. */

export function bytesToHex(input: Uint8Array): string {
  return Array.from(input, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(input: Uint8Array): Promise<string> {
  return bytesToHex(new Uint8Array(await subtle().digest('SHA-256', toBufferSource(input))));
}

export async function sha1Hex(input: Uint8Array): Promise<string> {
  return bytesToHex(new Uint8Array(await subtle().digest('SHA-1', toBufferSource(input))));
}

function subtle(): SubtleCrypto {
  const cryptoApi = typeof globalThis === 'undefined' ? undefined : globalThis.crypto;
  if (!cryptoApi?.subtle) throw new Error('当前运行环境不支持 Web Crypto（需要 HTTPS 或 Obsidian 1.11.4+）');
  return cryptoApi.subtle;
}

function toBufferSource(input: Uint8Array): ArrayBuffer {
  // Copy into a standalone ArrayBuffer for WebCrypto and Capacitor bridges.
  return input.slice().buffer as ArrayBuffer;
}

/** RFC 1321 MD5, required by Baidu Netdisk's precreate block_list protocol. */
export function md5Bytes(input: Uint8Array): Uint8Array {
  const bitLength = BigInt(input.byteLength) * 8n;
  const paddedLength = Math.ceil((input.byteLength + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(input);
  padded[input.byteLength] = 0x80;
  for (let i = 0; i < 8; i += 1) {
    padded[paddedLength - 8 + i] = Number((bitLength >> BigInt(i * 8)) & 0xffn);
  }

  const shifts = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const constants = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);
  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < paddedLength; offset += 64) {
    const words = new Uint32Array(16);
    for (let i = 0; i < 16; i += 1) {
      const start = offset + i * 4;
      words[i] = (
        padded[start] | (padded[start + 1] << 8) | (padded[start + 2] << 16) | (padded[start + 3] << 24)
      ) >>> 0;
    }
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i += 1) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const sum = (a + f + constants[i] + words[g]) >>> 0;
      const rotated = rotateLeft(sum, shifts[i]);
      const nextB = (b + rotated) >>> 0;
      a = d;
      d = c;
      c = b;
      b = nextB;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }
  const out = new Uint8Array(16);
  [a0, b0, c0, d0].forEach((word, index) => {
    out[index * 4] = word & 0xff;
    out[index * 4 + 1] = (word >>> 8) & 0xff;
    out[index * 4 + 2] = (word >>> 16) & 0xff;
    out[index * 4 + 3] = (word >>> 24) & 0xff;
  });
  return out;
}

export function md5Hex(input: Uint8Array): string {
  return bytesToHex(md5Bytes(input));
}

export function md5Base64(input: Uint8Array): string {
  let binary = '';
  for (const byte of md5Bytes(input)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function rotateLeft(value: number, bits: number): number {
  return ((value << bits) | (value >>> (32 - bits))) >>> 0;
}

export interface Sha1State {
  h0: number;
  h1: number;
  h2: number;
  h3: number;
  h4: number;
}

export const INITIAL_SHA1_STATE: Readonly<Sha1State> = Object.freeze({
  h0: 0x67452301,
  h1: 0xefcdab89,
  h2: 0x98badcfe,
  h3: 0x10325476,
  h4: 0xc3d2e1f0,
});

const SHA1_ROUND_CONSTANTS = [0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xca62c1d6] as const;

/** Advance a SHA-1 state over complete 64-byte blocks (used by Quark's X-Oss-Hash-Ctx). */
export function updateSha1State(input: Readonly<Sha1State>, bytes: Uint8Array): Sha1State {
  if (bytes.byteLength % 64 !== 0) throw new Error('SHA-1 增量状态要求输入长度为 64 字节的整数倍');
  const schedule = new Uint32Array(80);
  let { h0, h1, h2, h3, h4 } = input;
  for (let offset = 0; offset < bytes.byteLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      const start = offset + i * 4;
      schedule[i] = (
        (bytes[start] << 24) | (bytes[start + 1] << 16) | (bytes[start + 2] << 8) | bytes[start + 3]
      ) >>> 0;
    }
    for (let i = 16; i < 80; i += 1) {
      schedule[i] = rotateLeft(schedule[i - 3] ^ schedule[i - 8] ^ schedule[i - 14] ^ schedule[i - 16], 1);
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let i = 0; i < 80; i += 1) {
      let f: number;
      let constant: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        constant = SHA1_ROUND_CONSTANTS[0];
      } else if (i < 40) {
        f = b ^ c ^ d;
        constant = SHA1_ROUND_CONSTANTS[1];
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        constant = SHA1_ROUND_CONSTANTS[2];
      } else {
        f = b ^ c ^ d;
        constant = SHA1_ROUND_CONSTANTS[3];
      }
      const temp = (rotateLeft(a, 5) + f + e + constant + schedule[i]) >>> 0;
      e = d;
      d = c;
      c = rotateLeft(b, 30);
      b = a;
      a = temp;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }
  return { h0, h1, h2, h3, h4 };
}

export function encodeSha1HashContext(state: Readonly<Sha1State>, processedBytes: number): string {
  if (!Number.isSafeInteger(processedBytes) || processedBytes < 0) throw new Error('上传进度无效');
  if (processedBytes === 0) return '';
  const bitLength = BigInt(processedBytes) * 8n;
  const payload = {
    hash_type: 'sha1',
    h0: String(state.h0 >>> 0),
    h1: String(state.h1 >>> 0),
    h2: String(state.h2 >>> 0),
    h3: String(state.h3 >>> 0),
    h4: String(state.h4 >>> 0),
    Nl: String(bitLength & 0xffffffffn),
    Nh: String((bitLength >> 32n) & 0xffffffffn),
    data: '',
    num: '0',
  };
  return btoa(JSON.stringify(payload));
}
