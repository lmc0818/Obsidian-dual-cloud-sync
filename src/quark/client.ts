import {
  encodeSha1HashContext,
  INITIAL_SHA1_STATE,
  md5Base64,
  md5Hex,
  sha1Hex,
  sha256Hex,
  updateSha1State,
  type Sha1State,
} from '../hash.ts';
import { assertAllowedUrl, utf8ToBase64 } from '../provider.ts';
import { isUsableUploadSession, type UploadSessionHooks } from '../upload-session.ts';
import type {
  AccountInfo,
  CloudObject,
  CloudProvider,
  HttpRequester,
  HttpRequest,
  HttpResponse,
} from '../types.ts';

const DRIVE_ORIGIN = 'https://drive-pc.quark.cn';
const DRIVE_API = `${DRIVE_ORIGIN}/1/clouddrive`;
const PAN_ORIGIN = 'https://pan.quark.cn';
const PAGE_SIZE = 200;
const LIST_CONCURRENCY = 4;
const MAX_PAGES = 10000;
const OSS_USER_AGENT = 'aliyun-sdk-js/6.6.1 Chrome 98.0.4758.80 on Windows 10 64-bit';
const QUARK_WEB_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/3.14.2 Chrome/112.0.5615.165 Electron/24.1.3.8 Safari/537.36 Channel/pckk_other_ch';
const AUTH_CODES = new Set(['NO_AUTH', 'AUTH_ERROR', 'AUTH_ERROR:50051', 'AUTH_ERROR:50052']);
const OK_CODES = new Set(['OK', '0', '200', '2000000']);

export class QuarkAuthenticationError extends Error {
  constructor(status = 401) {
    super('夸克登录已失效，请重新扫码登录或更新 Cookie');
    this.name = 'QuarkAuthenticationError';
    Object.assign(this, { status });
  }
}

interface QuarkEntry {
  fid: string;
  name: string;
  isDirectory: boolean;
  size: number;
  updatedAt?: number;
  hash?: string;
}

export interface QuarkClientOptions extends UploadSessionHooks {
  cookie: string;
  remoteDirName: string;
  onCookieRefreshed?: (cookie: string) => Promise<void>;
  /** Progress callback during recursive directory listing. */
  onListProgress?: (files: number, directories: number) => void;
  /** Base delay for transient API retries (milliseconds). */
  retryDelayMs?: number;
  /** Irreversible fingerprint of the Quark session cookie; guards upload sessions. */
  credentialFingerprint?: string;
}

export class QuarkCloudProvider implements CloudProvider {
  readonly id = 'quark' as const;
  private cookie: string;
  private readonly dirName: string;
  private readonly onCookieRefreshed?: (cookie: string) => Promise<void>;
  private readonly onListProgress?: (files: number, directories: number) => void;
  private readonly retryDelayMs: number;
  private rootFid: string | undefined;
  private listPageSize = PAGE_SIZE;
  private listConcurrency = LIST_CONCURRENCY;
  private readonly downloadUrlCache = new Map<string, { url: string; expiresAt: number }>();

  constructor(
    private readonly http: HttpRequester,
    private readonly options: QuarkClientOptions,
  ) {
    this.cookie = options.cookie;
    this.dirName = options.remoteDirName.trim().replace(/^\/+|\/+$/g, '') || 'Obsidian Dual Sync';
    this.onCookieRefreshed = options.onCookieRefreshed;
    this.onListProgress = options.onListProgress;
    this.retryDelayMs = options.retryDelayMs ?? 500;
  }

  get sessionCookie(): string {
    return this.cookie;
  }

  async checkConnection(): Promise<AccountInfo> {
    const url = new URL(`${PAN_ORIGIN}/account/info`);
    url.searchParams.set('fr', 'pc');
    url.searchParams.set('platform', 'pc');
    const info = asRecord(await this.api(url.toString(), 'GET'));
    const drive = asRecord(await this.api(`${DRIVE_API}/file/sort`, 'GET', {
      pdir_fid: '0', _page: '1', _size: '1', _fetch_total: '1', _fetch_sub_dirs: '0',
      fetch_all_file: '1', fetch_risk_file_name: '1',
    }));
    if (!Array.isArray(drive.list)) throw new Error('夸克目录读取失败');
    const uid = info.user_id ?? info.uid ?? info.account_id ?? info.member_id;
    const nickname = typeof info.nickname === 'string' ? info.nickname
      : typeof info.user_name === 'string' ? info.user_name : undefined;
    return {
      accountId: uid !== undefined ? String(uid) : undefined,
      displayName: nickname,
    };
  }

