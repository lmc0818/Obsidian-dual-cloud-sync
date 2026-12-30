import { md5Hex, sha256Hex } from '../hash.ts';
import { assertAllowedUrl, buildFormUrlEncoded } from '../provider.ts';
import { isUsableUploadSession, type UploadSessionHooks } from '../upload-session.ts';
import type {
  AccountInfo,
  CloudObject,
  CloudProvider,
  HttpRequest,
  HttpResponse,
  HttpRequester,
} from '../types.ts';
import { BaiduAuthenticationError, refreshBaiduToken } from './auth.ts';

const API_HOSTS = ['pan.baidu.com', 'pcs.baidu.com'];
const PAN_API = 'https://pan.baidu.com/rest/2.0/xpan';
const PCS_UPLOAD = 'https://pcs.baidu.com/rest/2.0/pcs/superfile2';
const CHUNK_SIZE = 2 * 1024 * 1024;
const API_TIMEOUT_MS = 30_000;
const TRANSFER_TIMEOUT_MS = 120_000;
const MAX_ATTEMPTS = 3;
const REFRESH_MARGIN_MS = 5 * 60 * 1000;
const DOWNLOAD_USER_AGENT = 'pan.baidu.com';
const LIST_CONCURRENCY = 4;
const DIR_LIST_CACHE_TTL_MS = 30_000;
const DIR_LIST_CACHE_MAX = 256;

interface BaiduFileItem {
  fs_id: number;
  path: string;
  size: number;
  isdir: number;
  server_mtime?: number;
  md5?: string;
}

export interface BaiduClientOptions extends UploadSessionHooks {
  appKey: string;
  secretKey: string;
  accessToken: string;
  refreshToken: string;
  tokenExpiresAt: number;
  remoteBasePath: string;
  onTokenRefreshed?: (tokens: { accessToken: string; refreshToken: string; expiresAt: number }) => Promise<void>;
  /** Progress callback during recursive directory listing. */
  onListProgress?: (files: number, directories: number) => void;
  /** Base delay for transient retry backoff; tests may set 0. */
  retryDelayMs?: number;
  /** Stable fingerprint of the app/root scope; guards persisted upload sessions. */
  credentialFingerprint?: string;
}

export class BaiduCloudProvider implements CloudProvider {
  readonly id = 'baidu' as const;
  private appKey: string;
  private secretKey: string;
  private accessToken: string;
  private refreshToken: string;
  private tokenExpiresAt: number;
  private readonly root: string;
  private readonly retryDelayMs: number;
  private readonly dirListCache = new Map<string, { expiresAt: number; items: BaiduFileItem[] }>();
  private refreshChain: Promise<string> = Promise.resolve('');

  constructor(
    private readonly http: HttpRequester,
    private readonly options: BaiduClientOptions,
  ) {
    this.appKey = options.appKey;
    this.secretKey = options.secretKey;
    this.accessToken = options.accessToken;
    this.refreshToken = options.refreshToken;
    this.tokenExpiresAt = options.tokenExpiresAt;
    this.root = normalizeBasePath(options.remoteBasePath);
    this.retryDelayMs = options.retryDelayMs ?? 500;
  }

  async checkConnection(): Promise<AccountInfo> {
    const token = await this.ensureFreshToken();
    const url = `${PAN_API}/nas?method=uinfo&access_token=${encodeURIComponent(token)}`;
    const data = this.readJson(await this.get(url));
    if (data.errno !== 0) throw this.authOrError(data.errno, '百度账号信息读取失败');
    const name = typeof data.netdisk_name === 'string' && data.netdisk_name
      ? data.netdisk_name
      : typeof data.baidu_name === 'string' ? data.baidu_name : undefined;
    return {
      accountId: typeof data.user_id === 'number' ? String(data.user_id) : undefined,
      displayName: name,
    };
  }

