/*
MIT License

Copyright (c) 2026 lmc0818

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  CredentialsStore: () => CredentialsStore,
  DEFAULT_SETTINGS: () => DEFAULT_SETTINGS,
  default: () => DualCloudSyncPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian7 = require("obsidian");

// src/provider.ts
function assertAllowedUrl(url, allowedHosts, allowedSuffixes = []) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("\u4E91\u76D8\u8BF7\u6C42 URL \u65E0\u6548");
  }
  if (parsed.protocol !== "https:") throw new Error("\u4E91\u76D8\u8BF7\u6C42\u5FC5\u987B\u4F7F\u7528 HTTPS");
  if (parsed.username || parsed.password || parsed.port) throw new Error("\u4E91\u76D8\u8BF7\u6C42\u4E3B\u673A\u4E0D\u5728\u5141\u8BB8\u5217\u8868");
  const host = parsed.hostname.toLowerCase();
  const allowed = allowedHosts.some((name) => host === name.toLowerCase()) || allowedSuffixes.some((suffix) => host.endsWith(suffix.toLowerCase()));
  if (!allowed) throw new Error(`\u4E91\u76D8\u8BF7\u6C42\u4E3B\u673A\u4E0D\u5728\u5141\u8BB8\u5217\u8868\uFF1A${host}`);
  return parsed;
}
function buildFormUrlEncoded(values) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) params.set(key, value);
  return params.toString();
}
function extractSetCookieValues(header) {
  if (!header) return [];
  return header.split(/[\r\n]+/).flatMap((line) => line.split(/,\s*(?=[!#$%&'*+.^_`|~0-9A-Za-z-]+=)/)).map((line) => line.split(";")[0]?.trim() ?? "").filter((pair) => /^[!#$%&'*+.^_`|~0-9A-Za-z-]+=/.test(pair));
}
function utf8ToBase64(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

// src/baidu/auth.ts
var OAUTH_HOSTS = ["openapi.baidu.com"];
var TOKEN_URL = "https://openapi.baidu.com/oauth/2.0/token";
var AUTHORIZE_URL = "https://openapi.baidu.com/oauth/2.0/authorize";
var BaiduAuthenticationError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "BaiduAuthenticationError";
  }
};
function getBaiduAuthorizationUrl(appKey, redirectUri = "oob") {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", appKey.trim());
  url.searchParams.set("redirect_uri", redirectUri.trim());
  url.searchParams.set("scope", "basic,netdisk");
  url.searchParams.set("display", "page");
  return url.toString();
}
async function postToken(body, http) {
  assertAllowedUrl(TOKEN_URL, OAUTH_HOSTS);
  const response = await http.request({
    url: TOKEN_URL,
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: buildFormUrlEncoded(body)
  });
  const data = response.json();
  if (data.error) {
    throw new BaiduAuthenticationError(`\u767E\u5EA6\u6388\u6743\u5931\u8D25\uFF1A${String(data.error_description ?? data.error)}`);
  }
  if (typeof data.access_token !== "string" || !data.access_token) {
    throw new BaiduAuthenticationError("\u767E\u5EA6\u672A\u8FD4\u56DE\u6709\u6548 Access Token");
  }
  const expiresIn = typeof data.expires_in === "number" && data.expires_in > 0 ? data.expires_in : 2592e3;
  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === "string" ? data.refresh_token : "",
    expiresAt: Date.now() + expiresIn * 1e3,
    ...typeof data.scope === "string" ? { scope: data.scope } : {}
  };
}
function exchangeBaiduCode(code, appKey, secretKey, http, redirectUri = "oob") {
  return postToken({
    grant_type: "authorization_code",
    code: code.trim(),
    client_id: appKey.trim(),
    client_secret: secretKey.trim(),
    redirect_uri: redirectUri.trim()
  }, http);
}
function refreshBaiduToken(refreshToken, appKey, secretKey, http) {
  return postToken({
    grant_type: "refresh_token",
    refresh_token: refreshToken.trim(),
    client_id: appKey.trim(),
    client_secret: secretKey.trim()
  }, http);
}

// src/hash.ts
function bytesToHex(input) {
  return Array.from(input, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function sha256Hex(input) {
  return bytesToHex(new Uint8Array(await subtle().digest("SHA-256", toBufferSource(input))));
}
async function sha1Hex(input) {
  return bytesToHex(new Uint8Array(await subtle().digest("SHA-1", toBufferSource(input))));
}
function subtle() {
  const cryptoApi = typeof globalThis === "undefined" ? void 0 : globalThis.crypto;
  if (!cryptoApi?.subtle) throw new Error("\u5F53\u524D\u8FD0\u884C\u73AF\u5883\u4E0D\u652F\u6301 Web Crypto\uFF08\u9700\u8981 HTTPS \u6216 Obsidian 1.11.4+\uFF09");
  return cryptoApi.subtle;
}
function toBufferSource(input) {
  return input.slice().buffer;
}
function md5Bytes(input) {
  const bitLength = BigInt(input.byteLength) * 8n;
  const paddedLength = Math.ceil((input.byteLength + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(input);
  padded[input.byteLength] = 128;
  for (let i = 0; i < 8; i += 1) {
    padded[paddedLength - 8 + i] = Number(bitLength >> BigInt(i * 8) & 0xffn);
  }
  const shifts = [
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21
  ];
  const constants = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0);
  let a0 = 1732584193;
  let b0 = 4023233417;
  let c0 = 2562383102;
  let d0 = 271733878;
  for (let offset = 0; offset < paddedLength; offset += 64) {
    const words = new Uint32Array(16);
    for (let i = 0; i < 16; i += 1) {
      const start = offset + i * 4;
      words[i] = (padded[start] | padded[start + 1] << 8 | padded[start + 2] << 16 | padded[start + 3] << 24) >>> 0;
    }
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i += 1) {
      let f;
      let g;
      if (i < 16) {
        f = b & c | ~b & d;
        g = i;
      } else if (i < 32) {
        f = d & b | ~d & c;
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = 7 * i % 16;
      }
      const sum = a + f + constants[i] + words[g] >>> 0;
      const rotated = rotateLeft(sum, shifts[i]);
      const nextB = b + rotated >>> 0;
      a = d;
      d = c;
      c = b;
      b = nextB;
    }
    a0 = a0 + a >>> 0;
    b0 = b0 + b >>> 0;
    c0 = c0 + c >>> 0;
    d0 = d0 + d >>> 0;
  }
  const out = new Uint8Array(16);
  [a0, b0, c0, d0].forEach((word, index) => {
    out[index * 4] = word & 255;
    out[index * 4 + 1] = word >>> 8 & 255;
    out[index * 4 + 2] = word >>> 16 & 255;
    out[index * 4 + 3] = word >>> 24 & 255;
  });
  return out;
}
function md5Hex(input) {
  return bytesToHex(md5Bytes(input));
}
function md5Base64(input) {
  let binary = "";
  for (const byte of md5Bytes(input)) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function rotateLeft(value, bits) {
  return (value << bits | value >>> 32 - bits) >>> 0;
}
var INITIAL_SHA1_STATE = Object.freeze({
  h0: 1732584193,
  h1: 4023233417,
  h2: 2562383102,
  h3: 271733878,
  h4: 3285377520
});
var SHA1_ROUND_CONSTANTS = [1518500249, 1859775393, 2400959708, 3395469782];
function updateSha1State(input, bytes) {
  if (bytes.byteLength % 64 !== 0) throw new Error("SHA-1 \u589E\u91CF\u72B6\u6001\u8981\u6C42\u8F93\u5165\u957F\u5EA6\u4E3A 64 \u5B57\u8282\u7684\u6574\u6570\u500D");
  const schedule = new Uint32Array(80);
  let { h0, h1, h2, h3, h4 } = input;
  for (let offset = 0; offset < bytes.byteLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      const start = offset + i * 4;
      schedule[i] = (bytes[start] << 24 | bytes[start + 1] << 16 | bytes[start + 2] << 8 | bytes[start + 3]) >>> 0;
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
      let f;
      let constant;
      if (i < 20) {
        f = b & c | ~b & d;
        constant = SHA1_ROUND_CONSTANTS[0];
      } else if (i < 40) {
        f = b ^ c ^ d;
        constant = SHA1_ROUND_CONSTANTS[1];
      } else if (i < 60) {
        f = b & c | b & d | c & d;
        constant = SHA1_ROUND_CONSTANTS[2];
      } else {
        f = b ^ c ^ d;
        constant = SHA1_ROUND_CONSTANTS[3];
      }
      const temp = rotateLeft(a, 5) + f + e + constant + schedule[i] >>> 0;
      e = d;
      d = c;
      c = rotateLeft(b, 30);
      b = a;
      a = temp;
    }
    h0 = h0 + a >>> 0;
    h1 = h1 + b >>> 0;
    h2 = h2 + c >>> 0;
    h3 = h3 + d >>> 0;
    h4 = h4 + e >>> 0;
  }
  return { h0, h1, h2, h3, h4 };
}
function encodeSha1HashContext(state, processedBytes) {
  if (!Number.isSafeInteger(processedBytes) || processedBytes < 0) throw new Error("\u4E0A\u4F20\u8FDB\u5EA6\u65E0\u6548");
  if (processedBytes === 0) return "";
  const bitLength = BigInt(processedBytes) * 8n;
  const payload = {
    hash_type: "sha1",
    h0: String(state.h0 >>> 0),
    h1: String(state.h1 >>> 0),
    h2: String(state.h2 >>> 0),
    h3: String(state.h3 >>> 0),
    h4: String(state.h4 >>> 0),
    Nl: String(bitLength & 0xffffffffn),
    Nh: String(bitLength >> 32n & 0xffffffffn),
    data: "",
    num: "0"
  };
  return btoa(JSON.stringify(payload));
}

// src/upload-session.ts
function isUsableUploadSession(session, provider, path, fingerprint2, size, credentialFingerprint) {
  return !!session && session.provider === provider && session.path === path && session.fingerprint === fingerprint2 && session.size === size && session.credentialFingerprint === credentialFingerprint && (provider === "baidu" ? !!session.baidu?.uploadId : !!session.quark?.uploadId);
}

// src/baidu/client.ts
var API_HOSTS = ["pan.baidu.com", "pcs.baidu.com"];
var PAN_API = "https://pan.baidu.com/rest/2.0/xpan";
var PCS_UPLOAD = "https://pcs.baidu.com/rest/2.0/pcs/superfile2";
var CHUNK_SIZE = 2 * 1024 * 1024;
var API_TIMEOUT_MS = 3e4;
var TRANSFER_TIMEOUT_MS = 12e4;
var MAX_ATTEMPTS = 3;
var REFRESH_MARGIN_MS = 5 * 60 * 1e3;
var DOWNLOAD_USER_AGENT = "pan.baidu.com";
var LIST_CONCURRENCY = 4;
var DIR_LIST_CACHE_TTL_MS = 3e4;
var DIR_LIST_CACHE_MAX = 256;
var BaiduCloudProvider = class {
  constructor(http, options) {
    this.http = http;
    this.options = options;
    this.id = "baidu";
    this.dirListCache = /* @__PURE__ */ new Map();
    this.refreshChain = Promise.resolve("");
    this.appKey = options.appKey;
    this.secretKey = options.secretKey;
    this.accessToken = options.accessToken;
    this.refreshToken = options.refreshToken;
    this.tokenExpiresAt = options.tokenExpiresAt;
    this.root = normalizeBasePath(options.remoteBasePath);
    this.retryDelayMs = options.retryDelayMs ?? 500;
  }
  async checkConnection() {
    const token = await this.ensureFreshToken();
    const url = `${PAN_API}/nas?method=uinfo&access_token=${encodeURIComponent(token)}`;
    const data = this.readJson(await this.get(url));
    if (data.errno !== 0) throw this.authOrError(data.errno, "\u767E\u5EA6\u8D26\u53F7\u4FE1\u606F\u8BFB\u53D6\u5931\u8D25");
    const name = typeof data.netdisk_name === "string" && data.netdisk_name ? data.netdisk_name : typeof data.baidu_name === "string" ? data.baidu_name : void 0;
    return {
      accountId: typeof data.user_id === "number" ? String(data.user_id) : void 0,
      displayName: name
    };
  }
  async ensureRoot() {
    await this.ensureFreshToken();
    const parts = this.root.split("/").filter(Boolean);
    if (parts.length < 2 || parts[0] !== "apps") {
      throw new Error("\u767E\u5EA6\u7F51\u76D8\u6839\u76EE\u5F55\u5FC5\u987B\u4F4D\u4E8E\u5E94\u7528\u76EE\u5F55\u5185\uFF0C\u4F8B\u5982 /apps/<\u5F00\u653E\u5E73\u53F0\u5E94\u7528\u540D\u79F0>/obsidian");
    }
    let current = "";
    for (let index = 0; index < parts.length; index += 1) {
      if (index === 0) {
        current = "/apps";
        continue;
      }
      current += `/${parts[index]}`;
      const data = this.readJson(await this.postForm(`${PAN_API}/file?method=create`, {
        path: current,
        size: "0",
        isdir: "1",
        rtype: "0"
      }));
      if (data.errno !== 0 && data.errno !== -8) {
        throw this.authOrError(data.errno, `\u521B\u5EFA\u767E\u5EA6\u7F51\u76D8\u76EE\u5F55\u5931\u8D25\uFF1A${current}`);
      }
    }
    return this.root;
  }
  async listAll() {
    const token = await this.ensureFreshToken();
    const pending = [{ path: this.root, prefix: "" }];
    const visited = /* @__PURE__ */ new Set();
    const result = [];
    let scanned = 0;
    let cursor = 0;
    while (cursor < pending.length) {
      const end = Math.min(cursor + LIST_CONCURRENCY, pending.length);
      const slice = pending.slice(cursor, end);
      cursor = end;
      const batch = slice.filter((dir) => {
        if (visited.has(dir.path)) return false;
        visited.add(dir.path);
        return true;
      });
      if (batch.length === 0) continue;
      const pages = await Promise.all(batch.map((dir) => this.listDirectoryOnce(dir, token)));
      for (const page of pages) {
        result.push(...page.objects);
        for (const subdir of page.subdirs) {
          if (!visited.has(subdir.path)) pending.push(subdir);
        }
      }
      scanned += batch.length;
      this.options.onListProgress?.(result.length, scanned);
    }
    return result;
  }
  async listDirectoryOnce(directory, token) {
    const { path: dirPath, prefix } = directory;
    const objects = [];
    const subdirs = [];
    let start = 0;
    const seenPages = /* @__PURE__ */ new Set();
    while (true) {
      const url = `${PAN_API}/file?method=list&dir=${encodeURIComponent(dirPath)}&start=${start}&limit=1000&web=1&access_token=${encodeURIComponent(token)}`;
      const data = this.readJson(await this.get(url));
      if (data.errno === -9 && dirPath === this.root && start === 0) return { objects, subdirs };
      if (data.errno !== 0 || !Array.isArray(data.list)) {
        throw this.authOrError(data.errno, `\u767E\u5EA6\u76EE\u5F55\u5217\u4E3E\u5931\u8D25\uFF1A${dirPath}`);
      }
      const items = data.list;
      const signature = JSON.stringify(items.map((item) => item.path));
      if (items.length > 0 && seenPages.has(signature)) {
        throw new Error("\u767E\u5EA6\u5206\u9875\u8FD4\u56DE\u91CD\u590D\u5185\u5BB9\uFF0C\u5DF2\u6682\u505C\u540C\u6B65\u4EE5\u9632\u8BEF\u5224\u5220\u9664");
      }
      seenPages.add(signature);
      for (const item of items) {
        if (!item || typeof item.path !== "string" || !item.path.startsWith(`${dirPath}/`)) {
          throw new Error("\u767E\u5EA6\u76EE\u5F55\u8FD4\u56DE\u8D8A\u754C\u8DEF\u5F84\uFF0C\u5DF2\u6682\u505C\u540C\u6B65");
        }
        const rest = item.path.slice(dirPath.length + 1);
        if (!rest || Number(item.isdir) !== 1 && rest.includes("/")) {
          throw new Error("\u767E\u5EA6\u76EE\u5F55\u8FD4\u56DE\u975E\u6CD5\u6761\u76EE\uFF0C\u5DF2\u6682\u505C\u540C\u6B65");
        }
        const relative = prefix ? `${prefix}/${rest}` : rest;
        if (Number(item.isdir) === 1) {
          subdirs.push({ path: item.path, prefix: relative });
        } else {
          objects.push({
            path: relative,
            size: Number(item.size ?? 0),
            updatedAt: typeof item.server_mtime === "number" ? item.server_mtime * 1e3 : void 0,
            hash: typeof item.md5 === "string" && /^[a-f\d]{32}$/i.test(item.md5) ? item.md5.toLowerCase() : void 0
          });
        }
      }
      if (data.has_more !== 1 && items.length < 1e3) break;
      if (items.length === 0) throw new Error("\u767E\u5EA6\u5206\u9875\u7F3A\u5C11\u5185\u5BB9\uFF0C\u5DF2\u6682\u505C\u540C\u6B65");
      start += items.length;
    }
    return { objects, subdirs };
  }
  invalidateDirList(remotePath) {
    const parent = parentOf(remotePath);
    for (const key of this.dirListCache.keys()) {
      if (key === remotePath || key === parent || key.startsWith(`${remotePath}/`)) {
        this.dirListCache.delete(key);
      }
    }
  }
  async listParentItems(dirPath, token) {
    const cached = this.dirListCache.get(dirPath);
    if (cached && cached.expiresAt > Date.now()) return cached.items;
    const listed = this.readJson(await this.get(
      `${PAN_API}/file?method=list&dir=${encodeURIComponent(dirPath)}&start=0&limit=1000&web=1&access_token=${encodeURIComponent(token)}`
    ));
    if (listed.errno !== 0 || !Array.isArray(listed.list)) {
      throw this.authOrError(listed.errno, `\u767E\u5EA6\u8BFB\u53D6\u6587\u4EF6\u4FE1\u606F\u5931\u8D25\uFF1A${dirPath}`);
    }
    const items = listed.list;
    if (this.dirListCache.size >= DIR_LIST_CACHE_MAX) {
      const oldest = this.dirListCache.keys().next().value;
      if (oldest !== void 0) this.dirListCache.delete(oldest);
    }
    this.dirListCache.set(dirPath, { expiresAt: Date.now() + DIR_LIST_CACHE_TTL_MS, items });
    return items;
  }
  async read(relativePath) {
    const token = await this.ensureFreshToken();
    const remotePath = this.toRemotePath(relativePath);
    const items = await this.listParentItems(parentOf(remotePath), token);
    const match = items.find((item) => item.path === remotePath);
    if (!match || Number(match.isdir) !== 0) throw new Error(`\u767E\u5EA6\u4E2D\u672A\u627E\u5230\u6587\u4EF6\uFF1A${relativePath}`);
    const metas = this.readJson(await this.get(
      `${PAN_API}/multimedia?method=filemetas&fsids=[${match.fs_id}]&dlink=1&access_token=${encodeURIComponent(token)}`
    ));
    if (metas.errno !== 0 || !Array.isArray(metas.list) || typeof metas.list[0]?.dlink !== "string") {
      throw this.authOrError(metas.errno, `\u767E\u5EA6\u83B7\u53D6\u4E0B\u8F7D\u94FE\u63A5\u5931\u8D25\uFF1A${relativePath}`);
    }
    const dlink = String(metas.list[0].dlink);
    const downloadUrl = dlink.includes("?") ? `${dlink}&access_token=${encodeURIComponent(token)}` : `${dlink}?access_token=${encodeURIComponent(token)}`;
    assertAllowedUrl(downloadUrl, ["d.pcs.baidu.com"], [".baidu.com"]);
    const expectedSize = Number(match.size ?? 0);
    const bytes = await this.downloadWithRanges(downloadUrl, expectedSize);
    if (bytes.byteLength !== expectedSize) {
      throw new Error(`\u767E\u5EA6\u4E0B\u8F7D\u957F\u5EA6\u4E0D\u5339\u914D\uFF1A${relativePath}`);
    }
    return bytes;
  }
  async write(relativePath, content, options) {
    await this.ensureFreshToken();
    const remotePath = this.toRemotePath(relativePath);
    if (options?.overwrite) await this.delete(relativePath);
    const chunks = [];
    const blockList = [];
    for (let offset = 0; offset < content.byteLength; offset += CHUNK_SIZE) {
      const chunk = content.subarray(offset, Math.min(offset + CHUNK_SIZE, content.byteLength));
      chunks.push(chunk);
      blockList.push(md5Hex(chunk));
    }
    if (chunks.length === 0) {
      chunks.push(new Uint8Array(0));
      blockList.push(md5Hex(new Uint8Array(0)));
    }
    const contentHash = await sha256Hex(content);
    const credential = this.options.credentialFingerprint ?? "";
    const stored = this.options.getUploadSession?.(relativePath);
    const resumable = isUsableUploadSession(stored, "baidu", relativePath, contentHash, content.byteLength, credential) && stored?.baidu?.chunkSize === CHUNK_SIZE && stored.baidu.blockList.length === blockList.length && stored.baidu.blockList.every((value, index) => value === blockList[index]) ? stored : void 0;
    let uploadId;
    let missing;
    if (resumable?.baidu) {
      try {
        const resumed = this.readJson(await this.postForm(`${PAN_API}/file?method=precreate`, {
          path: remotePath,
          size: String(content.byteLength),
          isdir: "0",
          autoinit: "1",
          rtype: "0",
          uploadid: resumable.baidu.uploadId,
          block_list: JSON.stringify(blockList)
        }));
        if (resumed.errno === 0 && resumed.return_type === 2) {
          await this.options.onUploadSessionChange?.(relativePath, null);
          return;
        }
        if (resumed.errno === 0 && resumed.return_type === 1 && resumed.uploadid === resumable.baidu.uploadId && Array.isArray(resumed.block_list)) {
          uploadId = resumable.baidu.uploadId;
          missing = resumed.block_list;
        }
      } catch {
      }
    }
    if (!uploadId) {
      if (resumable) await this.options.onUploadSessionChange?.(relativePath, null);
      const precreate = this.readJson(await this.postForm(`${PAN_API}/file?method=precreate`, {
        path: remotePath,
        size: String(content.byteLength),
        isdir: "0",
        autoinit: "1",
        rtype: "0",
        block_list: JSON.stringify(blockList)
      }));
      if (precreate.errno !== 0) {
        if (precreate.errno === -8) return;
        throw this.authOrError(precreate.errno, `\u767E\u5EA6\u9884\u521B\u5EFA\u5931\u8D25\uFF1A${relativePath}`);
      }
      if (precreate.return_type === 2) {
        this.invalidateDirList(remotePath);
        return;
      }
      if (precreate.return_type !== 1 || typeof precreate.uploadid !== "string") {
        throw new Error(`\u767E\u5EA6\u9884\u521B\u5EFA\u8FD4\u56DE\u5F02\u5E38\uFF1A${relativePath}`);
      }
      uploadId = String(precreate.uploadid);
      missing = precreate.block_list;
      await this.options.onUploadSessionChange?.(relativePath, {
        provider: "baidu",
        path: relativePath,
        fingerprint: contentHash,
        size: content.byteLength,
        credentialFingerprint: credential,
        baidu: { uploadId, blockList, chunkSize: CHUNK_SIZE },
        updatedAt: Date.now()
      });
    }
    if (!Array.isArray(missing) || missing.some((index) => !Number.isInteger(index) || index < 0 || index >= chunks.length)) {
      throw new Error(`\u767E\u5EA6\u8FD4\u56DE\u7684\u5206\u7247\u5217\u8868\u65E0\u6548\uFF1A${relativePath}`);
    }
    for (const partseq of missing) {
      await this.uploadChunk(remotePath, uploadId, partseq, chunks[partseq]);
    }
    const committed = this.readJson(await this.postForm(`${PAN_API}/file?method=create`, {
      path: remotePath,
      size: String(content.byteLength),
      isdir: "0",
      rtype: "0",
      uploadid: uploadId,
      block_list: JSON.stringify(blockList)
    }));
    if (committed.errno !== 0) {
      if (committed.errno === -8) {
        await this.options.onUploadSessionChange?.(relativePath, null);
        return;
      }
      throw this.authOrError(committed.errno, `\u767E\u5EA6\u63D0\u4EA4\u6587\u4EF6\u5931\u8D25\uFF1A${relativePath}`);
    }
    if (!committed.fs_id) throw new Error(`\u767E\u5EA6\u63D0\u4EA4\u54CD\u5E94\u7F3A\u5C11\u6587\u4EF6\u6807\u8BC6\uFF1A${relativePath}`);
    await this.options.onUploadSessionChange?.(relativePath, null);
    this.invalidateDirList(remotePath);
  }
  async delete(relativePath) {
    await this.ensureFreshToken();
    const remotePath = this.toRemotePath(relativePath);
    if (remotePath === this.root) throw new Error("\u7981\u6B62\u5220\u9664\u767E\u5EA6\u7F51\u76D8\u540C\u6B65\u6839\u76EE\u5F55");
    const response = await this.postForm(`${PAN_API}/file?method=filemanager&opera=delete`, {
      async: "0",
      filelist: JSON.stringify([remotePath])
    });
    const data = this.readJson(response);
    if (data.errno !== 0 && data.errno !== -9 && data.errno !== 31066) {
      throw this.authOrError(data.errno, `\u767E\u5EA6\u5220\u9664\u5931\u8D25\uFF1A${relativePath}`, response);
    }
    if (Array.isArray(data.info)) {
      const item = data.info.find(
        (entry) => entry !== null && typeof entry === "object" && entry.path === remotePath
      );
      if (item && Number(item.errno) !== 0 && Number(item.errno) !== -9 && Number(item.errno) !== 31066) {
        throw this.authOrError(item.errno, `\u767E\u5EA6\u5220\u9664\u5931\u8D25\uFF1A${relativePath}`, response);
      }
    }
    this.invalidateDirList(remotePath);
  }
  async uploadChunk(remotePath, uploadId, partseq, chunk) {
    const token = await this.ensureFreshToken();
    const url = `${PCS_UPLOAD}?method=upload&type=tmpfile&path=${encodeURIComponent(remotePath)}&uploadid=${encodeURIComponent(uploadId)}&partseq=${partseq}&access_token=${encodeURIComponent(token)}`;
    assertAllowedUrl(url, ["pcs.baidu.com"]);
    const boundary = `----DCSBoundary${Math.random().toString(36).slice(2)}`;
    const encoder = new TextEncoder();
    const prefix = encoder.encode(
      `--${boundary}\r
Content-Disposition: form-data; name="file"; filename="chunk_${partseq}"\r
Content-Type: application/octet-stream\r
\r
`
    );
    const suffix = encoder.encode(`\r
--${boundary}--\r
`);
    const body = new Uint8Array(prefix.byteLength + chunk.byteLength + suffix.byteLength);
    body.set(prefix, 0);
    body.set(chunk, prefix.byteLength);
    body.set(suffix, prefix.byteLength + chunk.byteLength);
    const response = await this.requestWithRetry({
      url,
      method: "POST",
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
      body,
      timeoutMs: TRANSFER_TIMEOUT_MS
    });
    const data = this.readJson(response);
    if (data.errno !== 0 && data.errno !== void 0) {
      throw this.authOrError(data.errno, `\u767E\u5EA6\u5206\u7247 ${partseq} \u4E0A\u4F20\u5931\u8D25`);
    }
  }
  async downloadWithRanges(url, expectedSize) {
    if (expectedSize <= CHUNK_SIZE) {
      const response = await this.requestWithRetry({
        url,
        method: "GET",
        headers: { "User-Agent": DOWNLOAD_USER_AGENT },
        timeoutMs: TRANSFER_TIMEOUT_MS
      });
      if (response.status >= 200 && response.status < 300) return response.data;
      throw new Error(`\u767E\u5EA6\u4E0B\u8F7D\u5931\u8D25\uFF08HTTP ${response.status}\uFF09`);
    }
    const first = await this.requestWithRetry({
      url,
      method: "GET",
      headers: { "User-Agent": DOWNLOAD_USER_AGENT, Range: `bytes=0-${CHUNK_SIZE - 1}` },
      throw: false,
      timeoutMs: TRANSFER_TIMEOUT_MS
    });
    if (first.status === 200) return first.data;
    if (first.status !== 206) throw new Error(`\u767E\u5EA6\u5206\u7247\u4E0B\u8F7D\u5931\u8D25\uFF08HTTP ${first.status}\uFF09`);
    const contentRange = first.headers["content-range"] ?? first.headers["Content-Range"];
    const total = contentRange ? Number(/\/(\d+)$/.exec(contentRange)?.[1] ?? NaN) : NaN;
    if (!Number.isSafeInteger(total) || total <= 0) {
      const response = await this.requestWithRetry({
        url,
        method: "GET",
        headers: { "User-Agent": DOWNLOAD_USER_AGENT },
        timeoutMs: TRANSFER_TIMEOUT_MS
      });
      return response.data;
    }
    const result = new Uint8Array(total);
    result.set(first.data, 0);
    for (let offset = first.data.byteLength; offset < total; offset += CHUNK_SIZE) {
      const end = Math.min(offset + CHUNK_SIZE - 1, total - 1);
      const part = await this.requestWithRetry({
        url,
        method: "GET",
        headers: { "User-Agent": DOWNLOAD_USER_AGENT, Range: `bytes=${offset}-${end}` },
        timeoutMs: TRANSFER_TIMEOUT_MS
      });
      if (part.status !== 206 || part.data.byteLength !== end - offset + 1) {
        throw new Error(`\u767E\u5EA6\u5206\u7247\u4E0B\u8F7D\u4E0D\u5B8C\u6574\uFF08HTTP ${part.status}\uFF09`);
      }
      result.set(part.data, offset);
    }
    return result;
  }
  async ensureFreshToken() {
    if (this.tokenExpiresAt - Date.now() > REFRESH_MARGIN_MS) return this.accessToken;
    const previous = this.refreshChain.catch(() => this.accessToken);
    this.refreshChain = previous.then(async () => {
      if (this.tokenExpiresAt - Date.now() > REFRESH_MARGIN_MS) return this.accessToken;
      if (!this.refreshToken || !this.appKey || !this.secretKey) {
        if (this.tokenExpiresAt <= Date.now()) throw new BaiduAuthenticationError("\u767E\u5EA6\u6388\u6743\u5DF2\u8FC7\u671F\uFF0C\u8BF7\u91CD\u65B0\u6388\u6743");
        return this.accessToken;
      }
      try {
        const tokens = await refreshBaiduToken(this.refreshToken, this.appKey, this.secretKey, this.http);
        this.accessToken = tokens.accessToken;
        this.refreshToken = tokens.refreshToken || this.refreshToken;
        this.tokenExpiresAt = tokens.expiresAt;
        await this.options.onTokenRefreshed?.({
          accessToken: this.accessToken,
          refreshToken: this.refreshToken,
          expiresAt: this.tokenExpiresAt
        });
        return this.accessToken;
      } catch (error) {
        if (this.tokenExpiresAt <= Date.now()) {
          throw new BaiduAuthenticationError("\u767E\u5EA6\u6388\u6743\u7EED\u671F\u5931\u8D25\uFF0C\u8BF7\u91CD\u65B0\u6388\u6743");
        }
        return this.accessToken;
      }
    });
    return this.refreshChain;
  }
  toRemotePath(relativePath) {
    if (!relativePath || relativePath.startsWith("/") || relativePath.includes("\\") || relativePath.includes("..")) {
      throw new Error("\u4E91\u7AEF\u5BF9\u8C61\u8DEF\u5F84\u65E0\u6548");
    }
    return `${this.root}/${relativePath}`;
  }
  get(url) {
    assertAllowedUrl(url, API_HOSTS, [".baidu.com"]);
    return this.requestWithRetry({ url, method: "GET", timeoutMs: API_TIMEOUT_MS });
  }
  async postForm(url, values) {
    const token = await this.ensureFreshToken();
    const withToken = `${url}${url.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(token)}`;
    assertAllowedUrl(withToken, API_HOSTS, [".baidu.com"]);
    return this.http.request({
      url: withToken,
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: buildFormUrlEncoded(values),
      timeoutMs: API_TIMEOUT_MS
    });
  }
  /**
   * Retry idempotent requests on timeout, network failure, or HTTP 408/429/5xx.
   * Baidu business errno values (auth, quota, invalid path, ...) are parsed by
   * callers after a valid JSON response and are never retried here.
   */
  async requestWithRetry(request) {
    let lastError;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      try {
        const response = await this.http.request(request);
        if (isRetryableStatus(response.status)) {
          lastError = new Error(`\u767E\u5EA6\u8BF7\u6C42\u5931\u8D25\uFF08HTTP ${response.status} \xB7 ${describeEndpoint(request.url)}\uFF09`);
          if (attempt === MAX_ATTEMPTS - 1) throw lastError;
        } else {
          return response;
        }
      } catch (error) {
        if (!isTransientTransferError(error) || attempt === MAX_ATTEMPTS - 1) throw error;
        lastError = error;
      }
      if (this.retryDelayMs > 0) await delay(this.retryDelayMs * (attempt + 1));
    }
    throw lastError instanceof Error ? lastError : new Error(`\u767E\u5EA6\u8BF7\u6C42\u5931\u8D25 \xB7 ${describeEndpoint(request.url)}`);
  }
  readJson(response) {
    let text = "";
    try {
      text = response.text();
      const value = JSON.parse(text);
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch {
      const snippet = text.trim().slice(0, 160) || "(\u7A7A)";
      throw new Error(`\u767E\u5EA6\u54CD\u5E94\u65E0\u6CD5\u89E3\u6790\uFF08HTTP ${response.status ?? "?"}\uFF0C\u5185\u5BB9\uFF1A${snippet}\uFF09\uFF0C\u5DF2\u6682\u505C\u540C\u6B65`);
    }
  }
  authOrError(errno, prefix, response) {
    const code = Number(errno);
    if (errno === void 0 || errno === null || errno === "" || !Number.isFinite(code)) {
      const detail = this.describeUnexpectedResponse(response);
      return new Error(
        `${prefix}\uFF08\u672A\u8FD4\u56DE errno${detail ? `\uFF0C${detail}` : ""}\uFF09\uFF1A\u8BF7\u786E\u8BA4\u6388\u6743 scope \u5305\u542B basic,netdisk\uFF0C\u4E14\u6839\u76EE\u5F55\u4F4D\u4E8E /apps/<\u5F00\u653E\u5E73\u53F0\u5E94\u7528\u540D\u79F0>/ \u4E0B`
      );
    }
    if (code === 20020) {
      return new Error(
        `${prefix}\uFF08errno 20020\uFF09\uFF1A\u76EE\u5F55\u4E0D\u5728\u5F53\u524D\u767E\u5EA6\u5F00\u653E\u5E73\u53F0\u5E94\u7528\u7684\u53EF\u8BBF\u95EE\u8303\u56F4\u5185\uFF0C\u8BF7\u628A\u300C\u7F51\u76D8\u7AEF\u6839\u76EE\u5F55\u300D\u6539\u4E3A /apps/<\u5F00\u653E\u5E73\u53F0\u63A7\u5236\u53F0\u767B\u8BB0\u7684\u5E94\u7528\u540D\u79F0>/...`
      );
    }
    if (code === -6 || code === 110 || code === 111 || code === 20016 || code === 20017 || code === 31045) {
      return new BaiduAuthenticationError(
        `${prefix}\uFF08errno ${String(errno)}\uFF09\uFF1A\u767E\u5EA6\u7F51\u76D8\u9274\u6743\u5931\u8D25\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u6388\u6743\u7F51\u9875\u5B8C\u6574\u6388\u6743\uFF08scope \u9700\u5305\u542B basic,netdisk\uFF09\uFF0C\u5E76\u786E\u8BA4\u6839\u76EE\u5F55\u5728 /apps/<\u5F00\u653E\u5E73\u53F0\u5E94\u7528\u540D\u79F0>/ \u4E0B`
      );
    }
    return new Error(`${prefix}\uFF08errno ${String(errno)}\uFF09`);
  }
  describeUnexpectedResponse(response) {
    if (!response) return "";
    let text = "";
    try {
      text = response.text().trim();
    } catch {
      return `HTTP ${response.status ?? "?"}`;
    }
    try {
      const data = JSON.parse(text);
      const code = data.error_code ?? data.error ?? data.errcode;
      const message = data.error_msg ?? data.error_description ?? data.msg;
      if (code !== void 0 || message !== void 0) {
        return `HTTP ${response.status ?? "?"}\uFF0Cerror_code ${String(code ?? "\u672A\u77E5")}` + (message ? `\uFF1A${String(message)}` : "");
      }
    } catch {
    }
    return `HTTP ${response.status ?? "?"}\uFF0C\u54CD\u5E94 ${text.slice(0, 160) || "(\u7A7A)"}`;
  }
};
function normalizeBasePath(input) {
  const cleaned = input.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!cleaned || cleaned.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new Error("\u767E\u5EA6\u7F51\u76D8\u6839\u76EE\u5F55\u65E0\u6548\uFF0C\u8BF7\u586B\u5199\u4E13\u7528\u76EE\u5F55\u5982 /apps/obsidian-dual-sync");
  }
  return `/${cleaned}`;
}
function parentOf(path) {
  const index = path.lastIndexOf("/");
  return index <= 0 ? "/" : path.slice(0, index);
}
function isRetryableStatus(status) {
  return status === 408 || status === 429 || status >= 500;
}
function isTransientTransferError(error) {
  const text = error instanceof Error ? error.message : String(error);
  return /请求超时|网络请求失败|ECONNRESET|ECONNREFUSED|ETIMEDOUT|socket hang up/i.test(text) || /HTTP (408|429|5\d\d)|status code (408|429|5\d\d)/.test(text);
}
function describeEndpoint(raw) {
  try {
    const url = new URL(raw);
    return `${url.hostname}${url.pathname}`;
  } catch {
    return raw.slice(0, 120);
  }
}
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// src/cloud-action-modal.ts
var import_obsidian = require("obsidian");
var CloudActionModal = class extends import_obsidian.Modal {
  constructor(options) {
    super(options.app);
    this.switching = false;
    this.opened = false;
    this.options = options;
  }
  onOpen() {
    super.onOpen();
    this.opened = true;
    this.render();
  }
  render() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("dcs-action-modal");
    const header = contentEl.createDiv("dcs-action-header");
    header.createEl("h3", { text: "Dual Cloud Sync" });
    if (this.options.onOpenSettings) {
      header.createEl("button", {
        cls: "dcs-action-settings-btn",
        text: "\u2699 \u540E\u7AEF\u914D\u7F6E"
      }).onclick = () => {
        this.close();
        void this.options.onOpenSettings?.();
      };
    }
    const providerRow = contentEl.createDiv("dcs-action-provider");
    providerRow.createSpan({ text: "\u540C\u6B65\u540E\u7AEF" });
    const selector = providerRow.createEl("select", { cls: "dcs-action-provider-select" });
    for (const [id, label] of [
      ["baidu", "\u767E\u5EA6\u7F51\u76D8\uFF08\u5B98\u65B9 OpenAPI\uFF09"],
      ["quark", "\u5938\u514B\u7F51\u76D8\uFF08Web API\uFF09"]
    ]) {
      const option = selector.createEl("option");
      option.value = id;
      option.textContent = label;
    }
    selector.value = this.options.provider;
    selector.onchange = () => {
      const next = selector.value;
      if (this.switching || next === this.options.provider) return;
      this.switching = true;
      this.options.provider = next;
      setTimeout(() => {
        this.switching = false;
        if (!this.opened) return;
        this.render();
        void this.options.onSelectProvider?.(next);
      }, 0);
    };
    const lastSyncedLabel = typeof this.options.lastSyncedLabel === "function" ? this.options.lastSyncedLabel() : this.options.lastSyncedLabel;
    contentEl.createDiv("dual-cloud-sync-hint").setText(
      `\u540C\u6B65\u65B9\u5F0F\uFF1A${this.options.modeLabel} \xB7 \u4E0A\u6B21\u540C\u6B65\uFF1A${lastSyncedLabel}\uFF1B\u4E24\u5957\u540E\u7AEF\u7684\u540C\u6B65\u57FA\u7EBF\u5F7C\u6B64\u9694\u79BB\u3002`
    );
    const syncBtn = contentEl.createDiv("dcs-action-card");
    syncBtn.createDiv("dcs-action-title").setText(
      this.options.syncActive ? "\u6062\u590D\u5F53\u524D\u540C\u6B65\u8FDB\u5EA6" : "\u7ACB\u5373\u540C\u6B65"
    );
    syncBtn.createDiv("dcs-action-desc").setText(
      this.options.syncActive ? "\u91CD\u65B0\u6253\u5F00\u6B63\u5728\u8FD0\u884C\u7684\u540C\u6B65\u8FDB\u5EA6\u7A97\u53E3\uFF0C\u4E0D\u4F1A\u91CD\u590D\u53D1\u8D77\u65B0\u4E00\u8F6E\u540C\u6B65\u3002" : "\u6309\u5F53\u524D\u540C\u6B65\u65B9\u5F0F\u6267\u884C\uFF1A\u540C\u6B65\u786E\u8BA4 \u2192 \u626B\u63CF\u8FDC\u7AEF\u76EE\u5F55 \u2192 \u540C\u6B65\u4EFB\u52A1\u5217\u8868 \u2192 \u6B63\u5728\u540C\u6B65\u6587\u4EF6\u3002"
    );
    syncBtn.onclick = () => this.choose("sync");
    const listBtn = contentEl.createDiv("dcs-action-card");
    listBtn.createDiv("dcs-action-title").setText("\u67E5\u770B\u8FDC\u7AEF\u6587\u4EF6\u6E05\u5355");
    listBtn.createDiv("dcs-action-desc").setText(
      "\u53EA\u8BFB\u53D6\u4E91\u7AEF\u6587\u4EF6\u540D\u4E0E\u5927\u5C0F\uFF0C\u52FE\u9009\u591A\u4E2A\u6587\u4EF6\u5939\u6216\u4EFB\u610F\u591A\u4E2A\u6587\u4EF6\u540E\u6309\u9700\u4E0B\u8F7D\u6B63\u6587\uFF0C\u4E0D\u81EA\u52A8\u62C9\u53D6\u5185\u5BB9\u3002"
    );
    listBtn.onclick = () => this.choose("remote-list");
    contentEl.createDiv("dcs-modal-row").createEl("button", { text: "\u53D6\u6D88" }).onclick = () => this.close();
  }
  onClose() {
    this.opened = false;
    this.contentEl.empty();
    super.onClose();
  }
  choose(action) {
    this.close();
    void this.options.onSelect(action);
  }
};

// src/config-share.ts
var CONFIG_PREFIX = "DCSYNC:v1:";
var PBKDF2_ITERATIONS = 6e5;
var SALT_BYTES = 16;
var IV_BYTES = 12;
var MIN_TAG_BYTES = 16;
var MAX_CODE_LENGTH = 65536;
function subtle2() {
  const api = globalThis.crypto;
  if (!api?.subtle) throw new Error("\u5F53\u524D\u8FD0\u884C\u73AF\u5883\u4E0D\u652F\u6301 Web Crypto\uFF08\u9700\u8981 HTTPS \u6216 Obsidian 1.11.4+\uFF09");
  return api.subtle;
}
function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 32768;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
function base64ToBytes(value) {
  let binary;
  try {
    binary = atob(value);
  } catch {
    throw new Error("\u914D\u5BF9\u7801 Base64 \u683C\u5F0F\u65E0\u6548\uFF0C\u8BF7\u68C0\u67E5\u662F\u5426\u5B8C\u6574\u590D\u5236");
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}
async function deriveKey(password, salt) {
  const material = await subtle2().importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return subtle2().deriveKey(
    { name: "PBKDF2", salt: salt.slice().buffer, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}
async function exportPairingCode(config, password) {
  const secret = password.trim();
  if (secret.length < 6) throw new Error("\u914D\u5BF9\u4FDD\u62A4\u5BC6\u7801\u81F3\u5C11\u9700\u8981 6 \u4E2A\u5B57\u7B26");
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveKey(secret, salt);
  const plain = new TextEncoder().encode(JSON.stringify(config));
  const cipher = new Uint8Array(await subtle2().encrypt(
    { name: "AES-GCM", iv: iv.slice().buffer },
    key,
    plain.slice().buffer
  ));
  const packed = new Uint8Array(salt.length + iv.length + cipher.length);
  packed.set(salt, 0);
  packed.set(iv, salt.length);
  packed.set(cipher, salt.length + iv.length);
  return CONFIG_PREFIX + bytesToBase64(packed);
}
async function importPairingCode(code, password) {
  const clean = code.trim();
  const secret = password.trim();
  if (!clean.startsWith(CONFIG_PREFIX)) {
    throw new Error("\u65E0\u6548\u7684\u914D\u5BF9\u7801\uFF1A\u5FC5\u987B\u4EE5 DCSYNC:v1: \u5F00\u5934");
  }
  if (secret.length < 6) throw new Error("\u914D\u5BF9\u4FDD\u62A4\u5BC6\u7801\u81F3\u5C11\u9700\u8981 6 \u4E2A\u5B57\u7B26");
  const payload = clean.slice(CONFIG_PREFIX.length);
  if (payload.length > MAX_CODE_LENGTH) throw new Error("\u914D\u5BF9\u7801\u8FC7\u957F\uFF0C\u5DF2\u62D2\u7EDD\u89E3\u6790");
  const packed = base64ToBytes(payload);
  const minimum = SALT_BYTES + IV_BYTES + MIN_TAG_BYTES;
  if (packed.length < minimum) throw new Error("\u914D\u5BF9\u7801\u5185\u5BB9\u4E0D\u5B8C\u6574\uFF0C\u5DF2\u62D2\u7EDD\u5BFC\u5165");
  const salt = packed.subarray(0, SALT_BYTES);
  const iv = packed.subarray(SALT_BYTES, SALT_BYTES + IV_BYTES);
  const cipher = packed.subarray(SALT_BYTES + IV_BYTES);
  const key = await deriveKey(secret, salt);
  let plain;
  try {
    plain = await subtle2().decrypt(
      { name: "AES-GCM", iv: iv.slice().buffer },
      key,
      cipher.slice().buffer
    );
  } catch {
    throw new Error("\u89E3\u5BC6\u5931\u8D25\uFF1A\u914D\u5BF9\u7801\u5DF2\u635F\u574F\u6216\u4FDD\u62A4\u5BC6\u7801\u4E0D\u6B63\u786E");
  }
  let parsed;
  try {
    parsed = JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new Error("\u914D\u5BF9\u7801\u89E3\u5BC6\u540E\u7684\u914D\u7F6E\u4E0D\u662F\u6709\u6548 JSON");
  }
  return validateShareableConfig(parsed);
}
function asString(value, field, maxLength = 4096) {
  if (typeof value !== "string" || value.length > maxLength) {
    throw new Error(`\u914D\u5BF9\u914D\u7F6E\u5B57\u6BB5\u65E0\u6548\uFF1A${field}`);
  }
  return value;
}
function asBoolean(value, field) {
  if (typeof value !== "boolean") throw new Error(`\u914D\u5BF9\u914D\u7F6E\u5B57\u6BB5\u65E0\u6548\uFF1A${field}`);
  return value;
}
function asInt(value, field, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`\u914D\u5BF9\u914D\u7F6E\u5B57\u6BB5\u65E0\u6548\uFF1A${field}`);
  }
  return value;
}
function validateShareableConfig(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("\u914D\u5BF9\u914D\u7F6E\u683C\u5F0F\u65E0\u6548");
  }
  const root = input;
  if (root.version !== 1) throw new Error("\u4E0D\u652F\u6301\u7684\u914D\u5BF9\u914D\u7F6E\u7248\u672C");
  if (root.provider !== "baidu" && root.provider !== "quark") throw new Error("\u914D\u5BF9\u914D\u7F6E\u7684\u4E91\u76D8\u540E\u7AEF\u65E0\u6548");
  const baidu = root.baidu;
  const quark = root.quark;
  const sync = root.sync;
  if (!baidu || typeof baidu !== "object" || !quark || typeof quark !== "object" || !sync || typeof sync !== "object") {
    throw new Error("\u914D\u5BF9\u914D\u7F6E\u7F3A\u5C11\u5FC5\u8981\u5206\u7EC4");
  }
  const patterns = sync.excludePatterns;
  if (!Array.isArray(patterns) || patterns.length > 100 || patterns.some((p) => typeof p !== "string" || p.length > 256)) {
    throw new Error("\u914D\u5BF9\u914D\u7F6E\u7684\u6392\u9664\u89C4\u5219\u65E0\u6548");
  }
  return {
    version: 1,
    provider: root.provider,
    baidu: {
      appKey: asString(baidu.appKey, "baidu.appKey", 256),
      secretKey: asString(baidu.secretKey, "baidu.secretKey", 512),
      remoteBasePath: asString(baidu.remoteBasePath, "baidu.remoteBasePath", 512),
      accessToken: asString(baidu.accessToken, "baidu.accessToken", 4096),
      refreshToken: asString(baidu.refreshToken, "baidu.refreshToken", 4096),
      tokenExpiresAt: asInt(baidu.tokenExpiresAt, "baidu.tokenExpiresAt", 0, Number.MAX_SAFE_INTEGER)
    },
    quark: {
      cookie: asString(quark.cookie, "quark.cookie", 8192),
      remoteDirName: asString(quark.remoteDirName, "quark.remoteDirName", 256)
    },
    sync: {
      syncOnStartup: asBoolean(sync.syncOnStartup, "sync.syncOnStartup"),
      autoSyncIntervalMinutes: asInt(sync.autoSyncIntervalMinutes, "sync.autoSyncIntervalMinutes", 0, 1440),
      syncOnModifyDebounceSeconds: asInt(sync.syncOnModifyDebounceSeconds, "sync.syncOnModifyDebounceSeconds", 0, 600),
      maxFileBytes: asInt(sync.maxFileBytes, "sync.maxFileBytes", 1024 * 1024, 1024 * 1024 * 1024),
      confirmBeforeFirstSync: asBoolean(sync.confirmBeforeFirstSync, "sync.confirmBeforeFirstSync"),
      excludePatterns: [...patterns]
    },
    exportedAt: asInt(root.exportedAt, "exportedAt", 0, Number.MAX_SAFE_INTEGER)
  };
}

// src/paths.ts
var CONFLICT_DIR = ".dual-cloud-sync-conflicts";
var TEMP_DIR = ".dual-cloud-sync-tmp";
var DEFAULT_EXCLUDES = [
  ".trash/",
  ".git/",
  ".DS_Store",
  "Thumbs.db",
  "desktop.ini",
  "*.tmp",
  "*.part"
];
var RESERVED_WINDOWS_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
var SAFE_ID_PATTERN = /^[\w-]{1,128}$/;
function hasAsciiControl(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}
function validateVaultPath(input) {
  if (typeof input !== "string" || !input || input.startsWith("/") || input.startsWith("\\")) {
    throw new Error("\u65E0\u6548\u7684\u540C\u6B65\u8DEF\u5F84");
  }
  if (input.includes("\\")) throw new Error("\u540C\u6B65\u8DEF\u5F84\u4E0D\u80FD\u5305\u542B Windows \u8DEF\u5F84\u5206\u9694\u7B26");
  const parts = input.split("/");
  for (const part of parts) {
    if (part.length === 0 || part === "." || part === ".." || /[<>:"|?*]/.test(part) || hasAsciiControl(part) || /[ .]$/.test(part) || RESERVED_WINDOWS_NAMES.test(part.normalize("NFKC").split(".")[0].trimEnd())) {
      throw new Error(`\u540C\u6B65\u8DEF\u5F84\u5305\u542B\u975E\u6CD5\u7247\u6BB5\uFF1A${part}`);
    }
  }
  const top = parts[0].normalize("NFKC").toLowerCase();
  if (top === CONFLICT_DIR || top === TEMP_DIR) {
    throw new Error("\u540C\u6B65\u8DEF\u5F84\u4E0D\u80FD\u6307\u5411\u672C\u5730\u51B2\u7A81\u6216\u4E34\u65F6\u76EE\u5F55");
  }
  return input;
}
function pathKey(path) {
  return path.replace(/\\/g, "/").normalize("NFKC").toLowerCase();
}
function isConfigPath(path, configDir) {
  const key = pathKey(path);
  const configKey = pathKey(configDir).replace(/\/$/, "");
  return !configKey || key === configKey || key.startsWith(`${configKey}/`);
}
function globToRegExp(pattern, dirOnly) {
  const matchAcrossDirectories = !pattern.includes("/");
  let body = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === "*") {
      if (pattern[i + 1] === "*") {
        i += 1;
        if (pattern[i + 1] === "/") {
          i += 1;
          body += "(?:.*/)?";
        } else {
          body += ".*";
        }
      } else {
        body += matchAcrossDirectories ? ".*" : "[^/]*";
      }
    } else if (char === "?") {
      body += matchAcrossDirectories ? "." : "[^/]";
    } else if ("\\^$+{}.()[]|".includes(char)) {
      body += `\\${char}`;
    } else {
      body += char;
    }
  }
  return new RegExp(`^${body}${dirOnly ? "(?:/|$)" : "$"}`);
}
function isExcludedPath(path, configDir, excludePatterns = []) {
  if (isConfigPath(path, configDir)) return true;
  const normalized = validateVaultPath(path);
  const key = pathKey(normalized);
  for (const raw of [...DEFAULT_EXCLUDES, ...excludePatterns]) {
    const pattern = raw.trim().replace(/^\/+|\/+$/g, "");
    if (!pattern) continue;
    const dirOnly = raw.trim().endsWith("/");
    if (globToRegExp(pattern, dirOnly).test(normalized) || globToRegExp(pattern, dirOnly).test(key)) {
      return true;
    }
  }
  return false;
}
function isSyncablePath(path, size, configDir, excludePatterns, maxFileBytes) {
  if (!Number.isSafeInteger(size) || size < 0 || size > maxFileBytes) return false;
  try {
    return !isExcludedPath(path, configDir, excludePatterns);
  } catch {
    return false;
  }
}
function conflictCopyPath(path, tag) {
  validateVaultPath(path);
  if (!/^[a-f\d]{8}(?:[a-f\d]{56})?$/i.test(tag)) throw new Error("\u51B2\u7A81\u7F16\u53F7\u65E0\u6548");
  const dot = path.lastIndexOf(".");
  const slash = path.lastIndexOf("/");
  const hasExtension = dot > slash + 1;
  const stem = hasExtension ? path.slice(0, dot) : path;
  const extension = hasExtension ? path.slice(dot) : "";
  const suffix = ` (conflict-${tag.slice(0, 8)})`;
  return `${CONFLICT_DIR}/${stem}${suffix}${extension}`;
}
function tempWritePath(path, nonce) {
  if (typeof path !== "string" || !path || path.startsWith("/") || path.includes("\\") || hasAsciiControl(path)) {
    throw new Error("\u65E0\u6548\u7684\u4E34\u65F6\u6587\u4EF6\u8DEF\u5F84");
  }
  if (!SAFE_ID_PATTERN.test(nonce)) throw new Error("\u4E34\u65F6\u6587\u4EF6\u6807\u8BC6\u65E0\u6548");
  const key = md5Hex(new TextEncoder().encode(pathKey(path))).slice(0, 16);
  return `${TEMP_DIR}/${key}-${nonce}.tmp`;
}

// src/obsidian-http.ts
var import_obsidian2 = require("obsidian");
var ObsidianHttpRequester = class {
  async request(request) {
    const headers = {};
    for (const [name, value] of Object.entries(request.headers ?? {})) {
      if (name.toLowerCase() === "content-length") continue;
      const clean = value.replace(/[\r\n\0]/g, "");
      if (clean) headers[name] = clean;
    }
    const timeoutMs = request.timeoutMs ?? 3e4;
    let timer;
    let response;
    try {
      response = await Promise.race([
        (0, import_obsidian2.requestUrl)({
          url: request.url,
          method: request.method,
          headers,
          body: request.body instanceof Uint8Array ? request.body.slice().buffer : request.body,
          throw: request.throw ?? false
        }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`\u8BF7\u6C42\u8D85\u65F6\uFF08${Math.round(timeoutMs / 1e3)} \u79D2\uFF09`)), timeoutMs);
        })
      ]);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`\u7F51\u7EDC\u8BF7\u6C42\u5931\u8D25\uFF08${request.method} ${describeUrl(request.url)}\uFF09\uFF1A${reason}`);
    } finally {
      if (timer !== void 0) clearTimeout(timer);
    }
    const responseHeaders = {};
    for (const [name, value] of Object.entries(response.headers ?? {})) {
      responseHeaders[name.toLowerCase()] = String(value);
    }
    const data = new Uint8Array(response.arrayBuffer);
    return {
      status: response.status,
      headers: responseHeaders,
      data,
      text: () => new TextDecoder().decode(data),
      json: () => JSON.parse(new TextDecoder().decode(data))
    };
  }
};
function describeUrl(raw) {
  try {
    const url = new URL(raw);
    return `${url.host}${url.pathname}`;
  } catch {
    return raw.slice(0, 120);
  }
}

// src/quark/login.ts
var UOP_ORIGIN = "https://uop.quark.cn";
var PAN_ORIGIN = "https://pan.quark.cn";
var QR_LOGIN_URL = "https://su.quark.cn/4_eMHBJ";
var CLIENT_ID = "532";
var API_VERSION = "1.2";
var QR_LIFETIME_MS = 5 * 60 * 1e3;
var LOGIN_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/3.14.2 Chrome/112.0.5615.165 Electron/24.1.3.8 Safari/537.36 Channel/pckk_other_ch";
var COOKIE_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,96}$/;
function normalizeQuarkCookie(input) {
  let raw = input.trim();
  if (/^cookie\s*:/i.test(raw)) raw = raw.replace(/^cookie\s*:/i, "").trim();
  if (!raw || /[\r\n]/.test(raw)) return void 0;
  const values = /* @__PURE__ */ new Map();
  for (const part of raw.split(";")) {
    const separator = part.indexOf("=");
    if (separator <= 0) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!/^__[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name) || !COOKIE_NAME.test(name) || !value || hasAsciiControl(value)) {
      continue;
    }
    values.set(name, value);
  }
  return values.has("__pus") || values.has("__puus") ? Array.from(values, ([name, value]) => `${name}=${value}`).join("; ") : void 0;
}
function extractQuarkCookie(header) {
  const values = /* @__PURE__ */ new Map();
  for (const pair of extractSetCookieValues(header)) {
    const separator = pair.indexOf("=");
    if (separator <= 0) continue;
    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    if (/^__[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name) && value && !hasAsciiControl(value)) {
      values.set(name, value);
    }
  }
  return values.has("__pus") || values.has("__puus") ? Array.from(values, ([name, value]) => `${name}=${value}`).join("; ") : void 0;
}
var QuarkQrLogin = class {
  constructor(http) {
    this.http = http;
  }
  async createSession(now = Date.now()) {
    const url = new URL(`${UOP_ORIGIN}/cas/ajax/getTokenForQrcodeLogin`);
    url.searchParams.set("client_id", CLIENT_ID);
    url.searchParams.set("v", API_VERSION);
    url.searchParams.set("request_id", randomId());
    const envelope = await this.requestJson(url.toString());
    if (statusCode(envelope) !== 2e6) throw new Error("\u5938\u514B\u672A\u80FD\u521B\u5EFA\u767B\u5F55\u4E8C\u7EF4\u7801");
    const token = findString(envelope, ["token"]);
    if (!token || token.length > 1024 || hasAsciiControl(token)) throw new Error("\u5938\u514B\u672A\u8FD4\u56DE\u6709\u6548\u4E8C\u7EF4\u7801\u51ED\u636E");
    const qrUrl = new URL(QR_LOGIN_URL);
    qrUrl.searchParams.set("token", token);
    qrUrl.searchParams.set("client_id", CLIENT_ID);
    qrUrl.searchParams.set("ssb", "weblogin");
    qrUrl.searchParams.set("uc_param_str", "");
    qrUrl.searchParams.set("uc_biz_str", "S:custom|OPT:SAREA@0|OPT:IMMERSIVE@1|OPT:BACK_BTN_STYLE@0");
    return { token, qrUrl: qrUrl.toString(), createdAt: now, expiresAt: now + QR_LIFETIME_MS };
  }
  async poll(session) {
    if (session.expiresAt <= Date.now()) return { state: "expired" };
    const url = new URL(`${UOP_ORIGIN}/cas/ajax/getServiceTicketByQrcodeToken`);
    url.searchParams.set("client_id", CLIENT_ID);
    url.searchParams.set("v", API_VERSION);
    url.searchParams.set("token", session.token);
    url.searchParams.set("request_id", randomId());
    const envelope = await this.requestJson(url.toString());
    const status = statusCode(envelope);
    if (status === 50004001) return { state: "pending" };
    if (status === 50004002) return { state: "expired" };
    if (status === 50004004) return { state: "cancelled" };
    if (status !== 2e6) throw new Error("\u5938\u514B\u4E8C\u7EF4\u7801\u767B\u5F55\u68C0\u67E5\u5931\u8D25");
    const ticket = findString(envelope, ["service_ticket", "serviceTicket"]);
    if (!ticket || ticket.length > 2048 || hasAsciiControl(ticket)) throw new Error("\u5938\u514B\u672A\u8FD4\u56DE\u6709\u6548\u767B\u5F55\u7968\u636E");
    return { state: "approved", serviceTicket: ticket };
  }
  async exchangeTicket(serviceTicket) {
    if (!serviceTicket || serviceTicket.length > 2048 || hasAsciiControl(serviceTicket)) {
      throw new Error("\u5938\u514B\u767B\u5F55\u7968\u636E\u65E0\u6548");
    }
    const url = new URL(`${PAN_ORIGIN}/account/info`);
    url.searchParams.set("st", serviceTicket);
    url.searchParams.set("lw", "scan");
    url.searchParams.set("fr", "pc");
    url.searchParams.set("platform", "pc");
    assertAllowedUrl(url.toString(), ["pan.quark.cn"]);
    const response = await this.http.request({
      url: url.toString(),
      method: "GET",
      headers: {
        Accept: "application/json, text/plain, */*",
        Origin: PAN_ORIGIN,
        Referer: `${PAN_ORIGIN}/`,
        "User-Agent": LOGIN_USER_AGENT
      }
    });
    if (response.status < 200 || response.status >= 300) throw new Error("\u5938\u514B\u767B\u5F55\u51ED\u636E\u4EA4\u6362\u5931\u8D25");
    const raw = response.text();
    if (raw.includes('"success":false') || raw.includes('"status":"error"')) {
      throw new Error("\u5938\u514B\u767B\u5F55\u7968\u636E\u65E0\u6548\u6216\u5DF2\u8FC7\u671F");
    }
    const cookie = extractQuarkCookie(response.headers["set-cookie"] ?? response.headers["Set-Cookie"]);
    if (!cookie) throw new Error("\u5938\u514B\u672A\u8FD4\u56DE\u53EF\u7528\u4F1A\u8BDD Cookie\uFF0C\u8BF7\u6539\u7528\u624B\u52A8\u7C98\u8D34 Cookie \u767B\u5F55");
    return cookie;
  }
  async requestJson(url) {
    assertAllowedUrl(url, ["uop.quark.cn"]);
    const response = await this.http.request({
      url,
      method: "GET",
      headers: {
        Accept: "application/json, text/plain, */*",
        Origin: UOP_ORIGIN,
        Referer: `${PAN_ORIGIN}/`,
        "User-Agent": LOGIN_USER_AGENT
      }
    });
    if (response.status < 200 || response.status >= 300) throw new Error("\u5938\u514B\u4E8C\u7EF4\u7801\u767B\u5F55\u8BF7\u6C42\u5931\u8D25");
    try {
      const value = JSON.parse(response.text());
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch {
      throw new Error("\u5938\u514B\u4E8C\u7EF4\u7801\u767B\u5F55\u54CD\u5E94\u65E0\u6CD5\u89E3\u6790");
    }
  }
};
function randomId() {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === "function") return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  cryptoApi.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function statusCode(envelope) {
  for (const candidate of [envelope.status, envelope.code, envelope.data?.status]) {
    const num = typeof candidate === "number" ? candidate : typeof candidate === "string" && /^\d{1,12}$/.test(candidate) ? Number(candidate) : NaN;
    if (Number.isSafeInteger(num)) return num;
  }
  return void 0;
}
function findString(envelope, keys) {
  const queue = [envelope];
  for (let i = 0; i < queue.length && i < 64; i += 1) {
    const value = queue[i];
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    for (const [key, candidate] of Object.entries(value)) {
      if (keys.includes(key) && typeof candidate === "string" && candidate.trim()) return candidate.trim();
      if (candidate && typeof candidate === "object") queue.push(candidate);
    }
  }
  return void 0;
}

// src/quark/client.ts
var DRIVE_ORIGIN = "https://drive-pc.quark.cn";
var DRIVE_API = `${DRIVE_ORIGIN}/1/clouddrive`;
var PAN_ORIGIN2 = "https://pan.quark.cn";
var PAGE_SIZE = 200;
var LIST_CONCURRENCY2 = 4;
var MAX_PAGES = 1e4;
var OSS_USER_AGENT = "aliyun-sdk-js/6.6.1 Chrome 98.0.4758.80 on Windows 10 64-bit";
var QUARK_WEB_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/3.14.2 Chrome/112.0.5615.165 Electron/24.1.3.8 Safari/537.36 Channel/pckk_other_ch";
var AUTH_CODES = /* @__PURE__ */ new Set(["NO_AUTH", "AUTH_ERROR", "AUTH_ERROR:50051", "AUTH_ERROR:50052"]);
var OK_CODES = /* @__PURE__ */ new Set(["OK", "0", "200", "2000000"]);
var QuarkAuthenticationError = class extends Error {
  constructor(status = 401) {
    super("\u5938\u514B\u767B\u5F55\u5DF2\u5931\u6548\uFF0C\u8BF7\u91CD\u65B0\u626B\u7801\u767B\u5F55\u6216\u66F4\u65B0 Cookie");
    this.name = "QuarkAuthenticationError";
    Object.assign(this, { status });
  }
};
var QuarkCloudProvider = class {
  constructor(http, options) {
    this.http = http;
    this.options = options;
    this.id = "quark";
    this.listPageSize = PAGE_SIZE;
    this.listConcurrency = LIST_CONCURRENCY2;
    this.downloadUrlCache = /* @__PURE__ */ new Map();
    this.cookie = options.cookie;
    this.dirName = options.remoteDirName.trim().replace(/^\/+|\/+$/g, "") || "Obsidian Dual Sync";
    this.onCookieRefreshed = options.onCookieRefreshed;
    this.onListProgress = options.onListProgress;
    this.retryDelayMs = options.retryDelayMs ?? 500;
  }
  get sessionCookie() {
    return this.cookie;
  }
  async checkConnection() {
    const url = new URL(`${PAN_ORIGIN2}/account/info`);
    url.searchParams.set("fr", "pc");
    url.searchParams.set("platform", "pc");
    const info = asRecord(await this.api(url.toString(), "GET"));
    const drive = asRecord(await this.api(`${DRIVE_API}/file/sort`, "GET", {
      pdir_fid: "0",
      _page: "1",
      _size: "1",
      _fetch_total: "1",
      _fetch_sub_dirs: "0",
      fetch_all_file: "1",
      fetch_risk_file_name: "1"
    }));
    if (!Array.isArray(drive.list)) throw new Error("\u5938\u514B\u76EE\u5F55\u8BFB\u53D6\u5931\u8D25");
    const uid = info.user_id ?? info.uid ?? info.account_id ?? info.member_id;
    const nickname = typeof info.nickname === "string" ? info.nickname : typeof info.user_name === "string" ? info.user_name : void 0;
    return {
      accountId: uid !== void 0 ? String(uid) : void 0,
      displayName: nickname
    };
  }
  async ensureRoot() {
    if (this.rootFid) return this.rootFid;
    const existing = await this.findChildByName("0", this.dirName);
    if (existing) {
      if (!existing.isDirectory) throw new Error(`\u5938\u514B\u6839\u76EE\u5F55\u540D\u88AB\u540C\u540D\u6587\u4EF6\u5360\u7528\uFF1A${this.dirName}`);
      this.rootFid = existing.fid;
      return existing.fid;
    }
    const created = await this.api(`${DRIVE_API}/file`, "POST", {}, {
      pdir_fid: "0",
      file_name: this.dirName,
      dir_init_lock: false,
      dir_path: ""
    });
    const record = asRecord(created);
    const file = asRecord(record.file ?? record);
    const fid = file.fid ?? file.id;
    if (fid !== void 0 && String(fid)) {
      this.rootFid = String(fid);
      return this.rootFid;
    }
    const raced = await this.findChildByName("0", this.dirName);
    if (raced?.isDirectory) {
      this.rootFid = raced.fid;
      return this.rootFid;
    }
    throw new Error(`\u5938\u514B\u672A\u786E\u8BA4\u6839\u76EE\u5F55\u521B\u5EFA\u6210\u529F\uFF1A${this.dirName}`);
  }
  async listAll(options = {}) {
    const root = await this.ensureRoot();
    const queue = [{ fid: root, prefix: "" }];
    const visited = /* @__PURE__ */ new Set();
    const result = [];
    let directories = 0;
    const tolerant = options.tolerant ?? true;
    while (queue.length > 0) {
      const batch = [];
      while (batch.length < this.listConcurrency && queue.length > 0) {
        const next = queue.shift();
        if (visited.has(next.fid)) continue;
        visited.add(next.fid);
        batch.push(next);
      }
      if (batch.length === 0) break;
      const pages = await Promise.all(batch.map(async (item) => ({
        prefix: item.prefix,
        entries: await this.listDirectory(item.fid, tolerant)
      })));
      for (const page of pages) {
        directories += 1;
        for (const entry of page.entries) {
          const path = page.prefix ? `${page.prefix}/${entry.name}` : entry.name;
          if (entry.isDirectory) {
            queue.push({ fid: entry.fid, prefix: path });
          } else {
            result.push({ path, size: entry.size, updatedAt: entry.updatedAt, hash: entry.hash });
          }
        }
        this.onListProgress?.(result.length, directories);
      }
    }
    return result.sort((a, b) => a.path.localeCompare(b.path, "zh-CN"));
  }
  async read(relativePath) {
    const root = await this.ensureRoot();
    const entry = await this.resolvePath(root, relativePath);
    if (!entry || entry.isDirectory) throw new Error(`\u5938\u514B\u4E2D\u672A\u627E\u5230\u6587\u4EF6\uFF1A${relativePath}`);
    let lastReason = "";
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let url = attempt === 0 ? this.cachedDownloadUrl(entry.fid) : void 0;
      if (!url) {
        const payload = await this.api(`${DRIVE_API}/file/download`, "POST", {}, { fids: [entry.fid] });
        const envelope = asRecord(payload);
        const candidates = Array.isArray(payload) ? payload : envelope.list;
        const records = (Array.isArray(candidates) ? candidates : []).map(asRecord);
        const match = records.find((record) => String(record.fid ?? record.file_id ?? "") === entry.fid) ?? (records.length === 1 && recordHasNoId(records[0]) ? records[0] : void 0);
        url = firstString(match?.download_url, match?.url, envelope.download_url);
        if (!url) {
          lastReason = records.length === 0 ? `\u54CD\u5E94\u4E2D\u65E0\u6587\u4EF6\u6761\u76EE\uFF08keys: ${Object.keys(envelope).slice(0, 8).join(",") || "\u6570\u7EC4\u7A7A"}\uFF09` : `\u6761\u76EE ${entry.fid} \u7F3A\u5C11 download_url`;
          if (attempt < 2) await delay2(250 * (attempt + 1));
          continue;
        }
        this.downloadUrlCache.set(entry.fid, { url, expiresAt: Date.now() + 6e4 });
      }
      assertAllowedUrl(url, ["drive-pc.quark.cn", "pan.quark.cn"], [".pds.quark.cn", ".drive.quark.cn"]);
      let response;
      try {
        response = await this.request({
          url,
          method: "GET",
          headers: {
            Accept: "application/octet-stream,*/*",
            Referer: `${PAN_ORIGIN2}/`,
            "User-Agent": QUARK_WEB_USER_AGENT
          },
          purpose: "download",
          responseKind: "arraybuffer"
        });
      } catch (error) {
        if (attempt === 2) throw error;
        lastReason = error instanceof Error ? error.message : String(error);
        await delay2(250 * (attempt + 1));
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        this.downloadUrlCache.delete(entry.fid);
        if (response.status === 403 && attempt < 2) {
          lastReason = "\u4E0B\u8F7D\u94FE\u63A5\u8FD4\u56DE HTTP 403";
          await delay2(250 * (attempt + 1));
          continue;
        }
        throw new QuarkAuthenticationError(response.status);
      }
      if (response.status !== 200) {
        throw new Error(`\u5938\u514B\u4E0B\u8F7D\u5931\u8D25\uFF08HTTP ${response.status}\uFF09\uFF1A${relativePath}`);
      }
      if (response.data.byteLength !== entry.size) {
        throw new Error(`\u5938\u514B\u4E0B\u8F7D\u957F\u5EA6\u4E0D\u5339\u914D\uFF1A${relativePath}`);
      }
      return response.data;
    }
    throw new Error(`\u5938\u514B\u672A\u8FD4\u56DE\u4E0B\u8F7D\u5730\u5740\uFF1A${relativePath}\uFF08${lastReason}\uFF1B\u53EF\u7A0D\u540E\u91CD\u8BD5\u6216\u5728\u5938\u514B\u7F51\u9875\u7AEF\u786E\u8BA4\u6587\u4EF6\u72B6\u6001\uFF09`);
  }
  async write(relativePath, content, options) {
    const root = await this.ensureRoot();
    const parts = relativePath.split("/");
    const fileName = parts.pop();
    let parentId = root;
    for (const segment of parts) {
      parentId = await this.ensureFolder(parentId, segment);
    }
    const existing = await this.findChildByName(parentId, fileName);
    if (existing) {
      if (existing.isDirectory) throw new Error(`\u5938\u514B\u4E2D\u5B58\u5728\u540C\u540D\u76EE\u5F55\uFF1A${relativePath}`);
      if (!options?.overwrite) {
        if (existing.size !== content.byteLength) {
          throw new Error(`\u5938\u514B\u4E2D\u5B58\u5728\u540C\u540D\u4E0D\u540C\u5185\u5BB9\u5BF9\u8C61\uFF1A${relativePath}`);
        }
        return;
      }
      await this.deleteByFid(existing.fid);
    }
    await this.uploadNewFile(parentId, relativePath, fileName, content);
  }
  async delete(relativePath) {
    const root = await this.ensureRoot();
    if (!relativePath || relativePath.endsWith("/")) throw new Error("\u5938\u514B\u5220\u9664\u8DEF\u5F84\u65E0\u6548");
    const entry = await this.resolvePath(root, relativePath);
    if (!entry) return;
    await this.deleteByFid(entry.fid);
  }
  cachedDownloadUrl(fid) {
    const cached = this.downloadUrlCache.get(fid);
    if (!cached) return void 0;
    if (cached.expiresAt <= Date.now()) {
      this.downloadUrlCache.delete(fid);
      return void 0;
    }
    return cached.url;
  }
  async deleteByFid(fid) {
    this.downloadUrlCache.delete(fid);
    try {
      await this.api(`${DRIVE_API}/file/delete`, "POST", {}, {
        action_type: 2,
        filelist: [fid],
        exclude_fids: []
      });
    } catch (error) {
      if (isMissingFileResponse(error)) return;
      throw error;
    }
  }
  async uploadNewFile(parentId, relativePath, name, content) {
    const contentHash = await sha256Hex(content);
    const credential = this.options.credentialFingerprint ?? "";
    const stored = this.options.getUploadSession?.(relativePath);
    const resumable = isUsableUploadSession(stored, "quark", relativePath, contentHash, content.byteLength, credential) && stored?.quark && stored.quark.partSize > 0 && stored.quark.totalParts === Math.max(1, Math.ceil(content.byteLength / stored.quark.partSize)) && stored.quark.etags.length <= stored.quark.totalParts && stored.quark.etags.every((etag) => /^[a-f\d]{1,128}$/i.test(etag)) ? stored : void 0;
    let taskId = "";
    let authInfo = "";
    let objectKey = "";
    let bucket = "";
    let uploadId = "";
    let uploadHost = "";
    let partSize = 4 * 1024 * 1024;
    let callback = "{}";
    let preFid;
    let state = { ...INITIAL_SHA1_STATE };
    let etags = [];
    if (resumable?.quark) {
      const saved = resumable.quark;
      taskId = saved.taskId;
      authInfo = saved.authInfo;
      objectKey = saved.objectKey;
      bucket = saved.bucket;
      uploadId = saved.uploadId;
      uploadHost = buildUploadHost(saved.bucket, saved.uploadHost);
      partSize = saved.partSize;
      callback = saved.callback;
      etags = [...saved.etags];
      if (saved.sha1State) state = { ...saved.sha1State };
    } else {
      if (stored && isUsableUploadSession(stored, "quark", relativePath, contentHash, content.byteLength, credential)) {
        await this.options.onUploadSessionChange?.(relativePath, null);
      }
      const now = Date.now();
      const pre = asRecord(await this.api(`${DRIVE_API}/file/upload/pre`, "POST", {}, {
        ccp_hash_update: true,
        parallel_upload: true,
        pdir_fid: parentId,
        dir_name: "",
        size: content.byteLength,
        file_name: name,
        format_type: "application/octet-stream",
        l_updated_at: now,
        l_created_at: now
      }));
      preFid = firstString(pre.fid, pre.file_id);
      if (isFinished(pre)) {
        await this.finishUpload(firstString(pre.task_id), firstString(pre.obj_key));
        await this.confirmUploaded(parentId, name, content.byteLength, preFid);
        return;
      }
      taskId = requiredString(pre.task_id, "\u5938\u514B\u9884\u4E0A\u4F20\u7F3A\u5C11 task_id");
      authInfo = requiredString(pre.auth_info, "\u5938\u514B\u9884\u4E0A\u4F20\u7F3A\u5C11 auth_info");
      const hashReply = asRecord(await this.api(`${DRIVE_API}/file/update/hash`, "POST", {}, {
        task_id: taskId,
        md5: md5Hex(content),
        sha1: await sha1Hex(content)
      }));
      if (isFinished(hashReply)) {
        await this.finishUpload(
          firstString(hashReply.task_id, taskId),
          firstString(hashReply.obj_key, pre.obj_key)
        );
        await this.confirmUploaded(
          parentId,
          name,
          content.byteLength,
          firstString(hashReply.fid, hashReply.file_id, hashReply.file, preFid)
        );
        return;
      }
      objectKey = requiredString(pre.obj_key, "\u5938\u514B\u9884\u4E0A\u4F20\u7F3A\u5C11 obj_key");
      bucket = requiredString(pre.bucket, "\u5938\u514B\u9884\u4E0A\u4F20\u7F3A\u5C11 bucket");
      uploadId = requiredString(pre.upload_id, "\u5938\u514B\u9884\u4E0A\u4F20\u7F3A\u5C11 upload_id");
      uploadHost = buildUploadHost(bucket, String(pre.upload_url ?? "pds.quark.cn"));
      partSize = positiveNumber(
        asRecord(pre.metadata).part_size ?? pre.part_size ?? asRecord(pre.__envelope_metadata).part_size
      ) ?? 4 * 1024 * 1024;
      callback = typeof pre.callback === "string" ? pre.callback : JSON.stringify(pre.callback ?? {});
    }
    const totalParts = Math.max(1, Math.ceil(content.byteLength / partSize));
    const supportsHashContext = partSize % 64 === 0;
    const persistSession = async () => {
      await this.options.onUploadSessionChange?.(relativePath, {
        provider: "quark",
        path: relativePath,
        fingerprint: contentHash,
        size: content.byteLength,
        credentialFingerprint: credential,
        quark: {
          taskId,
          authInfo,
          objectKey,
          bucket,
          uploadId,
          uploadHost,
          partSize,
          callback,
          totalParts,
          etags: [...etags],
          sha1State: supportsHashContext ? { ...state } : void 0
        },
        updatedAt: Date.now()
      });
    };
    if (!resumable) await persistSession();
    for (let partNumber = etags.length + 1; partNumber <= totalParts; partNumber += 1) {
      const start = (partNumber - 1) * partSize;
      const part = content.subarray(start, Math.min(start + partSize, content.byteLength));
      const hashContext = supportsHashContext && partNumber > 1 ? encodeSha1HashContext(state, start) : "";
      const date = (/* @__PURE__ */ new Date()).toUTCString();
      const authMeta = [
        "PUT",
        "",
        "application/octet-stream",
        date,
        ...hashContext ? [`X-Oss-Hash-Ctx:${hashContext}`] : [],
        `x-oss-date:${date}`,
        `x-oss-user-agent:${OSS_USER_AGENT}`,
        `/${bucket}/${objectKey}?partNumber=${partNumber}&uploadId=${uploadId}`
      ].join("\n");
      const auth = await this.signRequest(taskId, authInfo, authMeta);
      const authorization = requiredString(auth.auth_key, "\u5938\u514B\u5206\u7247\u6388\u6743\u54CD\u5E94\u7F3A\u5C11 auth_key");
      const partUrl = `${uploadHost}/${encodeObjectKey(objectKey)}?partNumber=${partNumber}&uploadId=${encodeURIComponent(uploadId)}`;
      const uploaded = await this.request({
        url: partUrl,
        method: "PUT",
        purpose: "upload",
        body: part,
        headers: {
          Authorization: authorization,
          "Content-Type": "application/octet-stream",
          Referer: `${PAN_ORIGIN2}/`,
          ...hashContext ? { "X-Oss-Hash-Ctx": hashContext } : {},
          "x-oss-date": date,
          "x-oss-user-agent": OSS_USER_AGENT
        }
      });
      if (uploaded.status < 200 || uploaded.status >= 300) {
        throw new Error(`\u5938\u514B\u5206\u7247 ${partNumber} \u4E0A\u4F20\u5931\u8D25\uFF08HTTP ${uploaded.status}\uFF09`);
      }
      const etag = (uploaded.headers.etag ?? uploaded.headers.ETag ?? "").replace(/^"|"$/g, "");
      if (!/^[a-f\d]{1,128}$/i.test(etag)) throw new Error("\u5938\u514B\u5BF9\u8C61\u5B58\u50A8\u672A\u8FD4\u56DE\u6709\u6548 ETag");
      etags.push(etag);
      if (supportsHashContext && partNumber < totalParts) {
        state = updateSha1State(state, part);
      }
      await persistSession();
    }
    if (etags.length > 0) {
      const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<CompleteMultipartUpload>\n' + etags.map((etag, index) => `<Part><PartNumber>${index + 1}</PartNumber><ETag>"${etag}"</ETag></Part>`).join("\n") + "\n</CompleteMultipartUpload>";
      const xmlBytes = new TextEncoder().encode(xml);
      const contentMd5 = md5Base64(xmlBytes);
      const callback64 = utf8ToBase64(callback);
      const date = (/* @__PURE__ */ new Date()).toUTCString();
      const commitMeta = [
        "POST",
        contentMd5,
        "application/xml",
        date,
        `x-oss-callback:${callback64}`,
        `x-oss-date:${date}`,
        `x-oss-user-agent:${OSS_USER_AGENT}`,
        `/${bucket}/${objectKey}?uploadId=${uploadId}`
      ].join("\n");
      const commitAuth = await this.signRequest(taskId, authInfo, commitMeta);
      const commitKey = requiredString(commitAuth.auth_key, "\u5938\u514B\u5408\u5E76\u6388\u6743\u54CD\u5E94\u7F3A\u5C11 auth_key");
      const commitUrl = `${uploadHost}/${encodeObjectKey(objectKey)}?uploadId=${encodeURIComponent(uploadId)}`;
      const commit = await this.request({
        url: commitUrl,
        method: "POST",
        purpose: "upload",
        body: xmlBytes,
        headers: {
          Authorization: commitKey,
          "Content-Type": "application/xml",
          "Content-MD5": contentMd5,
          Referer: `${PAN_ORIGIN2}/`,
          "x-oss-callback": callback64,
          "x-oss-date": date,
          "x-oss-user-agent": OSS_USER_AGENT
        }
      });
      if (commit.status < 200 || commit.status >= 300) {
        throw new Error(`\u5938\u514B\u5206\u7247\u5408\u5E76\u5931\u8D25\uFF08HTTP ${commit.status}\uFF09`);
      }
    }
    await this.finishUpload(taskId, objectKey);
    await this.confirmUploaded(parentId, name, content.byteLength, preFid);
    await this.options.onUploadSessionChange?.(relativePath, null);
  }
  async signRequest(taskId, authInfo, authMeta) {
    return asRecord(await this.api(`${DRIVE_API}/file/upload/auth`, "POST", {}, {
      task_id: taskId,
      auth_info: authInfo,
      auth_meta: authMeta
    }));
  }
  async finishUpload(taskId, objKey) {
    if (!taskId || !objKey) return;
    await this.api(`${DRIVE_API}/file/upload/finish`, "POST", {}, { task_id: taskId, obj_key: objKey });
  }
  async confirmUploaded(parentId, name, size, fid) {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const file = await this.findChildByName(parentId, name);
      if (file) {
        if (file.isDirectory || file.size !== size || fid && file.fid !== fid) {
          throw new Error(`\u5938\u514B\u4E0A\u4F20\u540E\u7684\u6587\u4EF6\u6821\u9A8C\u5931\u8D25\uFF1A${name}`);
        }
        return;
      }
      if (attempt < 5) await delay2(400 * (attempt + 1));
    }
    throw new Error(`\u5938\u514B\u5C1A\u672A\u786E\u8BA4\u6587\u4EF6\u4E0A\u4F20\u5B8C\u6210\uFF1A${name}`);
  }
  async resolvePath(rootFid, relativePath) {
    const parts = relativePath.split("/");
    const name = parts.pop();
    let parentId = rootFid;
    for (const segment of parts) {
      const folder = await this.findChildByName(parentId, segment);
      if (!folder?.isDirectory) return void 0;
      parentId = folder.fid;
    }
    return this.findChildByName(parentId, name);
  }
  async ensureFolder(parentId, name) {
    const existing = await this.findChildByName(parentId, name);
    if (existing) {
      if (!existing.isDirectory) throw new Error(`\u5938\u514B\u4E2D\u540C\u540D\u6587\u4EF6\u5360\u7528\u76EE\u5F55\u540D\uFF1A${name}`);
      return existing.fid;
    }
    const created = await this.api(`${DRIVE_API}/file`, "POST", {}, {
      pdir_fid: parentId,
      file_name: name,
      dir_init_lock: false,
      dir_path: ""
    });
    const record = asRecord(created);
    const file = asRecord(record.file ?? record);
    const fid = file.fid ?? file.id;
    if (fid !== void 0 && String(fid)) return String(fid);
    const raced = await this.findChildByName(parentId, name);
    if (raced?.isDirectory) return raced.fid;
    throw new Error(`\u5938\u514B\u672A\u786E\u8BA4\u76EE\u5F55\u521B\u5EFA\u6210\u529F\uFF1A${name}`);
  }
  async findChildByName(parentId, name) {
    const matches = (await this.listDirectory(parentId)).filter((entry) => entry.name === name);
    if (matches.length > 1) throw new Error(`\u5938\u514B\u76EE\u5F55\u4E2D\u5B58\u5728\u591A\u4E2A\u540C\u540D\u9879\u76EE\uFF1A${name}`);
    return matches[0];
  }
  /** Lower listing pressure after a transient server error. */
  throttleListing() {
    this.listConcurrency = Math.max(1, this.listConcurrency - 1);
    this.listPageSize = Math.max(50, Math.floor(this.listPageSize / 2));
  }
  async listDirectory(parentId, tolerant = false) {
    const attempts = tolerant ? 3 : 1;
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        return await this.listDirectoryOnce(parentId);
      } catch (error) {
        if (!tolerant || !isTransientListingError(error)) throw error;
        lastError = error instanceof Error ? error : new Error(String(error));
        this.throttleListing();
        await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
      }
    }
    throw lastError ?? new Error("\u5938\u514B\u76EE\u5F55\u8BFB\u53D6\u5931\u8D25");
  }
  async listDirectoryOnce(parentId) {
    return this.listDirectoryWithPageSize(parentId, this.listPageSize, true);
  }
  async requestSortPage(parentId, page, pageSize, sort = "file_name:asc") {
    return asRecord(await this.api(`${DRIVE_API}/file/sort`, "GET", {
      pdir_fid: parentId,
      _page: String(page),
      _size: String(pageSize),
      _sort: sort,
      _fetch_total: "1",
      _fetch_sub_dirs: "0",
      fetch_all_file: "1",
      fetch_risk_file_name: "1"
    }));
  }
  /** Cross-check with a different sort order to rule out a skipped page. */
  async crossCheckByReverseSort(parentId, seen, total) {
    const found = [];
    const pageSize = 50;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const data = await this.requestSortPage(parentId, page, pageSize, "file_name:desc");
      const list = data.list;
      if (!Array.isArray(list) || list.length === 0) break;
      for (const raw of list) {
        const entry = normalizeEntry(raw);
        if (!seen.has(entry.fid)) {
          seen.add(entry.fid);
          found.push(entry);
        }
      }
      if (seen.size >= total) break;
    }
    return found;
  }
  async resolveShortPagination(parentId, seen, entries, total, pageSize, allowDowngrade, page) {
    if (allowDowngrade && pageSize > 50) {
      this.throttleListing();
      return this.listDirectoryWithPageSize(parentId, 50, false);
    }
    if (total - seen.size <= 1) {
      entries.push(...await this.crossCheckByReverseSort(parentId, seen, total));
      if (total - seen.size <= 1) return entries;
    }
    throw new Error(`\u5938\u514B\u5206\u9875\u63D0\u524D\u7ED3\u675F\uFF0C\u5DF2\u6682\u505C\u540C\u6B65\uFF08\u76EE\u5F55 ${parentId} \xB7 \u7B2C ${page} \u9875 \xB7 \u9875\u5927\u5C0F ${pageSize} \xB7 \u5DF2\u8BFB ${seen.size} \xB7 \u603B\u6570 ${total}\uFF09`);
  }
  async listDirectoryWithPageSize(parentId, initialPageSize, allowDowngrade) {
    const entries = [];
    const seen = /* @__PURE__ */ new Set();
    let expectedTotal;
    let expectedTotalKey;
    let pageSize = initialPageSize;
    let stalePages = 0;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      let data = await this.requestSortPage(parentId, page, pageSize);
      let list = data.list;
      if (!Array.isArray(list)) throw new Error("\u5938\u514B\u76EE\u5F55\u54CD\u5E94\u4E0D\u5B8C\u6574");
      const primaryTotal = totalCandidates(data)[0];
      if (!primaryTotal) throw new Error("\u5938\u514B\u672A\u8FD4\u56DE\u6709\u6548\u76EE\u5F55\u603B\u6570");
      if (expectedTotal === void 0) {
        expectedTotal = primaryTotal.total;
        expectedTotalKey = primaryTotal.key;
      } else {
        const observed = (expectedTotalKey ? readTotalByKey(data, expectedTotalKey) : void 0) ?? primaryTotal.total;
        if (observed !== expectedTotal) {
          if (allowDowngrade) {
            this.throttleListing();
            await delay2(300);
            return this.listDirectoryWithPageSize(parentId, Math.min(50, pageSize), false);
          }
          throw new Error(`\u5938\u514B\u76EE\u5F55\u5728\u5206\u9875\u671F\u95F4\u53D1\u751F\u53D8\u5316\uFF0C\u5DF2\u6682\u505C\u540C\u6B65\uFF08\u76EE\u5F55 ${parentId} \xB7 \u7B2C ${page} \u9875 \xB7 \u539F\u603B\u6570 ${expectedTotal} \xB7 \u5F53\u524D ${observed}\uFF09`);
        }
      }
      const total = expectedTotal;
      if (list.length > pageSize) {
        throw new Error("\u5938\u514B\u5206\u9875\u6570\u636E\u4E0D\u4E00\u81F4\uFF0C\u5DF2\u6682\u505C\u540C\u6B65");
      }
      if (list.length === 0 && seen.size !== total) {
        await delay2(150);
        data = await this.requestSortPage(parentId, page, pageSize);
        list = data.list;
        if (!Array.isArray(list)) throw new Error("\u5938\u514B\u76EE\u5F55\u54CD\u5E94\u4E0D\u5B8C\u6574");
      }
      if (page === 1 && list.length < pageSize && list.length < total) {
        if (list.length === 0) {
          return this.resolveShortPagination(parentId, seen, entries, total, pageSize, allowDowngrade, page);
        }
        pageSize = list.length;
      }
      let duplicates = 0;
      for (const raw of list) {
        const entry = normalizeEntry(raw);
        if (seen.has(entry.fid)) {
          duplicates += 1;
          continue;
        }
        seen.add(entry.fid);
        entries.push(entry);
      }
      if (entries.length > total) throw new Error("\u5938\u514B\u5206\u9875\u6570\u636E\u4E0D\u4E00\u81F4\uFF0C\u5DF2\u6682\u505C\u540C\u6B65");
      if (duplicates === list.length) {
        stalePages += 1;
        if (stalePages >= 3) throw new Error("\u5938\u514B\u5206\u9875\u8FD4\u56DE\u91CD\u590D\u6587\u4EF6\u7F16\u53F7\uFF0C\u5DF2\u6682\u505C\u540C\u6B65");
      } else {
        stalePages = 0;
      }
      if (seen.size === total) return entries;
      if (list.length === 0) {
        return this.resolveShortPagination(parentId, seen, entries, total, pageSize, allowDowngrade, page);
      }
    }
    throw new Error("\u5938\u514B\u76EE\u5F55\u8D85\u8FC7\u5206\u9875\u5B89\u5168\u4E0A\u9650\uFF0C\u5DF2\u6682\u505C\u540C\u6B65");
  }
  async api(urlOrPath, method, params = {}, body) {
    const url = new URL(urlOrPath);
    if (url.hostname === "drive-pc.quark.cn") {
      url.searchParams.set("pr", "ucpro");
      url.searchParams.set("fr", "pc");
      url.searchParams.set("uc_param_str", "");
      url.searchParams.set("__dt", "1000");
      url.searchParams.set("__t", String(Date.now()));
    }
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const retryable = isRetryableApiRequest(url, method);
    const maxAttempts = retryable ? 3 : 1;
    let response;
    let lastError;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const candidate = await this.request({
          url: url.toString(),
          method,
          purpose: "api",
          body: body ? JSON.stringify(body) : void 0,
          headers: body ? { "Content-Type": "application/json" } : void 0
        });
        if (candidate.status === 429 || candidate.status >= 500) {
          const error = new Error(`\u5938\u514B\u8BF7\u6C42\u5931\u8D25\uFF08HTTP ${candidate.status} \xB7 ${url.hostname}${url.pathname}\uFF09`);
          if (!retryable || attempt === maxAttempts - 1) throw error;
          lastError = error;
        } else {
          response = candidate;
          break;
        }
      } catch (error) {
        if (!retryable || !isTransientNetworkError(error) || attempt === maxAttempts - 1) throw error;
        lastError = error;
      }
      if (url.pathname.endsWith("/file/sort")) this.throttleListing();
      await delay2(this.retryDelayMs * (attempt + 1));
    }
    if (!response) throw lastError ?? new Error(`\u5938\u514B\u8BF7\u6C42\u5931\u8D25 \xB7 ${url.hostname}${url.pathname}`);
    if (response.status === 401 || response.status === 403) throw new QuarkAuthenticationError(response.status);
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`\u5938\u514B\u8BF7\u6C42\u5931\u8D25\uFF08HTTP ${response.status} \xB7 ${url.hostname}${url.pathname}\uFF09`);
    }
    let envelope;
    try {
      const parsed = JSON.parse(response.text());
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
      envelope = parsed;
    } catch {
      throw new Error("\u5938\u514B\u54CD\u5E94\u65E0\u6CD5\u89E3\u6790\uFF0C\u5DF2\u6682\u505C\u540C\u6B65");
    }
    const isAccountInfo = url.hostname === "pan.quark.cn" && url.pathname === "/account/info";
    const status = finiteNumber(envelope.status);
    const codeText = envelope.code === void 0 ? void 0 : String(envelope.code).toUpperCase();
    if (status === 401 || status === 403 || Number(envelope.code) === 401 || Number(envelope.code) === 403 || AUTH_CODES.has(codeText ?? "")) {
      throw new QuarkAuthenticationError(status ?? 401);
    }
    if (envelope.success === false) throw new Error("\u5938\u514B API \u8FD4\u56DE\u5931\u8D25\u72B6\u6001");
    const allowedAccountInfoStatus = isAccountInfo && [0, 200, 2e6].includes(status ?? NaN);
    if (status !== void 0 && (status < 0 || status >= 400) && !allowedAccountInfoStatus) {
      throw new Error(`\u5938\u514B API \u8FD4\u56DE\u9519\u8BEF\u72B6\u6001 ${status}`);
    }
    if (envelope.code !== void 0 && Number(envelope.code) !== 0 && !OK_CODES.has(codeText ?? "")) {
      throw new Error(`\u5938\u514B API \u8FD4\u56DE\u9519\u8BEF\u4EE3\u7801 ${String(envelope.code).slice(0, 24)}`);
    }
    const setCookie = response.headers["set-cookie"] ?? response.headers["Set-Cookie"];
    if (setCookie) {
      const merged = mergeQuarkCookie(this.cookie, setCookie);
      if (merged !== this.cookie) {
        this.cookie = merged;
        await this.onCookieRefreshed?.(merged);
      }
    }
    if (!("data" in envelope)) return envelope;
    const payload = envelope.data ?? {};
    if (payload && typeof payload === "object" && !Array.isArray(payload) && envelope.metadata !== void 0) {
      return { ...payload, __envelope_metadata: envelope.metadata };
    }
    return payload;
  }
  async request(input) {
    if (input.purpose === "api") {
      assertAllowedUrl(input.url, ["drive-pc.quark.cn", "pan.quark.cn"]);
    } else if (input.purpose === "download") {
      assertAllowedUrl(input.url, ["drive-pc.quark.cn", "pan.quark.cn"], [".pds.quark.cn", ".drive.quark.cn"]);
    } else {
      assertAllowedUrl(input.url, [], [".pds.quark.cn", ".aliyuncs.com"]);
    }
    const headers = {
      Accept: "application/json, text/plain, */*",
      Origin: PAN_ORIGIN2,
      Referer: `${PAN_ORIGIN2}/`,
      "User-Agent": QUARK_WEB_USER_AGENT,
      ...input.headers ?? {}
    };
    if (input.purpose !== "upload" && /[\r\n]/.test(this.cookie)) {
      throw new Error("\u5938\u514B Cookie \u683C\u5F0F\u65E0\u6548");
    }
    if (input.purpose !== "upload" && this.cookie) headers.Cookie = this.cookie;
    return this.http.request({
      ...input,
      headers,
      responseKind: input.responseKind ?? "text",
      timeoutMs: input.timeoutMs ?? (input.purpose === "api" ? 3e4 : 12e4)
    });
  }
};
function normalizeEntry(input) {
  const raw = asRecord(input);
  const fid = firstString(raw.fid, raw.file_id);
  const name = firstString(raw.file_name, raw.name);
  if (!fid || !/^[\w-]{1,512}$/.test(fid) || !name) throw new Error("\u5938\u514B\u76EE\u5F55\u6761\u76EE\u65E0\u6548");
  const rawTime = raw.updated_at ?? raw.operated_at ?? raw.created_at ?? raw.l_updated_at ?? raw.l_created_at;
  const timeNumber = finiteNumber(rawTime);
  const updatedAt = timeNumber !== void 0 && timeNumber > 0 ? timeNumber < 1e12 ? timeNumber * 1e3 : timeNumber : void 0;
  const rawHash = raw.md5 ?? raw.md5_sum ?? raw.content_md5;
  return {
    fid,
    name,
    isDirectory: Number(raw.dir ?? 0) === 1 || raw.type === "folder" || raw.file_type === 0 || raw.file_type === "0",
    size: Math.max(0, Number(raw.size ?? raw.file_size ?? 0) || 0),
    updatedAt,
    hash: typeof rawHash === "string" && /^[a-f\d]{32}$/i.test(rawHash) ? rawHash.toLowerCase() : void 0
  };
}
function buildUploadHost(bucket, rawHost) {
  if (!/^[a-z0-9-]+$/i.test(bucket)) throw new Error("\u5938\u514B\u4E0A\u4F20 bucket \u65E0\u6548");
  const input = /^https?:\/\//i.test(rawHost) ? rawHost.replace(/^http:\/\//i, "https://") : `https://${rawHost}`;
  const candidate = new URL(input);
  if (candidate.protocol !== "https:" || candidate.username || candidate.password || candidate.port || candidate.search || candidate.hash || candidate.pathname !== "/") {
    throw new Error("\u5938\u514B\u4E0A\u4F20\u4E3B\u673A\u65E0\u6548");
  }
  const isPds = candidate.hostname === "pds.quark.cn" || candidate.hostname.endsWith(".pds.quark.cn");
  const isAliyun = candidate.hostname === "aliyuncs.com" || candidate.hostname.endsWith(".aliyuncs.com");
  if (!isPds && !isAliyun) throw new Error("\u5938\u514B\u4E0A\u4F20\u4E3B\u673A\u4E0D\u5728\u5141\u8BB8\u5217\u8868");
  const hostname = candidate.hostname.startsWith(`${bucket}.`) ? candidate.hostname : `${bucket}.${candidate.hostname}`;
  return `https://${hostname}`;
}
function encodeObjectKey(value) {
  return value.split("/").map((part) => encodeURIComponent(part)).join("/");
}
function mergeQuarkCookie(cookie, setCookie) {
  const values = /* @__PURE__ */ new Map();
  for (const part of cookie.split(";")) {
    const sep = part.indexOf("=");
    if (sep > 0) values.set(part.slice(0, sep).trim(), part.slice(sep + 1).trim());
  }
  const lines = setCookie.split(/[\r\n]+/).flatMap((line) => line.split(/,\s*(?=[!#$%&'*+.^_`|~0-9A-Za-z-]+=)/));
  for (const line of lines) {
    const segments = line.split(";");
    const pair = /^\s*([^=;\s]+)=([^;\r\n]*)/.exec(segments[0] ?? "");
    if (!pair) continue;
    const name = pair[1].trim();
    if (!/^__[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name)) continue;
    const deleted = segments.slice(1).some((attr) => {
      const normalized = attr.trim().toLowerCase();
      return normalized === "max-age=0" || normalized.startsWith("max-age=-");
    });
    const value = pair[2].trim();
    if (deleted || !value) values.delete(name);
    else values.set(name, value);
  }
  return Array.from(values, ([name, value]) => `${name}=${value}`).join("; ");
}
function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function recordHasNoId(record) {
  return record.fid === void 0 && record.file_id === void 0;
}
function totalCandidates(data) {
  const metadata = asRecord(data.metadata);
  const envelopeMetadata = asRecord(data.__envelope_metadata);
  const pageInfo = asRecord(data.page_info);
  const candidates = [
    ["data.total", data.total],
    ["data._total", data._total],
    ["data.total_count", data.total_count],
    ["metadata._total", metadata._total],
    ["metadata.total", metadata.total],
    ["envelopeMetadata._total", envelopeMetadata._total],
    ["envelopeMetadata.total", envelopeMetadata.total],
    ["pageInfo.total", pageInfo.total],
    // count/file_count can describe the current page rather than the directory.
    ["data.count", data.count],
    ["data.file_count", data.file_count]
  ];
  const found = [];
  for (const [key, candidate] of candidates) {
    const num = finiteNumber(candidate);
    if (num !== void 0 && Number.isSafeInteger(num) && num >= 0) found.push({ key, total: num });
  }
  return found;
}
function readTotalByKey(data, key) {
  return totalCandidates(data).find((entry) => entry.key === key)?.total;
}
function isRetryableApiRequest(url, method) {
  return method === "GET" || url.pathname.endsWith("/file/download") || url.pathname.endsWith("/file/delete");
}
function isMissingFileResponse(error) {
  const text = error instanceof Error ? error.message : String(error);
  return /FILE_NOT_EXIST|FILE_NOT_FOUND|NOT_FOUND|不存在|已删除/i.test(text);
}
function isTransientNetworkError(error) {
  const text = error instanceof Error ? error.message : String(error);
  return text.includes("\u8BF7\u6C42\u8D85\u65F6") || text.includes("\u7F51\u7EDC\u8BF7\u6C42\u5931\u8D25") || text.includes("ECONNRESET");
}
function isTransientListingError(error) {
  const text = error instanceof Error ? error.message : String(error);
  return text.includes("\u5938\u514B\u76EE\u5F55\u5728\u5206\u9875\u671F\u95F4\u53D1\u751F\u53D8\u5316") || text.includes("\u5938\u514B\u5206\u9875\u6570\u636E\u4E0D\u4E00\u81F4") || text.includes("\u5938\u514B\u5206\u9875\u8FD4\u56DE\u91CD\u590D\u6587\u4EF6\u7F16\u53F7") || text.includes("\u5938\u514B\u5206\u9875\u63D0\u524D\u7ED3\u675F");
}
function firstString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return void 0;
}
function requiredString(value, message) {
  const text = firstString(value);
  if (!text) throw new Error(message);
  return text;
}
function finiteNumber(value) {
  const num = typeof value === "number" ? value : typeof value === "string" && /^-?\d{1,12}$/.test(value) ? Number(value) : NaN;
  return Number.isFinite(num) ? num : void 0;
}
function positiveNumber(value) {
  const num = finiteNumber(value);
  return num !== void 0 && num > 0 ? num : void 0;
}
function isFinished(value) {
  return value.finish === true || value.finish === 1 || value.finish === "1" || value.finish === "true";
}
function delay2(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// node_modules/qrcode-generator/dist/qrcode.mjs
var qrcode = function(typeNumber, errorCorrectionLevel) {
  const PAD0 = 236;
  const PAD1 = 17;
  let _typeNumber = typeNumber;
  const _errorCorrectionLevel = QRErrorCorrectionLevel[errorCorrectionLevel];
  let _modules = null;
  let _moduleCount = 0;
  let _dataCache = null;
  const _dataList = [];
  const _this = {};
  const makeImpl = function(test, maskPattern) {
    _moduleCount = _typeNumber * 4 + 17;
    _modules = (function(moduleCount) {
      const modules = new Array(moduleCount);
      for (let row = 0; row < moduleCount; row += 1) {
        modules[row] = new Array(moduleCount);
        for (let col = 0; col < moduleCount; col += 1) {
          modules[row][col] = null;
        }
      }
      return modules;
    })(_moduleCount);
    setupPositionProbePattern(0, 0);
    setupPositionProbePattern(_moduleCount - 7, 0);
    setupPositionProbePattern(0, _moduleCount - 7);
    setupPositionAdjustPattern();
    setupTimingPattern();
    setupTypeInfo(test, maskPattern);
    if (_typeNumber >= 7) {
      setupTypeNumber(test);
    }
    if (_dataCache == null) {
      _dataCache = createData(_typeNumber, _errorCorrectionLevel, _dataList);
    }
    mapData(_dataCache, maskPattern);
  };
  const setupPositionProbePattern = function(row, col) {
    for (let r = -1; r <= 7; r += 1) {
      if (row + r <= -1 || _moduleCount <= row + r) continue;
      for (let c = -1; c <= 7; c += 1) {
        if (col + c <= -1 || _moduleCount <= col + c) continue;
        if (0 <= r && r <= 6 && (c == 0 || c == 6) || 0 <= c && c <= 6 && (r == 0 || r == 6) || 2 <= r && r <= 4 && 2 <= c && c <= 4) {
          _modules[row + r][col + c] = true;
        } else {
          _modules[row + r][col + c] = false;
        }
      }
    }
  };
  const getBestMaskPattern = function() {
    let minLostPoint = 0;
    let pattern = 0;
    for (let i = 0; i < 8; i += 1) {
      makeImpl(true, i);
      const lostPoint = QRUtil.getLostPoint(_this);
      if (i == 0 || minLostPoint > lostPoint) {
        minLostPoint = lostPoint;
        pattern = i;
      }
    }
    return pattern;
  };
  const setupTimingPattern = function() {
    for (let r = 8; r < _moduleCount - 8; r += 1) {
      if (_modules[r][6] != null) {
        continue;
      }
      _modules[r][6] = r % 2 == 0;
    }
    for (let c = 8; c < _moduleCount - 8; c += 1) {
      if (_modules[6][c] != null) {
        continue;
      }
      _modules[6][c] = c % 2 == 0;
    }
  };
  const setupPositionAdjustPattern = function() {
    const pos = QRUtil.getPatternPosition(_typeNumber);
    for (let i = 0; i < pos.length; i += 1) {
      for (let j = 0; j < pos.length; j += 1) {
        const row = pos[i];
        const col = pos[j];
        if (_modules[row][col] != null) {
          continue;
        }
        for (let r = -2; r <= 2; r += 1) {
          for (let c = -2; c <= 2; c += 1) {
            if (r == -2 || r == 2 || c == -2 || c == 2 || r == 0 && c == 0) {
              _modules[row + r][col + c] = true;
            } else {
              _modules[row + r][col + c] = false;
            }
          }
        }
      }
    }
  };
  const setupTypeNumber = function(test) {
    const bits = QRUtil.getBCHTypeNumber(_typeNumber);
    for (let i = 0; i < 18; i += 1) {
      const mod = !test && (bits >> i & 1) == 1;
      _modules[Math.floor(i / 3)][i % 3 + _moduleCount - 8 - 3] = mod;
    }
    for (let i = 0; i < 18; i += 1) {
      const mod = !test && (bits >> i & 1) == 1;
      _modules[i % 3 + _moduleCount - 8 - 3][Math.floor(i / 3)] = mod;
    }
  };
  const setupTypeInfo = function(test, maskPattern) {
    const data = _errorCorrectionLevel << 3 | maskPattern;
    const bits = QRUtil.getBCHTypeInfo(data);
    for (let i = 0; i < 15; i += 1) {
      const mod = !test && (bits >> i & 1) == 1;
      if (i < 6) {
        _modules[i][8] = mod;
      } else if (i < 8) {
        _modules[i + 1][8] = mod;
      } else {
        _modules[_moduleCount - 15 + i][8] = mod;
      }
    }
    for (let i = 0; i < 15; i += 1) {
      const mod = !test && (bits >> i & 1) == 1;
      if (i < 8) {
        _modules[8][_moduleCount - i - 1] = mod;
      } else if (i < 9) {
        _modules[8][15 - i - 1 + 1] = mod;
      } else {
        _modules[8][15 - i - 1] = mod;
      }
    }
    _modules[_moduleCount - 8][8] = !test;
  };
  const mapData = function(data, maskPattern) {
    let inc = -1;
    let row = _moduleCount - 1;
    let bitIndex = 7;
    let byteIndex = 0;
    const maskFunc = QRUtil.getMaskFunction(maskPattern);
    for (let col = _moduleCount - 1; col > 0; col -= 2) {
      if (col == 6) col -= 1;
      while (true) {
        for (let c = 0; c < 2; c += 1) {
          if (_modules[row][col - c] == null) {
            let dark = false;
            if (byteIndex < data.length) {
              dark = (data[byteIndex] >>> bitIndex & 1) == 1;
            }
            const mask = maskFunc(row, col - c);
            if (mask) {
              dark = !dark;
            }
            _modules[row][col - c] = dark;
            bitIndex -= 1;
            if (bitIndex == -1) {
              byteIndex += 1;
              bitIndex = 7;
            }
          }
        }
        row += inc;
        if (row < 0 || _moduleCount <= row) {
          row -= inc;
          inc = -inc;
          break;
        }
      }
    }
  };
  const createBytes = function(buffer, rsBlocks) {
    let offset = 0;
    let maxDcCount = 0;
    let maxEcCount = 0;
    const dcdata = new Array(rsBlocks.length);
    const ecdata = new Array(rsBlocks.length);
    for (let r = 0; r < rsBlocks.length; r += 1) {
      const dcCount = rsBlocks[r].dataCount;
      const ecCount = rsBlocks[r].totalCount - dcCount;
      maxDcCount = Math.max(maxDcCount, dcCount);
      maxEcCount = Math.max(maxEcCount, ecCount);
      dcdata[r] = new Array(dcCount);
      for (let i = 0; i < dcdata[r].length; i += 1) {
        dcdata[r][i] = 255 & buffer.getBuffer()[i + offset];
      }
      offset += dcCount;
      const rsPoly = QRUtil.getErrorCorrectPolynomial(ecCount);
      const rawPoly = qrPolynomial(dcdata[r], rsPoly.getLength() - 1);
      const modPoly = rawPoly.mod(rsPoly);
      ecdata[r] = new Array(rsPoly.getLength() - 1);
      for (let i = 0; i < ecdata[r].length; i += 1) {
        const modIndex = i + modPoly.getLength() - ecdata[r].length;
        ecdata[r][i] = modIndex >= 0 ? modPoly.getAt(modIndex) : 0;
      }
    }
    let totalCodeCount = 0;
    for (let i = 0; i < rsBlocks.length; i += 1) {
      totalCodeCount += rsBlocks[i].totalCount;
    }
    const data = new Array(totalCodeCount);
    let index = 0;
    for (let i = 0; i < maxDcCount; i += 1) {
      for (let r = 0; r < rsBlocks.length; r += 1) {
        if (i < dcdata[r].length) {
          data[index] = dcdata[r][i];
          index += 1;
        }
      }
    }
    for (let i = 0; i < maxEcCount; i += 1) {
      for (let r = 0; r < rsBlocks.length; r += 1) {
        if (i < ecdata[r].length) {
          data[index] = ecdata[r][i];
          index += 1;
        }
      }
    }
    return data;
  };
  const createData = function(typeNumber2, errorCorrectionLevel2, dataList) {
    const rsBlocks = QRRSBlock.getRSBlocks(typeNumber2, errorCorrectionLevel2);
    const buffer = qrBitBuffer();
    for (let i = 0; i < dataList.length; i += 1) {
      const data = dataList[i];
      buffer.put(data.getMode(), 4);
      buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber2));
      data.write(buffer);
    }
    let totalDataCount = 0;
    for (let i = 0; i < rsBlocks.length; i += 1) {
      totalDataCount += rsBlocks[i].dataCount;
    }
    if (buffer.getLengthInBits() > totalDataCount * 8) {
      throw "code length overflow. (" + buffer.getLengthInBits() + ">" + totalDataCount * 8 + ")";
    }
    if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) {
      buffer.put(0, 4);
    }
    while (buffer.getLengthInBits() % 8 != 0) {
      buffer.putBit(false);
    }
    while (true) {
      if (buffer.getLengthInBits() >= totalDataCount * 8) {
        break;
      }
      buffer.put(PAD0, 8);
      if (buffer.getLengthInBits() >= totalDataCount * 8) {
        break;
      }
      buffer.put(PAD1, 8);
    }
    return createBytes(buffer, rsBlocks);
  };
  _this.addData = function(data, mode) {
    mode = mode || "Byte";
    let newData = null;
    switch (mode) {
      case "Numeric":
        newData = qrNumber(data);
        break;
      case "Alphanumeric":
        newData = qrAlphaNum(data);
        break;
      case "Byte":
        newData = qr8BitByte(data);
        break;
      case "Kanji":
        newData = qrKanji(data);
        break;
      default:
        throw "mode:" + mode;
    }
    _dataList.push(newData);
    _dataCache = null;
  };
  _this.isDark = function(row, col) {
    if (row < 0 || _moduleCount <= row || col < 0 || _moduleCount <= col) {
      throw row + "," + col;
    }
    return _modules[row][col];
  };
  _this.getModuleCount = function() {
    return _moduleCount;
  };
  _this.make = function() {
    if (_typeNumber < 1) {
      let typeNumber2 = 1;
      for (; typeNumber2 < 40; typeNumber2++) {
        const rsBlocks = QRRSBlock.getRSBlocks(typeNumber2, _errorCorrectionLevel);
        const buffer = qrBitBuffer();
        for (let i = 0; i < _dataList.length; i++) {
          const data = _dataList[i];
          buffer.put(data.getMode(), 4);
          buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber2));
          data.write(buffer);
        }
        let totalDataCount = 0;
        for (let i = 0; i < rsBlocks.length; i++) {
          totalDataCount += rsBlocks[i].dataCount;
        }
        if (buffer.getLengthInBits() <= totalDataCount * 8) {
          break;
        }
      }
      _typeNumber = typeNumber2;
    }
    makeImpl(false, getBestMaskPattern());
  };
  _this.createTableTag = function(cellSize, margin) {
    cellSize = cellSize || 2;
    margin = typeof margin == "undefined" ? cellSize * 4 : margin;
    let qrHtml = "";
    qrHtml += '<table style="';
    qrHtml += " border-width: 0px; border-style: none;";
    qrHtml += " border-collapse: collapse;";
    qrHtml += " padding: 0px; margin: " + margin + "px;";
    qrHtml += '">';
    qrHtml += "<tbody>";
    for (let r = 0; r < _this.getModuleCount(); r += 1) {
      qrHtml += "<tr>";
      for (let c = 0; c < _this.getModuleCount(); c += 1) {
        qrHtml += '<td style="';
        qrHtml += " border-width: 0px; border-style: none;";
        qrHtml += " border-collapse: collapse;";
        qrHtml += " padding: 0px; margin: 0px;";
        qrHtml += " width: " + cellSize + "px;";
        qrHtml += " height: " + cellSize + "px;";
        qrHtml += " background-color: ";
        qrHtml += _this.isDark(r, c) ? "#000000" : "#ffffff";
        qrHtml += ";";
        qrHtml += '"/>';
      }
      qrHtml += "</tr>";
    }
    qrHtml += "</tbody>";
    qrHtml += "</table>";
    return qrHtml;
  };
  _this.createSvgTag = function(cellSize, margin, alt, title) {
    let opts = {};
    if (typeof arguments[0] == "object") {
      opts = arguments[0];
      cellSize = opts.cellSize;
      margin = opts.margin;
      alt = opts.alt;
      title = opts.title;
    }
    cellSize = cellSize || 2;
    margin = typeof margin == "undefined" ? cellSize * 4 : margin;
    alt = typeof alt === "string" ? { text: alt } : alt || {};
    alt.text = alt.text || null;
    alt.id = alt.text ? alt.id || "qrcode-description" : null;
    title = typeof title === "string" ? { text: title } : title || {};
    title.text = title.text || null;
    title.id = title.text ? title.id || "qrcode-title" : null;
    const size = _this.getModuleCount() * cellSize + margin * 2;
    let c, mc, r, mr, qrSvg = "", rect;
    rect = "l" + cellSize + ",0 0," + cellSize + " -" + cellSize + ",0 0,-" + cellSize + "z ";
    qrSvg += '<svg version="1.1" xmlns="http://www.w3.org/2000/svg"';
    qrSvg += !opts.scalable ? ' width="' + size + 'px" height="' + size + 'px"' : "";
    qrSvg += ' viewBox="0 0 ' + size + " " + size + '" ';
    qrSvg += ' preserveAspectRatio="xMinYMin meet"';
    qrSvg += title.text || alt.text ? ' role="img" aria-labelledby="' + escapeXml([title.id, alt.id].join(" ").trim()) + '"' : "";
    qrSvg += ">";
    qrSvg += title.text ? '<title id="' + escapeXml(title.id) + '">' + escapeXml(title.text) + "</title>" : "";
    qrSvg += alt.text ? '<description id="' + escapeXml(alt.id) + '">' + escapeXml(alt.text) + "</description>" : "";
    qrSvg += '<rect width="100%" height="100%" fill="white" cx="0" cy="0"/>';
    qrSvg += '<path d="';
    for (r = 0; r < _this.getModuleCount(); r += 1) {
      mr = r * cellSize + margin;
      for (c = 0; c < _this.getModuleCount(); c += 1) {
        if (_this.isDark(r, c)) {
          mc = c * cellSize + margin;
          qrSvg += "M" + mc + "," + mr + rect;
        }
      }
    }
    qrSvg += '" stroke="transparent" fill="black"/>';
    qrSvg += "</svg>";
    return qrSvg;
  };
  _this.createDataURL = function(cellSize, margin) {
    cellSize = cellSize || 2;
    margin = typeof margin == "undefined" ? cellSize * 4 : margin;
    const size = _this.getModuleCount() * cellSize + margin * 2;
    const min = margin;
    const max = size - margin;
    return createDataURL(size, size, function(x, y) {
      if (min <= x && x < max && min <= y && y < max) {
        const c = Math.floor((x - min) / cellSize);
        const r = Math.floor((y - min) / cellSize);
        return _this.isDark(r, c) ? 0 : 1;
      } else {
        return 1;
      }
    });
  };
  _this.createImgTag = function(cellSize, margin, alt) {
    cellSize = cellSize || 2;
    margin = typeof margin == "undefined" ? cellSize * 4 : margin;
    const size = _this.getModuleCount() * cellSize + margin * 2;
    let img = "";
    img += "<img";
    img += ' src="';
    img += _this.createDataURL(cellSize, margin);
    img += '"';
    img += ' width="';
    img += size;
    img += '"';
    img += ' height="';
    img += size;
    img += '"';
    if (alt) {
      img += ' alt="';
      img += escapeXml(alt);
      img += '"';
    }
    img += "/>";
    return img;
  };
  const escapeXml = function(s) {
    let escaped = "";
    for (let i = 0; i < s.length; i += 1) {
      const c = s.charAt(i);
      switch (c) {
        case "<":
          escaped += "&lt;";
          break;
        case ">":
          escaped += "&gt;";
          break;
        case "&":
          escaped += "&amp;";
          break;
        case '"':
          escaped += "&quot;";
          break;
        default:
          escaped += c;
          break;
      }
    }
    return escaped;
  };
  const _createHalfASCII = function(margin) {
    const cellSize = 1;
    margin = typeof margin == "undefined" ? cellSize * 2 : margin;
    const size = _this.getModuleCount() * cellSize + margin * 2;
    const min = margin;
    const max = size - margin;
    let y, x, r1, r2, p;
    const blocks = {
      "\u2588\u2588": "\u2588",
      "\u2588 ": "\u2580",
      " \u2588": "\u2584",
      "  ": " "
    };
    const blocksLastLineNoMargin = {
      "\u2588\u2588": "\u2580",
      "\u2588 ": "\u2580",
      " \u2588": " ",
      "  ": " "
    };
    let ascii = "";
    for (y = 0; y < size; y += 2) {
      r1 = Math.floor((y - min) / cellSize);
      r2 = Math.floor((y + 1 - min) / cellSize);
      for (x = 0; x < size; x += 1) {
        p = "\u2588";
        if (min <= x && x < max && min <= y && y < max && _this.isDark(r1, Math.floor((x - min) / cellSize))) {
          p = " ";
        }
        if (min <= x && x < max && min <= y + 1 && y + 1 < max && _this.isDark(r2, Math.floor((x - min) / cellSize))) {
          p += " ";
        } else {
          p += "\u2588";
        }
        ascii += margin < 1 && y + 1 >= max ? blocksLastLineNoMargin[p] : blocks[p];
      }
      ascii += "\n";
    }
    if (size % 2 && margin > 0) {
      return ascii.substring(0, ascii.length - size - 1) + Array(size + 1).join("\u2580");
    }
    return ascii.substring(0, ascii.length - 1);
  };
  _this.createASCII = function(cellSize, margin) {
    cellSize = cellSize || 1;
    if (cellSize < 2) {
      return _createHalfASCII(margin);
    }
    cellSize -= 1;
    margin = typeof margin == "undefined" ? cellSize * 2 : margin;
    const size = _this.getModuleCount() * cellSize + margin * 2;
    const min = margin;
    const max = size - margin;
    let y, x, r, p;
    const white = Array(cellSize + 1).join("\u2588\u2588");
    const black = Array(cellSize + 1).join("  ");
    let ascii = "";
    let line = "";
    for (y = 0; y < size; y += 1) {
      r = Math.floor((y - min) / cellSize);
      line = "";
      for (x = 0; x < size; x += 1) {
        p = 1;
        if (min <= x && x < max && min <= y && y < max && _this.isDark(r, Math.floor((x - min) / cellSize))) {
          p = 0;
        }
        line += p ? white : black;
      }
      for (r = 0; r < cellSize; r += 1) {
        ascii += line + "\n";
      }
    }
    return ascii.substring(0, ascii.length - 1);
  };
  _this.renderTo2dContext = function(context, cellSize) {
    cellSize = cellSize || 2;
    const length = _this.getModuleCount();
    for (let row = 0; row < length; row++) {
      for (let col = 0; col < length; col++) {
        context.fillStyle = _this.isDark(row, col) ? "black" : "white";
        context.fillRect(col * cellSize, row * cellSize, cellSize, cellSize);
      }
    }
  };
  return _this;
};
qrcode.stringToBytes = function(s) {
  const bytes = [];
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    bytes.push(c & 255);
  }
  return bytes;
};
qrcode.createStringToBytes = function(unicodeData, numChars) {
  const unicodeMap = (function() {
    const bin = base64DecodeInputStream(unicodeData);
    const read = function() {
      const b = bin.read();
      if (b == -1) throw "eof";
      return b;
    };
    let count = 0;
    const unicodeMap2 = {};
    while (true) {
      const b0 = bin.read();
      if (b0 == -1) break;
      const b1 = read();
      const b2 = read();
      const b3 = read();
      const k = String.fromCharCode(b0 << 8 | b1);
      const v = b2 << 8 | b3;
      unicodeMap2[k] = v;
      count += 1;
    }
    if (count != numChars) {
      throw count + " != " + numChars;
    }
    return unicodeMap2;
  })();
  const unknownChar = "?".charCodeAt(0);
  return function(s) {
    const bytes = [];
    for (let i = 0; i < s.length; i += 1) {
      const c = s.charCodeAt(i);
      if (c < 128) {
        bytes.push(c);
      } else {
        const b = unicodeMap[s.charAt(i)];
        if (typeof b == "number") {
          if ((b & 255) == b) {
            bytes.push(b);
          } else {
            bytes.push(b >>> 8);
            bytes.push(b & 255);
          }
        } else {
          bytes.push(unknownChar);
        }
      }
    }
    return bytes;
  };
};
var QRMode = {
  MODE_NUMBER: 1 << 0,
  MODE_ALPHA_NUM: 1 << 1,
  MODE_8BIT_BYTE: 1 << 2,
  MODE_KANJI: 1 << 3
};
var QRErrorCorrectionLevel = {
  L: 1,
  M: 0,
  Q: 3,
  H: 2
};
var QRMaskPattern = {
  PATTERN000: 0,
  PATTERN001: 1,
  PATTERN010: 2,
  PATTERN011: 3,
  PATTERN100: 4,
  PATTERN101: 5,
  PATTERN110: 6,
  PATTERN111: 7
};
var QRUtil = (function() {
  const PATTERN_POSITION_TABLE = [
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
    [6, 30, 54],
    [6, 32, 58],
    [6, 34, 62],
    [6, 26, 46, 66],
    [6, 26, 48, 70],
    [6, 26, 50, 74],
    [6, 30, 54, 78],
    [6, 30, 56, 82],
    [6, 30, 58, 86],
    [6, 34, 62, 90],
    [6, 28, 50, 72, 94],
    [6, 26, 50, 74, 98],
    [6, 30, 54, 78, 102],
    [6, 28, 54, 80, 106],
    [6, 32, 58, 84, 110],
    [6, 30, 58, 86, 114],
    [6, 34, 62, 90, 118],
    [6, 26, 50, 74, 98, 122],
    [6, 30, 54, 78, 102, 126],
    [6, 26, 52, 78, 104, 130],
    [6, 30, 56, 82, 108, 134],
    [6, 34, 60, 86, 112, 138],
    [6, 30, 58, 86, 114, 142],
    [6, 34, 62, 90, 118, 146],
    [6, 30, 54, 78, 102, 126, 150],
    [6, 24, 50, 76, 102, 128, 154],
    [6, 28, 54, 80, 106, 132, 158],
    [6, 32, 58, 84, 110, 136, 162],
    [6, 26, 54, 82, 110, 138, 166],
    [6, 30, 58, 86, 114, 142, 170]
  ];
  const G15 = 1 << 10 | 1 << 8 | 1 << 5 | 1 << 4 | 1 << 2 | 1 << 1 | 1 << 0;
  const G18 = 1 << 12 | 1 << 11 | 1 << 10 | 1 << 9 | 1 << 8 | 1 << 5 | 1 << 2 | 1 << 0;
  const G15_MASK = 1 << 14 | 1 << 12 | 1 << 10 | 1 << 4 | 1 << 1;
  const _this = {};
  const getBCHDigit = function(data) {
    let digit = 0;
    while (data != 0) {
      digit += 1;
      data >>>= 1;
    }
    return digit;
  };
  _this.getBCHTypeInfo = function(data) {
    let d = data << 10;
    while (getBCHDigit(d) - getBCHDigit(G15) >= 0) {
      d ^= G15 << getBCHDigit(d) - getBCHDigit(G15);
    }
    return (data << 10 | d) ^ G15_MASK;
  };
  _this.getBCHTypeNumber = function(data) {
    let d = data << 12;
    while (getBCHDigit(d) - getBCHDigit(G18) >= 0) {
      d ^= G18 << getBCHDigit(d) - getBCHDigit(G18);
    }
    return data << 12 | d;
  };
  _this.getPatternPosition = function(typeNumber) {
    return PATTERN_POSITION_TABLE[typeNumber - 1];
  };
  _this.getMaskFunction = function(maskPattern) {
    switch (maskPattern) {
      case QRMaskPattern.PATTERN000:
        return function(i, j) {
          return (i + j) % 2 == 0;
        };
      case QRMaskPattern.PATTERN001:
        return function(i, j) {
          return i % 2 == 0;
        };
      case QRMaskPattern.PATTERN010:
        return function(i, j) {
          return j % 3 == 0;
        };
      case QRMaskPattern.PATTERN011:
        return function(i, j) {
          return (i + j) % 3 == 0;
        };
      case QRMaskPattern.PATTERN100:
        return function(i, j) {
          return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 == 0;
        };
      case QRMaskPattern.PATTERN101:
        return function(i, j) {
          return i * j % 2 + i * j % 3 == 0;
        };
      case QRMaskPattern.PATTERN110:
        return function(i, j) {
          return (i * j % 2 + i * j % 3) % 2 == 0;
        };
      case QRMaskPattern.PATTERN111:
        return function(i, j) {
          return (i * j % 3 + (i + j) % 2) % 2 == 0;
        };
      default:
        throw "bad maskPattern:" + maskPattern;
    }
  };
  _this.getErrorCorrectPolynomial = function(errorCorrectLength) {
    let a = qrPolynomial([1], 0);
    for (let i = 0; i < errorCorrectLength; i += 1) {
      a = a.multiply(qrPolynomial([1, QRMath.gexp(i)], 0));
    }
    return a;
  };
  _this.getLengthInBits = function(mode, type) {
    if (1 <= type && type < 10) {
      switch (mode) {
        case QRMode.MODE_NUMBER:
          return 10;
        case QRMode.MODE_ALPHA_NUM:
          return 9;
        case QRMode.MODE_8BIT_BYTE:
          return 8;
        case QRMode.MODE_KANJI:
          return 8;
        default:
          throw "mode:" + mode;
      }
    } else if (type < 27) {
      switch (mode) {
        case QRMode.MODE_NUMBER:
          return 12;
        case QRMode.MODE_ALPHA_NUM:
          return 11;
        case QRMode.MODE_8BIT_BYTE:
          return 16;
        case QRMode.MODE_KANJI:
          return 10;
        default:
          throw "mode:" + mode;
      }
    } else if (type < 41) {
      switch (mode) {
        case QRMode.MODE_NUMBER:
          return 14;
        case QRMode.MODE_ALPHA_NUM:
          return 13;
        case QRMode.MODE_8BIT_BYTE:
          return 16;
        case QRMode.MODE_KANJI:
          return 12;
        default:
          throw "mode:" + mode;
      }
    } else {
      throw "type:" + type;
    }
  };
  _this.getLostPoint = function(qrcode2) {
    const moduleCount = qrcode2.getModuleCount();
    let lostPoint = 0;
    for (let row = 0; row < moduleCount; row += 1) {
      for (let col = 0; col < moduleCount; col += 1) {
        let sameCount = 0;
        const dark = qrcode2.isDark(row, col);
        for (let r = -1; r <= 1; r += 1) {
          if (row + r < 0 || moduleCount <= row + r) {
            continue;
          }
          for (let c = -1; c <= 1; c += 1) {
            if (col + c < 0 || moduleCount <= col + c) {
              continue;
            }
            if (r == 0 && c == 0) {
              continue;
            }
            if (dark == qrcode2.isDark(row + r, col + c)) {
              sameCount += 1;
            }
          }
        }
        if (sameCount > 5) {
          lostPoint += 3 + sameCount - 5;
        }
      }
    }
    ;
    for (let row = 0; row < moduleCount - 1; row += 1) {
      for (let col = 0; col < moduleCount - 1; col += 1) {
        let count = 0;
        if (qrcode2.isDark(row, col)) count += 1;
        if (qrcode2.isDark(row + 1, col)) count += 1;
        if (qrcode2.isDark(row, col + 1)) count += 1;
        if (qrcode2.isDark(row + 1, col + 1)) count += 1;
        if (count == 0 || count == 4) {
          lostPoint += 3;
        }
      }
    }
    for (let row = 0; row < moduleCount; row += 1) {
      for (let col = 0; col < moduleCount - 6; col += 1) {
        if (qrcode2.isDark(row, col) && !qrcode2.isDark(row, col + 1) && qrcode2.isDark(row, col + 2) && qrcode2.isDark(row, col + 3) && qrcode2.isDark(row, col + 4) && !qrcode2.isDark(row, col + 5) && qrcode2.isDark(row, col + 6)) {
          lostPoint += 40;
        }
      }
    }
    for (let col = 0; col < moduleCount; col += 1) {
      for (let row = 0; row < moduleCount - 6; row += 1) {
        if (qrcode2.isDark(row, col) && !qrcode2.isDark(row + 1, col) && qrcode2.isDark(row + 2, col) && qrcode2.isDark(row + 3, col) && qrcode2.isDark(row + 4, col) && !qrcode2.isDark(row + 5, col) && qrcode2.isDark(row + 6, col)) {
          lostPoint += 40;
        }
      }
    }
    let darkCount = 0;
    for (let col = 0; col < moduleCount; col += 1) {
      for (let row = 0; row < moduleCount; row += 1) {
        if (qrcode2.isDark(row, col)) {
          darkCount += 1;
        }
      }
    }
    const ratio = Math.abs(100 * darkCount / moduleCount / moduleCount - 50) / 5;
    lostPoint += ratio * 10;
    return lostPoint;
  };
  return _this;
})();
var QRMath = (function() {
  const EXP_TABLE = new Array(256);
  const LOG_TABLE = new Array(256);
  for (let i = 0; i < 8; i += 1) {
    EXP_TABLE[i] = 1 << i;
  }
  for (let i = 8; i < 256; i += 1) {
    EXP_TABLE[i] = EXP_TABLE[i - 4] ^ EXP_TABLE[i - 5] ^ EXP_TABLE[i - 6] ^ EXP_TABLE[i - 8];
  }
  for (let i = 0; i < 255; i += 1) {
    LOG_TABLE[EXP_TABLE[i]] = i;
  }
  const _this = {};
  _this.glog = function(n) {
    if (n < 1) {
      throw "glog(" + n + ")";
    }
    return LOG_TABLE[n];
  };
  _this.gexp = function(n) {
    while (n < 0) {
      n += 255;
    }
    while (n >= 256) {
      n -= 255;
    }
    return EXP_TABLE[n];
  };
  return _this;
})();
var qrPolynomial = function(num, shift) {
  if (typeof num.length == "undefined") {
    throw num.length + "/" + shift;
  }
  const _num = (function() {
    let offset = 0;
    while (offset < num.length && num[offset] == 0) {
      offset += 1;
    }
    const _num2 = new Array(num.length - offset + shift);
    for (let i = 0; i < num.length - offset; i += 1) {
      _num2[i] = num[i + offset];
    }
    return _num2;
  })();
  const _this = {};
  _this.getAt = function(index) {
    return _num[index];
  };
  _this.getLength = function() {
    return _num.length;
  };
  _this.multiply = function(e) {
    const num2 = new Array(_this.getLength() + e.getLength() - 1);
    for (let i = 0; i < _this.getLength(); i += 1) {
      for (let j = 0; j < e.getLength(); j += 1) {
        num2[i + j] ^= QRMath.gexp(QRMath.glog(_this.getAt(i)) + QRMath.glog(e.getAt(j)));
      }
    }
    return qrPolynomial(num2, 0);
  };
  _this.mod = function(e) {
    if (_this.getLength() - e.getLength() < 0) {
      return _this;
    }
    const ratio = QRMath.glog(_this.getAt(0)) - QRMath.glog(e.getAt(0));
    const num2 = new Array(_this.getLength());
    for (let i = 0; i < _this.getLength(); i += 1) {
      num2[i] = _this.getAt(i);
    }
    for (let i = 0; i < e.getLength(); i += 1) {
      num2[i] ^= QRMath.gexp(QRMath.glog(e.getAt(i)) + ratio);
    }
    return qrPolynomial(num2, 0).mod(e);
  };
  return _this;
};
var QRRSBlock = (function() {
  const RS_BLOCK_TABLE = [
    // L
    // M
    // Q
    // H
    // 1
    [1, 26, 19],
    [1, 26, 16],
    [1, 26, 13],
    [1, 26, 9],
    // 2
    [1, 44, 34],
    [1, 44, 28],
    [1, 44, 22],
    [1, 44, 16],
    // 3
    [1, 70, 55],
    [1, 70, 44],
    [2, 35, 17],
    [2, 35, 13],
    // 4
    [1, 100, 80],
    [2, 50, 32],
    [2, 50, 24],
    [4, 25, 9],
    // 5
    [1, 134, 108],
    [2, 67, 43],
    [2, 33, 15, 2, 34, 16],
    [2, 33, 11, 2, 34, 12],
    // 6
    [2, 86, 68],
    [4, 43, 27],
    [4, 43, 19],
    [4, 43, 15],
    // 7
    [2, 98, 78],
    [4, 49, 31],
    [2, 32, 14, 4, 33, 15],
    [4, 39, 13, 1, 40, 14],
    // 8
    [2, 121, 97],
    [2, 60, 38, 2, 61, 39],
    [4, 40, 18, 2, 41, 19],
    [4, 40, 14, 2, 41, 15],
    // 9
    [2, 146, 116],
    [3, 58, 36, 2, 59, 37],
    [4, 36, 16, 4, 37, 17],
    [4, 36, 12, 4, 37, 13],
    // 10
    [2, 86, 68, 2, 87, 69],
    [4, 69, 43, 1, 70, 44],
    [6, 43, 19, 2, 44, 20],
    [6, 43, 15, 2, 44, 16],
    // 11
    [4, 101, 81],
    [1, 80, 50, 4, 81, 51],
    [4, 50, 22, 4, 51, 23],
    [3, 36, 12, 8, 37, 13],
    // 12
    [2, 116, 92, 2, 117, 93],
    [6, 58, 36, 2, 59, 37],
    [4, 46, 20, 6, 47, 21],
    [7, 42, 14, 4, 43, 15],
    // 13
    [4, 133, 107],
    [8, 59, 37, 1, 60, 38],
    [8, 44, 20, 4, 45, 21],
    [12, 33, 11, 4, 34, 12],
    // 14
    [3, 145, 115, 1, 146, 116],
    [4, 64, 40, 5, 65, 41],
    [11, 36, 16, 5, 37, 17],
    [11, 36, 12, 5, 37, 13],
    // 15
    [5, 109, 87, 1, 110, 88],
    [5, 65, 41, 5, 66, 42],
    [5, 54, 24, 7, 55, 25],
    [11, 36, 12, 7, 37, 13],
    // 16
    [5, 122, 98, 1, 123, 99],
    [7, 73, 45, 3, 74, 46],
    [15, 43, 19, 2, 44, 20],
    [3, 45, 15, 13, 46, 16],
    // 17
    [1, 135, 107, 5, 136, 108],
    [10, 74, 46, 1, 75, 47],
    [1, 50, 22, 15, 51, 23],
    [2, 42, 14, 17, 43, 15],
    // 18
    [5, 150, 120, 1, 151, 121],
    [9, 69, 43, 4, 70, 44],
    [17, 50, 22, 1, 51, 23],
    [2, 42, 14, 19, 43, 15],
    // 19
    [3, 141, 113, 4, 142, 114],
    [3, 70, 44, 11, 71, 45],
    [17, 47, 21, 4, 48, 22],
    [9, 39, 13, 16, 40, 14],
    // 20
    [3, 135, 107, 5, 136, 108],
    [3, 67, 41, 13, 68, 42],
    [15, 54, 24, 5, 55, 25],
    [15, 43, 15, 10, 44, 16],
    // 21
    [4, 144, 116, 4, 145, 117],
    [17, 68, 42],
    [17, 50, 22, 6, 51, 23],
    [19, 46, 16, 6, 47, 17],
    // 22
    [2, 139, 111, 7, 140, 112],
    [17, 74, 46],
    [7, 54, 24, 16, 55, 25],
    [34, 37, 13],
    // 23
    [4, 151, 121, 5, 152, 122],
    [4, 75, 47, 14, 76, 48],
    [11, 54, 24, 14, 55, 25],
    [16, 45, 15, 14, 46, 16],
    // 24
    [6, 147, 117, 4, 148, 118],
    [6, 73, 45, 14, 74, 46],
    [11, 54, 24, 16, 55, 25],
    [30, 46, 16, 2, 47, 17],
    // 25
    [8, 132, 106, 4, 133, 107],
    [8, 75, 47, 13, 76, 48],
    [7, 54, 24, 22, 55, 25],
    [22, 45, 15, 13, 46, 16],
    // 26
    [10, 142, 114, 2, 143, 115],
    [19, 74, 46, 4, 75, 47],
    [28, 50, 22, 6, 51, 23],
    [33, 46, 16, 4, 47, 17],
    // 27
    [8, 152, 122, 4, 153, 123],
    [22, 73, 45, 3, 74, 46],
    [8, 53, 23, 26, 54, 24],
    [12, 45, 15, 28, 46, 16],
    // 28
    [3, 147, 117, 10, 148, 118],
    [3, 73, 45, 23, 74, 46],
    [4, 54, 24, 31, 55, 25],
    [11, 45, 15, 31, 46, 16],
    // 29
    [7, 146, 116, 7, 147, 117],
    [21, 73, 45, 7, 74, 46],
    [1, 53, 23, 37, 54, 24],
    [19, 45, 15, 26, 46, 16],
    // 30
    [5, 145, 115, 10, 146, 116],
    [19, 75, 47, 10, 76, 48],
    [15, 54, 24, 25, 55, 25],
    [23, 45, 15, 25, 46, 16],
    // 31
    [13, 145, 115, 3, 146, 116],
    [2, 74, 46, 29, 75, 47],
    [42, 54, 24, 1, 55, 25],
    [23, 45, 15, 28, 46, 16],
    // 32
    [17, 145, 115],
    [10, 74, 46, 23, 75, 47],
    [10, 54, 24, 35, 55, 25],
    [19, 45, 15, 35, 46, 16],
    // 33
    [17, 145, 115, 1, 146, 116],
    [14, 74, 46, 21, 75, 47],
    [29, 54, 24, 19, 55, 25],
    [11, 45, 15, 46, 46, 16],
    // 34
    [13, 145, 115, 6, 146, 116],
    [14, 74, 46, 23, 75, 47],
    [44, 54, 24, 7, 55, 25],
    [59, 46, 16, 1, 47, 17],
    // 35
    [12, 151, 121, 7, 152, 122],
    [12, 75, 47, 26, 76, 48],
    [39, 54, 24, 14, 55, 25],
    [22, 45, 15, 41, 46, 16],
    // 36
    [6, 151, 121, 14, 152, 122],
    [6, 75, 47, 34, 76, 48],
    [46, 54, 24, 10, 55, 25],
    [2, 45, 15, 64, 46, 16],
    // 37
    [17, 152, 122, 4, 153, 123],
    [29, 74, 46, 14, 75, 47],
    [49, 54, 24, 10, 55, 25],
    [24, 45, 15, 46, 46, 16],
    // 38
    [4, 152, 122, 18, 153, 123],
    [13, 74, 46, 32, 75, 47],
    [48, 54, 24, 14, 55, 25],
    [42, 45, 15, 32, 46, 16],
    // 39
    [20, 147, 117, 4, 148, 118],
    [40, 75, 47, 7, 76, 48],
    [43, 54, 24, 22, 55, 25],
    [10, 45, 15, 67, 46, 16],
    // 40
    [19, 148, 118, 6, 149, 119],
    [18, 75, 47, 31, 76, 48],
    [34, 54, 24, 34, 55, 25],
    [20, 45, 15, 61, 46, 16]
  ];
  const qrRSBlock = function(totalCount, dataCount) {
    const _this2 = {};
    _this2.totalCount = totalCount;
    _this2.dataCount = dataCount;
    return _this2;
  };
  const _this = {};
  const getRsBlockTable = function(typeNumber, errorCorrectionLevel) {
    switch (errorCorrectionLevel) {
      case QRErrorCorrectionLevel.L:
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 0];
      case QRErrorCorrectionLevel.M:
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 1];
      case QRErrorCorrectionLevel.Q:
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 2];
      case QRErrorCorrectionLevel.H:
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 3];
      default:
        return void 0;
    }
  };
  _this.getRSBlocks = function(typeNumber, errorCorrectionLevel) {
    const rsBlock = getRsBlockTable(typeNumber, errorCorrectionLevel);
    if (typeof rsBlock == "undefined") {
      throw "bad rs block @ typeNumber:" + typeNumber + "/errorCorrectionLevel:" + errorCorrectionLevel;
    }
    const length = rsBlock.length / 3;
    const list = [];
    for (let i = 0; i < length; i += 1) {
      const count = rsBlock[i * 3 + 0];
      const totalCount = rsBlock[i * 3 + 1];
      const dataCount = rsBlock[i * 3 + 2];
      for (let j = 0; j < count; j += 1) {
        list.push(qrRSBlock(totalCount, dataCount));
      }
    }
    return list;
  };
  return _this;
})();
var qrBitBuffer = function() {
  const _buffer = [];
  let _length = 0;
  const _this = {};
  _this.getBuffer = function() {
    return _buffer;
  };
  _this.getAt = function(index) {
    const bufIndex = Math.floor(index / 8);
    return (_buffer[bufIndex] >>> 7 - index % 8 & 1) == 1;
  };
  _this.put = function(num, length) {
    for (let i = 0; i < length; i += 1) {
      _this.putBit((num >>> length - i - 1 & 1) == 1);
    }
  };
  _this.getLengthInBits = function() {
    return _length;
  };
  _this.putBit = function(bit) {
    const bufIndex = Math.floor(_length / 8);
    if (_buffer.length <= bufIndex) {
      _buffer.push(0);
    }
    if (bit) {
      _buffer[bufIndex] |= 128 >>> _length % 8;
    }
    _length += 1;
  };
  return _this;
};
var qrNumber = function(data) {
  const _mode = QRMode.MODE_NUMBER;
  const _data = data;
  const _this = {};
  _this.getMode = function() {
    return _mode;
  };
  _this.getLength = function(buffer) {
    return _data.length;
  };
  _this.write = function(buffer) {
    const data2 = _data;
    let i = 0;
    while (i + 2 < data2.length) {
      buffer.put(strToNum(data2.substring(i, i + 3)), 10);
      i += 3;
    }
    if (i < data2.length) {
      if (data2.length - i == 1) {
        buffer.put(strToNum(data2.substring(i, i + 1)), 4);
      } else if (data2.length - i == 2) {
        buffer.put(strToNum(data2.substring(i, i + 2)), 7);
      }
    }
  };
  const strToNum = function(s) {
    let num = 0;
    for (let i = 0; i < s.length; i += 1) {
      num = num * 10 + chatToNum(s.charAt(i));
    }
    return num;
  };
  const chatToNum = function(c) {
    if ("0" <= c && c <= "9") {
      return c.charCodeAt(0) - "0".charCodeAt(0);
    }
    throw "illegal char :" + c;
  };
  return _this;
};
var qrAlphaNum = function(data) {
  const _mode = QRMode.MODE_ALPHA_NUM;
  const _data = data;
  const _this = {};
  _this.getMode = function() {
    return _mode;
  };
  _this.getLength = function(buffer) {
    return _data.length;
  };
  _this.write = function(buffer) {
    const s = _data;
    let i = 0;
    while (i + 1 < s.length) {
      buffer.put(
        getCode(s.charAt(i)) * 45 + getCode(s.charAt(i + 1)),
        11
      );
      i += 2;
    }
    if (i < s.length) {
      buffer.put(getCode(s.charAt(i)), 6);
    }
  };
  const getCode = function(c) {
    if ("0" <= c && c <= "9") {
      return c.charCodeAt(0) - "0".charCodeAt(0);
    } else if ("A" <= c && c <= "Z") {
      return c.charCodeAt(0) - "A".charCodeAt(0) + 10;
    } else {
      switch (c) {
        case " ":
          return 36;
        case "$":
          return 37;
        case "%":
          return 38;
        case "*":
          return 39;
        case "+":
          return 40;
        case "-":
          return 41;
        case ".":
          return 42;
        case "/":
          return 43;
        case ":":
          return 44;
        default:
          throw "illegal char :" + c;
      }
    }
  };
  return _this;
};
var qr8BitByte = function(data) {
  const _mode = QRMode.MODE_8BIT_BYTE;
  const _data = data;
  const _bytes = qrcode.stringToBytes(data);
  const _this = {};
  _this.getMode = function() {
    return _mode;
  };
  _this.getLength = function(buffer) {
    return _bytes.length;
  };
  _this.write = function(buffer) {
    for (let i = 0; i < _bytes.length; i += 1) {
      buffer.put(_bytes[i], 8);
    }
  };
  return _this;
};
var qrKanji = function(data) {
  const _mode = QRMode.MODE_KANJI;
  const _data = data;
  const stringToBytes2 = qrcode.stringToBytes;
  !(function(c, code) {
    const test = stringToBytes2(c);
    if (test.length != 2 || (test[0] << 8 | test[1]) != code) {
      throw "sjis not supported.";
    }
  })("\u53CB", 38726);
  const _bytes = stringToBytes2(data);
  const _this = {};
  _this.getMode = function() {
    return _mode;
  };
  _this.getLength = function(buffer) {
    return ~~(_bytes.length / 2);
  };
  _this.write = function(buffer) {
    const data2 = _bytes;
    let i = 0;
    while (i + 1 < data2.length) {
      let c = (255 & data2[i]) << 8 | 255 & data2[i + 1];
      if (33088 <= c && c <= 40956) {
        c -= 33088;
      } else if (57408 <= c && c <= 60351) {
        c -= 49472;
      } else {
        throw "illegal char at " + (i + 1) + "/" + c;
      }
      c = (c >>> 8 & 255) * 192 + (c & 255);
      buffer.put(c, 13);
      i += 2;
    }
    if (i < data2.length) {
      throw "illegal char at " + (i + 1);
    }
  };
  return _this;
};
var byteArrayOutputStream = function() {
  const _bytes = [];
  const _this = {};
  _this.writeByte = function(b) {
    _bytes.push(b & 255);
  };
  _this.writeShort = function(i) {
    _this.writeByte(i);
    _this.writeByte(i >>> 8);
  };
  _this.writeBytes = function(b, off, len) {
    off = off || 0;
    len = len || b.length;
    for (let i = 0; i < len; i += 1) {
      _this.writeByte(b[i + off]);
    }
  };
  _this.writeString = function(s) {
    for (let i = 0; i < s.length; i += 1) {
      _this.writeByte(s.charCodeAt(i));
    }
  };
  _this.toByteArray = function() {
    return _bytes;
  };
  _this.toString = function() {
    let s = "";
    s += "[";
    for (let i = 0; i < _bytes.length; i += 1) {
      if (i > 0) {
        s += ",";
      }
      s += _bytes[i];
    }
    s += "]";
    return s;
  };
  return _this;
};
var base64EncodeOutputStream = function() {
  let _buffer = 0;
  let _buflen = 0;
  let _length = 0;
  let _base64 = "";
  const _this = {};
  const writeEncoded = function(b) {
    _base64 += String.fromCharCode(encode(b & 63));
  };
  const encode = function(n) {
    if (n < 0) {
      throw "n:" + n;
    } else if (n < 26) {
      return 65 + n;
    } else if (n < 52) {
      return 97 + (n - 26);
    } else if (n < 62) {
      return 48 + (n - 52);
    } else if (n == 62) {
      return 43;
    } else if (n == 63) {
      return 47;
    } else {
      throw "n:" + n;
    }
  };
  _this.writeByte = function(n) {
    _buffer = _buffer << 8 | n & 255;
    _buflen += 8;
    _length += 1;
    while (_buflen >= 6) {
      writeEncoded(_buffer >>> _buflen - 6);
      _buflen -= 6;
    }
  };
  _this.flush = function() {
    if (_buflen > 0) {
      writeEncoded(_buffer << 6 - _buflen);
      _buffer = 0;
      _buflen = 0;
    }
    if (_length % 3 != 0) {
      const padlen = 3 - _length % 3;
      for (let i = 0; i < padlen; i += 1) {
        _base64 += "=";
      }
    }
  };
  _this.toString = function() {
    return _base64;
  };
  return _this;
};
var base64DecodeInputStream = function(str) {
  const _str = str;
  let _pos = 0;
  let _buffer = 0;
  let _buflen = 0;
  const _this = {};
  _this.read = function() {
    while (_buflen < 8) {
      if (_pos >= _str.length) {
        if (_buflen == 0) {
          return -1;
        }
        throw "unexpected end of file./" + _buflen;
      }
      const c = _str.charAt(_pos);
      _pos += 1;
      if (c == "=") {
        _buflen = 0;
        return -1;
      } else if (c.match(/^\s$/)) {
        continue;
      }
      _buffer = _buffer << 6 | decode(c.charCodeAt(0));
      _buflen += 6;
    }
    const n = _buffer >>> _buflen - 8 & 255;
    _buflen -= 8;
    return n;
  };
  const decode = function(c) {
    if (65 <= c && c <= 90) {
      return c - 65;
    } else if (97 <= c && c <= 122) {
      return c - 97 + 26;
    } else if (48 <= c && c <= 57) {
      return c - 48 + 52;
    } else if (c == 43) {
      return 62;
    } else if (c == 47) {
      return 63;
    } else {
      throw "c:" + c;
    }
  };
  return _this;
};
var gifImage = function(width, height) {
  const _width = width;
  const _height = height;
  const _data = new Array(width * height);
  const _this = {};
  _this.setPixel = function(x, y, pixel) {
    _data[y * _width + x] = pixel;
  };
  _this.write = function(out) {
    out.writeString("GIF87a");
    out.writeShort(_width);
    out.writeShort(_height);
    out.writeByte(128);
    out.writeByte(0);
    out.writeByte(0);
    out.writeByte(0);
    out.writeByte(0);
    out.writeByte(0);
    out.writeByte(255);
    out.writeByte(255);
    out.writeByte(255);
    out.writeString(",");
    out.writeShort(0);
    out.writeShort(0);
    out.writeShort(_width);
    out.writeShort(_height);
    out.writeByte(0);
    const lzwMinCodeSize = 2;
    const raster = getLZWRaster(lzwMinCodeSize);
    out.writeByte(lzwMinCodeSize);
    let offset = 0;
    while (raster.length - offset > 255) {
      out.writeByte(255);
      out.writeBytes(raster, offset, 255);
      offset += 255;
    }
    out.writeByte(raster.length - offset);
    out.writeBytes(raster, offset, raster.length - offset);
    out.writeByte(0);
    out.writeString(";");
  };
  const bitOutputStream = function(out) {
    const _out = out;
    let _bitLength = 0;
    let _bitBuffer = 0;
    const _this2 = {};
    _this2.write = function(data, length) {
      if (data >>> length != 0) {
        throw "length over";
      }
      while (_bitLength + length >= 8) {
        _out.writeByte(255 & (data << _bitLength | _bitBuffer));
        length -= 8 - _bitLength;
        data >>>= 8 - _bitLength;
        _bitBuffer = 0;
        _bitLength = 0;
      }
      _bitBuffer = data << _bitLength | _bitBuffer;
      _bitLength = _bitLength + length;
    };
    _this2.flush = function() {
      if (_bitLength > 0) {
        _out.writeByte(_bitBuffer);
      }
    };
    return _this2;
  };
  const getLZWRaster = function(lzwMinCodeSize) {
    const clearCode = 1 << lzwMinCodeSize;
    const endCode = (1 << lzwMinCodeSize) + 1;
    let bitLength = lzwMinCodeSize + 1;
    const table = lzwTable();
    for (let i = 0; i < clearCode; i += 1) {
      table.add(String.fromCharCode(i));
    }
    table.add(String.fromCharCode(clearCode));
    table.add(String.fromCharCode(endCode));
    const byteOut = byteArrayOutputStream();
    const bitOut = bitOutputStream(byteOut);
    bitOut.write(clearCode, bitLength);
    let dataIndex = 0;
    let s = String.fromCharCode(_data[dataIndex]);
    dataIndex += 1;
    while (dataIndex < _data.length) {
      const c = String.fromCharCode(_data[dataIndex]);
      dataIndex += 1;
      if (table.contains(s + c)) {
        s = s + c;
      } else {
        bitOut.write(table.indexOf(s), bitLength);
        if (table.size() < 4095) {
          if (table.size() == 1 << bitLength) {
            bitLength += 1;
          }
          table.add(s + c);
        }
        s = c;
      }
    }
    bitOut.write(table.indexOf(s), bitLength);
    bitOut.write(endCode, bitLength);
    bitOut.flush();
    return byteOut.toByteArray();
  };
  const lzwTable = function() {
    const _map = {};
    let _size = 0;
    const _this2 = {};
    _this2.add = function(key) {
      if (_this2.contains(key)) {
        throw "dup key:" + key;
      }
      _map[key] = _size;
      _size += 1;
    };
    _this2.size = function() {
      return _size;
    };
    _this2.indexOf = function(key) {
      return _map[key];
    };
    _this2.contains = function(key) {
      return typeof _map[key] != "undefined";
    };
    return _this2;
  };
  return _this;
};
var createDataURL = function(width, height, getPixel) {
  const gif = gifImage(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      gif.setPixel(x, y, getPixel(x, y));
    }
  }
  const b = byteArrayOutputStream();
  gif.write(b);
  const base64 = base64EncodeOutputStream();
  const bytes = b.toByteArray();
  for (let i = 0; i < bytes.length; i += 1) {
    base64.writeByte(bytes[i]);
  }
  base64.flush();
  return "data:image/gif;base64," + base64;
};
var qrcode_default = qrcode;
var stringToBytes = qrcode.stringToBytes;

// src/qr-image.ts
function createQrDataUrl(content, cellSize = 5) {
  if (!content || content.length > 2048) throw new Error("\u4E8C\u7EF4\u7801\u5185\u5BB9\u65E0\u6548");
  for (let i = 0; i < content.length; i += 1) {
    const code = content.charCodeAt(i);
    if (code < 32 || code > 126) throw new Error("\u4E8C\u7EF4\u7801\u5185\u5BB9\u5FC5\u987B\u4E3A ASCII \u5B57\u7B26");
  }
  const qr = qrcode_default(0, "M");
  qr.addData(content, "Byte");
  qr.make();
  return qr.createDataURL(cellSize, 4);
}

// src/remote-list.ts
var import_obsidian3 = require("obsidian");

// src/progress-notice-core.ts
function resolveRibbonAction(syncActive) {
  return syncActive ? "reveal-sync" : "choose-action";
}
function clampPercent(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.max(0, Math.min(100, value)) * 100) / 100;
}
function formatPercent(value) {
  return clampPercent(value).toFixed(2);
}
function percentOf(completed, total) {
  return total > 0 ? clampPercent(completed / total * 100) : 0;
}
function progressPrefix(phase) {
  return phase === "scan" ? "\u626B\u63CF\u4E2D" : phase === "apply" ? "\u540C\u6B65\u4E2D" : "\u51C6\u5907\u540C\u6B65";
}
function formatStatusBarLabel(progress) {
  return `\u2601 ${progressPrefix(progress.phase)} ${formatPercent(progress.percent)}%`;
}
function progressFromScan(value) {
  const phaseText = value.phase === "local" ? "\u672C\u5730" : value.phase === "remote" ? "\u8FDC\u7AEF" : "\u6BD4\u5BF9";
  return {
    phase: "scan",
    percent: percentOf(value.completed, value.total),
    detail: `[${phaseText}] ${value.path}`,
    completed: value.completed,
    total: value.total
  };
}
function progressFromApply(value) {
  return {
    phase: "apply",
    percent: percentOf(value.completed, value.total),
    detail: value.path,
    action: value.action,
    completed: value.completed,
    total: value.total
  };
}

// src/remote-list-core.ts
function isConflictCopyName(name) {
  return /\s\(conflict-[a-f\d]{8}\)(?:\.[^/]+)?$/i.test(name);
}
function isEligible(path, configDir, excludePatterns) {
  try {
    validateVaultPath(path);
  } catch {
    return false;
  }
  const name = path.split("/").pop() ?? "";
  if (isConflictCopyName(name)) return false;
  return isSyncablePath(path, 0, configDir, excludePatterns, Number.MAX_SAFE_INTEGER);
}
function buildRemoteList(remote, local, baseline, configDir, excludePatterns) {
  const localByKey = /* @__PURE__ */ new Map();
  for (const file of local) {
    if (isEligible(file.path, configDir, excludePatterns)) localByKey.set(pathKey(file.path), file);
  }
  const entries = [];
  for (const object of remote) {
    if (object.path.startsWith("objects/") || object.path.startsWith("events/")) continue;
    if (!isEligible(object.path, configDir, excludePatterns)) continue;
    const key = pathKey(object.path);
    const localFile = localByKey.get(key);
    const base = baseline[key];
    let status;
    if (!localFile) status = "only-cloud";
    else {
      const md5Matches = !!object.hash && !!localFile.md5 && object.hash.toLowerCase() === localFile.md5.toLowerCase();
      const baselineMatches = !!base && base.size === localFile.size && (!localFile.hash || base.hash === localFile.hash);
      status = localFile.size === object.size && (md5Matches || baselineMatches) ? "in-sync" : "differs";
    }
    const localHash = localFile ? localFile.hash ?? base?.hash : void 0;
    entries.push({
      path: object.path,
      size: object.size,
      updatedAt: object.updatedAt,
      status,
      ...localHash ? { localHash } : {}
    });
  }
  return entries.sort((a, b) => a.path.localeCompare(b.path, "zh-CN"));
}
async function buildLocalFileIndex(files, remote, baseline, lastSyncedAt, options) {
  const maxHashBytes = options.maxHashBytes ?? 128 * 1024 * 1024;
  const remoteByKey = new Map(remote.map((object) => [pathKey(object.path), object]));
  const result = [];
  let hashedBytes = 0;
  for (const file of files) {
    const key = pathKey(file.path);
    const object = remoteByKey.get(key);
    const base = baseline[key];
    const modifiedSinceSync = lastSyncedAt !== null && file.mtime !== void 0 && file.mtime > lastSyncedAt;
    const needsHash = !!object && file.size === object.size && (!base || base.size !== file.size || modifiedSinceSync) && hashedBytes + file.size <= maxHashBytes;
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
        size: bytes.byteLength
      });
    } catch {
      result.push({ path: file.path, size: file.size });
    }
  }
  return result;
}
async function downloadSingleRemoteFile(options) {
  const { provider, io, state, path, configDir, excludePatterns, localHash, now = Date.now() } = options;
  validateVaultPath(path);
  if (!isSyncablePath(path, 0, configDir, excludePatterns, Number.MAX_SAFE_INTEGER)) {
    throw new Error(`\u4E0D\u5141\u8BB8\u4E0B\u8F7D\u8BE5\u8DEF\u5F84\uFF1A${path}`);
  }
  const bytes = await provider.read(path);
  const hash = await sha256Hex(bytes);
  const key = pathKey(path);
  if (localHash) {
    if (localHash === hash) {
      state.snapshots[key] = { hash, size: bytes.byteLength };
      return "unchanged";
    }
    const tag = (await sha256Hex(new TextEncoder().encode(`${localHash}:${hash}:${path}:${now}`))).slice(0, 8);
    const copyPath = conflictCopyPath(path, tag);
    const applied2 = await io.writeAtomic(copyPath, bytes, null);
    if (!applied2) throw new Error(`\u51B2\u7A81\u526F\u672C\u5199\u5165\u5931\u8D25\uFF1A${copyPath}`);
    return "conflict";
  }
  const applied = await io.writeAtomic(path, bytes, null);
  if (!applied) throw new Error(`\u4E0B\u8F7D\u5199\u5165\u5931\u8D25\uFF08\u672C\u5730\u6587\u4EF6\u5DF2\u53D8\u5316\uFF09\uFF1A${path}`);
  state.snapshots[key] = { hash, size: bytes.byteLength };
  return "downloaded";
}
function enumerateFolders(entries) {
  const folders = /* @__PURE__ */ new Map();
  for (const entry of entries) {
    const segments = entry.path.split("/").slice(0, -1);
    let prefix = "";
    for (const segment of segments) {
      prefix = prefix ? `${prefix}/${segment}` : segment;
      let folder = folders.get(prefix);
      if (!folder) {
        folder = {
          path: prefix,
          depth: prefix.split("/").length,
          fileCount: 0,
          downloadableCount: 0,
          totalSize: 0
        };
        folders.set(prefix, folder);
      }
      folder.fileCount += 1;
      folder.totalSize += entry.size;
      if (entry.status !== "in-sync") folder.downloadableCount += 1;
    }
  }
  return [...folders.values()].sort((a, b) => a.path.localeCompare(b.path, "zh-CN"));
}
function filesInFolder(entries, folderPath) {
  const prefix = folderPath.replace(/\/+$/, "");
  return entries.filter((entry) => !prefix || entry.path.startsWith(`${prefix}/`)).map((entry) => entry.path);
}
async function downloadSelectedRemoteFiles(options) {
  const { provider, io, state, items, configDir, excludePatterns } = options;
  const now = options.now ?? Date.now();
  const seen = /* @__PURE__ */ new Set();
  const unique = [];
  for (const item of items) {
    const key = pathKey(item.path);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  const summary = {
    total: unique.length,
    completed: 0,
    currentPath: "",
    downloaded: 0,
    unchanged: 0,
    conflict: 0,
    failed: 0,
    cancelled: false,
    errors: [],
    results: {}
  };
  const report = () => {
    const snapshot = {
      completed: summary.completed,
      total: summary.total,
      currentPath: summary.currentPath,
      downloaded: summary.downloaded,
      unchanged: summary.unchanged,
      conflict: summary.conflict,
      failed: summary.failed
    };
    options.onProgress?.(snapshot);
  };
  for (let index = 0; index < unique.length; index += 1) {
    if (options.shouldCancel?.()) {
      summary.cancelled = true;
      summary.currentPath = "";
      report();
      break;
    }
    const item = unique[index];
    summary.currentPath = item.path;
    report();
    try {
      const result = item.inSync ? "unchanged" : await downloadSingleRemoteFile({
        provider,
        io,
        state,
        path: item.path,
        configDir,
        excludePatterns,
        localHash: item.localHash ?? null,
        // Distinct timestamps guarantee unique conflict copy names when multiple files conflict.
        now: now + index
      });
      summary.results[item.path] = result;
      if (result === "downloaded") summary.downloaded += 1;
      else if (result === "unchanged") summary.unchanged += 1;
      else summary.conflict += 1;
    } catch (error) {
      summary.failed += 1;
      summary.errors.push({
        path: item.path,
        message: error instanceof Error ? error.message : String(error)
      });
    }
    summary.completed += 1;
    report();
  }
  summary.currentPath = "";
  report();
  return summary;
}

// src/remote-list.ts
var RemoteListModal = class _RemoteListModal extends import_obsidian3.Modal {
  constructor(options) {
    super(options.app);
    this.selected = /* @__PURE__ */ new Set();
    this.query = "";
    this.onlyDownloadable = false;
    /** Empty string means the cloud root; otherwise a folder path relative to the provider root. */
    this.currentDir = "";
    this.batchRunning = false;
    this.batchCancelled = false;
    this.progress = null;
    this.entries = [...options.entries].sort((a, b) => a.path.localeCompare(b.path, "zh-CN"));
    this.folders = enumerateFolders(this.entries);
    this.onDownload = options.onDownload;
    this.onDownloadBatch = options.onDownloadBatch;
    this.onChanged = options.onChanged;
    this.onBackToAction = options.onBackToAction;
    this.onRefresh = options.onRefresh;
    this.loading = options.loading ?? false;
    this.loadingText = options.loadingText ?? "\u6B63\u5728\u8BFB\u53D6\u4E91\u7AEF\u6587\u4EF6\u6E05\u5355\u2026";
    this.cacheLabel = options.cacheLabel;
  }
  /** Update the in-window progress text while the cloud directory tree is being scanned. */
  setLoading(loading, text) {
    this.loading = loading;
    this.loadError = void 0;
    if (text !== void 0) this.loadingText = text;
    if (this.contentEl) this.render();
  }
  setLoadingText(text) {
    this.loadingText = text;
    if (this.loading && this.contentEl) this.render();
  }
  setLoadError(message) {
    this.loading = false;
    this.loadError = message;
    if (this.contentEl) this.render();
  }
  /** Replace the displayed entries once loading finishes, preserving the current folder. */
  setEntries(entries, cacheLabel) {
    this.loading = false;
    this.loadError = void 0;
    this.entries = [...entries].sort((a, b) => a.path.localeCompare(b.path, "zh-CN"));
    this.folders = enumerateFolders(this.entries);
    this.cacheLabel = cacheLabel;
    if (this.contentEl) this.render();
  }
  onOpen() {
    super.onOpen();
    this.render();
  }
  static parentOf(path) {
    const index = path.lastIndexOf("/");
    return index < 0 ? "" : path.slice(0, index);
  }
  /** Folders shown for the current directory, or matching folders during a global search. */
  visibleFolders() {
    const needle = this.query.trim().toLowerCase();
    return this.folders.filter((folder) => {
      if (this.onlyDownloadable && folder.downloadableCount === 0) return false;
      if (needle) {
        return folder.path.toLowerCase().includes(needle) || this.entries.some((e) => e.path.startsWith(`${folder.path}/`) && e.path.toLowerCase().includes(needle));
      }
      return _RemoteListModal.parentOf(folder.path) === this.currentDir;
    });
  }
  breadcrumbs() {
    const crumbs = [{ label: "\u4E91\u7AEF\u6839\u76EE\u5F55", path: "" }];
    if (!this.currentDir) return crumbs;
    let prefix = "";
    for (const part of this.currentDir.split("/")) {
      prefix = prefix ? `${prefix}/${part}` : part;
      crumbs.push({ label: part, path: prefix });
    }
    return crumbs;
  }
  /** File rows shown for the current directory, or matching files during a global search. */
  visibleEntries() {
    const needle = this.query.trim().toLowerCase();
    return this.entries.filter((entry) => {
      if (this.onlyDownloadable && entry.status === "in-sync") return false;
      if (needle) return entry.path.toLowerCase().includes(needle);
      return _RemoteListModal.parentOf(entry.path) === this.currentDir;
    });
  }
  selectedItems() {
    const byPath = new Map(this.entries.map((entry) => [entry.path, entry]));
    const items = [];
    for (const path of this.selected) {
      const entry = byPath.get(path);
      if (!entry) continue;
      items.push({
        path: entry.path,
        localHash: entry.status === "only-cloud" ? null : entry.localHash ?? null,
        inSync: entry.status === "in-sync"
      });
    }
    return items.sort((a, b) => a.path.localeCompare(b.path, "zh-CN"));
  }
  render() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "\u4E91\u7AEF\u6587\u4EF6\u6E05\u5355 \xB7 \u6309\u9700\u4E0B\u8F7D" });
    if (this.batchRunning && this.progress) {
      this.renderProgress(contentEl, this.progress);
      return;
    }
    if (this.loading || this.loadError) {
      const state = contentEl.createDiv("dual-cloud-sync-hint");
      state.setText(this.loadError ? `\u8BFB\u53D6\u4E91\u7AEF\u6E05\u5355\u5931\u8D25\uFF1A${this.loadError}` : this.loadingText);
      const actions2 = contentEl.createDiv("dcs-sync-task-tools dcs-remote-tools");
      if (this.onRefresh) {
        const refreshBtn = actions2.createEl("button", {
          cls: "dcs-remote-refresh",
          text: "\u21BB \u91CD\u65B0\u52A0\u8F7D"
        });
        refreshBtn.onclick = () => {
          void this.onRefresh?.();
        };
      }
      if (this.onBackToAction) {
        const actionBtn = actions2.createEl("button", {
          cls: "dcs-remote-back-action",
          text: "\u2190 \u8FD4\u56DE\u9009\u62E9\uFF08\u540C\u6B65 / \u6E05\u5355\uFF09"
        });
        actionBtn.onclick = () => {
          this.close();
          this.onBackToAction?.();
        };
      }
      return;
    }
    const visibleFolders = this.visibleFolders();
    const visibleEntries = this.visibleEntries();
    const downloadable = visibleEntries.filter((entry) => entry.status !== "in-sync").length;
    const searching = !!this.query.trim();
    const location = searching ? "\u5168\u5C40\u641C\u7D22" : this.currentDir ? `\u5F53\u524D\u76EE\u5F55\uFF1A${this.currentDir}` : "\u5F53\u524D\u4F4D\u7F6E\uFF1A\u4E91\u7AEF\u6839\u76EE\u5F55";
    const parent = _RemoteListModal.parentOf(this.currentDir);
    const goUp = () => {
      if (searching) {
        this.query = "";
        this.render();
        return;
      }
      if (!this.currentDir) return;
      this.currentDir = parent;
      this.render();
    };
    const goRoot = () => {
      this.currentDir = "";
      this.query = "";
      this.render();
    };
    const canGoUp = !!this.currentDir || searching;
    const nav = contentEl.createDiv("dcs-remote-nav");
    const crumbs = nav.createDiv("dcs-remote-crumbs");
    this.breadcrumbs().forEach((crumb, index) => {
      if (index > 0) crumbs.createSpan({ cls: "dcs-remote-crumb-sep", text: " / " });
      const item = crumbs.createEl("button", { cls: "dcs-remote-crumb", text: crumb.label });
      item.disabled = crumb.path === this.currentDir && !searching;
      item.onclick = () => {
        this.currentDir = crumb.path;
        this.query = "";
        this.render();
      };
    });
    if (this.onBackToAction) {
      const actionBtn = nav.createEl("button", {
        cls: "dcs-remote-back-action",
        text: "\u2190 \u8FD4\u56DE\u9009\u62E9\uFF08\u540C\u6B65 / \u6E05\u5355\uFF09"
      });
      actionBtn.title = "\u8FD4\u56DE\u9009\u62E9\uFF1A\u7ACB\u5373\u540C\u6B65 \u6216 \u67E5\u770B\u8FDC\u7AEF\u6587\u4EF6\u6E05\u5355";
      actionBtn.onclick = () => {
        this.close();
        this.onBackToAction?.();
      };
    }
    const hintEl = contentEl.createDiv("dual-cloud-sync-hint");
    const cacheNote = this.cacheLabel ? `\u3010${this.cacheLabel}\u3011` : "";
    hintEl.setText(
      `${cacheNote}${location}\uFF08${visibleFolders.length} \u4E2A\u6587\u4EF6\u5939\u3001${visibleEntries.length} \u4E2A\u76F4\u63A5\u6587\u4EF6\uFF0C\u5176\u4E2D ${downloadable} \u4E2A\u53EF\u4E0B\u8F7D\uFF1B\u4E91\u7AEF\u5408\u8BA1 ${this.entries.length} \u4E2A\u6587\u4EF6\uFF09\u3002\u70B9\u300C\u{1F4C1} ..\u300D\u6216\u6587\u4EF6\u5939\u4E0A\u65B9\u7684\u300C\u2190 \u8FD4\u56DE\u4E0A\u4E00\u7EA7\u300D\u56DE\u9000\uFF0C\u70B9\u300C\u2302 \u8FD4\u56DE\u6839\u76EE\u5F55\u300D\u76F4\u8FBE\u6839\u76EE\u5F55\uFF0C\u70B9\u6587\u4EF6\u5939\u300C\u8FDB\u5165\u300D\u9010\u5C42\u67E5\u770B\uFF0C\u70B9\u300C\u2190 \u8FD4\u56DE\u9009\u62E9\uFF08\u540C\u6B65 / \u6E05\u5355\uFF09\u300D\u56DE\u5230\u4E91\u6735\u5165\u53E3\uFF1B\u52FE\u9009\u591A\u4E2A\u6587\u4EF6\u5939\u6216\u4EFB\u610F\u591A\u4E2A\u6587\u4EF6\u540E\u4E00\u6B21\u4E0B\u8F7D\uFF1B\u672C\u5730\u5DF2\u6709\u4E0D\u540C\u5185\u5BB9\u65F6\u4F1A\u53E6\u5B58\u51B2\u7A81\u526F\u672C\uFF0C\u4E0D\u9759\u9ED8\u8986\u76D6\u3002`
    );
    const tools = contentEl.createDiv("dcs-sync-task-tools dcs-remote-tools");
    if (this.onRefresh) {
      const refreshBtn = tools.createEl("button", { cls: "dcs-remote-refresh", text: "\u21BB \u5237\u65B0\u6E05\u5355" });
      refreshBtn.title = "\u91CD\u65B0\u626B\u63CF\u4E91\u7AEF\u76EE\u5F55\u5E76\u66F4\u65B0\u672C\u5730\u6BD4\u5BF9\u72B6\u6001";
      refreshBtn.onclick = () => {
        void this.onRefresh?.();
      };
    }
    const search = tools.createEl("input");
    search.type = "text";
    search.placeholder = "\u6309\u6587\u4EF6\u540D\u6216\u6587\u4EF6\u5939\u641C\u7D22\uFF08\u5168\u5C40\uFF09\u2026";
    search.value = this.query;
    const onlyLabel = tools.createEl("label", { cls: "dcs-remote-checkbox" });
    const onlyBox = onlyLabel.createEl("input", { type: "checkbox" });
    onlyBox.checked = this.onlyDownloadable;
    onlyLabel.createSpan({ text: "\u4EC5\u663E\u793A\u53EF\u4E0B\u8F7D" });
    const folderHead = contentEl.createDiv("dcs-remote-section-head");
    const folderTitle = folderHead.createSpan({
      text: searching ? `\u6587\u4EF6\u5939\uFF08\u5168\u5C40\u5339\u914D ${visibleFolders.length} \u4E2A\uFF0C\u542B\u5B50\u76EE\u5F55\uFF09` : `\u6587\u4EF6\u5939\uFF08\u5F53\u524D\u76EE\u5F55 ${visibleFolders.length} \u4E2A\uFF0C\u542B\u5B50\u76EE\u5F55\uFF09`
    });
    const folderNav = folderHead.createDiv("dcs-remote-folder-nav");
    const backBtn = folderNav.createEl("button", { cls: "dcs-remote-back", text: "\u2190 \u8FD4\u56DE\u4E0A\u4E00\u7EA7" });
    backBtn.disabled = !canGoUp;
    backBtn.title = searching ? "\u6E05\u7A7A\u641C\u7D22\u5E76\u8FD4\u56DE\u5F53\u524D\u76EE\u5F55" : this.currentDir ? `\u8FD4\u56DE ${parent || "\u4E91\u7AEF\u6839\u76EE\u5F55"}` : "\u5DF2\u5728\u4E91\u7AEF\u6839\u76EE\u5F55";
    backBtn.onclick = goUp;
    const rootBtn = folderNav.createEl("button", { cls: "dcs-remote-root", text: "\u2302 \u8FD4\u56DE\u6839\u76EE\u5F55" });
    rootBtn.disabled = !canGoUp;
    rootBtn.title = "\u56DE\u5230\u4E91\u7AEF\u6839\u76EE\u5F55";
    rootBtn.onclick = goRoot;
    const folderTools = folderHead.createDiv("dcs-remote-section-tools");
    folderTools.createEl("button", { text: "\u5168\u9009\u6587\u4EF6\u5939" }).onclick = () => {
      for (const folder of this.visibleFolders()) {
        for (const path of filesInFolder(this.entries, folder.path)) this.selected.add(path);
      }
      this.render();
    };
    folderTools.createEl("button", { text: "\u6E05\u7A7A\u9009\u62E9" }).onclick = () => {
      this.selected.clear();
      this.render();
    };
    const folderList = contentEl.createDiv("dcs-remote-folders");
    const table = contentEl.createDiv("dcs-sync-table");
    const thead = table.createDiv("dcs-sync-thead dcs-remote-thead");
    thead.createSpan({ text: "" });
    thead.createSpan({ text: "\u4E91\u7AEF\u8DEF\u5F84" });
    thead.createSpan({ text: "\u5927\u5C0F" });
    thead.createSpan({ text: "\u72B6\u6001" });
    thead.createSpan({ text: "\u64CD\u4F5C" });
    const list = table.createDiv("dcs-sync-task-list");
    const count = contentEl.createDiv("dcs-sync-task-count");
    const drawFolders = () => {
      folderList.empty();
      const folderHeadRow = folderList.createDiv("dcs-remote-folder-thead");
      folderHeadRow.createSpan({ text: "\u540D\u79F0" });
      folderHeadRow.createSpan({ text: "\u6587\u4EF6\u6982\u51B5" });
      folderHeadRow.createSpan({ text: "\u64CD\u4F5C" });
      const upRow = folderList.createDiv("dcs-remote-folder-row dcs-remote-folder-up");
      if (!canGoUp) upRow.addClass("is-disabled");
      upRow.title = canGoUp ? searching ? "\u6E05\u7A7A\u641C\u7D22\u5E76\u8FD4\u56DE\u5F53\u524D\u76EE\u5F55" : `\u8FD4\u56DE ${parent || "\u4E91\u7AEF\u6839\u76EE\u5F55"}` : "\u5DF2\u5728\u4E91\u7AEF\u6839\u76EE\u5F55";
      const upName = upRow.createDiv("dcs-remote-folder-up-name");
      upName.createSpan({ cls: "dcs-remote-folder-icon", text: "\u{1F4C1}" });
      upName.createSpan({ cls: "dcs-remote-folder-name", text: ".." });
      upRow.createSpan({
        cls: "dcs-remote-folder-desc",
        text: searching ? "\u6E05\u7A7A\u641C\u7D22\uFF0C\u56DE\u5230\u5F53\u524D\u76EE\u5F55" : this.currentDir ? `\u8FD4\u56DE ${parent || "\u4E91\u7AEF\u6839\u76EE\u5F55"}/` : "\u5DF2\u5728\u4E91\u7AEF\u6839\u76EE\u5F55"
      });
      const upOps = upRow.createDiv("dcs-remote-folder-ops");
      const upBtn = upOps.createEl("button", { cls: "dcs-remote-folder-open", text: "\u4E0A\u4E00\u7EA7" });
      upBtn.disabled = !canGoUp;
      upBtn.onclick = (event) => {
        event.stopPropagation();
        goUp();
      };
      upRow.onclick = () => {
        if (canGoUp) goUp();
      };
      const visible = this.visibleFolders();
      if (visible.length === 0) {
        folderList.createDiv("dcs-remote-folder-empty").setText(
          searching ? "\u6CA1\u6709\u5339\u914D\u7684\u6587\u4EF6\u5939" : "\u672C\u5C42\u6CA1\u6709\u5B50\u6587\u4EF6\u5939\uFF0C\u70B9\u300C\u{1F4C1} ..\u300D\u53EF\u56DE\u5230\u4E0A\u5C42\u76EE\u5F55"
        );
        return;
      }
      for (const folder of visible.slice(0, 200)) {
        const row = folderList.createDiv("dcs-remote-folder-row");
        const label = row.createEl("label", { cls: "dcs-remote-checkbox dcs-remote-folder-label" });
        const box = label.createEl("input", { type: "checkbox" });
        const paths = filesInFolder(this.entries, folder.path);
        const picked = paths.filter((path) => this.selected.has(path)).length;
        box.checked = picked === paths.length && paths.length > 0;
        box.indeterminate = picked > 0 && picked < paths.length;
        box.onchange = () => {
          if (box.checked) for (const path of paths) this.selected.add(path);
          else for (const path of paths) this.selected.delete(path);
          this.render();
        };
        label.createSpan({ cls: "dcs-remote-folder-icon", text: "\u{1F4C1}" });
        const shortName = folder.path.split("/").pop() || folder.path;
        const name = label.createSpan({ cls: "dcs-remote-folder-name", text: `${shortName}/` });
        name.title = `\u8FDB\u5165 ${folder.path}/`;
        const enter = () => {
          this.currentDir = folder.path;
          this.query = "";
          this.render();
        };
        name.onclick = enter;
        row.createSpan({
          cls: "dcs-remote-folder-desc",
          text: `${folder.fileCount} \u4E2A\u6587\u4EF6 \xB7 ${formatBytes(folder.totalSize)}`
        });
        const ops = row.createDiv("dcs-remote-folder-ops");
        const openBtn = ops.createEl("button", { cls: "dcs-remote-folder-open", text: "\u8FDB\u5165" });
        openBtn.title = `\u8FDB\u5165 ${folder.path}/`;
        openBtn.onclick = enter;
        const quick = ops.createEl("button", {
          text: `\u4E0B\u8F7D\u6B64\u6587\u4EF6\u5939${folder.downloadableCount > 0 ? `\uFF08${folder.downloadableCount}\uFF09` : ""}`
        });
        quick.disabled = folder.downloadableCount === 0;
        quick.onclick = () => {
          void this.runBatch(
            paths.map((path) => this.itemForPath(path)),
            true
          );
        };
      }
      if (visible.length > 200) {
        folderList.createDiv("dcs-remote-folder-empty").setText(`\u4EC5\u663E\u793A\u524D 200 \u4E2A\u6587\u4EF6\u5939\uFF0C\u5171 ${visible.length} \u4E2A`);
      }
    };
    const drawFiles = () => {
      const rows = this.visibleEntries();
      list.empty();
      if (rows.length === 0) {
        list.createDiv("dcs-sync-task-row is-empty").setText("\u6CA1\u6709\u5339\u914D\u7684\u6587\u4EF6");
      } else {
        for (const entry of rows.slice(0, 500)) {
          const row = list.createDiv("dcs-sync-task-row dcs-remote-row");
          const label = row.createEl("label", { cls: "dcs-remote-checkbox" });
          const box = label.createEl("input", { type: "checkbox" });
          box.checked = this.selected.has(entry.path);
          box.onchange = () => {
            if (box.checked) this.selected.add(entry.path);
            else this.selected.delete(entry.path);
            this.render();
          };
          row.createSpan({ cls: "dcs-sync-cell-path", text: entry.path });
          row.createSpan({ cls: "dcs-remote-size", text: formatBytes(entry.size) });
          const statusText = entry.status === "only-cloud" ? "\u4EC5\u4E91\u7AEF" : entry.status === "differs" ? "\u5185\u5BB9\u53EF\u80FD\u4E0D\u540C" : "\u672C\u5730\u5DF2\u4E00\u81F4";
          row.createSpan({ cls: `dcs-remote-status is-${entry.status}`, text: statusText });
          const button = row.createEl("button", {
            cls: entry.status === "in-sync" ? "" : "mod-cta",
            text: entry.status === "differs" ? "\u4E0B\u8F7D\u5E76\u7559\u5B58\u51B2\u7A81\u526F\u672C" : "\u4E0B\u8F7D\u6B64\u6587\u4EF6"
          });
          button.disabled = entry.status === "in-sync";
          button.onclick = () => {
            void this.handleDownload(entry, button);
          };
        }
        if (rows.length > 500) list.createDiv("dcs-sync-task-row is-empty").setText(`\u4EC5\u663E\u793A\u524D 500 \u9879\uFF0C\u5171 ${rows.length} \u9879`);
      }
      count.setText(searching ? `\u5168\u5C40\u641C\u7D22 ${rows.length} \u9879 \xB7 \u5DF2\u52FE\u9009 ${this.selected.size} \u9879\uFF08\u8DE8\u76EE\u5F55\u7D2F\u8BA1\uFF09` : `\u672C\u5C42 ${rows.length} \u9879 \xB7 \u5DF2\u52FE\u9009 ${this.selected.size} \u9879\uFF08\u8DE8\u76EE\u5F55\u7D2F\u8BA1\uFF09`);
    };
    const refreshSummary = () => {
      const folders = this.visibleFolders();
      const files = this.visibleEntries();
      const downloadable2 = files.filter((entry) => entry.status !== "in-sync").length;
      const isSearching = !!this.query.trim();
      const loc = isSearching ? "\u5168\u5C40\u641C\u7D22" : this.currentDir ? `\u5F53\u524D\u76EE\u5F55\uFF1A${this.currentDir}` : "\u5F53\u524D\u4F4D\u7F6E\uFF1A\u4E91\u7AEF\u6839\u76EE\u5F55";
      hintEl.setText(
        `${loc}\uFF08${folders.length} \u4E2A\u6587\u4EF6\u5939\u3001${files.length} \u4E2A\u76F4\u63A5\u6587\u4EF6\uFF0C\u5176\u4E2D ${downloadable2} \u4E2A\u53EF\u4E0B\u8F7D\uFF1B\u4E91\u7AEF\u5408\u8BA1 ${this.entries.length} \u4E2A\u6587\u4EF6\uFF09\u3002\u70B9\u300C\u{1F4C1} ..\u300D\u6216\u6587\u4EF6\u5939\u4E0A\u65B9\u7684\u300C\u2190 \u8FD4\u56DE\u4E0A\u4E00\u7EA7\u300D\u56DE\u9000\uFF0C\u70B9\u300C\u2302 \u8FD4\u56DE\u6839\u76EE\u5F55\u300D\u76F4\u8FBE\u6839\u76EE\u5F55\uFF0C\u70B9\u6587\u4EF6\u5939\u300C\u8FDB\u5165\u300D\u9010\u5C42\u67E5\u770B\uFF0C\u70B9\u300C\u2190 \u8FD4\u56DE\u9009\u62E9\uFF08\u540C\u6B65 / \u6E05\u5355\uFF09\u300D\u56DE\u5230\u4E91\u6735\u5165\u53E3\uFF1B\u52FE\u9009\u591A\u4E2A\u6587\u4EF6\u5939\u6216\u4EFB\u610F\u591A\u4E2A\u6587\u4EF6\u540E\u4E00\u6B21\u4E0B\u8F7D\uFF1B\u672C\u5730\u5DF2\u6709\u4E0D\u540C\u5185\u5BB9\u65F6\u4F1A\u53E6\u5B58\u51B2\u7A81\u526F\u672C\uFF0C\u4E0D\u9759\u9ED8\u8986\u76D6\u3002`
      );
      folderTitle.setText(isSearching ? `\u6587\u4EF6\u5939\uFF08\u5168\u5C40\u5339\u914D ${folders.length} \u4E2A\uFF0C\u542B\u5B50\u76EE\u5F55\uFF09` : `\u6587\u4EF6\u5939\uFF08\u5F53\u524D\u76EE\u5F55 ${folders.length} \u4E2A\uFF0C\u542B\u5B50\u76EE\u5F55\uFF09`);
    };
    search.oninput = () => {
      this.query = search.value;
      refreshSummary();
      drawFolders();
      drawFiles();
    };
    onlyBox.onchange = () => {
      this.onlyDownloadable = onlyBox.checked;
      refreshSummary();
      drawFolders();
      drawFiles();
    };
    const actions = contentEl.createDiv("dcs-modal-row dcs-remote-actions");
    const batchBtn = actions.createEl("button", { cls: "mod-cta" });
    const refreshSelection = () => {
      const items = this.selectedItems();
      const transferable = items.filter((item) => !item.inSync).length;
      batchBtn.setText(`\u4E0B\u8F7D\u6240\u9009\uFF08${transferable} \u4E2A\u6587\u4EF6\uFF09`);
      batchBtn.disabled = transferable === 0;
    };
    refreshSelection();
    batchBtn.onclick = () => {
      void this.runBatch(this.selectedItems(), false);
    };
    actions.createEl("button", { text: "\u5168\u9009\u7B5B\u9009\u7ED3\u679C" }).onclick = () => {
      for (const entry of this.visibleEntries()) this.selected.add(entry.path);
      refreshSelection();
      drawFolders();
      drawFiles();
    };
    actions.createEl("button", { text: "\u5173\u95ED" }).onclick = () => this.close();
    drawFolders();
    drawFiles();
  }
  renderProgress(parent, progress) {
    const percent = formatPercent(percentOf(progress.completed, progress.total));
    parent.createDiv("dual-cloud-sync-hint").setText(
      "\u6B63\u5728\u6279\u91CF\u4E0B\u8F7D\u6240\u9009\u6587\u4EF6\uFF1B\u5DF2\u4E0B\u8F7D\u7684\u6587\u4EF6\u4F1A\u7ACB\u5373\u66F4\u65B0\u540C\u6B65\u57FA\u7EBF\uFF0C\u53EF\u968F\u65F6\u505C\u6B62\uFF0C\u5269\u4F59\u6587\u4EF6\u4E0D\u4F1A\u88AB\u5220\u9664\u3002"
    );
    const head2 = parent.createDiv("dcs-sync-progress-head");
    head2.createSpan({ text: "\u6B63\u5728\u540C\u6B65\u6587\u4EF6" });
    head2.createSpan({ text: `${percent}%` });
    const track = parent.createDiv("dcs-sync-progress-track");
    const fill = track.createDiv("dcs-sync-fill");
    fill.style.width = `${percent}%`;
    parent.createDiv("dcs-remote-progress-line").setText(
      `\u5DF2\u5B8C\u6210 ${progress.completed} / ${progress.total} \u9879 \xB7 \u4E0B\u8F7D ${progress.downloaded} \xB7 \u8DF3\u8FC7 ${progress.unchanged} \xB7 \u51B2\u7A81\u526F\u672C ${progress.conflict} \xB7 \u5931\u8D25 ${progress.failed}`
    );
    parent.createDiv("dcs-remote-progress-current").setText(
      progress.currentPath ? `\u5F53\u524D\uFF1A${progress.currentPath}` : "\u6B63\u5728\u6574\u7406\u7ED3\u679C\u2026"
    );
    parent.createDiv("dcs-modal-row").createEl("button", { text: "\u505C\u6B62\u4E0B\u8F7D" }).onclick = () => {
      this.batchCancelled = true;
    };
  }
  itemForPath(path) {
    const entry = this.entries.find((item) => item.path === path);
    return {
      path,
      localHash: !entry || entry.status === "only-cloud" ? null : entry.localHash ?? null,
      inSync: entry?.status === "in-sync"
    };
  }
  async handleDownload(entry, button) {
    const localHash = entry.status === "only-cloud" ? null : entry.localHash ?? null;
    button.disabled = true;
    button.setText("\u4E0B\u8F7D\u4E2D\u2026");
    try {
      const result = await this.onDownload(entry.path, localHash);
      this.applyResult(entry.path, result);
      new import_obsidian3.Notice(result === "downloaded" ? `\u5DF2\u4E0B\u8F7D\uFF1A${entry.path}` : result === "unchanged" ? `\u672C\u5730\u5185\u5BB9\u5DF2\u4E00\u81F4\uFF1A${entry.path}` : `\u672C\u5730\u5DF2\u6709\u4E0D\u540C\u5185\u5BB9\uFF0C\u4E91\u7AEF\u7248\u672C\u5DF2\u5B58\u4E3A\u51B2\u7A81\u526F\u672C\uFF1A${entry.path}`);
      await this.onChanged?.();
    } catch (error) {
      new import_obsidian3.Notice(`\u4E0B\u8F7D\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.render();
    }
  }
  applyResult(path, result) {
    const entry = this.entries.find((item) => item.path === path);
    if (!entry) return;
    if (result === "downloaded" || result === "unchanged") entry.status = "in-sync";
    else if (result === "conflict") entry.status = "differs";
  }
  async runBatch(items, fromFolderButton) {
    const targets = items.filter((item) => !item.inSync);
    if (targets.length === 0) {
      new import_obsidian3.Notice("\u6240\u9009\u6587\u4EF6\u5747\u5DF2\u5728\u672C\u5730\u4FDD\u6301\u4E00\u81F4\uFF0C\u65E0\u9700\u4E0B\u8F7D");
      return;
    }
    this.batchRunning = true;
    this.batchCancelled = false;
    this.progress = {
      completed: 0,
      total: targets.length,
      currentPath: "",
      downloaded: 0,
      unchanged: 0,
      conflict: 0,
      failed: 0
    };
    this.render();
    try {
      const summary = await this.executeBatch(targets);
      for (const item of targets) {
        const result = Object.prototype.hasOwnProperty.call(summary.results, item.path) ? summary.results[item.path] : "failed";
        this.applyResult(item.path, result);
        if (result === "failed" || result === "conflict") this.selected.add(item.path);
        else this.selected.delete(item.path);
      }
      await this.onChanged?.();
      const parts = [
        `\u4E0B\u8F7D ${summary.downloaded}`,
        `\u8DF3\u8FC7 ${summary.unchanged}`,
        `\u51B2\u7A81\u526F\u672C ${summary.conflict}`,
        `\u5931\u8D25 ${summary.failed}`
      ];
      new import_obsidian3.Notice(`\u6279\u91CF\u4E0B\u8F7D${summary.cancelled ? "\u5DF2\u505C\u6B62" : "\u5B8C\u6210"}\uFF08${parts.join("\uFF0C")}\uFF09` + (summary.errors.length ? `\uFF1B\u9996\u4E2A\u9519\u8BEF\uFF1A${summary.errors[0].message}` : ""));
    } finally {
      this.batchRunning = false;
      this.progress = null;
      this.render();
      if (fromFolderButton) this.selected.clear();
    }
  }
  async executeBatch(targets) {
    const hooks = {
      shouldCancel: () => this.batchCancelled,
      onProgress: (progress) => {
        this.progress = progress;
        if (this.batchRunning) this.render();
      }
    };
    if (this.onDownloadBatch) return this.onDownloadBatch(targets, hooks);
    const summary = {
      total: targets.length,
      completed: 0,
      currentPath: "",
      downloaded: 0,
      unchanged: 0,
      conflict: 0,
      failed: 0,
      cancelled: false,
      errors: [],
      results: {}
    };
    const report = () => {
      const snapshot = {
        completed: summary.completed,
        total: summary.total,
        currentPath: summary.currentPath,
        downloaded: summary.downloaded,
        unchanged: summary.unchanged,
        conflict: summary.conflict,
        failed: summary.failed
      };
      hooks.onProgress(snapshot);
    };
    for (const item of targets) {
      if (hooks.shouldCancel()) {
        summary.cancelled = true;
        break;
      }
      summary.currentPath = item.path;
      report();
      try {
        const result = await this.onDownload(item.path, item.localHash ?? null);
        summary.results[item.path] = result;
        if (result === "downloaded") summary.downloaded += 1;
        else if (result === "unchanged") summary.unchanged += 1;
        else summary.conflict += 1;
      } catch (error) {
        summary.failed += 1;
        summary.errors.push({ path: item.path, message: error instanceof Error ? error.message : String(error) });
      }
      summary.completed += 1;
      report();
    }
    summary.currentPath = "";
    report();
    return summary;
  }
};
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

// src/remote-list-cache.ts
var REMOTE_LIST_TTL_MS = 3 * 60 * 1e3;
var LOCAL_INDEX_HASH_BUDGET_BYTES = 128 * 1024 * 1024;
function fingerprint(input) {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
function makeRemoteListCacheKey(providerId, remoteRoot, credential) {
  return `${providerId}:${fingerprint(remoteRoot)}:${fingerprint(credential)}`;
}
function freshRemoteListCache(cache, key, now = Date.now(), ttlMs = REMOTE_LIST_TTL_MS) {
  if (!cache || cache.key !== key) return null;
  const age = now - cache.at;
  if (age < 0 || age >= ttlMs) return null;
  return cache;
}

// src/open-external.ts
function electronShell() {
  const loaders = [
    () => typeof require === "function" ? require("electron") : void 0,
    () => globalThis.require?.("electron"),
    () => window.require?.("electron")
  ];
  for (const load of loaders) {
    try {
      const mod = load();
      if (typeof mod?.shell?.openExternal === "function") return mod;
    } catch {
    }
  }
  return void 0;
}
async function openExternalUrl(url, options = {}) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") throw new Error("\u4EC5\u5141\u8BB8\u6253\u5F00 HTTPS \u94FE\u63A5");
  const shell = options.isMobileApp === true ? void 0 : electronShell();
  if (shell?.shell?.openExternal) {
    try {
      const result = await shell.shell.openExternal(url);
      if (result !== false) return "shell";
    } catch {
    }
  }
  const preferredTarget = options.isMobileApp === true ? "_blank" : "_external";
  try {
    const popup = window.open(url, preferredTarget);
    if (popup) return "external";
  } catch {
  }
  try {
    const popup = window.open(url, "_blank");
    if (popup) return "window";
  } catch {
  }
  try {
    const link = document.createElement("a");
    link.href = url;
    link.target = preferredTarget;
    link.rel = "noopener noreferrer";
    link.click();
    return "anchor";
  } catch {
    return "none";
  }
}

// src/platform.ts
var import_obsidian4 = require("obsidian");
async function copyText(text, fallbackEl) {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
  }
  try {
    if (typeof document === "undefined") return false;
    const target = fallbackEl ?? document.createElement("textarea");
    const created = !fallbackEl;
    if (created) {
      target.value = text;
      target.setAttribute("readonly", "");
      target.style.position = "fixed";
      target.style.top = "0";
      target.style.left = "0";
      target.style.opacity = "0";
      document.body.appendChild(target);
    }
    const selectable = target;
    selectable.focus();
    selectable.select();
    selectable.setSelectionRange?.(0, selectable.value.length);
    const ok = document.execCommand("copy");
    if (created) target.remove();
    return ok;
  } catch {
    return false;
  }
}
var ConfirmDialog = class extends import_obsidian4.Modal {
  constructor(app, message, confirmText, onResult) {
    super(app);
    this.message = message;
    this.confirmText = confirmText;
    this.onResult = onResult;
    this.settled = false;
  }
  onOpen() {
    this.titleEl.setText("\u8BF7\u786E\u8BA4");
    this.contentEl.createDiv({ text: this.message, cls: "dual-cloud-sync-hint" });
    const row = this.contentEl.createDiv("dcs-modal-row");
    row.createEl("button", { text: "\u53D6\u6D88" }).onclick = () => this.settle(false);
    row.createEl("button", { text: this.confirmText, cls: "mod-warning" }).onclick = () => this.settle(true);
  }
  onClose() {
    super.onClose();
    this.settle(false);
  }
  settle(ok) {
    if (this.settled) return;
    this.settled = true;
    this.close();
    this.onResult(ok);
  }
};
function confirmAction(app, message, confirmText = "\u786E\u5B9A") {
  return new Promise((resolve) => {
    new ConfirmDialog(app, message, confirmText, resolve).open();
  });
}

// src/progress-notice.ts
var SyncProgressNotice = class {
  constructor(statusBarEl) {
    this.statusBarEl = statusBarEl;
    this.defaultText = statusBarEl.getText();
  }
  show(label = "\u51C6\u5907\u540C\u6B65\u2026") {
    this.statusBarEl.setText(`\u2601 ${label}`);
  }
  update(snapshot) {
    this.statusBarEl.setText(formatStatusBarLabel(snapshot));
  }
  updateScan(progress) {
    this.update(progressFromScan(progress));
  }
  updateApply(progress) {
    this.update(progressFromApply(progress));
  }
  hide() {
    this.statusBarEl.setText(this.defaultText);
  }
};

// src/mirror.ts
function isConflictCopyName2(name) {
  return /\s\(conflict-[a-f\d]{8}\)(?:\.[^/]+)?$/i.test(name);
}
function isEligible2(path, configDir, excludePatterns) {
  try {
    validateVaultPath(path);
  } catch {
    return false;
  }
  const name = path.split("/").pop() ?? "";
  if (isConflictCopyName2(name)) return false;
  return isSyncablePath(path, 0, configDir, excludePatterns, Number.MAX_SAFE_INTEGER);
}
function readHash(bytes) {
  return sha256Hex(bytes);
}
function snapshotOf(hash, size) {
  return { hash, size };
}
async function buildMirrorPlan(input) {
  const { local, remote, baseline, mode, configDir, excludePatterns, deviceId, now, readRemote } = input;
  const localMap = /* @__PURE__ */ new Map();
  const remoteMap = /* @__PURE__ */ new Map();
  const skipped = [];
  const conflicts = [];
  for (const file of local) {
    if (!isEligible2(file.path, configDir, excludePatterns)) continue;
    localMap.set(pathKey(file.path), file);
  }
  for (const object of remote) {
    if (object.path.startsWith("objects/") || object.path.startsWith("events/")) {
      skipped.push({ path: object.path, reason: "\u65E7\u7248\u5BF9\u8C61\u76EE\u5F55\u5DF2\u5FFD\u7565\uFF0C\u53EF\u5728\u8BBE\u7F6E\u9875\u6E05\u7406" });
      continue;
    }
    if (!isEligible2(object.path, configDir, excludePatterns)) {
      skipped.push({ path: object.path, reason: "\u4E91\u7AEF\u4FDD\u7559\u975E\u540C\u6B65\u6587\u4EF6\uFF08\u975E\u6CD5\u8DEF\u5F84\u6216\u51B2\u7A81\u526F\u672C\uFF09" });
      continue;
    }
    remoteMap.set(pathKey(object.path), object);
  }
  const keys = [.../* @__PURE__ */ new Set([...localMap.keys(), ...remoteMap.keys(), ...Object.keys(baseline)])].sort();
  const operations = [];
  const nextSnapshots = {};
  for (const key of keys) {
    const localFile = localMap.get(key);
    const remoteFile = remoteMap.get(key);
    const base = baseline[key];
    if (!localFile && !remoteFile) {
      continue;
    }
    const canonical = localFile?.path ?? remoteFile.path;
    const localChanged = !!localFile && (!base || localFile.hash !== base.hash || localFile.size !== base.size);
    let remoteHash;
    let cachedBytes;
    const hashProvesEqual = !!remoteFile && !!localFile && !!remoteFile.hash && !!localFile.md5 && remoteFile.hash.toLowerCase() === localFile.md5.toLowerCase();
    const remoteEditedSinceSync = !!remoteFile && !!base && remoteFile.updatedAt !== void 0 && input.lastSyncedAt !== void 0 && input.lastSyncedAt !== null && remoteFile.updatedAt > input.lastSyncedAt;
    const localUnchanged = !!base && !!localFile && localFile.hash === base.hash && localFile.size === base.size;
    const remoteUnchanged = !!base && !!remoteFile && remoteFile.size === base.size && !remoteEditedSinceSync;
    const bothUnchanged = localUnchanged && remoteUnchanged;
    const listOnly = mode === "upload-list-only";
    const needRemoteHash = !listOnly && !!remoteFile && !hashProvesEqual && (!bothUnchanged || mode === "receive-restore") && (!base || remoteFile.size !== base.size || !!localFile || remoteEditedSinceSync || mode === "receive-restore");
    if (hashProvesEqual && localFile) {
      remoteHash = localFile.hash;
    } else if (remoteFile && needRemoteHash) {
      cachedBytes = await readRemote(remoteFile.path);
      remoteHash = await readHash(cachedBytes);
    } else if (remoteFile && base && remoteFile.size === base.size) {
      remoteHash = base.hash;
    }
    const remoteChanged = !!remoteFile && (!base || remoteFile.size !== base.size || remoteHash !== void 0 && remoteHash !== base.hash);
    const push = (op) => {
      operations.push(op);
      if (op.action === "\u521B\u5EFA\u51B2\u7A81\u526F\u672C" || op.action === "\u521B\u5EFA\u4E91\u7AEF\u51B2\u7A81\u526F\u672C") {
        conflicts.push(op.targetPath ?? op.path);
      }
    };
    const add = (kind, action, message, extra = {}) => {
      const op = {
        kind,
        path: canonical,
        expectedLocalHash: localFile?.hash ?? null,
        action,
        message,
        ...extra
      };
      push(op);
    };
    const keepBase = () => {
      if (base) nextSnapshots[key] = base;
    };
    const clearBase = () => {
      delete nextSnapshots[key];
    };
    const setBase = (hash, size) => {
      nextSnapshots[key] = snapshotOf(hash, size);
    };
    if (localFile && remoteFile) {
      const equalHash = remoteHash !== void 0 && localFile.hash === remoteHash && localFile.size === remoteFile.size;
      if (equalHash) {
        setBase(localFile.hash, localFile.size);
      } else if (mode === "bidirectional") {
        if (!localChanged && remoteChanged) {
          add("download", "\u4E0B\u8F7D", `\u4E0B\u8F7D ${canonical}`, { payload: "remote", expectedRemoteHash: remoteHash });
          setBase(remoteHash ?? localFile.hash, remoteFile.size);
        } else if (localChanged && !remoteChanged) {
          add("upload", "\u4E0A\u4F20", `\u4E0A\u4F20 ${canonical}`, { payload: "local" });
          setBase(localFile.hash, localFile.size);
        } else {
          const tag = await conflictTag(`${localFile.hash}:${remoteHash ?? ""}:${deviceId}:${now}`);
          const localConflict = conflictCopyPath(canonical, tag);
          const remoteConflict = mirrorConflictCopyPath(canonical, tag);
          const remoteTime = remoteFile.updatedAt ?? 0;
          const localTime = localFile.mtime ?? 0;
          const remoteWins = remoteTime > localTime;
          if (remoteWins) {
            add("write-local-conflict", "\u521B\u5EFA\u51B2\u7A81\u526F\u672C", `\u4FDD\u7559\u672C\u5730\u51B2\u7A81\u526F\u672C ${localConflict}`, {
              targetPath: localConflict,
              payload: "local",
              expectedLocalHash: localFile.hash
            });
            add("write-remote-conflict", "\u521B\u5EFA\u4E91\u7AEF\u51B2\u7A81\u526F\u672C", `\u4FDD\u7559\u4E91\u7AEF\u51B2\u7A81\u526F\u672C ${remoteConflict}`, {
              targetPath: remoteConflict,
              payload: "local",
              expectedLocalHash: localFile.hash
            });
            add("download", "\u4E0B\u8F7D", `\u4E0B\u8F7D\u4E91\u7AEF\u7248\u672C ${canonical}`, {
              payload: "remote",
              cachedBytes,
              expectedRemoteHash: remoteHash
            });
            setBase(remoteHash ?? localFile.hash, remoteFile.size);
          } else {
            add("write-local-conflict", "\u521B\u5EFA\u51B2\u7A81\u526F\u672C", `\u4FDD\u7559\u4E91\u7AEF\u51B2\u7A81\u526F\u672C ${localConflict}`, {
              targetPath: localConflict,
              payload: "remote",
              cachedBytes,
              expectedLocalHash: localFile.hash
            });
            add("write-remote-conflict", "\u521B\u5EFA\u4E91\u7AEF\u51B2\u7A81\u526F\u672C", `\u4FDD\u7559\u4E91\u7AEF\u51B2\u7A81\u526F\u672C ${remoteConflict}`, {
              targetPath: remoteConflict,
              payload: "remote",
              cachedBytes,
              expectedLocalHash: localFile.hash
            });
            add("upload", "\u4E0A\u4F20", `\u4EE5\u672C\u5730\u7248\u672C\u8986\u76D6 ${canonical}`, { payload: "local" });
            setBase(localFile.hash, localFile.size);
          }
        }
      } else if (mode === "send-only") {
        if (localChanged) {
          if (remoteChanged) {
            const tag = await conflictTag(`${localFile.hash}:${remoteHash ?? ""}:${deviceId}:${now}`);
            const remoteConflict = mirrorConflictCopyPath(canonical, tag);
            add("write-remote-conflict", "\u521B\u5EFA\u4E91\u7AEF\u51B2\u7A81\u526F\u672C", `\u4EC5\u53D1\u9001\uFF1A\u53E6\u5B58\u672C\u5730\u7248\u672C ${remoteConflict}`, {
              targetPath: remoteConflict,
              payload: "local",
              expectedLocalHash: localFile.hash
            });
            keepBase();
          } else {
            add("upload", "\u4E0A\u4F20", `\u4E0A\u4F20 ${canonical}`, { payload: "local" });
            setBase(localFile.hash, localFile.size);
          }
        } else {
          keepBase();
        }
      } else if (mode === "send-overwrite") {
        if (remoteChanged && cachedBytes) {
          const tag = await conflictTag(`${localFile.hash}:${remoteHash ?? ""}:${deviceId}:${now}`);
          const localConflict = conflictCopyPath(canonical, tag);
          add("write-local-conflict", "\u521B\u5EFA\u51B2\u7A81\u526F\u672C", `\u4FDD\u5B58\u88AB\u8986\u76D6\u7684\u4E91\u7AEF\u7248\u672C ${localConflict}`, {
            targetPath: localConflict,
            payload: "remote",
            cachedBytes,
            expectedLocalHash: localFile.hash
          });
        }
        add("upload", "\u4E0A\u4F20", `\u4EE5\u672C\u5730\u4E3A\u51C6\u8986\u76D6 ${canonical}`, { payload: "local" });
        setBase(localFile.hash, localFile.size);
      } else if (mode === "receive-only") {
        if (remoteChanged) {
          if (localChanged) {
            const tag = await conflictTag(`${localFile.hash}:${remoteHash ?? ""}:${deviceId}:${now}`);
            const localConflict = conflictCopyPath(canonical, tag);
            add("write-local-conflict", "\u521B\u5EFA\u51B2\u7A81\u526F\u672C", `\u4EC5\u63A5\u6536\uFF1A\u53E6\u5B58\u4E91\u7AEF\u7248\u672C ${localConflict}`, {
              targetPath: localConflict,
              payload: "remote",
              cachedBytes,
              expectedLocalHash: localFile.hash
            });
            keepBase();
          } else {
            add("download", "\u4E0B\u8F7D", `\u4E0B\u8F7D ${canonical}`, {
              payload: "remote",
              cachedBytes,
              expectedRemoteHash: remoteHash
            });
            setBase(remoteHash ?? localFile.hash, remoteFile.size);
          }
        } else {
          keepBase();
        }
      } else if (mode === "receive-restore") {
        if (localChanged) {
          const tag = await conflictTag(`${localFile.hash}:${remoteHash ?? ""}:${deviceId}:${now}`);
          const localConflict = conflictCopyPath(canonical, tag);
          add("write-local-conflict", "\u521B\u5EFA\u51B2\u7A81\u526F\u672C", `\u4FDD\u5B58\u88AB\u8986\u76D6\u7684\u672C\u5730\u7248\u672C ${localConflict}`, {
            targetPath: localConflict,
            payload: "local",
            expectedLocalHash: localFile.hash
          });
        }
        add("download", "\u4E0B\u8F7D", `\u4EE5\u4E91\u7AEF\u4E3A\u51C6\u8FD8\u539F ${canonical}`, {
          payload: "remote",
          cachedBytes,
          expectedRemoteHash: remoteHash
        });
        setBase(remoteHash ?? localFile.hash, remoteFile.size);
      } else if (mode === "upload-list-only") {
        if (localChanged) {
          add("upload", "\u4E0A\u4F20", `\u4E0A\u4F20 ${canonical}`, { payload: "local" });
          setBase(localFile.hash, localFile.size);
        } else if (remoteChanged && base) {
          clearBase();
        } else {
          keepBase();
        }
      }
    } else if (localFile && !remoteFile) {
      if (base && !localChanged) {
        if (mode === "bidirectional" || mode === "receive-restore") {
          add("delete-local", "\u5220\u9664\u672C\u5730", `\u5220\u9664\u672C\u5730 ${canonical}`, { expectedLocalHash: localFile.hash });
          clearBase();
        } else if (mode === "send-only" || mode === "send-overwrite" || mode === "upload-list-only") {
          add("upload", "\u4E0A\u4F20", `\u91CD\u65B0\u4E0A\u4F20 ${canonical}`, { payload: "local" });
          setBase(localFile.hash, localFile.size);
        } else {
          keepBase();
        }
      } else if (mode === "bidirectional" || mode === "send-only" || mode === "send-overwrite" || mode === "upload-list-only") {
        add("upload", "\u4E0A\u4F20", `\u4E0A\u4F20 ${canonical}`, { payload: "local" });
        setBase(localFile.hash, localFile.size);
      } else {
        clearBase();
      }
    } else if (remoteFile && !localFile) {
      if (mode === "bidirectional" || mode === "send-overwrite") {
        if (base && !remoteChanged) {
          add("delete-remote", "\u5220\u9664\u4E91\u7AEF", `\u5220\u9664\u4E91\u7AEF ${canonical}`);
          clearBase();
        } else {
          add("download", "\u4E0B\u8F7D", `\u4E0B\u8F7D ${canonical}`, {
            payload: "remote",
            cachedBytes,
            expectedRemoteHash: remoteHash
          });
          setBase(remoteHash ?? "", remoteFile.size);
        }
      } else if (mode === "receive-only" || mode === "receive-restore") {
        add("download", "\u4E0B\u8F7D", `\u4E0B\u8F7D ${canonical}`, {
          payload: "remote",
          cachedBytes,
          expectedRemoteHash: remoteHash
        });
        setBase(remoteHash ?? "", remoteFile.size);
      } else if (mode === "upload-list-only") {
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
    errors: []
  };
}
function toTaskItem(op) {
  const canonical = op.path;
  return {
    path: canonical,
    action: op.action,
    localPath: op.kind === "write-local-conflict" ? op.targetPath ?? canonical : op.kind === "delete-remote" ? "\uFF08\u672C\u5730\u5DF2\u5220\u9664\uFF09" : canonical,
    remotePath: op.kind === "write-remote-conflict" ? op.targetPath ?? canonical : op.kind === "delete-local" ? "\uFF08\u4E91\u7AEF\u5DF2\u5220\u9664\uFF09" : canonical
  };
}
function mirrorConflictCopyPath(path, tag) {
  validateVaultPath(path);
  if (!/^[a-f\d]{8}$/i.test(tag)) throw new Error("\u51B2\u7A81\u6807\u8BC6\u65E0\u6548");
  const slash = path.lastIndexOf("/");
  const dir = slash >= 0 ? path.slice(0, slash + 1) : "";
  const name = slash >= 0 ? path.slice(slash + 1) : path;
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  return `${dir}${stem} (conflict-${tag})${ext}`;
}
async function conflictTag(seed) {
  return (await sha256Hex(new TextEncoder().encode(seed))).slice(0, 8);
}

// src/sync-modes.ts
var SYNC_MODES = [
  {
    id: "bidirectional",
    label: "\u53CC\u5411\u540C\u6B65",
    cta: "\u5F00\u59CB\u53CC\u5411\u540C\u6B65",
    rules: [
      ["\u672C\u5730\u5B58\u5728\u7684\u6587\u4EF6", "\u2192 \u6309\u771F\u5B9E\u76EE\u5F55\u4E0A\u4F20\u65B0\u589E\u4E0E\u4FEE\u6539"],
      ["\u4E91\u7AEF\u5B58\u5728\u3001\u672C\u5730\u4E0D\u5B58\u5728", "\u2192 \u4E0B\u8F7D\u5E76\u5199\u5165\u672C\u5730\u5BF9\u5E94\u76EE\u5F55"],
      ["\u540C\u4E00\u8DEF\u5F84\u4E24\u8FB9\u4E0D\u4E00\u81F4", "\u2192 \u4FDD\u7559\u53CC\u65B9\u7248\u672C\uFF0C\u751F\u6210\u51B2\u7A81\u526F\u672C"]
    ],
    warning: "\u4E91\u7AEF\u4FDD\u6301\u4E0E\u672C\u5730\u5B8C\u5168\u4E00\u81F4\u7684\u771F\u5B9E\u76EE\u5F55\u548C\u6587\u4EF6\u540D\uFF0C\u53EF\u5728\u767E\u5EA6/\u5938\u514B\u7F51\u76D8\u76F4\u63A5\u67E5\u770B\u4F7F\u7528\uFF1B\u51B2\u7A81\u526F\u672C\u4F4D\u4E8E .dual-cloud-sync-conflicts/ \u4E0E\u4E91\u7AEF\u540C\u540D\u76EE\u5F55\uFF0C\u4E0D\u9759\u9ED8\u8986\u76D6\u3002",
    destructive: false
  },
  {
    id: "send-only",
    label: "\u4EC5\u53D1\u9001",
    cta: "\u4EC5\u53D1\u9001\u5E76\u540C\u6B65",
    rules: [
      ["\u672C\u5730\u5B58\u5728\u7684\u6587\u4EF6", "\u2192 \u521B\u5EFA\u6216\u66F4\u65B0\u4E91\u7AEF\u771F\u5B9E\u6587\u4EF6"],
      ["\u4E91\u7AEF\u5B58\u5728\u3001\u672C\u5730\u4E0D\u5B58\u5728", "\u2192 \u4FDD\u7559\u4E91\u7AEF\uFF0C\u4E0D\u505A\u5220\u9664"],
      ["\u540C\u4E00\u8DEF\u5F84\u4E24\u8FB9\u4E0D\u4E00\u81F4", "\u2192 \u4FDD\u7559\u4E91\u7AEF\u7248\u672C\uFF0C\u672C\u5730\u53D8\u66F4\u53E6\u5B58\u4E91\u7AEF\u51B2\u7A81\u526F\u672C"]
    ],
    warning: "\u53EA\u63A8\u9001\u672C\u5730\u53D8\u66F4\uFF0C\u4E0D\u4FEE\u6539\u6216\u5220\u9664\u672C\u5730\u6587\u4EF6\uFF0C\u4E5F\u4E0D\u4F1A\u5220\u9664\u4E91\u7AEF\u6587\u4EF6\u3002\u9002\u5408\u628A\u672C\u673A\u7B14\u8BB0\u63A8\u9001\u5230\u4E91\u7AEF\u3002",
    destructive: false
  },
  {
    id: "send-overwrite",
    label: "\u4EC5\u53D1\u9001\uFF1A\u8986\u76D6\u4E91\u7AEF\u53D8\u66F4",
    cta: "\u8986\u76D6\u4E91\u7AEF\u5E76\u53D1\u9001",
    rules: [
      ["\u672C\u5730\u5B58\u5728\u7684\u6587\u4EF6", "\u2192 \u4EE5\u672C\u5730\u4E3A\u51C6\u66F4\u65B0\u4E91\u7AEF\u6587\u4EF6"],
      ["\u4E91\u7AEF\u5B58\u5728\u3001\u672C\u5730\u4E0D\u5B58\u5728", "\u2192 \u5220\u9664\u4E91\u7AEF\u5BF9\u5E94\u6587\u4EF6"],
      ["\u540C\u4E00\u8DEF\u5F84\u4E24\u8FB9\u4E0D\u4E00\u81F4", "\u2192 \u4EE5\u672C\u5730\u4E3A\u51C6\uFF0C\u4E91\u7AEF\u65E7\u7248\u672C\u7559\u4F5C\u51B2\u7A81\u526F\u672C"]
    ],
    warning: "\u26A0 \u53EF\u80FD\u5220\u9664\u4E91\u7AEF\u591A\u4F59\u6587\u4EF6\u3002\u88AB\u8986\u76D6\u7684\u4E91\u7AEF\u7248\u672C\u4F1A\u4FDD\u5B58\u5230 .dual-cloud-sync-conflicts/\uFF0C\u4E0D\u4F1A\u9759\u9ED8\u4E22\u5931\u3002",
    destructive: true
  },
  {
    id: "receive-only",
    label: "\u4EC5\u63A5\u6536",
    cta: "\u4EC5\u63A5\u6536\u5E76\u540C\u6B65",
    rules: [
      ["\u4E91\u7AEF\u5B58\u5728\u7684\u6587\u4EF6", "\u2192 \u4E0B\u8F7D\u6216\u66F4\u65B0\u672C\u5730\u6587\u4EF6"],
      ["\u672C\u5730\u5B58\u5728\u3001\u4E91\u7AEF\u4E0D\u5B58\u5728", "\u2192 \u4FDD\u7559\u672C\u5730\uFF0C\u4E0D\u505A\u5220\u9664"],
      ["\u540C\u4E00\u8DEF\u5F84\u4E24\u8FB9\u4E0D\u4E00\u81F4", "\u2192 \u4FDD\u7559\u672C\u5730\u7248\u672C\uFF0C\u4E91\u7AEF\u7248\u672C\u7559\u4F5C\u51B2\u7A81\u526F\u672C"]
    ],
    warning: "\u53EA\u62C9\u53D6\u4E91\u7AEF\u53D8\u66F4\uFF0C\u4E0D\u5411\u4E91\u7AEF\u4E0A\u4F20\u6587\u4EF6\uFF0C\u4E5F\u4E0D\u5220\u9664\u672C\u5730\u6587\u4EF6\u3002\u9002\u5408\u65B0\u8BBE\u5907\u9996\u6B21\u62C9\u53D6\u3002",
    destructive: false
  },
  {
    id: "receive-restore",
    label: "\u4EC5\u63A5\u6536\uFF1A\u8FD8\u539F\u672C\u5730\u53D8\u66F4",
    cta: "\u8FD8\u539F\u672C\u5730\u5E76\u540C\u6B65",
    rules: [
      ["\u4E91\u7AEF\u5B58\u5728\u7684\u6587\u4EF6", "\u2192 \u4EE5\u4E91\u7AEF\u4E3A\u51C6\u8986\u76D6\u672C\u5730"],
      ["\u5DF2\u6709\u540C\u6B65\u8BB0\u5F55\u3001\u4E91\u7AEF\u5DF2\u5220\u9664", "\u2192 \u5220\u9664\u672C\u5730\u5BF9\u5E94\u6587\u4EF6"],
      ["\u540C\u4E00\u8DEF\u5F84\u4E24\u8FB9\u4E0D\u4E00\u81F4", "\u2192 \u4EE5\u4E91\u7AEF\u4E3A\u51C6\uFF0C\u672C\u5730\u65E7\u7248\u672C\u7559\u4F5C\u51B2\u7A81\u526F\u672C"]
    ],
    warning: "\u26A0 \u53EF\u80FD\u5220\u9664\u672C\u5730\u591A\u4F59\u6587\u4EF6\u3002\u88AB\u8986\u76D6\u7684\u672C\u5730\u7248\u672C\u4F1A\u4FDD\u5B58\u5230 .dual-cloud-sync-conflicts/\uFF1B\u4ECE\u672A\u540C\u6B65\u8FC7\u7684\u672C\u5730\u65B0\u6587\u4EF6\u4E0D\u4F1A\u88AB\u5220\u9664\u3002",
    destructive: true
  },
  {
    id: "upload-list-only",
    label: "\u4E0A\u4F20\u771F\u5B9E\u6587\u4EF6 \xB7 \u8FDC\u7AEF\u4EC5\u6E05\u5355",
    cta: "\u4E0A\u4F20\u5E76\u67E5\u770B\u4E91\u7AEF\u6E05\u5355",
    rules: [
      ["\u672C\u5730\u65B0\u589E\u6216\u6539\u52A8\u7684\u7B14\u8BB0", "\u2192 \u4E0A\u4F20\u771F\u5B9E\u76EE\u5F55\u548C\u771F\u5B9E\u6587\u4EF6\u5230\u4E91\u7AEF"],
      ["\u4E91\u7AEF\u5DF2\u6709\u3001\u672C\u5730\u6CA1\u6709\u7684\u6587\u4EF6", "\u2192 \u53EA\u5217\u5165\u6E05\u5355\uFF0C\u4E0D\u81EA\u52A8\u4E0B\u8F7D\u6B63\u6587"],
      ["\u6E05\u5355\u4E2D\u60F3\u770B\u7684\u6587\u4EF6", "\u2192 \u70B9\u300C\u4E0B\u8F7D\u6B64\u6587\u4EF6\u300D\u6309\u9700\u53D6\u56DE\u672C\u5730"]
    ],
    warning: "\u4E0A\u4F20\u4ECD\u4FDD\u6301\u771F\u5B9E\u76EE\u5F55\u4E0E\u6587\u4EF6\uFF0C\u53EF\u8131\u79BB Obsidian \u76F4\u63A5\u9605\u8BFB\uFF1B\u62C9\u53D6\u53EA\u5C55\u793A\u8FDC\u7AEF\u6587\u4EF6\u6E05\u5355\uFF0C\u6B63\u6587\u9700\u9010\u4E2A\u70B9\u9009\u4E0B\u8F7D\uFF0C\u4E0D\u4F1A\u81EA\u52A8\u5360\u6EE1\u672C\u5730\u7A7A\u95F4\u3002",
    destructive: false
  }
];
var DEFAULT_SYNC_MODE = "bidirectional";
function isSyncMode(value) {
  return typeof value === "string" && SYNC_MODES.some((mode) => mode.id === value);
}
function getSyncModeDefinition(id) {
  return SYNC_MODES.find((mode) => mode.id === id) ?? SYNC_MODES[0];
}

// src/resume.ts
async function computeResumeFingerprint(input) {
  const payload = {
    provider: input.provider,
    mode: input.mode,
    deviceId: input.deviceId,
    configDir: input.configDir,
    excludePatterns: [...input.excludePatterns],
    maxFileBytes: input.maxFileBytes
  };
  return sha256Hex(new TextEncoder().encode(JSON.stringify(payload)));
}
function stripCachedBytes(operations) {
  return operations.map((op) => {
    const { cachedBytes: _cachedBytes, ...stored } = op;
    return stored;
  });
}
function computePendingPaths(operations, scanEntries, scanRemote) {
  const localByPath = new Map(scanEntries.map((file) => [file.path, file]));
  const remoteByPath = new Map(scanRemote.map((object) => [object.path, object]));
  const seen = /* @__PURE__ */ new Set();
  const expectations = [];
  for (const op of operations) {
    if (seen.has(op.path)) continue;
    seen.add(op.path);
    const local = localByPath.get(op.path);
    const remote = remoteByPath.get(op.path);
    expectations.push({
      path: op.path,
      local: local ? { size: local.size, mtime: local.mtime } : null,
      remote: remote ? { size: remote.size, updatedAt: remote.updatedAt } : null
    });
  }
  return expectations;
}
function sameLightEntry(current, expected) {
  if (!current && !expected) return true;
  if (!current || !expected) return false;
  if (current.size !== expected.size) return false;
  if (expected.mtime !== void 0 && current.mtime !== expected.mtime) return false;
  if (expected.updatedAt !== void 0 && current.updatedAt !== expected.updatedAt) return false;
  return true;
}
function hasExternalChange(options, entries, remote, checkpoint) {
  const localByPath = new Map(entries.map((file) => [file.path, file]));
  const pending = new Set(checkpoint.pendingPaths.map((entry) => entry.path));
  const currentPaths = /* @__PURE__ */ new Set([...localByPath.keys(), ...remote.map((object) => object.path)]);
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
    if (local.mtime !== void 0 && trustedAt > 0 && local.mtime > trustedAt) return true;
  }
  return false;
}
async function prepareResume(options) {
  const { provider, state, io } = options;
  const checkpoint = state.resume?.checkpoint;
  const discard = async () => {
    if (state.resume) delete state.resume.checkpoint;
    await options.onCheckpoint?.({ completed: 0, total: checkpoint?.total ?? 0, remaining: [] });
    return null;
  };
  if (!checkpoint || !Array.isArray(checkpoint.operations) || checkpoint.operations.length === 0 || !Array.isArray(checkpoint.pendingPaths)) {
    return discard();
  }
  const mode = options.mode ?? DEFAULT_SYNC_MODE;
  const fingerprint2 = await computeResumeFingerprint({
    provider: provider.id,
    mode,
    deviceId: options.deviceId,
    configDir: io.configDir,
    excludePatterns: options.excludePatterns,
    maxFileBytes: options.maxFileBytes
  });
  if (fingerprint2 !== checkpoint.fingerprint) return discard();
  const startedAt = Date.now();
  const now = options.now ?? startedAt;
  const allEntries = await io.listFiles();
  const entries = allEntries.filter((file) => isSyncablePath(file.path, file.size, io.configDir, options.excludePatterns, options.maxFileBytes));
  options.onScan?.({
    phase: "local",
    path: "\u6B63\u5728\u6821\u9A8C\u4E0A\u6B21\u4E2D\u65AD\u4F4D\u7F6E\u2026",
    completed: allEntries.length,
    total: allEntries.length,
    discovered: entries.length
  });
  const remote = await provider.listAll();
  const localByPath = new Map(entries.map((file) => [file.path, file]));
  const remoteByPath = new Map(remote.map((object) => [object.path, object]));
  const intact = checkpoint.pendingPaths.every((expected) => sameLightEntry(localByPath.get(expected.path), expected.local) && sameLightEntry(remoteByPath.get(expected.path), expected.remote));
  if (!intact) return discard();
  if (hasExternalChange(options, entries, remote, checkpoint)) return discard();
  const operations = checkpoint.operations.map((op) => ({ ...op }));
  const tasks = operations.map(toTaskItem);
  const plan = {
    operations,
    tasks,
    // Resume applies only the remaining operations; every untouched baseline
    // key is preserved verbatim.
    nextSnapshots: { ...state.snapshots },
    skipped: [],
    conflicts: [],
    errors: []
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
    clock: options.now === void 0 ? "wall" : "injected",
    resumeFingerprint: fingerprint2,
    resumeCheckpoint: checkpoint,
    knownPaths: checkpoint.knownPaths ?? [
      .../* @__PURE__ */ new Set([...entries.map((file) => file.path), ...remote.map((object) => object.path)])
    ],
    scanEntries: entries,
    scanRemote: remote
  };
}

// src/settings.ts
var import_obsidian5 = require("obsidian");
var BAIDU_CONSOLE_URL = "https://pan.baidu.com/union";
var DualCloudSyncSettingTab = class extends import_obsidian5.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Dual Cloud Sync \xB7 \u53CC\u4E91\u540C\u6B65" });
    containerEl.createEl("p", {
      cls: "dual-cloud-sync-hint",
      text: "\u9009\u62E9\u767E\u5EA6\u7F51\u76D8\u6216\u5938\u514B\u7F51\u76D8\u4F5C\u4E3A\u540C\u6B65\u540E\u7AEF\u3002\u4E91\u7AEF\u4EE5\u771F\u5B9E\u76EE\u5F55\u4E0E\u6587\u4EF6\u4FDD\u5B58\u7B14\u8BB0\uFF0C\u53EF\u8131\u79BB Obsidian \u76F4\u63A5\u4F7F\u7528\uFF1B\u4E24\u5957\u540E\u7AEF\u7684\u540C\u6B65\u57FA\u7EBF\u5F7C\u6B64\u9694\u79BB\uFF0C\u8BF7\u5148\u5728\u72EC\u7ACB\u6D4B\u8BD5\u5E93\u5B8C\u6210\u9996\u6B21\u540C\u6B65\u9A8C\u8BC1\u3002"
    });
    this.addProviderSection();
    if (this.plugin.settings.provider === "baidu") this.addBaiduSection();
    else this.addQuarkSection();
    this.addCommonSection();
    this.addStatusSection();
    if (this.plugin.settings.provider === "baidu") this.addPairingSection();
  }
  addProviderSection() {
    new import_obsidian5.Setting(this.containerEl).setName("\u4E91\u76D8\u540E\u7AEF").setDesc("\u540C\u4E00\u77E5\u8BC6\u5E93\u7684\u6240\u6709\u8BBE\u5907\u5FC5\u987B\u9009\u62E9\u76F8\u540C\u540E\u7AEF\u4E0E\u76F8\u540C\u4E91\u7AEF\u76EE\u5F55\u3002").addDropdown((dropdown) => dropdown.addOption("baidu", "\u767E\u5EA6\u7F51\u76D8\uFF08\u5B98\u65B9 OpenAPI\uFF09").addOption("quark", "\u5938\u514B\u7F51\u76D8\uFF08Web API\uFF09").setValue(this.plugin.settings.provider).onChange(async (value) => {
      this.plugin.settings.provider = value;
      await this.plugin.saveSettings();
      setTimeout(() => this.display(), 0);
    }));
  }
  addBaiduSection() {
    const card = this.containerEl.createDiv("dual-cloud-sync-setting-card");
    card.createEl("h3", { text: "\u767E\u5EA6\u7F51\u76D8\u6388\u6743" });
    card.createEl("p", {
      cls: "dual-cloud-sync-hint",
      text: "\u9700\u5728\u767E\u5EA6\u5F00\u653E\u5E73\u53F0\u521B\u5EFA\u4E2A\u4EBA\u5F00\u53D1\u8005\u5E94\u7528\u5E76\u5F00\u901A basic, netdisk \u6743\u9650\uFF1Ahttps://pan.baidu.com/union/console/applist\u3002AppSecret \u4E0E\u4EE4\u724C\u4FDD\u5B58\u5728\u672C\u673A SecretStorage\u3002"
    });
    new import_obsidian5.Setting(card).setName("AppKey").addText((text) => text.setPlaceholder("\u767E\u5EA6\u5F00\u653E\u5E73\u53F0 AppKey").setValue(this.plugin.settings.baidu.appKey).onChange(async (value) => {
      this.plugin.settings.baidu.appKey = value.trim();
      await this.plugin.saveSettings();
    }));
    new import_obsidian5.Setting(card).setName("AppSecret").addText((text) => {
      text.inputEl.type = "password";
      text.setPlaceholder("\u767E\u5EA6\u5F00\u653E\u5E73\u53F0 SecretKey").setValue(this.plugin.credentials.getBaiduSecret()).onChange(async (value) => {
        await this.plugin.credentials.setBaiduSecret(value.trim());
      });
    });
    new import_obsidian5.Setting(card).setName("1. \u6253\u5F00\u7F51\u9875\u6388\u6743\u5E76\u5151\u6362").setDesc("\u5728\u5F39\u7A97\u4E2D\u586B\u5199 AppKey / AppSecret \u5E76\u6253\u5F00\u767E\u5EA6\u5B98\u65B9\u6388\u6743\u9875\uFF08\u540C\u65F6\u663E\u793A\u53EF\u590D\u5236\u7684\u7F51\u9875\u5730\u5740\uFF09\uFF1B\u767B\u5F55\u540C\u610F\u540E\u7C98\u8D34\u9875\u9762\u7ED9\u51FA\u7684 Code\uFF0C\u81EA\u52A8\u5151\u6362\u5E76\u4FDD\u5B58 Token\u3002").addButton((button) => button.setButtonText("\u6253\u5F00\u6388\u6743\u7F51\u9875").setCta().onClick(() => {
      new BaiduAuthModal(this.app, this.plugin, () => this.display()).open();
    }));
    let code = "";
    new import_obsidian5.Setting(card).setName("2. \u5907\u7528\uFF1A\u624B\u52A8\u5151\u6362 Token").setDesc("\u82E5\u6D4F\u89C8\u5668\u8DF3\u8F6C\u6216\u5F39\u7A97\u4E0D\u53EF\u7528\uFF0C\u53EF\u5728\u6B64\u76F4\u63A5\u7C98\u8D34\u6388\u6743\u7801 Code \u5B8C\u6210\u5151\u6362\u3002").addText((text) => text.setPlaceholder("\u7C98\u8D34\u6388\u6743\u7801 Code").setValue(code).onChange((value) => {
      code = value.trim();
    })).addButton((button) => button.setButtonText("\u786E\u8BA4\u6388\u6743").onClick(async () => {
      try {
        await this.plugin.connectBaidu(code);
        new import_obsidian5.Notice("\u767E\u5EA6\u7F51\u76D8\u6388\u6743\u6210\u529F");
        this.display();
      } catch (error) {
        new import_obsidian5.Notice(`\u767E\u5EA6\u6388\u6743\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`);
      }
    }));
    new import_obsidian5.Setting(card).setName("\u6D4B\u8BD5\u8FDE\u63A5").addButton((button) => button.setButtonText("\u6D4B\u8BD5").onClick(async () => {
      button.setDisabled(true).setButtonText("\u6D4B\u8BD5\u4E2D\u2026");
      try {
        const info = await this.plugin.testConnection();
        new import_obsidian5.Notice(`\u8FDE\u63A5\u6210\u529F\uFF1A${info.displayName ?? info.accountId ?? "\u767E\u5EA6\u7F51\u76D8"}`);
      } catch (error) {
        new import_obsidian5.Notice(`\u8FDE\u63A5\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`);
      } finally {
        button.setDisabled(false).setButtonText("\u6D4B\u8BD5");
      }
    }));
    new import_obsidian5.Setting(card).setName("\u7F51\u76D8\u7AEF\u6839\u76EE\u5F55").setDesc("\u4E3A\u5F53\u524D\u77E5\u8BC6\u5E93\u6307\u5B9A\u4E13\u7528\u76EE\u5F55\uFF0C\u4E0D\u540C\u77E5\u8BC6\u5E93\u5FC5\u987B\u4F7F\u7528\u4E0D\u540C\u76EE\u5F55\u3002\u767E\u5EA6\u5F00\u653E\u5E73\u53F0\u5E94\u7528\u53EA\u80FD\u8BFB\u5199 /apps/<\u5F00\u653E\u5E73\u53F0\u5E94\u7528\u540D\u79F0>/ \u4E0B\u7684\u76EE\u5F55\uFF0C\u8BF7\u628A\u5B83\u586B\u8FDB\u53BB\uFF08\u4F8B\u5982 /apps/obsidian-dual-sync\uFF09\u3002").addText((text) => text.setPlaceholder("/apps/obsidian-dual-sync").setValue(this.plugin.settings.baidu.remoteBasePath).onChange(async (value) => {
      this.plugin.settings.baidu.remoteBasePath = value.trim();
      await this.plugin.saveSettings();
    }));
  }
  addQuarkSection() {
    const card = this.containerEl.createDiv("dual-cloud-sync-setting-card");
    card.createEl("h3", { text: "\u5938\u514B\u7F51\u76D8\u6388\u6743" });
    card.createEl("p", {
      cls: "dual-cloud-sync-hint",
      text: "\u5938\u514B\u4F7F\u7528\u975E\u5B98\u65B9 Web API\uFF0C\u63A5\u53E3\u4E0E\u767B\u5F55\u65B9\u5F0F\u53EF\u80FD\u53D8\u52A8\u3002\u4F1A\u8BDD Cookie \u4EC5\u4FDD\u5B58\u5728\u672C\u673A SecretStorage\uFF0C\u4EC5\u53D1\u5F80\u5938\u514B\u5B98\u65B9 HTTPS \u57DF\u540D\u3002"
    });
    new import_obsidian5.Setting(card).setName("\u4E8C\u7EF4\u7801\u626B\u7801\u767B\u5F55").setDesc("\u5F39\u7A97\u5185\u663E\u793A\u53EF\u626B\u63CF\u7684\u4E8C\u7EF4\u7801\u5E76\u81EA\u52A8\u68C0\u67E5\u626B\u7801\u7ED3\u679C\uFF0C\u786E\u8BA4\u540E\u81EA\u52A8\u4FDD\u5B58\u4F1A\u8BDD\uFF1B\u82E5\u5F53\u524D\u73AF\u5883\u65E0\u6CD5\u63D0\u53D6 Cookie\uFF0C\u8BF7\u6539\u7528\u4E0B\u65B9\u624B\u52A8\u7C98\u8D34 Cookie\u3002").addButton((button) => button.setButtonText("\u751F\u6210\u4E8C\u7EF4\u7801").setCta().onClick(async () => {
      try {
        await this.plugin.startQuarkQrLogin(() => this.display());
      } catch (error) {
        new import_obsidian5.Notice(`\u751F\u6210\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`);
      }
    })).addButton((button) => button.setButtonText("\u7ACB\u5373\u68C0\u67E5\u626B\u7801\u72B6\u6001").onClick(async () => {
      try {
        const cookie = await this.plugin.confirmQuarkQrLogin();
        if (cookie) this.display();
      } catch (error) {
        new import_obsidian5.Notice(`\u626B\u7801\u786E\u8BA4\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`);
      }
    }));
    new import_obsidian5.Setting(card).setName("\u624B\u52A8\u7C98\u8D34 Cookie").setDesc("\u4ECE\u5938\u514B\u7F51\u9875\u7248\u8BF7\u6C42\u4E2D\u590D\u5236 Cookie \u5934\uFF0C\u4EC5\u4FDD\u7559 __ \u5F00\u5934\u7684\u4F1A\u8BDD\u5B57\u6BB5\u3002").addText((text) => {
      text.inputEl.type = "password";
      text.setPlaceholder("__pus=...; __puus=...").setValue(this.plugin.credentials.getQuarkCookie());
      text.inputEl.dataset.dcsCookieInput = "true";
    }).addButton((button) => button.setButtonText("\u4FDD\u5B58 Cookie").onClick(async () => {
      const input = card.querySelector('[data-dcs-cookie-input="true"]');
      const raw = input?.value ?? "";
      try {
        await this.plugin.connectQuarkCookie(raw);
        new import_obsidian5.Notice("\u5938\u514B Cookie \u5DF2\u4FDD\u5B58");
        this.display();
      } catch (error) {
        new import_obsidian5.Notice(`Cookie \u65E0\u6548\uFF1A${error instanceof Error ? error.message : String(error)}`);
      }
    }));
    new import_obsidian5.Setting(card).setName("\u6D4B\u8BD5\u8FDE\u63A5").addButton((button) => button.setButtonText("\u6D4B\u8BD5").onClick(async () => {
      button.setDisabled(true).setButtonText("\u6D4B\u8BD5\u4E2D\u2026");
      try {
        const info = await this.plugin.testConnection();
        new import_obsidian5.Notice(`\u8FDE\u63A5\u6210\u529F\uFF1A${info.displayName ?? info.accountId ?? "\u5938\u514B\u7F51\u76D8"}`);
      } catch (error) {
        new import_obsidian5.Notice(`\u8FDE\u63A5\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`);
      } finally {
        button.setDisabled(false).setButtonText("\u6D4B\u8BD5");
      }
    }));
    new import_obsidian5.Setting(card).setName("\u7F51\u76D8\u7AEF\u6839\u76EE\u5F55\u540D").setDesc("\u5728\u5938\u514B\u7F51\u76D8\u300C\u6211\u7684\u6587\u4EF6\u300D\u6839\u76EE\u5F55\u4E0B\u521B\u5EFA\u7684\u4E13\u7528\u6587\u4EF6\u5939\u540D\u3002").addText((text) => text.setPlaceholder("Obsidian Dual Sync").setValue(this.plugin.settings.quark.remoteDirName).onChange(async (value) => {
      this.plugin.settings.quark.remoteDirName = value.trim();
      await this.plugin.saveSettings();
    }));
  }
  addCommonSection() {
    const card = this.containerEl.createDiv("dual-cloud-sync-setting-card");
    card.createEl("h3", { text: "\u540C\u6B65\u8BBE\u7F6E" });
    new import_obsidian5.Setting(card).setName("\u8BBE\u5907\u540D\u79F0").addText((text) => text.setValue(this.plugin.settings.deviceName).onChange(async (value) => {
      this.plugin.settings.deviceName = value.trim();
      await this.plugin.saveSettings();
    }));
    new import_obsidian5.Setting(card).setName("\u9ED8\u8BA4\u540C\u6B65\u65B9\u5F0F").setDesc("\u624B\u52A8\u540C\u6B65\u65F6\u53EF\u5728\u300C\u540C\u6B65\u786E\u8BA4\u300D\u5F39\u7A97\u4E2D\u6539\u9009\uFF0C\u52FE\u9009\u300C\u4EC5\u5BF9\u672C\u6B21\u751F\u6548\u300D\u5373\u4E0D\u4FEE\u6539\u6B64\u9ED8\u8BA4\u503C\u3002").addDropdown((select) => {
      for (const mode of SYNC_MODES) select.addOption(mode.id, mode.label);
      return select.setValue(this.plugin.settings.syncMode).onChange(async (value) => {
        if (!isSyncMode(value)) return;
        this.plugin.settings.syncMode = value;
        await this.plugin.saveSettings();
      });
    });
    new import_obsidian5.Setting(card).setName("\u542F\u52A8\u65F6\u81EA\u52A8\u540C\u6B65").addToggle((toggle) => toggle.setValue(this.plugin.settings.syncOnStartup).onChange(async (value) => {
      this.plugin.settings.syncOnStartup = value;
      await this.plugin.saveSettings();
      this.plugin.rescheduleAutoSync();
    }));
    new import_obsidian5.Setting(card).setName("\u5B9A\u65F6\u540C\u6B65\u95F4\u9694\uFF08\u5206\u949F\uFF0C0 \u8868\u793A\u5173\u95ED\uFF09").addText((text) => text.setValue(String(this.plugin.settings.autoSyncIntervalMinutes)).onChange(async (value) => {
      const parsed = Number(value);
      this.plugin.settings.autoSyncIntervalMinutes = Number.isFinite(parsed) ? Math.max(0, Math.min(1440, Math.floor(parsed))) : 0;
      await this.plugin.saveSettings();
      this.plugin.rescheduleAutoSync();
    }));
    new import_obsidian5.Setting(card).setName("\u7F16\u8F91\u540E\u9632\u6296\u540C\u6B65\u5EF6\u8FDF\uFF08\u79D2\uFF0C0 \u8868\u793A\u5173\u95ED\uFF09").addText((text) => text.setValue(String(this.plugin.settings.syncOnModifyDebounceSeconds)).onChange(async (value) => {
      const parsed = Number(value);
      this.plugin.settings.syncOnModifyDebounceSeconds = Number.isFinite(parsed) ? Math.max(0, Math.min(600, Math.floor(parsed))) : 0;
      await this.plugin.saveSettings();
      this.plugin.rescheduleAutoSync();
    }));
    new import_obsidian5.Setting(card).setName("\u5355\u6587\u4EF6\u5927\u5C0F\u4E0A\u9650\uFF08MB\uFF09").setDesc("\u8D85\u8FC7\u4E0A\u9650\u7684\u6587\u4EF6\u4E0D\u4F1A\u4E0A\u4F20\u6216\u4E0B\u8F7D\u3002").addText((text) => text.setValue(String(Math.round(this.plugin.settings.maxFileBytes / (1024 * 1024)))).onChange(async (value) => {
      const mb = Number(value);
      this.plugin.settings.maxFileBytes = Number.isFinite(mb) && mb > 0 ? Math.min(1024, Math.max(1, Math.floor(mb))) * 1024 * 1024 : 50 * 1024 * 1024;
      await this.plugin.saveSettings();
    }));
    new import_obsidian5.Setting(card).setName("\u9996\u6B21\u540C\u6B65\u9700\u624B\u52A8\u786E\u8BA4").setDesc("\u9996\u6B21\u5728\u65B0\u4E91\u7AEF\u76EE\u5F55\u540C\u6B65\u524D\u5FC5\u987B\u5148\u624B\u52A8\u6267\u884C\u4E00\u6B21\uFF0C\u9632\u6B62\u8BEF\u5C06\u7A7A\u5E93\u8986\u76D6\u4E91\u7AEF\u6216\u628A\u4E91\u7AEF\u5185\u5BB9\u94FA\u6EE1\u672C\u5730\u3002").addToggle((toggle) => toggle.setValue(this.plugin.settings.confirmBeforeFirstSync).onChange(async (value) => {
      this.plugin.settings.confirmBeforeFirstSync = value;
      await this.plugin.saveSettings();
    }));
    new import_obsidian5.Setting(card).setName("\u989D\u5916\u6392\u9664\u89C4\u5219\uFF08\u6BCF\u884C\u4E00\u6761\uFF09").setDesc("\u652F\u6301\u7B80\u5355 glob\uFF0C\u5982 **/private\u3001*.tmp\u3001archive/\u3002\u63D2\u4EF6\u914D\u7F6E\u76EE\u5F55\u4E0E\u51B2\u7A81\u76EE\u5F55\u59CB\u7EC8\u6392\u9664\u3002").addTextArea((area) => area.setValue(this.plugin.settings.excludePatterns.join("\n")).onChange(async (value) => {
      this.plugin.settings.excludePatterns = value.split("\n").map((line) => line.trim()).filter(Boolean);
      await this.plugin.saveSettings();
    }));
  }
  addStatusSection() {
    const card = this.containerEl.createDiv("dual-cloud-sync-setting-card");
    card.createEl("h3", { text: "\u540C\u6B65\u72B6\u6001" });
    const state = this.plugin.settings.states[this.plugin.settings.provider];
    const status = card.createDiv("dual-cloud-sync-status");
    status.createDiv("dcs-row").createSpan({ text: `\u63D2\u4EF6\u7248\u672C\uFF1A${this.plugin.manifest.version}` });
    status.createDiv("dcs-row").createSpan({ text: `\u5F53\u524D\u540E\u7AEF\uFF1A${this.plugin.settings.provider === "baidu" ? "\u767E\u5EA6\u7F51\u76D8" : "\u5938\u514B\u7F51\u76D8"}` });
    status.createDiv("dcs-row").createSpan({
      text: `\u540C\u6B65\u65B9\u5F0F\uFF1A${SYNC_MODES.find((mode) => mode.id === this.plugin.settings.syncMode)?.label ?? "\u53CC\u5411\u540C\u6B65"}`
    });
    status.createDiv("dcs-row").createSpan({
      text: `\u4E0A\u6B21\u540C\u6B65\uFF1A${state.lastSyncedAt ? new Date(state.lastSyncedAt).toLocaleString() : "\u5C1A\u672A\u540C\u6B65"}`
    });
    status.createDiv("dcs-row").createSpan({
      text: `\u5DF2\u8DDF\u8E2A\u771F\u5B9E\u6587\u4EF6\uFF1A${Object.keys(state.snapshots).length}`
    });
    if (state.pendingConflictNotice.length > 0) {
      status.createDiv("dcs-row").createSpan({
        text: `\u6700\u8FD1\u51B2\u7A81\u526F\u672C\uFF1A${state.pendingConflictNotice.length} \u4E2A\uFF08\u4F4D\u4E8E .dual-cloud-sync-conflicts/\uFF09`
      });
    }
    new import_obsidian5.Setting(card).setName("\u7ACB\u5373\u540C\u6B65").addButton((button) => button.setButtonText("\u7ACB\u5373\u6267\u884C\u540C\u6B65").setCta().onClick(async () => {
      await this.plugin.syncNow(true);
      this.display();
    })).addButton((button) => button.setButtonText("\u67E5\u770B\u65E5\u5FD7").onClick(() => this.plugin.showLogModal()));
    new import_obsidian5.Setting(card).setName("\u4E91\u7AEF\u6587\u4EF6\u6E05\u5355\uFF08\u6309\u9700\u4E0B\u8F7D\uFF09").setDesc("\u53EA\u5217\u51FA\u4E91\u7AEF\u771F\u5B9E\u6587\u4EF6\u540D\u4E0E\u5927\u5C0F\uFF0C\u52FE\u9009\u540E\u5355\u4E2A\u4E0B\u8F7D\u6B63\u6587\uFF1B\u4E0E\u300C\u4E0A\u4F20\u771F\u5B9E\u6587\u4EF6 \xB7 \u8FDC\u7AEF\u4EC5\u6E05\u5355\u300D\u6A21\u5F0F\u914D\u5408\u4F7F\u7528\u3002").addButton((button) => button.setButtonText("\u67E5\u770B\u6E05\u5355").onClick(() => {
      void this.plugin.showRemoteListModal();
    }));
    new import_obsidian5.Setting(card).setName("\u6E05\u7406\u65E7\u7248\u4E91\u7AEF\u5BF9\u8C61\u76EE\u5F55").setDesc("\u5982\u66FE\u4F7F\u7528\u65E7\u7248\u5185\u5BB9\u5BFB\u5740\u5E03\u5C40\uFF0C\u53EF\u5220\u9664\u4E91\u7AEF\u6839\u76EE\u5F55\u6B8B\u7559\u7684 objects/ \u4E0E events/ \u6587\u4EF6\u5939\uFF0C\u4E0D\u5F71\u54CD\u771F\u5B9E\u7B14\u8BB0\u6587\u4EF6\u3002").addButton((button) => button.setButtonText("\u6E05\u7406\u65E7\u7248\u76EE\u5F55").onClick(async () => {
      if (!await confirmAction(
        this.app,
        "\u786E\u5B9A\u5220\u9664\u5F53\u524D\u4E91\u76D8\u540C\u6B65\u6839\u76EE\u5F55\u4E0B\u65E7\u7248\u7684 objects/ \u4E0E events/ \u6587\u4EF6\u5939\uFF1F\u771F\u5B9E\u7B14\u8BB0\u6587\u4EF6\u4E0D\u53D7\u5F71\u54CD\u3002",
        "\u786E\u8BA4\u6E05\u7406"
      )) return;
      try {
        await this.plugin.cleanupLegacyCloudLayout();
        new import_obsidian5.Notice("\u5DF2\u6E05\u7406\u65E7\u7248 objects/ \u4E0E events/ \u76EE\u5F55");
        this.display();
      } catch (error) {
        new import_obsidian5.Notice(`\u6E05\u7406\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`);
      }
    }));
  }
  addPairingSection() {
    const card = this.containerEl.createDiv("dual-cloud-sync-setting-card");
    card.createEl("h3", { text: "\u591A\u8BBE\u5907\u914D\u7F6E\u8FC1\u79FB\uFF08\u52A0\u5BC6\u914D\u5BF9\u7801\uFF09" });
    card.createEl("p", {
      cls: "dual-cloud-sync-hint",
      text: "\u4E3B\u8BBE\u5907\u5BFC\u51FA\u52A0\u5BC6\u914D\u5BF9\u7801\uFF0C\u526F\u8BBE\u5907\u7C98\u8D34\u5E76\u8F93\u5165\u76F8\u540C\u4FDD\u62A4\u5BC6\u7801\u5373\u53EF\u590D\u7528 AppKey\u3001AppSecret\u3001OAuth Token / Cookie \u4E0E\u76EE\u5F55\u8BBE\u7F6E\uFF0C\u65E0\u9700\u5728\u6BCF\u53F0\u8BBE\u5907\u91CD\u590D\u7533\u8BF7\u5F00\u53D1\u8005\u5E94\u7528\u6216\u518D\u6B21\u6388\u6743\u3002\u914D\u5BF9\u7801\u7ECF AES-256-GCM + PBKDF2 \u52A0\u5BC6\uFF1B\u672C\u673A\u8BBE\u5907\u6807\u8BC6\u4E0E\u540C\u6B65\u57FA\u7EBF\u4E0D\u4F1A\u88AB\u8986\u76D6\u3002"
    });
    let exportPassword = "";
    new import_obsidian5.Setting(card).setName("\u5BFC\u51FA\u914D\u5BF9\u7801").setDesc("\u8BBE\u7F6E\u81F3\u5C11 6 \u4F4D\u7684\u4FDD\u62A4\u5BC6\u7801\uFF0C\u518D\u901A\u8FC7\u5B89\u5168\u6E20\u9053\u628A\u914D\u5BF9\u7801\u4F20\u7ED9\u53E6\u4E00\u53F0\u8BBE\u5907\u3002").addText((text) => {
      text.inputEl.type = "password";
      text.setPlaceholder("\u914D\u5BF9\u4FDD\u62A4\u5BC6\u7801\uFF08\u81F3\u5C11 6 \u4F4D\uFF09").onChange((value) => {
        exportPassword = value.trim();
      });
    }).addButton((button) => button.setButtonText("\u5BFC\u51FA").onClick(async () => {
      try {
        const code = await this.plugin.exportConfigPairingCode(exportPassword);
        new PairingCodeModal(this.app, code).open();
      } catch (error) {
        new import_obsidian5.Notice(`\u5BFC\u51FA\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`);
      }
    }));
    let importCode = "";
    new import_obsidian5.Setting(card).setName("\u7C98\u8D34\u914D\u5BF9\u7801").addTextArea((area) => area.setPlaceholder("DCSYNC:v1:...").onChange((value) => {
      importCode = value.trim();
    }));
    let importPassword = "";
    new import_obsidian5.Setting(card).setName("\u5BFC\u5165\u5E76\u5E94\u7528").setDesc("\u5BFC\u5165\u540E\u672C\u673A\u8BBE\u5907\u6807\u8BC6\u4E0E\u540C\u6B65\u57FA\u7EBF\u4FDD\u6301\u4E0D\u53D8\uFF1B\u5EFA\u8BAE\u5148\u624B\u52A8\u6267\u884C\u4E00\u6B21\u540C\u6B65\u786E\u8BA4\u3002").addText((text) => {
      text.inputEl.type = "password";
      text.setPlaceholder("\u5BFC\u51FA\u65F6\u8BBE\u7F6E\u7684\u4FDD\u62A4\u5BC6\u7801").onChange((value) => {
        importPassword = value.trim();
      });
    }).addButton((button) => button.setButtonText("\u5BFC\u5165\u914D\u7F6E").setCta().onClick(async () => {
      try {
        const config = await this.plugin.importConfigPairingCode(importCode, importPassword);
        new import_obsidian5.Notice(`\u914D\u7F6E\u5BFC\u5165\u6210\u529F\uFF1A${config.provider === "baidu" ? "\u767E\u5EA6\u7F51\u76D8" : "\u5938\u514B\u7F51\u76D8"}\uFF0C\u8BF7\u624B\u52A8\u6267\u884C\u4E00\u6B21\u540C\u6B65\u786E\u8BA4`);
        this.display();
      } catch (error) {
        new import_obsidian5.Notice(`\u5BFC\u5165\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`);
      }
    }));
  }
};
var PairingCodeModal = class extends import_obsidian5.Modal {
  constructor(app, code) {
    super(app);
    this.code = code;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "\u52A0\u5BC6\u914D\u7F6E\u914D\u5BF9\u7801\u5DF2\u751F\u6210" });
    contentEl.createEl("p", {
      cls: "dual-cloud-sync-hint",
      text: "\u8BF7\u5C06\u914D\u5BF9\u7801\u548C\u5BFC\u51FA\u65F6\u8BBE\u7F6E\u7684\u4FDD\u62A4\u5BC6\u7801\u901A\u8FC7\u5B89\u5168\u6E20\u9053\u5206\u522B\u53D1\u9001\u7ED9\u53E6\u4E00\u53F0\u8BBE\u5907\u3002\u914D\u5BF9\u7801\u5305\u542B\u7F51\u76D8\u51ED\u636E\uFF0C\u8BF7\u52FF\u516C\u5F00\u53D1\u5E03\uFF1B\u672C\u673A\u8BBE\u5907\u6807\u8BC6\u4E0E\u540C\u6B65\u57FA\u7EBF\u4E0D\u5305\u542B\u5728\u5185\u3002"
    });
    const box = contentEl.createEl("textarea", { cls: "dual-cloud-sync-pairing-code" });
    box.value = this.code;
    box.readOnly = true;
    box.rows = 6;
    const row = contentEl.createDiv("dcs-modal-row");
    row.createEl("button", { text: "\u590D\u5236\u914D\u5BF9\u7801" }).onclick = async () => {
      const copied = await copyText(this.code, box);
      if (copied) {
        new import_obsidian5.Notice("\u914D\u5BF9\u7801\u5DF2\u590D\u5236\u5230\u526A\u8D34\u677F");
      } else {
        box.select();
        new import_obsidian5.Notice("\u65E0\u6CD5\u8BBF\u95EE\u526A\u8D34\u677F\uFF0C\u8BF7\u624B\u52A8\u5168\u9009\u590D\u5236");
      }
    };
    row.createEl("button", { text: "\u5173\u95ED" }).onclick = () => this.close();
  }
  onClose() {
    this.contentEl.empty();
  }
};
var BaiduAuthModal = class extends import_obsidian5.Modal {
  constructor(app, plugin, onSuccess) {
    super(app);
    this.plugin = plugin;
    this.onSuccess = onSuccess;
    this.errorEl = null;
    this.statusEl = null;
    this.urlBox = null;
    this.appKeyInput = null;
    this.secretInput = null;
    this.submitButton = null;
    this.codeInput = null;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "\u767E\u5EA6\u7F51\u76D8\u7F51\u9875\u6388\u6743" });
    contentEl.createEl("p", {
      cls: "dual-cloud-sync-hint",
      text: "\u767E\u5EA6\u5B98\u65B9\u6388\u6743\u9875\u5FC5\u987B\u5E26\u5E94\u7528 AppKey\u3002\u82E5\u8FD8\u6CA1\u6709 AppKey\uFF0C\u70B9\u300C\u524D\u5F80\u5F00\u653E\u5E73\u53F0\u300D\u521B\u5EFA\u5E94\u7528\uFF1B\u586B\u597D AppKey / AppSecret \u540E\u70B9\u300C\u6253\u5F00\u767E\u5EA6\u6388\u6743\u7F51\u9875\u300D\uFF0C\u767B\u5F55\u5E76\u540C\u610F\u6388\u6743\uFF0C\u590D\u5236\u9875\u9762\u663E\u793A\u7684\u6388\u6743\u7801 Code \u7C98\u8D34\u5230\u4E0B\u65B9\u5373\u53EF\u81EA\u52A8\u5151\u6362 Token\u3002\u63D2\u4EF6\u4E0D\u4F1A\u8BFB\u53D6\u526A\u8D34\u677F\uFF0C\u6388\u6743\u7801\u53EA\u53D1\u5F80 openapi.baidu.com\u3002"
    });
    const credRow = contentEl.createDiv("dcs-modal-row dcs-modal-row-cred");
    const appKeyWrap = credRow.createDiv("dcs-modal-field");
    appKeyWrap.createDiv({ cls: "dcs-modal-label", text: "AppKey" });
    this.appKeyInput = appKeyWrap.createEl("input");
    this.appKeyInput.type = "text";
    this.appKeyInput.placeholder = "\u767E\u5EA6\u5F00\u653E\u5E73\u53F0 AppKey";
    this.appKeyInput.value = this.plugin.settings.baidu.appKey;
    this.appKeyInput.oninput = () => {
      this.plugin.settings.baidu.appKey = this.appKeyInput.value.trim();
      void this.plugin.saveSettings();
      if (this.errorEl) this.errorEl.style.display = "none";
      this.refreshAuthUrl();
    };
    const secretWrap = credRow.createDiv("dcs-modal-field");
    secretWrap.createDiv({ cls: "dcs-modal-label", text: "AppSecret" });
    this.secretInput = secretWrap.createEl("input");
    this.secretInput.type = "password";
    this.secretInput.placeholder = "\u767E\u5EA6\u5F00\u653E\u5E73\u53F0 SecretKey";
    this.secretInput.value = this.plugin.credentials.getBaiduSecret();
    this.secretInput.oninput = () => {
      void this.plugin.credentials.setBaiduSecret(this.secretInput.value.trim());
      if (this.errorEl) this.errorEl.style.display = "none";
    };
    const openRow = contentEl.createDiv("dcs-modal-row");
    openRow.createEl("button", { text: "\u6253\u5F00\u767E\u5EA6\u6388\u6743\u7F51\u9875", cls: "mod-cta" }).onclick = () => {
      void this.openAuthPage();
    };
    openRow.createEl("button", { text: "\u524D\u5F80\u5F00\u653E\u5E73\u53F0" }).onclick = () => {
      void this.openConsole();
    };
    openRow.createEl("button", { text: "\u590D\u5236\u94FE\u63A5" }).onclick = async () => {
      this.refreshAuthUrl();
      const url = this.urlBox?.value.trim() ?? "";
      if (!url) {
        this.showError("\u8BF7\u5148\u586B\u5199\u767E\u5EA6\u5F00\u653E\u5E73\u53F0\u7684 AppKey");
        return;
      }
      const copied = await copyText(url, this.urlBox);
      if (copied) {
        new import_obsidian5.Notice("\u767E\u5EA6\u6388\u6743\u94FE\u63A5\u5DF2\u590D\u5236\uFF0C\u8BF7\u7C98\u8D34\u5230\u6D4F\u89C8\u5668\u6253\u5F00");
      } else {
        this.urlBox?.select();
        new import_obsidian5.Notice("\u65E0\u6CD5\u8BBF\u95EE\u526A\u8D34\u677F\uFF0C\u8BF7\u624B\u52A8\u5168\u9009\u4E0A\u65B9\u94FE\u63A5\u590D\u5236");
      }
    };
    this.statusEl = contentEl.createDiv("dual-cloud-sync-hint");
    this.urlBox = contentEl.createEl("textarea", { cls: "dual-cloud-sync-pairing-code" });
    this.urlBox.readOnly = true;
    this.urlBox.rows = 2;
    this.urlBox.placeholder = "\u6388\u6743\u7F51\u9875\u5730\u5740\u5C06\u663E\u793A\u5728\u8FD9\u91CC\uFF1B\u82E5\u6D4F\u89C8\u5668\u672A\u81EA\u52A8\u5F39\u51FA\uFF0C\u8BF7\u590D\u5236\u94FE\u63A5\u624B\u52A8\u6253\u5F00\u3002\u624B\u673A\u7AEF\u6388\u6743\u5B8C\u6210\u540E\u8BF7\u590D\u5236\u6388\u6743\u7801\uFF0C\u5207\u56DE Obsidian \u7C98\u8D34\u3002";
    const inputRow = contentEl.createDiv("dcs-modal-row");
    this.codeInput = inputRow.createEl("textarea");
    this.codeInput.placeholder = "\u7C98\u8D34\u9875\u9762\u663E\u793A\u7684\u6388\u6743\u7801 Code";
    this.codeInput.rows = 3;
    this.errorEl = contentEl.createDiv("dual-cloud-sync-hint dcs-modal-error");
    this.errorEl.style.display = "none";
    const actions = contentEl.createDiv("dcs-modal-row");
    actions.createEl("button", { text: "\u8FD4\u56DE\u8BBE\u7F6E" }).onclick = () => this.close();
    this.submitButton = actions.createEl("button", {
      text: "\u5151\u6362\u5E76\u4FDD\u5B58 Token",
      cls: "mod-cta"
    });
    this.submitButton.onclick = () => {
      void this.submit();
    };
    if (this.plugin.settings.baidu.appKey.trim()) {
      void this.openAuthPage();
    } else {
      this.statusEl.setText("\u8FD8\u6CA1\u6709 AppKey\uFF1F\u70B9\u300C\u524D\u5F80\u5F00\u653E\u5E73\u53F0\u300D\u521B\u5EFA\u5E94\u7528\u5E76\u5B9E\u540D\u8BA4\u8BC1\uFF1B\u586B\u597D AppKey \u4E0E AppSecret \u540E\uFF0C\u70B9\u300C\u6253\u5F00\u767E\u5EA6\u6388\u6743\u7F51\u9875\u300D\u5373\u53EF\u8DF3\u8F6C\u5B98\u65B9\u6388\u6743\u9875\u3002");
      this.appKeyInput.focus();
    }
  }
  refreshAuthUrl() {
    const appKey = this.appKeyInput?.value.trim() ?? "";
    if (!appKey) {
      if (this.urlBox) this.urlBox.value = "";
      return;
    }
    const url = getBaiduAuthorizationUrl(appKey);
    if (this.urlBox) this.urlBox.value = url;
    this.statusEl?.setText("\u6388\u6743\u94FE\u63A5\u5DF2\u751F\u6210\uFF1B\u70B9\u300C\u6253\u5F00\u767E\u5EA6\u6388\u6743\u7F51\u9875\u300D\u6253\u5F00\u7CFB\u7EDF\u6D4F\u89C8\u5668\uFF0C\u6216\u590D\u5236\u94FE\u63A5\u624B\u52A8\u6253\u5F00\u3002");
  }
  async openConsole() {
    const method = await openExternalUrl(BAIDU_CONSOLE_URL, { isMobileApp: import_obsidian5.Platform.isMobileApp });
    const text = method !== "none" ? "\u5DF2\u6253\u5F00\u767E\u5EA6\u7F51\u76D8\u5F00\u653E\u5E73\u53F0\uFF1B\u5B8C\u6210\u5B9E\u540D\u8BA4\u8BC1\u5E76\u521B\u5EFA\u5E94\u7528\u540E\uFF0C\u5C06 AppKey / AppSecret \u586B\u5165\u4E0A\u65B9\u3002" : `\u65E0\u6CD5\u81EA\u52A8\u6253\u5F00\u6D4F\u89C8\u5668\uFF0C\u8BF7\u624B\u52A8\u8BBF\u95EE ${BAIDU_CONSOLE_URL} \u521B\u5EFA\u5E94\u7528\u3002`;
    this.statusEl?.setText(text);
    new import_obsidian5.Notice(method !== "none" ? "\u5DF2\u6253\u5F00\u767E\u5EA6\u7F51\u76D8\u5F00\u653E\u5E73\u53F0" : text, 8e3);
  }
  async openAuthPage() {
    const appKey = this.appKeyInput?.value.trim() ?? "";
    const secret = this.secretInput?.value.trim() ?? "";
    if (!appKey) {
      new import_obsidian5.Notice("\u5C1A\u672A\u586B\u5199 AppKey\uFF1A\u5DF2\u6253\u5F00\u767E\u5EA6\u7F51\u76D8\u5F00\u653E\u5E73\u53F0\uFF0C\u521B\u5EFA\u5E94\u7528\u540E\u586B\u5165 AppKey \u518D\u70B9\u300C\u6253\u5F00\u767E\u5EA6\u6388\u6743\u7F51\u9875\u300D", 8e3);
      this.showError("\u7F3A\u5C11 AppKey\uFF1A\u767E\u5EA6\u5B98\u65B9\u6388\u6743\u5730\u5740\u5FC5\u987B\u5E26 client_id\u3002\u8BF7\u5148\u521B\u5EFA\u5E94\u7528\u5E76\u628A AppKey \u586B\u5230\u4E0A\u65B9\uFF1B\u4E5F\u53EF\u4EE5\u76F4\u63A5\u70B9\u300C\u524D\u5F80\u5F00\u653E\u5E73\u53F0\u300D\u3002");
      this.appKeyInput?.focus();
      void this.openConsole();
      return;
    }
    this.plugin.settings.baidu.appKey = appKey;
    void this.plugin.saveSettings();
    if (secret) void this.plugin.credentials.setBaiduSecret(secret);
    if (!secret) this.showError("\u63D0\u793A\uFF1A\u8FD8\u9700\u586B\u5199 AppSecret\uFF0C\u5426\u5219\u5151\u6362 Token \u4F1A\u5931\u8D25");
    else if (this.errorEl) this.errorEl.style.display = "none";
    this.refreshAuthUrl();
    const url = this.urlBox?.value.trim() || getBaiduAuthorizationUrl(appKey);
    const openPromise = openExternalUrl(url, { isMobileApp: import_obsidian5.Platform.isMobileApp });
    const method = await openPromise;
    const mobileTip = import_obsidian5.Platform.isMobileApp ? "\u624B\u673A\u7AEF\u53EF\u5728\u7CFB\u7EDF\u6D4F\u89C8\u5668\u6216\u5E94\u7528\u5185\u6D4F\u89C8\u5668\u5B8C\u6210\u6388\u6743\uFF0C\u518D\u590D\u5236\u6388\u6743\u7801\u5207\u56DE Obsidian \u7C98\u8D34\u3002" : "";
    const text = method !== "none" ? `\u5DF2\u8BF7\u6C42\u6253\u5F00\u7CFB\u7EDF\u6D4F\u89C8\u5668\u4E2D\u7684\u767E\u5EA6\u6388\u6743\u9875\uFF1B\u767B\u5F55\u540C\u610F\u540E\u590D\u5236\u9875\u9762\u7ED9\u51FA\u7684 Code \u7C98\u8D34\u5230\u4E0B\u65B9\u3002\u82E5\u6CA1\u6709\u5F39\u51FA\uFF0C\u8BF7\u70B9\u300C\u590D\u5236\u94FE\u63A5\u300D\u3002${mobileTip}` : `\u65E0\u6CD5\u81EA\u52A8\u6253\u5F00\u6D4F\u89C8\u5668\uFF0C\u8BF7\u70B9\u300C\u590D\u5236\u94FE\u63A5\u300D\u7C98\u8D34\u5230\u6D4F\u89C8\u5668\u6253\u5F00\u3002${mobileTip}`;
    this.statusEl?.setText(text);
    new import_obsidian5.Notice(method !== "none" ? "\u5DF2\u6253\u5F00\u767E\u5EA6\u6388\u6743\u7F51\u9875\uFF0C\u8BF7\u767B\u5F55\u5E76\u540C\u610F\u6388\u6743" : "\u65E0\u6CD5\u81EA\u52A8\u6253\u5F00\u6D4F\u89C8\u5668\uFF0C\u8BF7\u70B9\u300C\u590D\u5236\u94FE\u63A5\u300D", 8e3);
  }
  showError(message) {
    if (!this.errorEl) return;
    this.errorEl.textContent = message;
    this.errorEl.style.display = "";
  }
  async submit() {
    const code = this.codeInput?.value.trim() ?? "";
    if (!code) {
      this.showError("\u8BF7\u5148\u7C98\u8D34\u767E\u5EA6\u6388\u6743\u9875\u663E\u793A\u7684 Code");
      return;
    }
    if (this.errorEl) this.errorEl.style.display = "none";
    if (this.submitButton) {
      this.submitButton.disabled = true;
      this.submitButton.textContent = "\u6B63\u5728\u5151\u6362\u2026";
    }
    try {
      this.plugin.settings.baidu.appKey = this.appKeyInput?.value.trim() ?? "";
      const secret = this.secretInput?.value.trim() ?? "";
      if (secret) await this.plugin.credentials.setBaiduSecret(secret);
      await this.plugin.connectBaidu(code);
      new import_obsidian5.Notice("\u767E\u5EA6\u7F51\u76D8\u6388\u6743\u6210\u529F");
      this.close();
      this.onSuccess();
    } catch (error) {
      this.showError(`\u6388\u6743\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`);
      if (this.submitButton) {
        this.submitButton.disabled = false;
        this.submitButton.textContent = "\u5151\u6362\u5E76\u4FDD\u5B58 Token";
      }
    }
  }
  onClose() {
    this.contentEl.empty();
    this.errorEl = null;
    this.statusEl = null;
    this.urlBox = null;
    this.appKeyInput = null;
    this.secretInput = null;
    this.submitButton = null;
    this.codeInput = null;
  }
};

// src/crypto.ts
var plaintextCodec = {
  id: "plaintext",
  encode: async (plain) => plain,
  decode: async (stored) => stored,
  contentHash: sha256Hex
};

// src/sync-engine.ts
var SyncCancelledError = class extends Error {
  constructor(message = "\u540C\u6B65\u5DF2\u505C\u6B62\uFF0C\u5DF2\u5B8C\u6210\u6587\u4EF6\u7684\u8FDB\u5EA6\u5DF2\u4FDD\u5B58\uFF0C\u4E0B\u6B21\u540C\u6B65\u5C06\u4ECE\u6B64\u7EE7\u7EED") {
    super(message);
    this.name = "SyncCancelledError";
  }
};
function checkCancel(hooks) {
  if (hooks.shouldCancel?.()) throw new SyncCancelledError();
}
async function prepareSync(options) {
  const startedAt = Date.now();
  const codec = options.codec ?? plaintextCodec;
  const now = options.now ?? startedAt;
  const { provider, state, io } = options;
  const entries = await io.listFiles();
  const localFiles = [];
  for (let index = 0; index < entries.length; index += 1) {
    checkCancel(options);
    const file = entries[index];
    options.onScan?.({
      phase: "local",
      path: file.path,
      completed: index + 1,
      total: entries.length,
      discovered: localFiles.length
    });
    if (!isSyncablePath(file.path, file.size, io.configDir, options.excludePatterns, options.maxFileBytes)) continue;
    const base = state.snapshots[pathKey(file.path)];
    const trustedAt = Math.max(state.lastSyncedAt ?? 0, state.resume?.verifiedAt ?? 0);
    const unchangedSinceSync = !!base && base.size === file.size && trustedAt > 0 && file.mtime !== void 0 && file.mtime <= trustedAt;
    if (unchangedSinceSync && codec.id === "plaintext") {
      localFiles.push({
        path: file.path,
        hash: base.hash,
        md5: base.md5,
        size: file.size,
        mtime: file.mtime
      });
      continue;
    }
    const bytes = await io.read(file.path);
    const hash = await codec.contentHash(bytes);
    localFiles.push({
      path: file.path,
      hash,
      md5: codec.id === "plaintext" ? md5Hex(bytes) : void 0,
      size: bytes.byteLength,
      mtime: file.mtime
    });
  }
  options.onScan?.({ phase: "remote", path: "\u6B63\u5728\u5217\u51FA\u4E91\u7AEF\u76EE\u5F55\u2026", completed: 0, total: 0, discovered: 0 });
  const remote = await provider.listAll();
  checkCancel(options);
  options.onScan?.({
    phase: "remote",
    path: `\u5DF2\u5217\u51FA\u4E91\u7AEF\u76EE\u5F55\uFF08${remote.length} \u4E2A\u6587\u4EF6\uFF09`,
    completed: remote.length,
    total: remote.length,
    discovered: remote.length
  });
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
      options.onScan?.({ phase: "compare", path, completed: compares, total: remote.length, discovered: remote.length });
      return provider.read(path);
    }
  });
  checkCancel(options);
  const resumeFingerprint = await computeResumeFingerprint({
    provider: provider.id,
    mode: options.mode ?? DEFAULT_SYNC_MODE,
    deviceId: options.deviceId,
    configDir: io.configDir,
    excludePatterns: options.excludePatterns,
    maxFileBytes: options.maxFileBytes
  });
  options.onPlan?.(plan.tasks);
  return {
    provider,
    state,
    io,
    plan,
    tasks: plan.tasks,
    startedAt,
    now,
    clock: options.now === void 0 ? "wall" : "injected",
    resumeFingerprint,
    knownPaths: [.../* @__PURE__ */ new Set([...localFiles.map((file) => file.path), ...remote.map((object) => object.path)])],
    scanEntries: entries,
    scanRemote: remote,
    codecId: codec.id
  };
}
async function executeSync(prepared, hooks = {}) {
  const { provider, state, io, plan } = prepared;
  const summary = {
    provider: provider.id,
    uploaded: 0,
    downloaded: 0,
    deleted: 0,
    conflicts: [],
    skipped: [...plan.skipped],
    errors: [...plan.errors],
    durationMs: 0
  };
  if (summary.errors.length > 0) {
    summary.durationMs = Date.now() - prepared.startedAt;
    return summary;
  }
  const plaintext = (prepared.codecId ?? "plaintext") === "plaintext";
  const snapshot = (hash, bytes) => ({
    hash,
    size: bytes.byteLength,
    ...plaintext ? { md5: md5Hex(bytes) } : {}
  });
  const touched = /* @__PURE__ */ new Set();
  const commit = (key, value) => {
    if (value) {
      state.snapshots[key] = value;
    } else {
      delete state.snapshots[key];
    }
    touched.add(key);
  };
  let completed = 0;
  const total = plan.operations.length;
  const checkpointStartedAt = prepared.resumeCheckpoint?.startedAt ?? prepared.startedAt;
  const checkpointTotal = prepared.resumeCheckpoint?.total ?? total;
  const checkpointBaseCompleted = prepared.resumeCheckpoint?.completed ?? 0;
  const report = (path, action, message) => {
    completed += 1;
    hooks.onApply?.({ path, action, completed, total, message });
  };
  const checkpoint = async () => {
    if (!prepared.resumeFingerprint) return;
    const overallCompleted = checkpointBaseCompleted + completed;
    const remaining = stripCachedBytes(plan.operations.slice(completed));
    if (!state.resume) state.resume = { uploads: {} };
    const updatedAt = prepared.clock === "injected" ? prepared.now : Date.now();
    state.resume.checkpoint = {
      fingerprint: prepared.resumeFingerprint,
      pendingPaths: computePendingPaths(remaining, prepared.scanEntries, prepared.scanRemote),
      knownPaths: prepared.knownPaths,
      operations: remaining,
      completed: overallCompleted,
      total: checkpointTotal,
      startedAt: checkpointStartedAt,
      updatedAt
    };
    state.resume.verifiedAt = updatedAt;
    await hooks.onCheckpoint?.({ completed: overallCompleted, total: checkpointTotal, remaining });
  };
  for (const op of plan.operations) {
    checkCancel(hooks);
    const key = pathKey(op.path);
    const oldBase = state.snapshots[key];
    const restoreBase = () => {
      if (oldBase) commit(key, oldBase);
      else commit(key, void 0);
    };
    const payload = op.payload ? op.payload === "local" ? await io.read(op.path) : op.cachedBytes ?? await provider.read(op.path) : void 0;
    if (op.kind === "upload") {
      await provider.write(op.path, payload, { overwrite: true });
      const hash = await sha256Hex(payload);
      commit(key, snapshot(hash, payload));
      summary.uploaded += 1;
      report(op.path, op.action, op.message);
      await checkpoint();
    } else if (op.kind === "download") {
      const applied = await io.writeAtomic(op.path, payload, op.expectedLocalHash);
      if (applied) {
        commit(key, snapshot(op.expectedRemoteHash ?? await sha256Hex(payload), payload));
        summary.downloaded += 1;
        report(op.path, op.action, op.message);
        await checkpoint();
      } else {
        restoreBase();
        summary.skipped.push({ path: op.path, reason: "\u626B\u63CF\u540E\u672C\u5730\u6587\u4EF6\u88AB\u4FEE\u6539\uFF0C\u5DF2\u4FDD\u7559\u672C\u5730\u7248\u672C\u5F85\u4E0B\u8F6E\u5904\u7406" });
        report(op.path, op.action, op.message);
      }
    } else if (op.kind === "delete-local") {
      const removed = await io.remove(op.path, op.expectedLocalHash);
      if (removed) {
        commit(key, void 0);
        summary.deleted += 1;
        report(op.path, op.action, op.message);
        await checkpoint();
      } else {
        if (op.expectedLocalHash !== null) {
          restoreBase();
          summary.skipped.push({ path: op.path, reason: "\u626B\u63CF\u540E\u672C\u5730\u6587\u4EF6\u88AB\u4FEE\u6539\uFF0C\u5DF2\u53D6\u6D88\u5220\u9664\u5F85\u4E0B\u8F6E\u5904\u7406" });
        }
        report(op.path, op.action, op.message);
      }
    } else if (op.kind === "delete-remote") {
      await provider.delete(op.path);
      commit(key, void 0);
      summary.deleted += 1;
      report(op.path, op.action, op.message);
      await checkpoint();
    } else if (op.kind === "write-local-conflict") {
      const applied = await io.writeAtomic(op.targetPath, payload, null);
      if (!applied) throw new Error(`\u51B2\u7A81\u526F\u672C\u5199\u5165\u5931\u8D25\uFF1A${op.targetPath}`);
      summary.conflicts.push(op.targetPath);
      report(op.targetPath, op.action, op.message);
    } else if (op.kind === "write-remote-conflict") {
      await provider.write(op.targetPath, payload, { overwrite: true });
      summary.conflicts.push(op.targetPath);
      report(op.targetPath, op.action, op.message);
    }
  }
  for (const key of Object.keys(state.snapshots)) {
    if (!touched.has(key) && !(key in plan.nextSnapshots)) delete state.snapshots[key];
  }
  if (state.resume && (state.resume.checkpoint || state.resume.verifiedAt !== void 0)) {
    delete state.resume.checkpoint;
    delete state.resume.verifiedAt;
    await hooks.onCheckpoint?.({ completed: checkpointTotal, total: checkpointTotal, remaining: [] });
  }
  state.lastSyncedAt = prepared.clock === "injected" ? prepared.now : Date.now();
  state.initialSyncConfirmed = true;
  state.pendingConflictNotice = summary.conflicts;
  summary.durationMs = Date.now() - prepared.startedAt;
  return summary;
}
async function runSync(options) {
  return executeSync(await prepareSync(options), options);
}

// src/sync-modals.ts
var import_obsidian6 = require("obsidian");
function div(parent, cls, text) {
  return parent.createDiv({ cls, ...text !== void 0 ? { text } : {} });
}
function setupModal(modal) {
  modal.modalEl.addClass("dcs-sync-modal-shell");
  modal.contentEl.addClass("dcs-sync-modal");
}
var DcsModal = class extends import_obsidian6.Modal {
  constructor() {
    super(...arguments);
    this.shown = false;
  }
  get isVisible() {
    return this.shown;
  }
  onOpen() {
    this.shown = true;
    setupModal(this);
  }
  onClose() {
    this.shown = false;
    this.contentEl.empty();
  }
};
function head(parent, title, backLabel, onBack) {
  const row = div(parent, "dcs-sync-head");
  const left = div(row, "dcs-sync-head-left");
  if (backLabel && onBack) {
    const back = left.createEl("button", { cls: "dcs-sync-back", text: backLabel });
    back.onclick = onBack;
  }
  return left.createEl("strong", { text: title });
}
function foot(parent) {
  return div(parent, "dcs-sync-foot");
}
var SyncConfirmModal = class extends DcsModal {
  constructor(app, remoteDirLabel, defaultMode, onConfirm, onCancel, onBack) {
    super(app);
    this.remoteDirLabel = remoteDirLabel;
    this.onConfirm = onConfirm;
    this.onCancel = onCancel;
    this.onBack = onBack;
    this.thisTimeOnly = false;
    this.confirmed = false;
    this.returned = false;
    this.mode = defaultMode;
  }
  goBack() {
    this.returned = true;
    this.close();
    this.onBack?.();
  }
  onOpen() {
    super.onOpen();
    const { contentEl } = this;
    head(contentEl, "\u540C\u6B65\u786E\u8BA4", this.onBack ? "\u2190 \u8FD4\u56DE\u5165\u53E3" : void 0, this.onBack ? () => this.goBack() : void 0);
    const body = div(contentEl, "dcs-sync-body");
    div(body, "dcs-sync-hint", `\u8FDC\u7A0B\u76EE\u5F55\uFF1A${this.remoteDirLabel}`);
    const grid = div(body, "dcs-sync-confirm-grid");
    const left = div(grid, "dcs-sync-modes");
    div(left, "dcs-sync-rule-title", "\u540C\u6B65\u65B9\u5F0F");
    const options = div(left, "dcs-sync-options");
    const right = div(grid, "dcs-sync-rules");
    div(right, "dcs-sync-rule-title", "\u540C\u6B65\u89C4\u5219");
    const ruleList = div(right, "dcs-sync-rule-list");
    const cta = foot(contentEl);
    const label = cta.createEl("label", { cls: "dcs-sync-checkbox" });
    const checkbox = label.createEl("input");
    checkbox.type = "checkbox";
    checkbox.checked = this.thisTimeOnly;
    label.createSpan({ text: "\u9009\u62E9\u4EC5\u5BF9\u672C\u6B21\u751F\u6548" });
    checkbox.onchange = () => {
      this.thisTimeOnly = checkbox.checked;
    };
    const buttons = div(cta, "dcs-sync-actions");
    buttons.createEl("button", { text: this.onBack ? "\u8FD4\u56DE\u5165\u53E3" : "\u53D6\u6D88" }).onclick = () => {
      if (this.onBack) this.goBack();
      else this.close();
    };
    const confirm = buttons.createEl("button", { cls: "mod-cta", text: "" });
    confirm.onclick = () => {
      this.confirmed = true;
      this.close();
      this.onConfirm(this.mode, this.thisTimeOnly);
    };
    const render = () => {
      options.empty();
      for (const definition of SYNC_MODES) {
        const row = div(options, `dcs-sync-option${definition.id === this.mode ? " is-selected" : ""}`);
        row.createSpan({ cls: "dcs-sync-dot" });
        row.createSpan({ text: definition.label });
        row.onclick = () => {
          this.mode = definition.id;
          render();
        };
      }
      ruleList.empty();
      for (const [leftText, rightText] of getSyncModeDefinition(this.mode).rules) {
        const line = div(ruleList, "dcs-sync-rule-line");
        line.createEl("strong", { text: leftText });
        line.createEl("br");
        line.createEl("em", { text: rightText });
      }
      div(ruleList, "dcs-sync-rule-warn", getSyncModeDefinition(this.mode).warning);
      confirm.setText(getSyncModeDefinition(this.mode).cta);
    };
    render();
    const note = div(body, "dcs-sync-note");
    div(note, "", "\u5224\u65AD\u4F9D\u636E\uFF1A\u4E0E\u4E0A\u6B21\u540C\u6B65\u8BB0\u5F55\u6BD4\u8F83\u672C\u5730\u5185\u5BB9\u54C8\u5E0C\u5E76\u6838\u5BF9\u4E91\u7AEF\u6587\u4EF6\uFF1B\u4E91\u7AEF\u4FDD\u6301\u4E0E\u672C\u5730\u4E00\u81F4\u7684\u771F\u5B9E\u76EE\u5F55\u548C\u6587\u4EF6\u540D\u3002\u300C\u4EC5\u53D1\u9001\u300D\u4E0E\u300C\u4EC5\u63A5\u6536\u300D\u4E0D\u4F1A\u5220\u9664\u5BF9\u65B9\u72EC\u6709\u6587\u4EF6\uFF0C\u672A\u540C\u6B65\u7684\u53D8\u66F4\u4E0B\u4E00\u6B21\u4ECD\u4F1A\u91CD\u65B0\u5224\u65AD\u3002");
    div(note, "dcs-sync-rule-warn", "\u26A0 \u540C\u6B65\u53EF\u80FD\u4FEE\u6539\u6216\u5220\u9664\u6587\u4EF6\uFF0C\u5EFA\u8BAE\u5148\u624B\u52A8\u5907\u4EFD\u91CD\u8981\u7B14\u8BB0\u3002\u51B2\u7A81\u4F1A\u4FDD\u7559\u5728 .dual-cloud-sync-conflicts/\uFF1B\u9996\u6B21\u540C\u6B65\u9700\u5904\u7406\u6240\u6709\u6587\u4EF6\uFF0C\u8017\u65F6\u53EF\u80FD\u8F83\u957F\u3002");
  }
  onClose() {
    super.onClose();
    if (!this.confirmed && !this.returned) this.onCancel();
  }
};
var SyncScanModal = class extends DcsModal {
  constructor(app, onStop, onBack) {
    super(app);
    this.onStop = onStop;
    this.onBack = onBack;
    this.lastProgress = null;
  }
  goBack() {
    this.close();
    this.onBack?.();
  }
  onOpen() {
    super.onOpen();
    const { contentEl } = this;
    this.scanTitleEl = head(
      contentEl,
      "\u6B63\u5728\u626B\u63CF\u672C\u5730\u6587\u4EF6\u2026",
      this.onBack ? "\u2190 \u8FD4\u56DE\u5165\u53E3" : void 0,
      this.onBack ? () => this.goBack() : void 0
    );
    const body = div(contentEl, "dcs-sync-body");
    this.pathEl = div(body, "dcs-sync-path", "\u51C6\u5907\u626B\u63CF\u2026");
    const progressHead = div(body, "dcs-sync-progress-head");
    progressHead.createSpan({ text: "\u626B\u63CF\u8FDB\u5EA6" });
    this.countEl = progressHead.createEl("b", { text: "0 / 0" });
    const track = div(body, "dcs-sync-track");
    this.fillEl = div(track, "dcs-sync-fill");
    this.fillEl.setCssStyles({ width: "0%" });
    div(body, "dcs-sync-hint", "\u6309\u5F53\u524D\u5DF2\u53D1\u73B0\u5BF9\u8C61\u8BA1\u7B97\uFF0C\u626B\u63CF\u4E2D\u4F1A\u7EE7\u7EED\u53D1\u73B0\u65B0\u6587\u4EF6\uFF1B\u8FD4\u56DE\u5165\u53E3\u6216\u9690\u85CF\u7A97\u53E3\u4E0D\u4F1A\u4E2D\u65AD\u540C\u6B65\uFF0C\u53EF\u70B9\u4E91\u6735\u56FE\u6807\u6062\u590D\u8FDB\u5EA6\u3002");
    const stats = div(body, "dcs-sync-stats");
    const statDone = div(stats, "dcs-sync-stat");
    this.doneEl = div(statDone, "dcs-sync-stat-num", "0");
    div(statDone, "dcs-sync-stat-label", "\u5DF2\u626B\u63CF\u9879\u76EE");
    const statLeft = div(stats, "dcs-sync-stat");
    this.leftEl = div(statLeft, "dcs-sync-stat-num is-secondary", "0");
    div(statLeft, "dcs-sync-stat-label", "\u5F85\u626B\u63CF\u9879\u76EE");
    const statItems = div(stats, "dcs-sync-stat");
    this.itemsEl = div(statItems, "dcs-sync-stat-num is-secondary", "0");
    div(statItems, "dcs-sync-stat-label", "\u5DF2\u53D1\u73B0\u9879\u76EE");
    const actions = foot(contentEl);
    actions.addClass("dcs-sync-end");
    actions.createEl("button", { cls: "mod-warning", text: "\u505C\u6B62\u540C\u6B65" }).onclick = () => this.onStop();
    actions.createEl("button", { text: "\u4EC5\u9690\u85CF\u7A97\u53E3" }).onclick = () => this.close();
    if (this.lastProgress) this.update(this.lastProgress);
  }
  update(progress) {
    this.lastProgress = progress;
    this.scanTitleEl.setText(progress.phase === "local" ? "\u6B63\u5728\u626B\u63CF\u672C\u5730\u6587\u4EF6\u2026" : progress.phase === "remote" ? "\u6B63\u5728\u626B\u63CF\u8FDC\u7AEF\u76EE\u5F55\u2026" : "\u6B63\u5728\u6BD4\u5BF9\u6587\u4EF6\u2026");
    const phaseText = progress.phase === "local" ? "\u672C\u5730" : progress.phase === "remote" ? "\u8FDC\u7AEF" : "\u6BD4\u5BF9";
    const pct = percentOf(progress.completed, progress.total);
    this.pathEl.setText(`[${phaseText}] ${progress.path}`);
    this.countEl.setText(`${progress.completed} / ${progress.total}`);
    this.fillEl.setCssStyles({ width: `${formatPercent(pct)}%` });
    this.doneEl.setText(String(progress.completed));
    this.leftEl.setText(String(Math.max(0, progress.total - progress.completed)));
    this.itemsEl.setText(String(progress.discovered));
  }
};
var SyncTasksModal = class extends DcsModal {
  constructor(app, tasks, onContinue, onCancel, onBack) {
    super(app);
    this.tasks = tasks;
    this.onContinue = onContinue;
    this.onCancel = onCancel;
    this.onBack = onBack;
    this.confirmed = false;
    this.hidden = false;
    this.returned = false;
  }
  goBack() {
    this.returned = true;
    this.close();
    this.onBack();
  }
  onOpen() {
    super.onOpen();
    this.hidden = false;
    this.returned = false;
    const { contentEl } = this;
    head(contentEl, "\u540C\u6B65\u4EFB\u52A1\u5217\u8868", "\u2190 \u8FD4\u56DE\u4E0A\u4E00\u6B65", () => this.goBack());
    const body = div(contentEl, "dcs-sync-body");
    const tools = div(body, "dcs-sync-task-tools");
    div(tools, "dcs-sync-task-tab is-selected", `\u5168\u90E8 (${this.tasks.length})`);
    const search = tools.createEl("input");
    search.type = "text";
    search.placeholder = "\u6309\u8DEF\u5F84\u641C\u7D22\u2026";
    const table = div(body, "dcs-sync-table");
    const thead = div(table, "dcs-sync-thead");
    thead.createSpan({ text: "\u2713" });
    thead.createSpan({ text: "\u64CD\u4F5C" });
    thead.createSpan({ text: "\u672C\u5730\u8DEF\u5F84" });
    thead.createSpan({ text: "\u8FDC\u7A0B\u8DEF\u5F84" });
    const list = div(table, "dcs-sync-task-list");
    const count = div(body, "dcs-sync-task-count", `\u5171 ${this.tasks.length} \u9879`);
    const render = (query) => {
      const q = query.trim().toLowerCase();
      const rows = this.tasks.filter(
        (task) => !q || task.path.toLowerCase().includes(q) || task.localPath.toLowerCase().includes(q) || task.remotePath.toLowerCase().includes(q) || task.action.toLowerCase().includes(q)
      );
      list.empty();
      if (rows.length === 0) {
        div(list, "dcs-sync-task-row is-empty", "\u6CA1\u6709\u5339\u914D\u7684\u4EFB\u52A1");
      } else {
        for (const task of rows.slice(0, 500)) {
          const row = div(list, "dcs-sync-task-row");
          row.createSpan({ cls: "dcs-sync-check", text: "\u2713" });
          row.createSpan({ cls: `dcs-sync-action is-${task.action}`, text: task.action });
          row.createSpan({ cls: "dcs-sync-cell-path", text: task.localPath });
          row.createSpan({ cls: "dcs-sync-cell-path", text: task.remotePath });
        }
        if (rows.length > 500) div(list, "dcs-sync-task-row is-empty", `\u4EC5\u663E\u793A\u524D 500 \u9879\uFF0C\u5171 ${rows.length} \u9879`);
      }
      count.setText(q ? `\u7B5B\u9009\u7ED3\u679C ${rows.length} \u9879` : `\u5171 ${this.tasks.length} \u9879`);
      continueBtn.setText(q ? `\u7EE7\u7EED (${rows.length})` : `\u7EE7\u7EED (${this.tasks.length})`);
    };
    search.oninput = () => render(search.value);
    const actions = foot(contentEl);
    actions.addClass("dcs-sync-end");
    actions.createEl("button", { text: "\u8FD4\u56DE\u4E0A\u4E00\u6B65" }).onclick = () => this.goBack();
    actions.createEl("button", { text: "\u9690\u85CF" }).onclick = () => this.hide();
    actions.createEl("button", { text: "\u53D6\u6D88" }).onclick = () => this.close();
    const continueBtn = actions.createEl("button", { cls: "mod-cta", text: `\u7EE7\u7EED (${this.tasks.length})` });
    continueBtn.onclick = () => {
      this.confirmed = true;
      this.close();
      this.onContinue();
    };
    render("");
  }
  hide() {
    this.hidden = true;
    this.close();
  }
  onClose() {
    super.onClose();
    if (!this.confirmed && !this.hidden && !this.returned) this.onCancel();
  }
};
var SyncRunningModal = class extends DcsModal {
  constructor(app, onStop, onBack) {
    super(app);
    this.onStop = onStop;
    this.onBack = onBack;
    this.lastProgress = null;
    this.rows = [];
  }
  goBack() {
    this.close();
    this.onBack?.();
  }
  onOpen() {
    super.onOpen();
    const { contentEl } = this;
    head(
      contentEl,
      "\u6B63\u5728\u540C\u6B65\u6587\u4EF6\u2026",
      this.onBack ? "\u2190 \u8FD4\u56DE\u5165\u53E3" : void 0,
      this.onBack ? () => this.goBack() : void 0
    );
    const body = div(contentEl, "dcs-sync-body");
    this.pathEl = div(body, "dcs-sync-path", "\u51C6\u5907\u540C\u6B65\u2026");
    const progressHead = div(body, "dcs-sync-progress-head");
    progressHead.createSpan({ text: "\u540C\u6B65\u8FDB\u5EA6" });
    this.pctEl = progressHead.createEl("b", { text: "0.00%" });
    const track = div(body, "dcs-sync-track");
    this.fillEl = div(track, "dcs-sync-fill");
    this.fillEl.setCssStyles({ width: "0%" });
    const meta = div(body, "dcs-sync-progress-meta");
    this.countEl = div(meta, "", "0 / 0 \u9879");
    this.actionEl = div(meta, "", "\u51C6\u5907\u540C\u6B65\u2026");
    this.streamEl = div(body, "dcs-sync-stream");
    const actions = foot(contentEl);
    actions.addClass("dcs-sync-end");
    actions.createEl("button", { cls: "mod-warning", text: "\u505C\u6B62\u540C\u6B65" }).onclick = () => this.onStop();
    actions.createEl("button", { text: "\u4EC5\u9690\u85CF\u7A97\u53E3" }).onclick = () => this.close();
    if (this.lastProgress) this.renderProgress(this.lastProgress);
    for (const row of this.rows) this.appendRow(row.action, row.message);
  }
  update(progress) {
    this.lastProgress = progress;
    this.rows.push({ action: progress.action, message: progress.message });
    while (this.rows.length > 200) this.rows.shift();
    this.renderProgress(progress);
    this.appendRow(progress.action, progress.message);
    while (this.streamEl.children.length > 200) this.streamEl.removeChild(this.streamEl.firstElementChild);
  }
  renderProgress(progress) {
    const pct = percentOf(progress.completed, progress.total);
    this.pathEl.setText(progress.path);
    this.pctEl.setText(`${formatPercent(pct)}%`);
    this.fillEl.setCssStyles({ width: `${formatPercent(pct)}%` });
    this.countEl.setText(`${progress.completed} / ${progress.total} \u9879`);
    this.actionEl.setText(progress.completed > 0 ? progress.action : "\u51C6\u5907\u540C\u6B65\u2026");
  }
  appendRow(action, message) {
    const row = div(this.streamEl, "dcs-sync-stream-row");
    row.createSpan({ cls: "dcs-sync-stream-action", text: action });
    row.createSpan({ cls: "dcs-sync-cell-path", text: message });
    this.streamEl.scrollTop = this.streamEl.scrollHeight;
  }
};
async function runInteractiveSync(options, onSession) {
  let chosenMode = options.defaultMode ?? DEFAULT_SYNC_MODE;
  let thisTimeOnly = false;
  let cancelled = false;
  let phase = "confirm";
  const holder = { modal: null };
  const setModal = (modal) => {
    holder.modal = modal;
    return modal;
  };
  const stop = () => {
    cancelled = true;
    holder.modal?.close();
  };
  const session = {
    reveal() {
      if (phase === "done" || !holder.modal) return false;
      if (!holder.modal.isVisible) holder.modal.open();
      return true;
    },
    stop,
    isActive() {
      return phase !== "done";
    }
  };
  onSession?.(session);
  try {
    for (; ; ) {
      phase = "confirm";
      const mode = await new Promise((resolve) => {
        setModal(new SyncConfirmModal(
          options.app,
          options.remoteDirLabel,
          chosenMode,
          (selected, once) => {
            chosenMode = selected;
            thisTimeOnly = once;
            resolve(selected);
          },
          () => resolve(null),
          options.onBack
        )).open();
      });
      if (!mode || cancelled) return;
      const scanModal = setModal(new SyncScanModal(options.app, stop, options.onBack));
      let runningModal = null;
      const hooks = {
        shouldCancel: () => cancelled,
        onScan: (progress) => scanModal.update(progress),
        onApply: (progress) => runningModal?.update(progress)
      };
      phase = "scan";
      scanModal.open();
      const prepared = await options.prepare(hooks, mode);
      scanModal.close();
      if (cancelled) return;
      phase = "tasks";
      const taskResult = await new Promise((resolve) => {
        setModal(new SyncTasksModal(
          options.app,
          prepared.tasks,
          () => resolve("continue"),
          () => resolve("cancel"),
          () => resolve("back")
        )).open();
      });
      if (taskResult === "back") continue;
      if (taskResult !== "continue" || cancelled) {
        await options.onCancelled();
        return;
      }
      phase = "running";
      runningModal = setModal(new SyncRunningModal(options.app, stop, options.onBack));
      runningModal.open();
      const summary = await options.execute(prepared, hooks);
      runningModal.close();
      if (cancelled) return;
      await options.onFinish(summary, chosenMode, thisTimeOnly);
      break;
    }
  } catch (error) {
    holder.modal?.close();
    if (error instanceof SyncCancelledError || cancelled) {
      await options.onCancelled();
    } else {
      await options.onError(error);
    }
  } finally {
    phase = "done";
    holder.modal = null;
  }
}

// src/vault-io.ts
function createVaultIO(adapter, configDir, listFiles) {
  const hashOf = async (path) => {
    try {
      if (!await adapter.exists(path)) return null;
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
        await adapter.remove(tempPath).catch(() => void 0);
        return false;
      }
      if (current !== null) await adapter.remove(path);
      await ensureDirectory(adapter, path.slice(0, path.lastIndexOf("/")));
      await adapter.rename(tempPath, path);
      return true;
    },
    remove: async (path, expectedHash) => {
      const current = await hashOf(path);
      if (current !== expectedHash) return false;
      if (current !== null) await adapter.remove(path);
      return true;
    }
  };
}
async function ensureDirectory(adapter, dirPath) {
  if (!dirPath) return;
  let current = "";
  for (const part of dirPath.split("/")) {
    current = current ? `${current}/${part}` : part;
    if (await adapter.exists(current)) continue;
    try {
      await adapter.mkdir(current);
    } catch (error) {
      if (!await adapter.exists(current)) {
        throw new Error(
          `\u65E0\u6CD5\u521B\u5EFA\u76EE\u5F55 ${current}\uFF1A${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
  }
}
function toArrayBuffer(data) {
  return data.slice().buffer;
}

// src/main.ts
var SECRET_KEYS = {
  baiduSecret: "dual-cloud-sync-baidu-secret",
  baiduTokens: "dual-cloud-sync-baidu-tokens",
  quarkCookie: "dual-cloud-sync-quark-cookie"
};
function normalizeResumeState(saved) {
  if (!saved || typeof saved !== "object") return void 0;
  const raw = saved;
  const uploads = {};
  for (const [key, session] of Object.entries(raw.uploads ?? {})) {
    if (session && typeof session === "object" && (session.provider === "baidu" || session.provider === "quark") && typeof session.path === "string" && typeof session.fingerprint === "string" && typeof session.size === "number") {
      uploads[key] = session;
    }
  }
  const cp = raw.checkpoint;
  const operations = cp && typeof cp === "object" && Array.isArray(cp.operations) ? cp.operations.filter((op) => !!op && typeof op === "object" && typeof op.kind === "string" && typeof op.path === "string" && typeof op.action === "string") : [];
  const knownPaths = cp && typeof cp === "object" && Array.isArray(cp.knownPaths) ? cp.knownPaths.filter((path) => typeof path === "string") : void 0;
  const checkpoint = cp && typeof cp === "object" && typeof cp.fingerprint === "string" && Array.isArray(cp.pendingPaths) && operations.length > 0 ? {
    fingerprint: cp.fingerprint,
    pendingPaths: cp.pendingPaths,
    ...knownPaths ? { knownPaths } : {},
    operations,
    completed: Number(cp.completed) || 0,
    total: Number(cp.total) || operations.length,
    startedAt: Number(cp.startedAt) || Date.now(),
    updatedAt: Number(cp.updatedAt) || Date.now()
  } : void 0;
  const verifiedAt = typeof raw.verifiedAt === "number" && Number.isFinite(raw.verifiedAt) ? raw.verifiedAt : void 0;
  return checkpoint || verifiedAt !== void 0 || Object.keys(uploads).length > 0 ? { uploads, ...verifiedAt !== void 0 ? { verifiedAt } : {}, checkpoint } : void 0;
}
function normalizeProviderState(saved) {
  const raw = saved ?? {};
  const snapshots = {};
  for (const [key, value] of Object.entries(raw.snapshots ?? {})) {
    const entry = value;
    if (entry && typeof entry.hash === "string" && /^[a-f\d]{64}$/i.test(entry.hash)) {
      snapshots[key] = { hash: entry.hash.toLowerCase(), size: Number(entry.size) || 0 };
    }
  }
  const resume = normalizeResumeState(raw.resume);
  return {
    initialSyncConfirmed: Boolean(raw.initialSyncConfirmed),
    lastSyncedAt: typeof raw.lastSyncedAt === "number" ? raw.lastSyncedAt : null,
    snapshots,
    pendingConflictNotice: Array.isArray(raw.pendingConflictNotice) ? raw.pendingConflictNotice.filter((item) => typeof item === "string") : [],
    ...resume ? { resume } : {}
  };
}
function emptyProviderState() {
  return {
    initialSyncConfirmed: false,
    lastSyncedAt: null,
    snapshots: {},
    pendingConflictNotice: []
  };
}
var DEFAULT_SETTINGS = {
  provider: "baidu",
  deviceId: "",
  deviceName: "Obsidian",
  baidu: { appKey: "", secretKey: "", remoteBasePath: "/apps/obsidian-dual-sync" },
  quark: { remoteDirName: "Obsidian Dual Sync" },
  syncOnStartup: false,
  autoSyncIntervalMinutes: 0,
  syncOnModifyDebounceSeconds: 0,
  maxFileBytes: 50 * 1024 * 1024,
  confirmBeforeFirstSync: true,
  syncMode: DEFAULT_SYNC_MODE,
  excludePatterns: [],
  states: { baidu: emptyProviderState(), quark: emptyProviderState() },
  logs: []
};
var CredentialsStore = class {
  constructor(plugin) {
    this.plugin = plugin;
  }
  safeGet(key) {
    try {
      return this.plugin.app.secretStorage?.getSecret(key) ?? void 0;
    } catch {
      return void 0;
    }
  }
  safeSet(key, value) {
    if (!this.plugin.app.secretStorage) {
      throw new Error("\u5F53\u524D Obsidian \u7248\u672C\u4E0D\u652F\u6301 SecretStorage\uFF0C\u8BF7\u5347\u7EA7\u5230 1.11.4 \u6216\u66F4\u9AD8\u7248\u672C");
    }
    this.plugin.app.secretStorage.setSecret(key, value);
  }
  safeDelete(key) {
    try {
      this.plugin.app.secretStorage?.setSecret(key, "");
    } catch {
    }
  }
  getBaiduSecret() {
    return this.safeGet(SECRET_KEYS.baiduSecret) ?? "";
  }
  async setBaiduSecret(value) {
    this.safeSet(SECRET_KEYS.baiduSecret, value);
  }
  getBaiduTokens() {
    const raw = this.safeGet(SECRET_KEYS.baiduTokens);
    if (!raw) return void 0;
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed.accessToken === "string" && typeof parsed.refreshToken === "string" && typeof parsed.expiresAt === "number") {
        return parsed;
      }
    } catch {
    }
    return void 0;
  }
  async setBaiduTokens(tokens) {
    this.safeSet(SECRET_KEYS.baiduTokens, JSON.stringify(tokens));
  }
  getQuarkCookie() {
    return this.safeGet(SECRET_KEYS.quarkCookie) ?? "";
  }
  async setQuarkCookie(cookie) {
    this.safeSet(SECRET_KEYS.quarkCookie, cookie);
  }
  clearQuarkCookie() {
    this.safeDelete(SECRET_KEYS.quarkCookie);
  }
};
var DualCloudSyncPlugin = class extends import_obsidian7.Plugin {
  constructor() {
    super(...arguments);
    this.http = new ObsidianHttpRequester();
    this.intervalTimer = null;
    this.debounceTimer = null;
    this.syncChain = Promise.resolve();
    this.applyingRemote = false;
    this.qrSession = null;
    this.qrLogin = null;
    this.activeSyncSession = null;
    this.ribbonIcon = null;
    this.syncStatusBar = null;
    this.remoteListCache = null;
    this.loadingRemoteList = false;
  }
  async onload() {
    await this.loadSettings();
    this.credentials = new CredentialsStore(this);
    this.migrateLegacySecrets();
    if (!this.settings.deviceId) {
      this.settings.deviceId = crypto.randomUUID();
      await this.saveSettings();
    }
    const triggerManualSync = () => {
      void this.syncNow(true);
    };
    const openCloudRibbon = () => this.openCloudRibbon();
    this.ribbonIcon = this.addRibbonIcon("cloud", "Dual Cloud Sync\uFF1A\u9009\u62E9\u540C\u6B65\u6216\u67E5\u770B\u8FDC\u7AEF\u6E05\u5355", openCloudRibbon);
    this.syncStatusBar = this.addStatusBarItem();
    this.syncStatusBar.addClass("dcs-status-sync");
    this.syncStatusBar.setText("\u2601 \u53CC\u4E91\u540C\u6B65");
    this.syncStatusBar.setAttribute("title", "\u70B9\u51FB\u67E5\u770B\u540C\u6B65\u8FDB\u5EA6");
    this.syncStatusBar.addEventListener("click", openCloudRibbon);
    this.addCommand({
      id: "cloud-actions",
      name: "\u9009\u62E9\u540C\u6B65\u6216\u67E5\u770B\u8FDC\u7AEF\u6E05\u5355",
      callback: openCloudRibbon
    });
    this.addCommand({
      id: "sync-now",
      name: "\u7ACB\u5373\u6267\u884C\u540C\u6B65",
      callback: triggerManualSync
    });
    this.addCommand({
      id: "view-logs",
      name: "\u67E5\u770B\u540C\u6B65\u65E5\u5FD7",
      callback: () => this.showLogModal()
    });
    this.addCommand({
      id: "view-remote-list",
      name: "\u67E5\u770B\u4E91\u7AEF\u6587\u4EF6\u6E05\u5355\uFF08\u6309\u9700\u4E0B\u8F7D\uFF09",
      callback: () => {
        void this.showRemoteListModal();
      }
    });
    this.addCommand({
      id: "test-connection",
      name: "\u6D4B\u8BD5\u4E91\u76D8\u8FDE\u63A5",
      callback: () => {
        void this.testConnection().then((info) => new import_obsidian7.Notice(`\u8FDE\u63A5\u6210\u529F\uFF1A${info.displayName ?? info.accountId ?? "\u4E91\u76D8\u8D26\u53F7"}`)).catch((error) => new import_obsidian7.Notice(`\u8FDE\u63A5\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`));
      }
    });
    this.registerVaultEvents();
    this.addSettingTab(new DualCloudSyncSettingTab(this.app, this));
    this.rescheduleAutoSync();
    if (this.settings.syncOnStartup) {
      window.setTimeout(() => {
        void this.syncNow(false);
      }, 3e3);
    }
  }
  onunload() {
    this.clearTimers();
    this.syncStatusBar?.remove();
    this.syncStatusBar = null;
  }
  clearTimers() {
    if (this.intervalTimer !== null) window.clearInterval(this.intervalTimer);
    if (this.debounceTimer !== null) window.clearTimeout(this.debounceTimer);
    this.intervalTimer = null;
    this.debounceTimer = null;
  }
  async loadSettings() {
    const saved = await this.loadData();
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...saved ?? {},
      baidu: { ...DEFAULT_SETTINGS.baidu, ...saved?.baidu ?? {} },
      quark: { ...DEFAULT_SETTINGS.quark, ...saved?.quark ?? {} },
      states: {
        baidu: normalizeProviderState(saved?.states?.baidu),
        quark: normalizeProviderState(saved?.states?.quark)
      },
      logs: Array.isArray(saved?.logs) ? saved.logs.slice(-100) : [],
      syncMode: isSyncMode(saved?.syncMode) ? saved.syncMode : DEFAULT_SYNC_MODE
    };
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
  /**
   * Per-file baseline checkpoints are persisted with a 1s throttle so a large
   * pass does not rewrite data.json for every single file. `flush()` guarantees
   * the last completed file is saved when sync ends, fails, or is cancelled.
   */
  createCheckpointWriter() {
    let lastWrite = 0;
    let pending = false;
    let writing = Promise.resolve();
    const flush = async () => {
      if (!pending) return writing;
      pending = false;
      lastWrite = Date.now();
      writing = writing.catch(() => void 0).then(() => this.saveSettings());
      return writing;
    };
    return {
      onCheckpoint: async () => {
        pending = true;
        if (Date.now() - lastWrite >= 1e3) await flush();
      },
      flush
    };
  }
  createUploadSessionHooks(providerId, checkpoint) {
    const state = this.settings.states[providerId];
    return {
      getUploadSession: (path) => state.resume?.uploads[path],
      onUploadSessionChange: async (path, session) => {
        if (!state.resume) state.resume = { uploads: {} };
        if (session) state.resume.uploads[path] = session;
        else delete state.resume.uploads[path];
        await checkpoint.onCheckpoint();
      }
    };
  }
  /** Move any plaintext credentials from older versions into SecretStorage. */
  migrateLegacySecrets() {
    const legacy = this.settings;
    try {
      if (legacy.secretKey && !this.credentials.getBaiduSecret()) {
        this.credentials.setBaiduSecret(legacy.secretKey);
      }
      if (legacy.accessToken && legacy.refreshToken && !this.credentials.getBaiduTokens()) {
        this.credentials.setBaiduTokens({
          accessToken: legacy.accessToken,
          refreshToken: legacy.refreshToken,
          expiresAt: legacy.tokenExpiresAt ?? Date.now()
        });
      }
      if (legacy.cookie && !this.credentials.getQuarkCookie()) {
        const normalized = normalizeQuarkCookie(legacy.cookie);
        if (normalized) this.credentials.setQuarkCookie(normalized);
      }
    } catch {
    }
    delete legacy.secretKey;
    delete legacy.accessToken;
    delete legacy.refreshToken;
    delete legacy.tokenExpiresAt;
    delete legacy.cookie;
  }
  registerVaultEvents() {
    const onLocalChange = () => {
      if (this.applyingRemote || this.settings.syncOnModifyDebounceSeconds <= 0) return;
      if (this.debounceTimer !== null) window.clearTimeout(this.debounceTimer);
      this.debounceTimer = window.setTimeout(() => {
        this.debounceTimer = null;
        void this.syncNow(false);
      }, this.settings.syncOnModifyDebounceSeconds * 1e3);
    };
    this.registerEvent(this.app.vault.on("modify", onLocalChange));
    this.registerEvent(this.app.vault.on("create", onLocalChange));
    this.registerEvent(this.app.vault.on("delete", onLocalChange));
    this.registerEvent(this.app.vault.on("rename", onLocalChange));
  }
  rescheduleAutoSync() {
    if (this.intervalTimer !== null) window.clearInterval(this.intervalTimer);
    this.intervalTimer = null;
    const minutes = this.settings.autoSyncIntervalMinutes;
    if (minutes > 0) {
      this.intervalTimer = window.setInterval(() => {
        void this.syncNow(false);
      }, minutes * 60 * 1e3);
    }
  }
  createProvider(providerId = this.settings.provider, onListProgress, sessionHooks) {
    if (providerId === "baidu") {
      const tokens = this.credentials.getBaiduTokens();
      if (!tokens) throw new Error("\u8BF7\u5148\u5B8C\u6210\u767E\u5EA6\u7F51\u76D8\u6388\u6743");
      return new BaiduCloudProvider(this.http, {
        appKey: this.settings.baidu.appKey,
        secretKey: this.credentials.getBaiduSecret(),
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        tokenExpiresAt: tokens.expiresAt,
        remoteBasePath: this.settings.baidu.remoteBasePath,
        onTokenRefreshed: async (refreshed) => {
          await this.credentials.setBaiduTokens(refreshed);
        },
        onListProgress,
        ...sessionHooks,
        credentialFingerprint: md5Hex(new TextEncoder().encode(
          `baidu:${this.settings.baidu.appKey}:${this.settings.baidu.remoteBasePath}`
        )).slice(0, 16)
      });
    }
    const cookie = this.credentials.getQuarkCookie();
    if (!cookie) throw new Error("\u8BF7\u5148\u626B\u7801\u767B\u5F55\u6216\u7C98\u8D34\u5938\u514B\u7F51\u76D8 Cookie");
    return new QuarkCloudProvider(this.http, {
      cookie,
      remoteDirName: this.settings.quark.remoteDirName,
      onCookieRefreshed: async (refreshed) => {
        await this.credentials.setQuarkCookie(refreshed);
      },
      onListProgress,
      ...sessionHooks,
      credentialFingerprint: md5Hex(new TextEncoder().encode(`quark:${cookie}`)).slice(0, 16)
    });
  }
  async testConnection() {
    return this.createProvider().checkConnection();
  }
  /** Remove legacy objects/ and events/ folders left by the content-addressed layout. */
  async cleanupLegacyCloudLayout() {
    const provider = this.createProvider(this.settings.provider);
    await provider.ensureRoot();
    await provider.delete("objects");
    await provider.delete("events");
    this.appendLog(this.settings.provider, "info", "\u5DF2\u6E05\u7406\u4E91\u7AEF\u65E7\u7248 objects/ \u4E0E events/ \u76EE\u5F55");
    await this.saveSettings();
  }
  async connectBaidu(code) {
    if (!this.settings.baidu.appKey.trim() || !this.credentials.getBaiduSecret()) {
      throw new Error("\u8BF7\u5148\u586B\u5199 AppKey \u4E0E AppSecret");
    }
    const tokens = await exchangeBaiduCode(code, this.settings.baidu.appKey, this.credentials.getBaiduSecret(), this.http);
    await this.credentials.setBaiduTokens({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt
    });
    await this.createProvider("baidu").checkConnection();
  }
  async startQuarkQrLogin(onSuccess) {
    this.qrLogin = new QuarkQrLogin(this.http);
    this.qrSession = await this.qrLogin.createSession();
    new QuarkQrLoginModal(this.app, this, this.qrSession, onSuccess).open();
    return this.qrSession;
  }
  async pollQuarkQrStatus(session) {
    if (!this.qrLogin) throw new Error("\u8BF7\u5148\u751F\u6210\u5938\u514B\u767B\u5F55\u4E8C\u7EF4\u7801");
    return this.qrLogin.poll(session);
  }
  async approveQuarkQrTicket(serviceTicket) {
    if (!this.qrLogin) throw new Error("\u8BF7\u5148\u751F\u6210\u5938\u514B\u767B\u5F55\u4E8C\u7EF4\u7801");
    const cookie = await this.qrLogin.exchangeTicket(serviceTicket);
    await this.credentials.setQuarkCookie(cookie);
    new import_obsidian7.Notice("\u5938\u514B\u626B\u7801\u767B\u5F55\u6210\u529F");
  }
  async pollQuarkQrOnce(session) {
    const result = await this.pollQuarkQrStatus(session);
    if (result.state === "approved") {
      await this.approveQuarkQrTicket(result.serviceTicket);
    } else if (result.state === "expired") {
      new import_obsidian7.Notice("\u5938\u514B\u4E8C\u7EF4\u7801\u5DF2\u8FC7\u671F\uFF0C\u8BF7\u91CD\u65B0\u751F\u6210");
    } else if (result.state === "cancelled") {
      new import_obsidian7.Notice("\u5938\u514B\u626B\u7801\u5DF2\u53D6\u6D88");
    }
  }
  async confirmQuarkQrLogin() {
    if (!this.qrLogin || !this.qrSession) throw new Error("\u8BF7\u5148\u751F\u6210\u5938\u514B\u767B\u5F55\u4E8C\u7EF4\u7801");
    const result = await this.qrLogin.poll(this.qrSession);
    if (result.state !== "approved") {
      new import_obsidian7.Notice(result.state === "pending" ? "\u5C1A\u672A\u5728\u5938\u514B App \u4E2D\u786E\u8BA4\u626B\u7801" : "\u4E8C\u7EF4\u7801\u5DF2\u5931\u6548\uFF0C\u8BF7\u91CD\u65B0\u751F\u6210");
      return void 0;
    }
    const sessionCookie = await this.qrLogin.exchangeTicket(result.serviceTicket);
    await this.credentials.setQuarkCookie(sessionCookie);
    return sessionCookie;
  }
  async connectQuarkCookie(raw) {
    const normalized = normalizeQuarkCookie(raw);
    if (!normalized) throw new Error("Cookie \u4E2D\u672A\u627E\u5230\u6709\u6548\u7684\u5938\u514B\u4F1A\u8BDD\u5B57\u6BB5\uFF08__pus / __puus\uFF09");
    const provider = new QuarkCloudProvider(this.http, {
      cookie: normalized,
      remoteDirName: this.settings.quark.remoteDirName
    });
    await provider.checkConnection();
    await this.credentials.setQuarkCookie(normalized);
  }
  /** Build a portable config snapshot. Device ID and DAG sync state stay local. */
  async buildShareableConfig() {
    const tokens = this.credentials.getBaiduTokens();
    return {
      version: 1,
      provider: this.settings.provider,
      baidu: {
        appKey: this.settings.baidu.appKey,
        secretKey: this.credentials.getBaiduSecret(),
        remoteBasePath: this.settings.baidu.remoteBasePath,
        accessToken: tokens?.accessToken ?? "",
        refreshToken: tokens?.refreshToken ?? "",
        tokenExpiresAt: tokens?.expiresAt ?? 0
      },
      quark: {
        cookie: this.credentials.getQuarkCookie(),
        remoteDirName: this.settings.quark.remoteDirName
      },
      sync: {
        syncOnStartup: this.settings.syncOnStartup,
        autoSyncIntervalMinutes: this.settings.autoSyncIntervalMinutes,
        syncOnModifyDebounceSeconds: this.settings.syncOnModifyDebounceSeconds,
        maxFileBytes: this.settings.maxFileBytes,
        confirmBeforeFirstSync: this.settings.confirmBeforeFirstSync,
        excludePatterns: [...this.settings.excludePatterns]
      },
      exportedAt: Date.now()
    };
  }
  async exportConfigPairingCode(password) {
    return exportPairingCode(await this.buildShareableConfig(), password);
  }
  /** Apply shared credentials and sync preferences without touching local state or device identity. */
  async importConfigPairingCode(code, password) {
    const config = await importPairingCode(code, password);
    this.settings.provider = config.provider;
    this.settings.baidu.appKey = config.baidu.appKey;
    this.settings.baidu.remoteBasePath = config.baidu.remoteBasePath;
    this.settings.quark.remoteDirName = config.quark.remoteDirName;
    this.settings.syncOnStartup = config.sync.syncOnStartup;
    this.settings.autoSyncIntervalMinutes = config.sync.autoSyncIntervalMinutes;
    this.settings.syncOnModifyDebounceSeconds = config.sync.syncOnModifyDebounceSeconds;
    this.settings.maxFileBytes = config.sync.maxFileBytes;
    this.settings.confirmBeforeFirstSync = config.sync.confirmBeforeFirstSync;
    this.settings.excludePatterns = [...config.sync.excludePatterns];
    if (config.baidu.secretKey) await this.credentials.setBaiduSecret(config.baidu.secretKey);
    if (config.baidu.accessToken && config.baidu.refreshToken) {
      await this.credentials.setBaiduTokens({
        accessToken: config.baidu.accessToken,
        refreshToken: config.baidu.refreshToken,
        expiresAt: config.baidu.tokenExpiresAt
      });
    }
    if (config.quark.cookie) await this.credentials.setQuarkCookie(config.quark.cookie);
    await this.saveSettings();
    this.rescheduleAutoSync();
    return config;
  }
  async syncNow(manual) {
    if (manual && this.activeSyncSession?.isActive()) {
      this.activeSyncSession.reveal();
      return;
    }
    const providerId = this.settings.provider;
    const state = this.settings.states[providerId];
    if (!manual && this.settings.confirmBeforeFirstSync && !state.initialSyncConfirmed) {
      this.appendLog(providerId, "info", "\u9996\u6B21\u540C\u6B65\u9700\u624B\u52A8\u6267\u884C\uFF1B\u81EA\u52A8\u540C\u6B65\u5DF2\u8DF3\u8FC7\uFF0C\u8BF7\u5148\u5728\u6D4B\u8BD5\u5E93\u624B\u52A8\u786E\u8BA4\u9996\u6B21\u540C\u6B65");
      await this.saveSettings();
      return;
    }
    if (manual) {
      await this.runManualSync(providerId);
      return;
    }
    const task = this.syncChain.then(() => this.performSilentSync(providerId));
    this.syncChain = task.then(() => void 0, () => void 0);
    await task;
  }
  engineBase(providerId, mode, provider) {
    return {
      provider: provider ?? this.createProvider(providerId),
      state: this.settings.states[providerId],
      io: this.createVaultIO(),
      deviceId: this.settings.deviceId,
      excludePatterns: this.settings.excludePatterns,
      maxFileBytes: this.settings.maxFileBytes,
      mode,
      now: Date.now()
    };
  }
  reportSyncResult(providerId, summary, mode, manual) {
    this.invalidateRemoteListCache();
    const message = `\u540C\u6B65\u5B8C\u6210\uFF08${getSyncModeDefinition(mode).label}\uFF09\uFF1A\u4E0A\u4F20 ${summary.uploaded}\uFF0C\u4E0B\u8F7D ${summary.downloaded}\uFF0C\u5220\u9664 ${summary.deleted}\uFF0C\u51B2\u7A81\u526F\u672C ${summary.conflicts.length}\uFF0C\u8DF3\u8FC7 ${summary.skipped.length}\uFF0C\u9519\u8BEF ${summary.errors.length}\uFF08${summary.durationMs} ms\uFF09`;
    this.appendLog(providerId, summary.errors.length > 0 ? "error" : "info", message);
    for (const error of summary.errors) this.appendLog(providerId, "error", error);
    if (manual) new import_obsidian7.Notice(summary.errors.length > 0 ? `\u540C\u6B65\u5B58\u5728\u9519\u8BEF\uFF1A${summary.errors[0]}` : message);
  }
  /** Manual sync uses the four-step confirmation flow; automatic sync stays silent. */
  async runManualSync(providerId) {
    const remoteDirLabel = providerId === "baidu" ? `${this.settings.baidu.remoteBasePath || "/"}` : `${this.settings.quark.remoteDirName || "Obsidian Dual Sync"}/`;
    if (!this.syncStatusBar) return;
    const progressNotice = new SyncProgressNotice(this.syncStatusBar);
    progressNotice.show("\u7B49\u5F85\u786E\u8BA4\u540C\u6B65\u2026");
    const checkpoint = this.createCheckpointWriter();
    const sessionHooks = this.createUploadSessionHooks(providerId, checkpoint);
    try {
      await runInteractiveSync({
        app: this.app,
        remoteDirLabel,
        defaultMode: this.settings.syncMode,
        onBack: () => this.openCloudActionModal(),
        prepare: (hooks, mode) => {
          const tracked = {
            shouldCancel: hooks.shouldCancel,
            onPlan: hooks.onPlan,
            onScan: (progress) => {
              hooks.onScan?.(progress);
              progressNotice.updateScan(progress);
            },
            onApply: (progress) => {
              hooks.onApply?.(progress);
              progressNotice.updateApply(progress);
            },
            onCheckpoint: checkpoint.onCheckpoint
          };
          const task = this.syncChain.then(async () => {
            const provider = this.createProvider(providerId, void 0, sessionHooks);
            await provider.ensureRoot();
            const base = this.engineBase(providerId, mode, provider);
            const resumed = await prepareResume({
              ...base,
              onScan: tracked.onScan,
              onPlan: tracked.onPlan,
              onCheckpoint: tracked.onCheckpoint
            });
            if (resumed) {
              this.appendLog(providerId, "info", `\u5DF2\u4ECE\u4E0A\u6B21\u4E2D\u65AD\u5904\u7EE7\u7EED\u540C\u6B65\uFF08\u5269\u4F59 ${resumed.tasks.length} \u9879\uFF09`);
              return resumed;
            }
            return prepareSync({ ...base, ...tracked });
          });
          this.syncChain = task.then(() => void 0, () => void 0);
          return task;
        },
        execute: async (prepared, hooks) => {
          const tracked = {
            shouldCancel: hooks.shouldCancel,
            onScan: (progress) => {
              hooks.onScan?.(progress);
              progressNotice.updateScan(progress);
            },
            onApply: (progress) => {
              hooks.onApply?.(progress);
              progressNotice.updateApply(progress);
            },
            onCheckpoint: checkpoint.onCheckpoint
          };
          this.applyingRemote = true;
          try {
            return await executeSync(prepared, tracked);
          } finally {
            this.applyingRemote = false;
            await checkpoint.flush();
          }
        },
        onFinish: async (summary, mode, thisTimeOnly) => {
          if (!thisTimeOnly && this.settings.syncMode !== mode) {
            this.settings.syncMode = mode;
          }
          this.reportSyncResult(providerId, summary, mode, true);
          if (mode === "upload-list-only") {
            this.appendLog(providerId, "info", "\u5DF2\u751F\u6210\u4E91\u7AEF\u6587\u4EF6\u6E05\u5355\uFF0C\u53EF\u5728\u300C\u67E5\u770B\u4E91\u7AEF\u6587\u4EF6\u6E05\u5355\uFF08\u6309\u9700\u4E0B\u8F7D\uFF09\u300D\u4E2D\u70B9\u9009\u4E0B\u8F7D\u6B63\u6587");
          }
          await this.saveSettings();
          if (mode === "upload-list-only") void this.showRemoteListModal();
        },
        onError: async (error) => {
          const text = error instanceof Error ? error.message : String(error);
          this.appendLog(providerId, "error", `\u540C\u6B65\u5931\u8D25\uFF1A${text}`);
          new import_obsidian7.Notice(`\u540C\u6B65\u5931\u8D25\uFF1A${text}\uFF1B\u5DF2\u5B8C\u6210\u6587\u4EF6\u7684\u8FDB\u5EA6\u5DF2\u4FDD\u5B58\uFF0C\u4E0B\u6B21\u540C\u6B65\u5C06\u4ECE\u6B64\u7EE7\u7EED`);
          await checkpoint.flush();
          await this.saveSettings();
        },
        onCancelled: async () => {
          this.appendLog(providerId, "warn", "\u540C\u6B65\u5DF2\u7531\u7528\u6237\u505C\u6B62\uFF0C\u5DF2\u5B8C\u6210\u6587\u4EF6\u7684\u8FDB\u5EA6\u5DF2\u4FDD\u5B58\uFF0C\u4E0B\u6B21\u540C\u6B65\u5C06\u4ECE\u6B64\u7EE7\u7EED");
          new import_obsidian7.Notice("\u5DF2\u505C\u6B62\u540C\u6B65\uFF0C\u5DF2\u5B8C\u6210\u6587\u4EF6\u7684\u8FDB\u5EA6\u5DF2\u4FDD\u5B58\uFF0C\u4E0B\u6B21\u540C\u6B65\u5C06\u4ECE\u6B64\u7EE7\u7EED");
          await checkpoint.flush();
          await this.saveSettings();
        }
      }, (session) => {
        this.activeSyncSession = session;
        this.updateRibbonTooltip(true);
      });
    } finally {
      await checkpoint.flush();
      progressNotice.hide();
      this.activeSyncSession = null;
      this.updateRibbonTooltip(false);
    }
  }
  async performSilentSync(providerId) {
    try {
      const checkpoint = this.createCheckpointWriter();
      const provider = this.createProvider(providerId, void 0, this.createUploadSessionHooks(providerId, checkpoint));
      await provider.ensureRoot();
      this.applyingRemote = true;
      let summary;
      try {
        const base = {
          ...this.engineBase(providerId, this.settings.syncMode, provider),
          onCheckpoint: checkpoint.onCheckpoint
        };
        const resumed = await prepareResume(base);
        if (resumed) {
          this.appendLog(providerId, "info", `\u5DF2\u4ECE\u4E0A\u6B21\u4E2D\u65AD\u5904\u7EE7\u7EED\u81EA\u52A8\u540C\u6B65\uFF08\u5269\u4F59 ${resumed.tasks.length} \u9879\uFF09`);
          summary = await executeSync(resumed, { onCheckpoint: checkpoint.onCheckpoint });
        } else {
          summary = await runSync(base);
        }
      } finally {
        this.applyingRemote = false;
        await checkpoint.flush();
      }
      this.reportSyncResult(providerId, summary, this.settings.syncMode, false);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      this.appendLog(providerId, "error", `\u540C\u6B65\u5931\u8D25\uFF1A${text}`);
    }
    await this.saveSettings();
  }
  appendLog(provider, level, message) {
    this.settings.logs.push({ at: Date.now(), provider, level, message });
    if (this.settings.logs.length > 100) this.settings.logs = this.settings.logs.slice(-100);
  }
  showLogModal() {
    new SyncLogModal(this.app, [...this.settings.logs].reverse()).open();
  }
  /**
   * Ribbon click entry: during an active sync, reopen the ongoing progress modal;
   * once sync finishes, show the chooser (sync vs. remote file list).
   */
  openCloudRibbon() {
    const session = this.activeSyncSession;
    if (resolveRibbonAction(session?.isActive() ?? false) === "reveal-sync" && session?.reveal()) {
      return;
    }
    this.openCloudActionModal();
  }
  updateRibbonTooltip(syncActive) {
    this.ribbonIcon?.setAttribute(
      "aria-label",
      syncActive ? "Dual Cloud Sync\uFF1A\u67E5\u770B\u6B63\u5728\u540C\u6B65\u7684\u8FDB\u5EA6" : "Dual Cloud Sync\uFF1A\u9009\u62E9\u540C\u6B65\u6216\u67E5\u770B\u8FDC\u7AEF\u6E05\u5355"
    );
  }
  /** Ribbon click entry: pick sync or remote file list instead of starting sync directly. */
  openCloudActionModal() {
    new CloudActionModal({
      app: this.app,
      provider: this.settings.provider,
      modeLabel: getSyncModeDefinition(this.settings.syncMode).label,
      syncActive: this.activeSyncSession?.isActive() ?? false,
      lastSyncedLabel: () => {
        const state = this.settings.states[this.settings.provider];
        return state.lastSyncedAt ? new Date(state.lastSyncedAt).toLocaleString() : "\u5C1A\u672A\u540C\u6B65";
      },
      onSelectProvider: async (provider) => {
        if (provider === this.settings.provider) return;
        const previous = this.settings.provider;
        this.settings.provider = provider;
        try {
          await this.saveSettings();
          new import_obsidian7.Notice(`\u5DF2\u5207\u6362\u540C\u6B65\u540E\u7AEF\uFF1A${provider === "baidu" ? "\u767E\u5EA6\u7F51\u76D8" : "\u5938\u514B\u7F51\u76D8"}\uFF1B\u4E24\u5957\u4E91\u7AEF\u72B6\u6001\u4E0E\u540C\u6B65\u57FA\u7EBF\u5F7C\u6B64\u9694\u79BB`);
        } catch (error) {
          this.settings.provider = previous;
          const text = error instanceof Error ? error.message : String(error);
          new import_obsidian7.Notice(`\u5207\u6362\u540C\u6B65\u540E\u7AEF\u5931\u8D25\uFF1A${text}`);
          this.openCloudActionModal();
        }
      },
      onOpenSettings: () => this.openPluginSettings(),
      onSelect: (action) => {
        if (action === "sync") void this.syncNow(true);
        else void this.showRemoteListModal();
      }
    }).open();
  }
  /** Open this plugin's own settings tab directly from the cloud action chooser. */
  openPluginSettings() {
    const setting = this.app.setting;
    if (!setting) {
      new import_obsidian7.Notice("\u65E0\u6CD5\u76F4\u63A5\u6253\u5F00\u63D2\u4EF6\u8BBE\u7F6E\uFF0C\u8BF7\u5728\u300C\u8BBE\u7F6E \u2192 \u7B2C\u4E09\u65B9\u63D2\u4EF6\u300D\u4E2D\u624B\u52A8\u6253\u5F00 Dual Cloud Sync");
      return;
    }
    setting.open();
    setting.openTabById(this.manifest.id);
  }
  /** Invalidate the cached browse-only listing when sync or download changes remote/local state. */
  invalidateRemoteListCache() {
    this.remoteListCache = null;
  }
  remoteListCacheKey(providerId) {
    const root = providerId === "baidu" ? this.settings.baidu.remoteBasePath : this.settings.quark.remoteDirName;
    const credential = providerId === "baidu" ? this.credentials.getBaiduTokens()?.accessToken ?? "" : this.credentials.getQuarkCookie();
    return makeRemoteListCacheKey(providerId, root, credential);
  }
  /**
   * Build a lightweight local index for the cloud listing. Only candidate files whose contents
   * could differ from the cloud copy are read and hashed, bounded by a fixed byte budget.
   */
  async collectLocalFileIndex(remote, baseline, lastSyncedAt) {
    const io = this.createVaultIO();
    const entries = await io.listFiles();
    const stats = [];
    for (const file of entries) {
      if (!isSyncablePath(file.path, file.size, io.configDir, this.settings.excludePatterns, this.settings.maxFileBytes)) continue;
      stats.push({ path: file.path, size: file.size, mtime: file.mtime });
    }
    return buildLocalFileIndex(stats, remote, baseline, lastSyncedAt, {
      maxHashBytes: LOCAL_INDEX_HASH_BUDGET_BYTES,
      read: (path) => io.read(path)
    });
  }
  /** Show cloud file names only; download individual file contents on demand. */
  async showRemoteListModal() {
    const providerId = this.settings.provider;
    const state = this.settings.states[providerId];
    const cacheKey = this.remoteListCacheKey(providerId);
    const cached = freshRemoteListCache(this.remoteListCache, cacheKey);
    let progressSink;
    let provider;
    try {
      provider = this.createProvider(providerId, (files, directories) => {
        progressSink?.(files, directories);
      });
    } catch (error) {
      new import_obsidian7.Notice(`\u8BFB\u53D6\u4E91\u7AEF\u6E05\u5355\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    let modal;
    const load = async () => {
      const view = modal;
      if (!view || this.loadingRemoteList) return;
      this.loadingRemoteList = true;
      progressSink = (files, directories) => {
        view.setLoadingText(`\u6B63\u5728\u8BFB\u53D6\u4E91\u7AEF\u6587\u4EF6\u6E05\u5355\u2026 \u5DF2\u626B\u63CF ${files} \u4E2A\u6587\u4EF6 / ${directories} \u4E2A\u76EE\u5F55`);
      };
      view.setLoading(true, "\u6B63\u5728\u8BFB\u53D6\u4E91\u7AEF\u6587\u4EF6\u6E05\u5355\u2026");
      try {
        await provider.ensureRoot();
        view.setLoadingText("\u6B63\u5728\u8BFB\u53D6\u4E91\u7AEF\u6587\u4EF6\u6E05\u5355\u2026 \u6B63\u5728\u626B\u63CF\u4E91\u7AEF\u76EE\u5F55");
        const remote = await provider.listAll({ tolerant: true });
        view.setLoadingText(`\u6B63\u5728\u6BD4\u5BF9\u672C\u5730\u6587\u4EF6\u2026 \u4E91\u7AEF ${remote.length} \u4E2A\u6587\u4EF6`);
        const local = await this.collectLocalFileIndex(remote, state.snapshots, state.lastSyncedAt);
        const entries = buildRemoteList(
          remote,
          local,
          state.snapshots,
          this.app.vault.configDir,
          this.settings.excludePatterns
        );
        const at = Date.now();
        this.remoteListCache = { key: cacheKey, at, value: entries };
        view.setEntries(entries, `\u6E05\u5355\u7F13\u5B58 ${new Date(at).toLocaleTimeString()}\uFF0C\u70B9\u300C\u21BB \u5237\u65B0\u6E05\u5355\u300D\u83B7\u53D6\u6700\u65B0`);
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        view.setLoadError(text);
        new import_obsidian7.Notice(`\u8BFB\u53D6\u4E91\u7AEF\u6E05\u5355\u5931\u8D25\uFF1A${text}`);
      } finally {
        this.loadingRemoteList = false;
        progressSink = void 0;
      }
    };
    modal = new RemoteListModal({
      app: this.app,
      entries: cached?.value ?? [],
      loading: !cached,
      cacheLabel: cached ? `\u6E05\u5355\u7F13\u5B58 ${new Date(cached.at).toLocaleTimeString()}\uFF0C\u70B9\u300C\u21BB \u5237\u65B0\u6E05\u5355\u300D\u83B7\u53D6\u6700\u65B0` : void 0,
      onRefresh: () => {
        void load();
      },
      onDownload: async (path) => {
        this.applyingRemote = true;
        try {
          const io = this.createVaultIO();
          let currentHash = null;
          try {
            currentHash = await sha256Hex(await io.read(path));
          } catch {
            currentHash = null;
          }
          const result = await downloadSingleRemoteFile({
            provider,
            io,
            state,
            path,
            configDir: this.app.vault.configDir,
            excludePatterns: this.settings.excludePatterns,
            localHash: currentHash
          });
          this.invalidateRemoteListCache();
          return result;
        } finally {
          this.applyingRemote = false;
        }
      },
      onDownloadBatch: async (items, hooks) => {
        this.applyingRemote = true;
        try {
          const io = this.createVaultIO();
          const preciseItems = [];
          for (const item of items) {
            if (item.inSync) {
              preciseItems.push(item);
              continue;
            }
            let currentHash = null;
            try {
              currentHash = await sha256Hex(await io.read(item.path));
            } catch {
              currentHash = null;
            }
            preciseItems.push({ ...item, localHash: currentHash });
          }
          const summary = await downloadSelectedRemoteFiles({
            provider,
            io,
            state,
            items: preciseItems,
            configDir: this.app.vault.configDir,
            excludePatterns: this.settings.excludePatterns,
            shouldCancel: hooks.shouldCancel,
            onProgress: hooks.onProgress
          });
          this.invalidateRemoteListCache();
          return summary;
        } finally {
          this.applyingRemote = false;
        }
      },
      onChanged: async () => {
        await this.saveSettings();
      },
      onBackToAction: () => this.openCloudActionModal()
    });
    modal.open();
    if (!cached) await load();
  }
  createVaultIO() {
    return createVaultIO(
      this.app.vault.adapter,
      this.app.vault.configDir,
      async () => this.app.vault.getFiles().map((file) => ({
        path: file.path,
        size: file.stat.size,
        mtime: file.stat.mtime
      }))
    );
  }
};
var QuarkQrLoginModal = class extends import_obsidian7.Modal {
  constructor(app, plugin, session, onSuccess) {
    super(app);
    this.plugin = plugin;
    this.session = session;
    this.onSuccess = onSuccess;
    this.timer = null;
    this.closed = false;
    this.busy = false;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.createEl("h3", { text: "\u5938\u514B\u7F51\u76D8\u626B\u7801\u767B\u5F55" });
    contentEl.createEl("p", {
      cls: "dual-cloud-sync-hint",
      text: "\u8BF7\u7528\u5938\u514B App \u626B\u63CF\u4E0B\u65B9\u4E8C\u7EF4\u7801\u5E76\u5728\u624B\u673A\u7AEF\u786E\u8BA4\uFF1B\u786E\u8BA4\u540E\u4F1A\u81EA\u52A8\u5B8C\u6210\u767B\u5F55\uFF0C\u65E0\u9700\u56DE\u5230\u8BBE\u7F6E\u9875\u3002\u624B\u673A\u7AEF\u53EF\u957F\u6309\u4E8C\u7EF4\u7801\u4FDD\u5B58\u540E\u7528\u5938\u514B App \u4ECE\u76F8\u518C\u8BC6\u522B\uFF0C\u6216\u70B9\u300C\u5728\u6D4F\u89C8\u5668\u6253\u5F00\u300D\u767B\u5F55\u3002"
    });
    const wrap = contentEl.createDiv("dcs-qr-wrap");
    this.imageEl = wrap.createEl("img", { cls: "dcs-qr-image" });
    this.imageEl.alt = "\u5938\u514B\u767B\u5F55\u4E8C\u7EF4\u7801";
    try {
      this.imageEl.src = createQrDataUrl(this.session.qrUrl);
    } catch {
      this.imageEl.detach();
    }
    this.statusEl = wrap.createDiv({ cls: "dcs-qr-status", text: "\u7B49\u5F85\u5938\u514B App \u626B\u7801\u786E\u8BA4\u2026" });
    const urlBox = contentEl.createEl("textarea", { cls: "dcs-qr-url" });
    urlBox.value = this.session.qrUrl;
    urlBox.readOnly = true;
    urlBox.rows = 2;
    const actions = wrap.createDiv("dcs-qr-actions");
    actions.createEl("button", { text: "\u590D\u5236\u94FE\u63A5" }).onclick = async () => {
      const copied = await copyText(this.session.qrUrl, urlBox);
      if (copied) new import_obsidian7.Notice("\u5938\u514B\u767B\u5F55\u94FE\u63A5\u5DF2\u590D\u5236");
      else {
        urlBox.select();
        new import_obsidian7.Notice("\u65E0\u6CD5\u8BBF\u95EE\u526A\u8D34\u677F\uFF0C\u8BF7\u624B\u52A8\u5168\u9009\u4E0B\u65B9\u94FE\u63A5\u590D\u5236");
      }
    };
    actions.createEl("button", { text: "\u5728\u6D4F\u89C8\u5668\u6253\u5F00" }).onclick = async () => {
      const method = await openExternalUrl(this.session.qrUrl, { isMobileApp: import_obsidian7.Platform.isMobileApp });
      if (method === "none") new import_obsidian7.Notice("\u65E0\u6CD5\u81EA\u52A8\u6253\u5F00\u6D4F\u89C8\u5668\uFF0C\u8BF7\u590D\u5236\u94FE\u63A5\u624B\u52A8\u6253\u5F00");
    };
    actions.createEl("button", { text: "\u5237\u65B0\u4E8C\u7EF4\u7801" }).onclick = () => {
      this.closed = true;
      this.stopTimer();
      this.close();
      void this.plugin.startQuarkQrLogin(this.onSuccess);
    };
    actions.createEl("button", { text: "\u53D6\u6D88\u5E76\u8FD4\u56DE\u8BBE\u7F6E" }).onclick = () => this.close();
    void this.pollOnce();
    this.timer = window.setInterval(() => {
      void this.pollOnce();
    }, 2e3);
  }
  stopTimer() {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }
  setStatus(text, extraClass = "") {
    this.statusEl.setText(text);
    this.statusEl.className = `dcs-qr-status${extraClass ? ` ${extraClass}` : ""}`;
  }
  async pollOnce() {
    if (this.closed || this.busy) return;
    this.busy = true;
    try {
      const result = await this.plugin.pollQuarkQrStatus(this.session);
      if (result.state === "approved") {
        this.stopTimer();
        this.setStatus("\u5DF2\u5728\u5938\u514B App \u786E\u8BA4\uFF0C\u6B63\u5728\u5151\u6362\u4F1A\u8BDD\u2026", "is-success");
        await this.plugin.approveQuarkQrTicket(result.serviceTicket);
        this.closed = true;
        this.close();
        this.onSuccess?.();
      } else if (result.state === "pending") {
        this.setStatus("\u7B49\u5F85\u5938\u514B App \u626B\u7801\u786E\u8BA4\u2026");
      } else if (result.state === "expired") {
        this.stopTimer();
        this.setStatus("\u4E8C\u7EF4\u7801\u5DF2\u8FC7\u671F\uFF0C\u8BF7\u70B9\u300C\u5237\u65B0\u4E8C\u7EF4\u7801\u300D", "is-error");
      } else if (result.state === "cancelled") {
        this.stopTimer();
        this.setStatus("\u767B\u5F55\u5DF2\u53D6\u6D88\uFF0C\u8BF7\u70B9\u300C\u5237\u65B0\u4E8C\u7EF4\u7801\u300D\u91CD\u8BD5", "is-error");
      }
    } catch (error) {
      this.setStatus(
        `\u72B6\u6001\u68C0\u67E5\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}\uFF08\u7A0D\u540E\u81EA\u52A8\u91CD\u8BD5\uFF09`,
        "is-error"
      );
    } finally {
      this.busy = false;
    }
  }
  onClose() {
    this.closed = true;
    this.stopTimer();
    this.contentEl.empty();
  }
};
var SyncLogModal = class extends import_obsidian7.Modal {
  constructor(app, entries) {
    super(app);
    this.entries = entries;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.createEl("h3", { text: "Dual Cloud Sync \u540C\u6B65\u65E5\u5FD7" });
    const pre = contentEl.createEl("pre", { cls: "dual-cloud-sync-log" });
    pre.textContent = this.entries.length === 0 ? "\u6682\u65E0\u65E5\u5FD7\u8BB0\u5F55" : this.entries.map((entry) => {
      const time = new Date(entry.at).toLocaleString();
      return `[${time}] [${entry.provider}/${entry.level}] ${entry.message}`;
    }).join("\n");
    contentEl.createDiv("dcs-modal-row").createEl("button", { text: "\u5173\u95ED" }).onclick = () => this.close();
  }
  onClose() {
    this.contentEl.empty();
  }
};