  async ensureRoot(): Promise<string> {
    if (this.rootFid) return this.rootFid;
    const existing = await this.findChildByName('0', this.dirName);
    if (existing) {
      if (!existing.isDirectory) throw new Error(`夸克根目录名被同名文件占用：${this.dirName}`);
      this.rootFid = existing.fid;
      return existing.fid;
    }
    const created = await this.api(`${DRIVE_API}/file`, 'POST', {}, {
      pdir_fid: '0',
      file_name: this.dirName,
      dir_init_lock: false,
      dir_path: '',
    });
    const record = asRecord(created);
    const file = asRecord(record.file ?? record);
    const fid = file.fid ?? file.id;
    if (fid !== undefined && String(fid)) {
      this.rootFid = String(fid);
      return this.rootFid;
    }
    const raced = await this.findChildByName('0', this.dirName);
    if (raced?.isDirectory) {
      this.rootFid = raced.fid;
      return this.rootFid;
    }
    throw new Error(`夸克未确认根目录创建成功：${this.dirName}`);
  }

  async listAll(options: { tolerant?: boolean } = {}): Promise<CloudObject[]> {
    const root = await this.ensureRoot();
    const queue: Array<{ fid: string; prefix: string }> = [{ fid: root, prefix: '' }];
    const visited = new Set<string>();
    const result: CloudObject[] = [];
    let directories = 0;
    const tolerant = options.tolerant ?? true;
    while (queue.length > 0) {
      const batch: Array<{ fid: string; prefix: string }> = [];
      while (batch.length < this.listConcurrency && queue.length > 0) {
        const next = queue.shift()!;
        if (visited.has(next.fid)) continue;
        visited.add(next.fid);
        batch.push(next);
      }
      if (batch.length === 0) break;
      const pages = await Promise.all(batch.map(async (item) => ({
        prefix: item.prefix,
        entries: await this.listDirectory(item.fid, tolerant),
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
    return result.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
  }

  async read(relativePath: string): Promise<Uint8Array> {
    const root = await this.ensureRoot();
    const entry = await this.resolvePath(root, relativePath);
    if (!entry || entry.isDirectory) throw new Error(`夸克中未找到文件：${relativePath}`);

    let lastReason = '';
    for (let attempt = 0; attempt < 3; attempt += 1) {
      // Reuse a recent signed URL to avoid repeated /file/download calls during plan + apply.
      let url = attempt === 0 ? this.cachedDownloadUrl(entry.fid) : undefined;
      if (!url) {
        // The download endpoint may return either an array or { list: [...] }.
        const payload = await this.api(`${DRIVE_API}/file/download`, 'POST', {}, { fids: [entry.fid] });
        const envelope = asRecord(payload);
        const candidates: unknown = Array.isArray(payload) ? payload : envelope.list;
        const records = (Array.isArray(candidates) ? candidates : []).map(asRecord);
        const match = records.find((record) => String(record.fid ?? record.file_id ?? '') === entry.fid)
          ?? (records.length === 1 && recordHasNoId(records[0]) ? records[0] : undefined);
        url = firstString(match?.download_url, match?.url, envelope.download_url);
        if (!url) {
          lastReason = records.length === 0
            ? `响应中无文件条目（keys: ${Object.keys(envelope).slice(0, 8).join(',') || '数组空'}）`
            : `条目 ${entry.fid} 缺少 download_url`;
          if (attempt < 2) await delay(250 * (attempt + 1));
          continue;
        }
        this.downloadUrlCache.set(entry.fid, { url, expiresAt: Date.now() + 60_000 });
      }
      assertAllowedUrl(url, ['drive-pc.quark.cn', 'pan.quark.cn'], ['.pds.quark.cn', '.drive.quark.cn']);
      let response: HttpResponse;
      try {
        response = await this.request({
          url,
          method: 'GET',
          headers: {
            Accept: 'application/octet-stream,*/*',
            Referer: `${PAN_ORIGIN}/`,
            'User-Agent': QUARK_WEB_USER_AGENT,
          },
          purpose: 'download',
          responseKind: 'arraybuffer',
        });
      } catch (error) {
        if (attempt === 2) throw error;
        lastReason = error instanceof Error ? error.message : String(error);
        await delay(250 * (attempt + 1));
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        this.downloadUrlCache.delete(entry.fid);
        if (response.status === 403 && attempt < 2) {
          lastReason = '下载链接返回 HTTP 403';
          await delay(250 * (attempt + 1));
          continue;
        }
        throw new QuarkAuthenticationError(response.status);
      }
      if (response.status !== 200) {
        throw new Error(`夸克下载失败（HTTP ${response.status}）：${relativePath}`);
      }
      if (response.data.byteLength !== entry.size) {
        throw new Error(`夸克下载长度不匹配：${relativePath}`);
      }
      return response.data;
    }
    throw new Error(`夸克未返回下载地址：${relativePath}（${lastReason}；可稍后重试或在夸克网页端确认文件状态）`);
  }

  async write(relativePath: string, content: Uint8Array, options?: { overwrite?: boolean }): Promise<void> {
    const root = await this.ensureRoot();
    const parts = relativePath.split('/');
    const fileName = parts.pop()!;
    let parentId = root;
    for (const segment of parts) {
      parentId = await this.ensureFolder(parentId, segment);
    }
    const existing = await this.findChildByName(parentId, fileName);
    if (existing) {
      if (existing.isDirectory) throw new Error(`夸克中存在同名目录：${relativePath}`);
      if (!options?.overwrite) {
        if (existing.size !== content.byteLength) {
          throw new Error(`夸克中存在同名不同内容对象：${relativePath}`);
        }
        return;
      }
      await this.deleteByFid(existing.fid);
    }
    await this.uploadNewFile(parentId, relativePath, fileName, content);
  }

  async delete(relativePath: string): Promise<void> {
    const root = await this.ensureRoot();
    if (!relativePath || relativePath.endsWith('/')) throw new Error('夸克删除路径无效');
    const entry = await this.resolvePath(root, relativePath);
    if (!entry) return;
    await this.deleteByFid(entry.fid);
  }

  private cachedDownloadUrl(fid: string): string | undefined {
    const cached = this.downloadUrlCache.get(fid);
    if (!cached) return undefined;
    if (cached.expiresAt <= Date.now()) {
      this.downloadUrlCache.delete(fid);
      return undefined;
    }
    return cached.url;
  }

  private async deleteByFid(fid: string): Promise<void> {
    this.downloadUrlCache.delete(fid);
    try {
      await this.api(`${DRIVE_API}/file/delete`, 'POST', {}, {
        action_type: 2,
        filelist: [fid],
        exclude_fids: [],
      });
    } catch (error) {
      // A 5xx may be returned after the server already applied the delete;
      // treat "already gone" responses as success so retrying is idempotent.
      if (isMissingFileResponse(error)) return;
      throw error;
    }
  }

  private async uploadNewFile(parentId: string, relativePath: string, name: string, content: Uint8Array): Promise<void> {
    const contentHash = await sha256Hex(content);
    const credential = this.options.credentialFingerprint ?? '';
    const stored = this.options.getUploadSession?.(relativePath);
    const resumable = isUsableUploadSession(stored, 'quark', relativePath, contentHash, content.byteLength, credential)
      && stored?.quark
      && stored.quark.partSize > 0
      && stored.quark.totalParts === Math.max(1, Math.ceil(content.byteLength / stored.quark.partSize))
      && stored.quark.etags.length <= stored.quark.totalParts
      && stored.quark.etags.every((etag) => /^[a-f\d]{1,128}$/i.test(etag))
      ? stored : undefined;

    let taskId = '';
    let authInfo = '';
    let objectKey = '';
    let bucket = '';
    let uploadId = '';
    let uploadHost = '';
    let partSize = 4 * 1024 * 1024;
    let callback = '{}';
    let preFid: string | undefined;
    let state: Sha1State = { ...INITIAL_SHA1_STATE };
    let etags: string[] = [];

    if (resumable?.quark) {
      const saved = resumable.quark;
      taskId = saved.taskId;
      authInfo = saved.authInfo;
      objectKey = saved.objectKey;
      bucket = saved.bucket;
      uploadId = saved.uploadId;
      // Re-validate the saved host against the allowed OSS domains.
      uploadHost = buildUploadHost(saved.bucket, saved.uploadHost);
      partSize = saved.partSize;
      callback = saved.callback;
      etags = [...saved.etags];
      if (saved.sha1State) state = { ...saved.sha1State };
    } else {
      if (stored && isUsableUploadSession(stored, 'quark', relativePath, contentHash, content.byteLength, credential)) {
        await this.options.onUploadSessionChange?.(relativePath, null);
      }
      const now = Date.now();
      const pre = asRecord(await this.api(`${DRIVE_API}/file/upload/pre`, 'POST', {}, {
        ccp_hash_update: true,
        parallel_upload: true,
        pdir_fid: parentId,
        dir_name: '',
        size: content.byteLength,
        file_name: name,
        format_type: 'application/octet-stream',
        l_updated_at: now,
        l_created_at: now,
      }));
      preFid = firstString(pre.fid, pre.file_id);
      if (isFinished(pre)) {
        await this.finishUpload(firstString(pre.task_id), firstString(pre.obj_key));
        await this.confirmUploaded(parentId, name, content.byteLength, preFid);
        return;
      }
      taskId = requiredString(pre.task_id, '夸克预上传缺少 task_id');
      authInfo = requiredString(pre.auth_info, '夸克预上传缺少 auth_info');
      const hashReply = asRecord(await this.api(`${DRIVE_API}/file/update/hash`, 'POST', {}, {
        task_id: taskId,
        md5: md5Hex(content),
        sha1: await sha1Hex(content),
      }));
      if (isFinished(hashReply)) {
        await this.finishUpload(
          firstString(hashReply.task_id, taskId),
          firstString(hashReply.obj_key, pre.obj_key),
        );
        await this.confirmUploaded(
          parentId,
          name,
          content.byteLength,
          firstString(hashReply.fid, hashReply.file_id, hashReply.file, preFid),
        );
        return;
      }
      objectKey = requiredString(pre.obj_key, '夸克预上传缺少 obj_key');
      bucket = requiredString(pre.bucket, '夸克预上传缺少 bucket');
      uploadId = requiredString(pre.upload_id, '夸克预上传缺少 upload_id');
      uploadHost = buildUploadHost(bucket, String(pre.upload_url ?? 'pds.quark.cn'));
      partSize = positiveNumber(
        asRecord(pre.metadata).part_size ?? pre.part_size ?? asRecord(pre.__envelope_metadata).part_size,
      ) ?? 4 * 1024 * 1024;
      callback = typeof pre.callback === 'string' ? pre.callback : JSON.stringify(pre.callback ?? {});
    }

    const totalParts = Math.max(1, Math.ceil(content.byteLength / partSize));
    const supportsHashContext = partSize % 64 === 0;
    const persistSession = async () => {
      await this.options.onUploadSessionChange?.(relativePath, {
        provider: 'quark',
        path: relativePath,
        fingerprint: contentHash,
        size: content.byteLength,
        credentialFingerprint: credential,
        quark: {
          taskId, authInfo, objectKey, bucket, uploadId, uploadHost,
          partSize, callback, totalParts,
          etags: [...etags],
          sha1State: supportsHashContext ? { ...state } : undefined,
        },
        updatedAt: Date.now(),
      });
    };
    if (!resumable) await persistSession();

    for (let partNumber = etags.length + 1; partNumber <= totalParts; partNumber += 1) {
      const start = (partNumber - 1) * partSize;
      const part = content.subarray(start, Math.min(start + partSize, content.byteLength));
      const hashContext = supportsHashContext && partNumber > 1 ? encodeSha1HashContext(state, start) : '';
      const date = new Date().toUTCString();
      const authMeta = [
        'PUT',
        '',
        'application/octet-stream',
        date,
        ...(hashContext ? [`X-Oss-Hash-Ctx:${hashContext}`] : []),
        `x-oss-date:${date}`,
        `x-oss-user-agent:${OSS_USER_AGENT}`,
        `/${bucket}/${objectKey}?partNumber=${partNumber}&uploadId=${uploadId}`,
      ].join('\n');
      const auth = await this.signRequest(taskId, authInfo, authMeta);
      const authorization = requiredString(auth.auth_key, '夸克分片授权响应缺少 auth_key');
      const partUrl = `${uploadHost}/${encodeObjectKey(objectKey)}?partNumber=${partNumber}&uploadId=${encodeURIComponent(uploadId)}`;
      const uploaded = await this.request({
        url: partUrl,
        method: 'PUT',
        purpose: 'upload',
        body: part,
        headers: {
          Authorization: authorization,
          'Content-Type': 'application/octet-stream',
          Referer: `${PAN_ORIGIN}/`,
          ...(hashContext ? { 'X-Oss-Hash-Ctx': hashContext } : {}),
          'x-oss-date': date,
          'x-oss-user-agent': OSS_USER_AGENT,
        },
      });
      if (uploaded.status < 200 || uploaded.status >= 300) {
        throw new Error(`夸克分片 ${partNumber} 上传失败（HTTP ${uploaded.status}）`);
      }
      const etag = (uploaded.headers.etag ?? uploaded.headers.ETag ?? '').replace(/^"|"$/g, '');
      if (!/^[a-f\d]{1,128}$/i.test(etag)) throw new Error('夸克对象存储未返回有效 ETag');
      etags.push(etag);
      if (supportsHashContext && partNumber < totalParts) {
        state = updateSha1State(state, part);
      }
      await persistSession();
    }

    if (etags.length > 0) {
      const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<CompleteMultipartUpload>\n'
        + etags.map((etag, index) => `<Part><PartNumber>${index + 1}</PartNumber><ETag>"${etag}"</ETag></Part>`).join('\n')
        + '\n</CompleteMultipartUpload>';
      const xmlBytes = new TextEncoder().encode(xml);
      const contentMd5 = md5Base64(xmlBytes);
      const callback64 = utf8ToBase64(callback);
      const date = new Date().toUTCString();
      const commitMeta = [
        'POST',
        contentMd5,
        'application/xml',
        date,
        `x-oss-callback:${callback64}`,
        `x-oss-date:${date}`,
        `x-oss-user-agent:${OSS_USER_AGENT}`,
        `/${bucket}/${objectKey}?uploadId=${uploadId}`,
      ].join('\n');
      const commitAuth = await this.signRequest(taskId, authInfo, commitMeta);
      const commitKey = requiredString(commitAuth.auth_key, '夸克合并授权响应缺少 auth_key');
      const commitUrl = `${uploadHost}/${encodeObjectKey(objectKey)}?uploadId=${encodeURIComponent(uploadId)}`;
      const commit = await this.request({
        url: commitUrl,
        method: 'POST',
        purpose: 'upload',
        body: xmlBytes,
        headers: {
          Authorization: commitKey,
          'Content-Type': 'application/xml',
          'Content-MD5': contentMd5,
          Referer: `${PAN_ORIGIN}/`,
          'x-oss-callback': callback64,
          'x-oss-date': date,
          'x-oss-user-agent': OSS_USER_AGENT,
        },
      });
      if (commit.status < 200 || commit.status >= 300) {
        throw new Error(`夸克分片合并失败（HTTP ${commit.status}）`);
      }
    }
    await this.finishUpload(taskId, objectKey);
    await this.confirmUploaded(parentId, name, content.byteLength, preFid);
    await this.options.onUploadSessionChange?.(relativePath, null);
  }

  private async signRequest(taskId: string, authInfo: string, authMeta: string): Promise<Record<string, unknown>> {
    return asRecord(await this.api(`${DRIVE_API}/file/upload/auth`, 'POST', {}, {
      task_id: taskId,
      auth_info: authInfo,
      auth_meta: authMeta,
    }));
  }

  private async finishUpload(taskId?: string, objKey?: string): Promise<void> {
    if (!taskId || !objKey) return;
    await this.api(`${DRIVE_API}/file/upload/finish`, 'POST', {}, { task_id: taskId, obj_key: objKey });
  }

  private async confirmUploaded(parentId: string, name: string, size: number, fid?: string): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const file = await this.findChildByName(parentId, name);
      if (file) {
        if (file.isDirectory || file.size !== size || (fid && file.fid !== fid)) {
          throw new Error(`夸克上传后的文件校验失败：${name}`);
        }
        return;
      }
      if (attempt < 5) await delay(400 * (attempt + 1));
    }
    throw new Error(`夸克尚未确认文件上传完成：${name}`);
  }

  private async resolvePath(rootFid: string, relativePath: string): Promise<QuarkEntry | undefined> {
    const parts = relativePath.split('/');
    const name = parts.pop()!;
    let parentId = rootFid;
    for (const segment of parts) {
      const folder = await this.findChildByName(parentId, segment);
      if (!folder?.isDirectory) return undefined;
      parentId = folder.fid;
    }
    return this.findChildByName(parentId, name);
  }

  private async ensureFolder(parentId: string, name: string): Promise<string> {
    const existing = await this.findChildByName(parentId, name);
    if (existing) {
      if (!existing.isDirectory) throw new Error(`夸克中同名文件占用目录名：${name}`);
      return existing.fid;
    }
    const created = await this.api(`${DRIVE_API}/file`, 'POST', {}, {
      pdir_fid: parentId,
      file_name: name,
      dir_init_lock: false,
      dir_path: '',
    });
    const record = asRecord(created);
    const file = asRecord(record.file ?? record);
    const fid = file.fid ?? file.id;
    if (fid !== undefined && String(fid)) return String(fid);
    const raced = await this.findChildByName(parentId, name);
    if (raced?.isDirectory) return raced.fid;
    throw new Error(`夸克未确认目录创建成功：${name}`);
  }

  private async findChildByName(parentId: string, name: string): Promise<QuarkEntry | undefined> {
    const matches = (await this.listDirectory(parentId)).filter((entry) => entry.name === name);
    if (matches.length > 1) throw new Error(`夸克目录中存在多个同名项目：${name}`);
    return matches[0];
  }

  /** Lower listing pressure after a transient server error. */
  private throttleListing(): void {
    this.listConcurrency = Math.max(1, this.listConcurrency - 1);
    this.listPageSize = Math.max(50, Math.floor(this.listPageSize / 2));
  }

  private async listDirectory(parentId: string, tolerant = false): Promise<QuarkEntry[]> {
    const attempts = tolerant ? 3 : 1;
    let lastError: Error | undefined;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        return await this.listDirectoryOnce(parentId);
      } catch (error) {
        if (!tolerant || !isTransientListingError(error)) throw error;
        lastError = error instanceof Error ? error : new Error(String(error));
        // Unstable pagination often means the server is throttling or ignoring a large _size.
        this.throttleListing();
        await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
      }
    }
    throw lastError ?? new Error('夸克目录读取失败');
  }

  private async listDirectoryOnce(parentId: string): Promise<QuarkEntry[]> {
    return this.listDirectoryWithPageSize(parentId, this.listPageSize, true);
  }

  private async requestSortPage(
    parentId: string,
    page: number,
    pageSize: number,
    sort = 'file_name:asc',
  ): Promise<Record<string, unknown>> {
    return asRecord(await this.api(`${DRIVE_API}/file/sort`, 'GET', {
      pdir_fid: parentId,
      _page: String(page),
      _size: String(pageSize),
      _sort: sort,
      _fetch_total: '1',
      _fetch_sub_dirs: '0',
      fetch_all_file: '1',
      fetch_risk_file_name: '1',
    }));
  }

  /** Cross-check with a different sort order to rule out a skipped page. */
  private async crossCheckByReverseSort(
    parentId: string,
    seen: Set<string>,
    total: number,
  ): Promise<QuarkEntry[]> {
    const found: QuarkEntry[] = [];
    const pageSize = 50;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const data = await this.requestSortPage(parentId, page, pageSize, 'file_name:desc');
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

  private async resolveShortPagination(
    parentId: string,
    seen: Set<string>,
    entries: QuarkEntry[],
    total: number,
    pageSize: number,
    allowDowngrade: boolean,
    page: number,
  ): Promise<QuarkEntry[]> {
    if (allowDowngrade && pageSize > 50) {
      // Retry from page 1 with a smaller page size to avoid offset drift or server-side caps.
      this.throttleListing();
      return this.listDirectoryWithPageSize(parentId, 50, false);
    }
    // Quark occasionally reports a total inflated by 1 (stale count / unlistable item).
    // Accept that only after a reverse-sort rescan finds no additional entry; otherwise abort
    // so an incomplete directory listing can never cause local files to be deleted.
    if (total - seen.size <= 1) {
      entries.push(...await this.crossCheckByReverseSort(parentId, seen, total));
      if (total - seen.size <= 1) return entries;
    }
    throw new Error(`夸克分页提前结束，已暂停同步（目录 ${parentId} · 第 ${page} 页 · 页大小 ${pageSize} · 已读 ${seen.size} · 总数 ${total}）`);
  }

  private async listDirectoryWithPageSize(
    parentId: string,
    initialPageSize: number,
    allowDowngrade: boolean,
  ): Promise<QuarkEntry[]> {
    const entries: QuarkEntry[] = [];
    const seen = new Set<string>();
    let expectedTotal: number | undefined;
    let expectedTotalKey: string | undefined;
    let pageSize = initialPageSize;
    let stalePages = 0;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      let data = await this.requestSortPage(parentId, page, pageSize);
      let list = data.list;
      if (!Array.isArray(list)) throw new Error('夸克目录响应不完整');
      const primaryTotal = totalCandidates(data)[0];
      if (!primaryTotal) throw new Error('夸克未返回有效目录总数');
      if (expectedTotal === undefined) {
        expectedTotal = primaryTotal.total;
        expectedTotalKey = primaryTotal.key;
      } else {
        // Prefer the same field as page 1: Quark occasionally switches which
        // metadata field carries the total between pages.
        const observed = (expectedTotalKey ? readTotalByKey(data, expectedTotalKey) : undefined)
          ?? primaryTotal.total;
        if (observed !== expectedTotal) {
          if (allowDowngrade) {
            // A real change (often an async delete task completing) invalidates the
            // current offset; back off and rescan the directory from page 1.
            this.throttleListing();
            await delay(300);
            return this.listDirectoryWithPageSize(parentId, Math.min(50, pageSize), false);
          }
          throw new Error(`夸克目录在分页期间发生变化，已暂停同步（目录 ${parentId} · 第 ${page} 页 · 原总数 ${expectedTotal} · 当前 ${observed}）`);
        }
      }
      const total = expectedTotal;
      if (list.length > pageSize) {
        throw new Error('夸克分页数据不一致，已暂停同步');
      }
      if (list.length === 0 && seen.size !== total) {
        // A single empty page may be a transient server hiccup; confirm the exact page once.
        await delay(150);
        data = await this.requestSortPage(parentId, page, pageSize);
        list = data.list;
        if (!Array.isArray(list)) throw new Error('夸克目录响应不完整');
      }
      // Some Quark endpoints cap _size below the requested value; adopt the effective page size.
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
      if (entries.length > total) throw new Error('夸克分页数据不一致，已暂停同步');
      if (duplicates === list.length) {
        stalePages += 1;
        if (stalePages >= 3) throw new Error('夸克分页返回重复文件编号，已暂停同步');
      } else {
        stalePages = 0;
      }
      if (seen.size === total) return entries;
      if (list.length === 0) {
        return this.resolveShortPagination(parentId, seen, entries, total, pageSize, allowDowngrade, page);
      }
    }
    throw new Error('夸克目录超过分页安全上限，已暂停同步');
  }

  private async api(
    urlOrPath: string,
    method: 'GET' | 'POST',
    params: Record<string, string> = {},
    body?: Record<string, unknown>,
  ): Promise<Record<string, unknown> | unknown[]> {
    const url = new URL(urlOrPath);
    if (url.hostname === 'drive-pc.quark.cn') {
      url.searchParams.set('pr', 'ucpro');
      url.searchParams.set('fr', 'pc');
      url.searchParams.set('uc_param_str', '');
      url.searchParams.set('__dt', '1000');
      url.searchParams.set('__t', String(Date.now()));
    }
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const retryable = isRetryableApiRequest(url, method);
    const maxAttempts = retryable ? 3 : 1;
    let response: HttpResponse | undefined;
    let lastError: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const candidate = await this.request({
          url: url.toString(),
          method,
          purpose: 'api',
          body: body ? JSON.stringify(body) : undefined,
          headers: body ? { 'Content-Type': 'application/json' } : undefined,
        });
        if (candidate.status === 429 || candidate.status >= 500) {
          const error = new Error(`夸克请求失败（HTTP ${candidate.status} · ${url.hostname}${url.pathname}）`);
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
      if (url.pathname.endsWith('/file/sort')) this.throttleListing();
      await delay(this.retryDelayMs * (attempt + 1));
    }
    if (!response) throw lastError ?? new Error(`夸克请求失败 · ${url.hostname}${url.pathname}`);
    if (response.status === 401 || response.status === 403) throw new QuarkAuthenticationError(response.status);
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`夸克请求失败（HTTP ${response.status} · ${url.hostname}${url.pathname}）`);
    }
    let envelope: Record<string, unknown>;
    try {
      const parsed = JSON.parse(response.text()) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
      envelope = parsed as Record<string, unknown>;
    } catch {
      throw new Error('夸克响应无法解析，已暂停同步');
    }
    const isAccountInfo = url.hostname === 'pan.quark.cn' && url.pathname === '/account/info';
    const status = finiteNumber(envelope.status);
    const codeText = envelope.code === undefined ? undefined : String(envelope.code).toUpperCase();
    if (status === 401 || status === 403 || Number(envelope.code) === 401 || Number(envelope.code) === 403
      || AUTH_CODES.has(codeText ?? '')) {
      throw new QuarkAuthenticationError(status ?? 401);
    }
    if (envelope.success === false) throw new Error('夸克 API 返回失败状态');
    const allowedAccountInfoStatus = isAccountInfo && [0, 200, 2000000].includes(status ?? NaN);
    if (status !== undefined && (status < 0 || status >= 400) && !allowedAccountInfoStatus) {
      throw new Error(`夸克 API 返回错误状态 ${status}`);
    }
    if (envelope.code !== undefined && Number(envelope.code) !== 0 && !OK_CODES.has(codeText ?? '')) {
      throw new Error(`夸克 API 返回错误代码 ${String(envelope.code).slice(0, 24)}`);
    }
    const setCookie = response.headers['set-cookie'] ?? response.headers['Set-Cookie'];
    if (setCookie) {
      const merged = mergeQuarkCookie(this.cookie, setCookie);
      if (merged !== this.cookie) {
        this.cookie = merged;
        await this.onCookieRefreshed?.(merged);
      }
    }
    if (!('data' in envelope)) return envelope;
    const payload = envelope.data ?? {};
    if (payload && typeof payload === 'object' && !Array.isArray(payload) && envelope.metadata !== undefined) {
      return { ...payload as Record<string, unknown>, __envelope_metadata: envelope.metadata };
    }
    return payload as Record<string, unknown> | unknown[];
  }

  private async request(input: HttpRequest & { purpose: 'api' | 'download' | 'upload' }): Promise<HttpResponse> {
    if (input.purpose === 'api') {
      assertAllowedUrl(input.url, ['drive-pc.quark.cn', 'pan.quark.cn']);
    } else if (input.purpose === 'download') {
      assertAllowedUrl(input.url, ['drive-pc.quark.cn', 'pan.quark.cn'], ['.pds.quark.cn', '.drive.quark.cn']);
    } else {
      assertAllowedUrl(input.url, [], ['.pds.quark.cn', '.aliyuncs.com']);
    }
    const headers: Record<string, string> = {
      Accept: 'application/json, text/plain, */*',
      Origin: PAN_ORIGIN,
      Referer: `${PAN_ORIGIN}/`,
      'User-Agent': QUARK_WEB_USER_AGENT,
      ...(input.headers ?? {}),
    };
    if (input.purpose !== 'upload' && /[\r\n]/.test(this.cookie)) {
      throw new Error('夸克 Cookie 格式无效');
    }
    if (input.purpose !== 'upload' && this.cookie) headers.Cookie = this.cookie;
    return this.http.request({
      ...input,
      headers,
      responseKind: input.responseKind ?? 'text',
      timeoutMs: input.timeoutMs ?? (input.purpose === 'api' ? 30_000 : 120_000),
    });
  }
}