  async ensureRoot(): Promise<string> {
    await this.ensureFreshToken();
    const parts = this.root.split('/').filter(Boolean);
    if (parts.length < 2 || parts[0] !== 'apps') {
      throw new Error('百度网盘根目录必须位于应用目录内，例如 /apps/<开放平台应用名称>/obsidian');
    }
    let current = '';
    for (let index = 0; index < parts.length; index += 1) {
      // /apps is reserved by Baidu and created automatically; apps can only write under /apps/<appname>.
      if (index === 0) {
        current = '/apps';
        continue;
      }
      current += `/${parts[index]}`;
      const data = this.readJson(await this.postForm(`${PAN_API}/file?method=create`, {
        path: current,
        size: '0',
        isdir: '1',
        rtype: '0',
      }));
      if (data.errno !== 0 && data.errno !== -8) {
        throw this.authOrError(data.errno, `创建百度网盘目录失败：${current}`);
      }
    }
    return this.root;
  }

  async listAll(): Promise<CloudObject[]> {
    const token = await this.ensureFreshToken();
    const pending: Array<{ path: string; prefix: string }> = [{ path: this.root, prefix: '' }];
    const visited = new Set<string>();
    const result: CloudObject[] = [];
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

  private async listDirectoryOnce(
    directory: { path: string; prefix: string },
    token: string,
  ): Promise<{ objects: CloudObject[]; subdirs: Array<{ path: string; prefix: string }> }> {
    const { path: dirPath, prefix } = directory;
    const objects: CloudObject[] = [];
    const subdirs: Array<{ path: string; prefix: string }> = [];
    let start = 0;
    const seenPages = new Set<string>();
    while (true) {
      const url = `${PAN_API}/file?method=list&dir=${encodeURIComponent(dirPath)}`
        + `&start=${start}&limit=1000&web=1&access_token=${encodeURIComponent(token)}`;
      const data = this.readJson(await this.get(url));
      if (data.errno === -9 && dirPath === this.root && start === 0) return { objects, subdirs };
      if (data.errno !== 0 || !Array.isArray(data.list)) {
        throw this.authOrError(data.errno, `百度目录列举失败：${dirPath}`);
      }
      const items = data.list as BaiduFileItem[];
      const signature = JSON.stringify(items.map((item) => item.path));
      if (items.length > 0 && seenPages.has(signature)) {
        throw new Error('百度分页返回重复内容，已暂停同步以防误判删除');
      }
      seenPages.add(signature);
      for (const item of items) {
        if (!item || typeof item.path !== 'string' || !item.path.startsWith(`${dirPath}/`)) {
          throw new Error('百度目录返回越界路径，已暂停同步');
        }
        const rest = item.path.slice(dirPath.length + 1);
        if (!rest || (Number(item.isdir) !== 1 && rest.includes('/'))) {
          throw new Error('百度目录返回非法条目，已暂停同步');
        }
        const relative = prefix ? `${prefix}/${rest}` : rest;
        if (Number(item.isdir) === 1) {
          subdirs.push({ path: item.path, prefix: relative });
        } else {
          objects.push({
            path: relative,
            size: Number(item.size ?? 0),
            updatedAt: typeof item.server_mtime === 'number' ? item.server_mtime * 1000 : undefined,
            hash: typeof item.md5 === 'string' && /^[a-f\d]{32}$/i.test(item.md5)
              ? item.md5.toLowerCase() : undefined,
          });
        }
      }
      if (data.has_more !== 1 && items.length < 1000) break;
      if (items.length === 0) throw new Error('百度分页缺少内容，已暂停同步');
      start += items.length;
    }
    return { objects, subdirs };
  }

  private invalidateDirList(remotePath: string): void {
    const parent = parentOf(remotePath);
    for (const key of this.dirListCache.keys()) {
      if (key === remotePath || key === parent || key.startsWith(`${remotePath}/`)) {
        this.dirListCache.delete(key);
      }
    }
  }

  private async listParentItems(dirPath: string, token: string): Promise<BaiduFileItem[]> {
    const cached = this.dirListCache.get(dirPath);
    if (cached && cached.expiresAt > Date.now()) return cached.items;
    const listed = this.readJson(await this.get(
      `${PAN_API}/file?method=list&dir=${encodeURIComponent(dirPath)}`
      + `&start=0&limit=1000&web=1&access_token=${encodeURIComponent(token)}`,
    ));
    if (listed.errno !== 0 || !Array.isArray(listed.list)) {
      throw this.authOrError(listed.errno, `百度读取文件信息失败：${dirPath}`);
    }
    const items = listed.list as BaiduFileItem[];
    if (this.dirListCache.size >= DIR_LIST_CACHE_MAX) {
      const oldest = this.dirListCache.keys().next().value;
      if (oldest !== undefined) this.dirListCache.delete(oldest);
    }
    this.dirListCache.set(dirPath, { expiresAt: Date.now() + DIR_LIST_CACHE_TTL_MS, items });
    return items;
  }

  async read(relativePath: string): Promise<Uint8Array> {
    const token = await this.ensureFreshToken();
    const remotePath = this.toRemotePath(relativePath);
    const items = await this.listParentItems(parentOf(remotePath), token);
    const match = items.find((item) => item.path === remotePath);
    if (!match || Number(match.isdir) !== 0) throw new Error(`百度中未找到文件：${relativePath}`);

    const metas = this.readJson(await this.get(
      `${PAN_API}/multimedia?method=filemetas&fsids=[${match.fs_id}]&dlink=1`
      + `&access_token=${encodeURIComponent(token)}`,
    ));
    if (metas.errno !== 0 || !Array.isArray(metas.list) || typeof metas.list[0]?.dlink !== 'string') {
      throw this.authOrError(metas.errno, `百度获取下载链接失败：${relativePath}`);
    }
    const dlink = String(metas.list[0].dlink);
    const downloadUrl = dlink.includes('?')
      ? `${dlink}&access_token=${encodeURIComponent(token)}`
      : `${dlink}?access_token=${encodeURIComponent(token)}`;
    assertAllowedUrl(downloadUrl, ['d.pcs.baidu.com'], ['.baidu.com']);
    const expectedSize = Number(match.size ?? 0);
    const bytes = await this.downloadWithRanges(downloadUrl, expectedSize);
    if (bytes.byteLength !== expectedSize) {
      throw new Error(`百度下载长度不匹配：${relativePath}`);
    }
    return bytes;
  }

  async write(relativePath: string, content: Uint8Array, options?: { overwrite?: boolean }): Promise<void> {
    await this.ensureFreshToken();
    const remotePath = this.toRemotePath(relativePath);
    if (options?.overwrite) await this.delete(relativePath);
    const chunks: Uint8Array[] = [];
    const blockList: string[] = [];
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
    const credential = this.options.credentialFingerprint ?? '';
    const stored = this.options.getUploadSession?.(relativePath);
    const resumable = isUsableUploadSession(stored, 'baidu', relativePath, contentHash, content.byteLength, credential)
      && stored?.baidu?.chunkSize === CHUNK_SIZE
      && stored.baidu.blockList.length === blockList.length
      && stored.baidu.blockList.every((value, index) => value === blockList[index])
      ? stored : undefined;

    let uploadId: string | undefined;
    let missing: unknown;
    if (resumable?.baidu) {
      // Ask Baidu which parts of the persisted uploadid are still missing.
      try {
        const resumed = this.readJson(await this.postForm(`${PAN_API}/file?method=precreate`, {
          path: remotePath,
          size: String(content.byteLength),
          isdir: '0',
          autoinit: '1',
          rtype: '0',
          uploadid: resumable.baidu.uploadId,
          block_list: JSON.stringify(blockList),
        }));
        if (resumed.errno === 0 && resumed.return_type === 2) {
          await this.options.onUploadSessionChange?.(relativePath, null);
          return;
        }
        if (resumed.errno === 0 && resumed.return_type === 1
          && resumed.uploadid === resumable.baidu.uploadId && Array.isArray(resumed.block_list)) {
          uploadId = resumable.baidu.uploadId;
          missing = resumed.block_list;
        }
      } catch {
        // Expired uploadid or transient failure: restart with a fresh precreate.
      }
    }

    // rtype=0: never overwrite. Immutable content-addressed objects have unique names.
    if (!uploadId) {
      if (resumable) await this.options.onUploadSessionChange?.(relativePath, null);
      const precreate = this.readJson(await this.postForm(`${PAN_API}/file?method=precreate`, {
        path: remotePath,
        size: String(content.byteLength),
        isdir: '0',
        autoinit: '1',
        rtype: '0',
        block_list: JSON.stringify(blockList),
      }));
      if (precreate.errno !== 0) {
        if (precreate.errno === -8) return; // object already present
        throw this.authOrError(precreate.errno, `百度预创建失败：${relativePath}`);
      }
      if (precreate.return_type === 2) {
        this.invalidateDirList(remotePath);
        return; // rapid upload: content already on Baidu
      }
      if (precreate.return_type !== 1 || typeof precreate.uploadid !== 'string') {
        throw new Error(`百度预创建返回异常：${relativePath}`);
      }
      uploadId = String(precreate.uploadid);
      missing = precreate.block_list;
      await this.options.onUploadSessionChange?.(relativePath, {
        provider: 'baidu',
        path: relativePath,
        fingerprint: contentHash,
        size: content.byteLength,
        credentialFingerprint: credential,
        baidu: { uploadId, blockList, chunkSize: CHUNK_SIZE },
        updatedAt: Date.now(),
      });
    }
    if (!Array.isArray(missing) || missing.some((index) => !Number.isInteger(index) || index < 0 || index >= chunks.length)) {
      throw new Error(`百度返回的分片列表无效：${relativePath}`);
    }
    for (const partseq of missing as number[]) {
      await this.uploadChunk(remotePath, uploadId, partseq, chunks[partseq]);
    }
    const committed = this.readJson(await this.postForm(`${PAN_API}/file?method=create`, {
      path: remotePath,
      size: String(content.byteLength),
      isdir: '0',
      rtype: '0',
      uploadid: uploadId,
      block_list: JSON.stringify(blockList),
    }));
    if (committed.errno !== 0) {
      if (committed.errno === -8) {
        await this.options.onUploadSessionChange?.(relativePath, null);
        return;
      }
      throw this.authOrError(committed.errno, `百度提交文件失败：${relativePath}`);
    }
    if (!committed.fs_id) throw new Error(`百度提交响应缺少文件标识：${relativePath}`);
    await this.options.onUploadSessionChange?.(relativePath, null);
    this.invalidateDirList(remotePath);
  }

  async delete(relativePath: string): Promise<void> {
    await this.ensureFreshToken();
    const remotePath = this.toRemotePath(relativePath);
    if (remotePath === this.root) throw new Error('禁止删除百度网盘同步根目录');
    const response = await this.postForm(`${PAN_API}/file?method=filemanager&opera=delete`, {
      async: '0',
      filelist: JSON.stringify([remotePath]),
    });
    const data = this.readJson(response);
    // errno -9 / 31066: target does not exist (already deleted).
    if (data.errno !== 0 && data.errno !== -9 && data.errno !== 31066) {
      throw this.authOrError(data.errno, `百度删除失败：${relativePath}`, response);
    }
    if (Array.isArray(data.info)) {
      const item = (data.info as unknown[]).find((entry) =>
        entry !== null && typeof entry === 'object' && (entry as Record<string, unknown>).path === remotePath,
      ) as Record<string, unknown> | undefined;
      if (item && Number(item.errno) !== 0 && Number(item.errno) !== -9 && Number(item.errno) !== 31066) {
        throw this.authOrError(item.errno, `百度删除失败：${relativePath}`, response);
      }
    }
    this.invalidateDirList(remotePath);
  }

  private async uploadChunk(remotePath: string, uploadId: string, partseq: number, chunk: Uint8Array): Promise<void> {
    const token = await this.ensureFreshToken();
    const url = `${PCS_UPLOAD}?method=upload&type=tmpfile`
      + `&path=${encodeURIComponent(remotePath)}&uploadid=${encodeURIComponent(uploadId)}`
      + `&partseq=${partseq}&access_token=${encodeURIComponent(token)}`;
    assertAllowedUrl(url, ['pcs.baidu.com']);
    const boundary = `----DCSBoundary${Math.random().toString(36).slice(2)}`;
    const encoder = new TextEncoder();
    const prefix = encoder.encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="chunk_${partseq}"\r\n`
      + 'Content-Type: application/octet-stream\r\n\r\n',
    );
    const suffix = encoder.encode(`\r\n--${boundary}--\r\n`);
    const body = new Uint8Array(prefix.byteLength + chunk.byteLength + suffix.byteLength);
    body.set(prefix, 0);
    body.set(chunk, prefix.byteLength);
    body.set(suffix, prefix.byteLength + chunk.byteLength);
    const response = await this.requestWithRetry({
      url,
      method: 'POST',
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      body,
      timeoutMs: TRANSFER_TIMEOUT_MS,
    });
    const data = this.readJson(response);
    if (data.errno !== 0 && data.errno !== undefined) {
      throw this.authOrError(data.errno, `百度分片 ${partseq} 上传失败`);
    }
  }

  private async downloadWithRanges(url: string, expectedSize: number): Promise<Uint8Array> {
    if (expectedSize <= CHUNK_SIZE) {
      const response = await this.requestWithRetry({
        url,
        method: 'GET',
        headers: { 'User-Agent': DOWNLOAD_USER_AGENT },
        timeoutMs: TRANSFER_TIMEOUT_MS,
      });
      if (response.status >= 200 && response.status < 300) return response.data;
      throw new Error(`百度下载失败（HTTP ${response.status}）`);
    }
    const first = await this.requestWithRetry({
      url,
      method: 'GET',
      headers: { 'User-Agent': DOWNLOAD_USER_AGENT, Range: `bytes=0-${CHUNK_SIZE - 1}` },
      throw: false,
      timeoutMs: TRANSFER_TIMEOUT_MS,
    });
    if (first.status === 200) return first.data;
    if (first.status !== 206) throw new Error(`百度分片下载失败（HTTP ${first.status}）`);
    const contentRange = first.headers['content-range'] ?? first.headers['Content-Range'];
    const total = contentRange ? Number(/\/(\d+)$/.exec(contentRange)?.[1] ?? NaN) : NaN;
    if (!Number.isSafeInteger(total) || total <= 0) {
      const response = await this.requestWithRetry({
        url, method: 'GET', headers: { 'User-Agent': DOWNLOAD_USER_AGENT }, timeoutMs: TRANSFER_TIMEOUT_MS,
      });
      return response.data;
    }
    const result = new Uint8Array(total);
    result.set(first.data, 0);
    for (let offset = first.data.byteLength; offset < total; offset += CHUNK_SIZE) {
      const end = Math.min(offset + CHUNK_SIZE - 1, total - 1);
      const part = await this.requestWithRetry({
        url,
        method: 'GET',
        headers: { 'User-Agent': DOWNLOAD_USER_AGENT, Range: `bytes=${offset}-${end}` },
        timeoutMs: TRANSFER_TIMEOUT_MS,
      });
      if (part.status !== 206 || part.data.byteLength !== end - offset + 1) {
        throw new Error(`百度分片下载不完整（HTTP ${part.status}）`);
      }
      result.set(part.data, offset);
    }
    return result;
  }

  private async ensureFreshToken(): Promise<string> {
    if (this.tokenExpiresAt - Date.now() > REFRESH_MARGIN_MS) return this.accessToken;
    const previous = this.refreshChain.catch(() => this.accessToken);
    this.refreshChain = previous.then(async () => {
      if (this.tokenExpiresAt - Date.now() > REFRESH_MARGIN_MS) return this.accessToken;
      if (!this.refreshToken || !this.appKey || !this.secretKey) {
        if (this.tokenExpiresAt <= Date.now()) throw new BaiduAuthenticationError('百度授权已过期，请重新授权');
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
          expiresAt: this.tokenExpiresAt,
        });
        return this.accessToken;
      } catch (error) {
        if (this.tokenExpiresAt <= Date.now()) {
          throw new BaiduAuthenticationError('百度授权续期失败，请重新授权');
        }
        return this.accessToken;
      }
    });
    return this.refreshChain;
  }

  private toRemotePath(relativePath: string): string {
    if (!relativePath || relativePath.startsWith('/') || relativePath.includes('\\') || relativePath.includes('..')) {
      throw new Error('云端对象路径无效');
    }
    return `${this.root}/${relativePath}`;
  }

  private get(url: string) {
    assertAllowedUrl(url, API_HOSTS, ['.baidu.com']);
    return this.requestWithRetry({ url, method: 'GET', timeoutMs: API_TIMEOUT_MS });
  }

  private async postForm(url: string, values: Record<string, string>) {
    const token = await this.ensureFreshToken();
    const withToken = `${url}${url.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`;
    assertAllowedUrl(withToken, API_HOSTS, ['.baidu.com']);
    // Non-idempotent metadata POSTs are not retried; superfile2 chunk uploads
    // use requestWithRetry explicitly because they are idempotent per partseq.
    return this.http.request({
      url: withToken,
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: buildFormUrlEncoded(values),
      timeoutMs: API_TIMEOUT_MS,
    });
  }

  /**
   * Retry idempotent requests on timeout, network failure, or HTTP 408/429/5xx.
   * Baidu business errno values (auth, quota, invalid path, ...) are parsed by
   * callers after a valid JSON response and are never retried here.
   */
  private async requestWithRetry(request: HttpRequest): Promise<HttpResponse> {
    let lastError: unknown;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      try {
        const response = await this.http.request(request);
        if (isRetryableStatus(response.status)) {
          lastError = new Error(`百度请求失败（HTTP ${response.status} · ${describeEndpoint(request.url)}）`);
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
    throw lastError instanceof Error ? lastError : new Error(`百度请求失败 · ${describeEndpoint(request.url)}`);
  }

  private readJson(response: { status?: number; text(): string }): Record<string, unknown> {
    let text = '';
    try {
      text = response.text();
      const value = JSON.parse(text) as unknown;
      return value && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : {};
    } catch {
      const snippet = text.trim().slice(0, 160) || '(空)';
      throw new Error(`百度响应无法解析（HTTP ${response.status ?? '?'}，内容：${snippet}），已暂停同步`);
    }
  }

  private authOrError(errno: unknown, prefix: string, response?: { status?: number; text(): string }): Error {
    const code = Number(errno);
    if (errno === undefined || errno === null || errno === '' || !Number.isFinite(code)) {
      const detail = this.describeUnexpectedResponse(response);
      return new Error(
        `${prefix}（未返回 errno${detail ? `，${detail}` : ''}）：请确认授权 scope 包含 basic,netdisk，`
        + '且根目录位于 /apps/<开放平台应用名称>/ 下',
      );
    }
    if (code === 20020) {
      return new Error(
        `${prefix}（errno 20020）：目录不在当前百度开放平台应用的可访问范围内，`
        + '请把「网盘端根目录」改为 /apps/<开放平台控制台登记的应用名称>/...',
      );
    }
    if (code === -6 || code === 110 || code === 111 || code === 20016 || code === 20017 || code === 31045) {
      return new BaiduAuthenticationError(
        `${prefix}（errno ${String(errno)}）：百度网盘鉴权失败，请重新打开授权网页完整授权`
        + '（scope 需包含 basic,netdisk），并确认根目录在 /apps/<开放平台应用名称>/ 下',
      );
    }
    return new Error(`${prefix}（errno ${String(errno)}）`);
  }

  private describeUnexpectedResponse(response?: { status?: number; text(): string }): string {
    if (!response) return '';
    let text = '';
    try {
      text = response.text().trim();
    } catch {
      return `HTTP ${response.status ?? '?'}`;
    }
    try {
      const data = JSON.parse(text) as Record<string, unknown>;
      const code = data.error_code ?? data.error ?? data.errcode;
      const message = data.error_msg ?? data.error_description ?? data.msg;
      if (code !== undefined || message !== undefined) {
        return `HTTP ${response.status ?? '?'}，error_code ${String(code ?? '未知')}`
          + (message ? `：${String(message)}` : '');
      }
    } catch {
      // Non-JSON body; report the raw snippet below.
    }
    return `HTTP ${response.status ?? '?'}，响应 ${text.slice(0, 160) || '(空)'}`;
  }
}

export function normalizeBasePath(input: string): string {
  const cleaned = input.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleaned || cleaned.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error('百度网盘根目录无效，请填写专用目录如 /apps/obsidian-dual-sync');
  }
  return `/${cleaned}`;
}

function parentOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index <= 0 ? '/' : path.slice(0, index);
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function isTransientTransferError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return /请求超时|网络请求失败|ECONNRESET|ECONNREFUSED|ETIMEDOUT|socket hang up/i.test(text)
    || /HTTP (408|429|5\d\d)|status code (408|429|5\d\d)/.test(text);
}

function describeEndpoint(raw: string): string {
  try {
    const url = new URL(raw);
    return `${url.hostname}${url.pathname}`;
  } catch {
    return raw.slice(0, 120);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