function normalizeEntry(input: unknown): QuarkEntry {
  const raw = asRecord(input);
  const fid = firstString(raw.fid, raw.file_id);
  const name = firstString(raw.file_name, raw.name);
  if (!fid || !/^[\w-]{1,512}$/.test(fid) || !name) throw new Error('夸克目录条目无效');
  const rawTime = raw.updated_at ?? raw.operated_at ?? raw.created_at ?? raw.l_updated_at ?? raw.l_created_at;
  const timeNumber = finiteNumber(rawTime);
  const updatedAt = timeNumber !== undefined && timeNumber > 0
    ? (timeNumber < 1e12 ? timeNumber * 1000 : timeNumber)
    : undefined;
  const rawHash = raw.md5 ?? raw.md5_sum ?? raw.content_md5;
  return {
    fid,
    name,
    isDirectory: Number(raw.dir ?? 0) === 1 || raw.type === 'folder'
      || raw.file_type === 0 || raw.file_type === '0',
    size: Math.max(0, Number(raw.size ?? raw.file_size ?? 0) || 0),
    updatedAt,
    hash: typeof rawHash === 'string' && /^[a-f\d]{32}$/i.test(rawHash)
      ? rawHash.toLowerCase() : undefined,
  };
}

function buildUploadHost(bucket: string, rawHost: string): string {
  if (!/^[a-z0-9-]+$/i.test(bucket)) throw new Error('夸克上传 bucket 无效');
  const input = /^https?:\/\//i.test(rawHost)
    ? rawHost.replace(/^http:\/\//i, 'https://')
    : `https://${rawHost}`;
  const candidate = new URL(input);
  if (candidate.protocol !== 'https:' || candidate.username || candidate.password || candidate.port
    || candidate.search || candidate.hash || candidate.pathname !== '/') {
    throw new Error('夸克上传主机无效');
  }
  const isPds = candidate.hostname === 'pds.quark.cn' || candidate.hostname.endsWith('.pds.quark.cn');
  const isAliyun = candidate.hostname === 'aliyuncs.com' || candidate.hostname.endsWith('.aliyuncs.com');
  if (!isPds && !isAliyun) throw new Error('夸克上传主机不在允许列表');
  const hostname = candidate.hostname.startsWith(`${bucket}.`) ? candidate.hostname : `${bucket}.${candidate.hostname}`;
  return `https://${hostname}`;
}

function encodeObjectKey(value: string): string {
  return value.split('/').map((part) => encodeURIComponent(part)).join('/');
}

function mergeQuarkCookie(cookie: string, setCookie: string): string {
  const values = new Map<string, string>();
  for (const part of cookie.split(';')) {
    const sep = part.indexOf('=');
    if (sep > 0) values.set(part.slice(0, sep).trim(), part.slice(sep + 1).trim());
  }
  const lines = setCookie
    .split(/[\r\n]+/)
    .flatMap((line) => line.split(/,\s*(?=[!#$%&'*+.^_`|~0-9A-Za-z-]+=)/));
  for (const line of lines) {
    const segments = line.split(';');
    const pair = /^\s*([^=;\s]+)=([^;\r\n]*)/.exec(segments[0] ?? '');
    if (!pair) continue;
    const name = pair[1].trim();
    if (!/^__[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name)) continue;
    const deleted = segments.slice(1).some((attr) => {
      const normalized = attr.trim().toLowerCase();
      return normalized === 'max-age=0' || normalized.startsWith('max-age=-');
    });
    const value = pair[2].trim();
    if (deleted || !value) values.delete(name);
    else values.set(name, value);
  }
  return Array.from(values, ([name, value]) => `${name}=${value}`).join('; ');
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function recordHasNoId(record: Record<string, unknown>): boolean {
  return record.fid === undefined && record.file_id === undefined;
}

/** Quark returns the directory total in different places depending on API version. */
function totalCandidates(data: Record<string, unknown>): Array<{ key: string; total: number }> {
  const metadata = asRecord(data.metadata);
  const envelopeMetadata = asRecord(data.__envelope_metadata);
  const pageInfo = asRecord(data.page_info);
  const candidates: Array<[string, unknown]> = [
    ['data.total', data.total],
    ['data._total', data._total],
    ['data.total_count', data.total_count],
    ['metadata._total', metadata._total],
    ['metadata.total', metadata.total],
    ['envelopeMetadata._total', envelopeMetadata._total],
    ['envelopeMetadata.total', envelopeMetadata.total],
    ['pageInfo.total', pageInfo.total],
    // count/file_count can describe the current page rather than the directory.
    ['data.count', data.count],
    ['data.file_count', data.file_count],
  ];
  const found: Array<{ key: string; total: number }> = [];
  for (const [key, candidate] of candidates) {
    const num = finiteNumber(candidate);
    if (num !== undefined && Number.isSafeInteger(num) && num >= 0) found.push({ key, total: num });
  }
  return found;
}

function readTotalByKey(data: Record<string, unknown>, key: string): number | undefined {
  return totalCandidates(data).find((entry) => entry.key === key)?.total;
}

function isRetryableApiRequest(url: URL, method: 'GET' | 'POST'): boolean {
  return method === 'GET'
    || url.pathname.endsWith('/file/download')
    || url.pathname.endsWith('/file/delete');
}

function isMissingFileResponse(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return /FILE_NOT_EXIST|FILE_NOT_FOUND|NOT_FOUND|不存在|已删除/i.test(text);
}

function isTransientNetworkError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return text.includes('请求超时') || text.includes('网络请求失败') || text.includes('ECONNRESET');
}

function isTransientListingError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return text.includes('夸克目录在分页期间发生变化')
    || text.includes('夸克分页数据不一致')
    || text.includes('夸克分页返回重复文件编号')
    || text.includes('夸克分页提前结束');
}

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function requiredString(value: unknown, message: string): string {
  const text = firstString(value);
  if (!text) throw new Error(message);
  return text;
}

function finiteNumber(value: unknown): number | undefined {
  const num = typeof value === 'number' ? value : typeof value === 'string' && /^-?\d{1,12}$/.test(value) ? Number(value) : NaN;
  return Number.isFinite(num) ? num : undefined;
}

function positiveNumber(value: unknown): number | undefined {
  const num = finiteNumber(value);
  return num !== undefined && num > 0 ? num : undefined;
}

function isFinished(value: Record<string, unknown>): boolean {
  return value.finish === true || value.finish === 1 || value.finish === '1' || value.finish === 'true';
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
