import assert from 'node:assert/strict';
import test from 'node:test';
import { BaiduCloudProvider } from '../src/baidu/client.ts';
import { QuarkCloudProvider } from '../src/quark/client.ts';
import { isUsableUploadSession, type UploadSession, type UploadSessionHooks } from '../src/upload-session.ts';
import type { HttpRequest, HttpResponse, HttpRequester } from '../src/types.ts';

class MockHttp implements HttpRequester {
  readonly requests: HttpRequest[] = [];
  constructor(private readonly handler: (request: HttpRequest) => { status?: number; body: unknown; headers?: Record<string, string> }) {}
  async request(request: HttpRequest): Promise<HttpResponse> {
    this.requests.push(request);
    const result = this.handler(request);
    const data = result.body instanceof Uint8Array
      ? result.body
      : new TextEncoder().encode(typeof result.body === 'string' ? result.body : JSON.stringify(result.body));
    const text = () => new TextDecoder().decode(data);
    return {
      status: result.status ?? 200,
      headers: result.headers ?? {},
      data,
      text,
      json: () => JSON.parse(text()) as unknown,
    };
  }
}

const ok = (data: unknown) => ({ code: 0, status: 200, data });
const CHUNK_SIZE = 2 * 1024 * 1024;

function sessionStore(): { hooks: UploadSessionHooks; sessions: Map<string, UploadSession> } {
  const sessions = new Map<string, UploadSession>();
  return {
    sessions,
    hooks: {
      getUploadSession: (path) => sessions.get(path),
      onUploadSessionChange: (path, session) => {
        if (session) sessions.set(path, session);
        else sessions.delete(path);
      },
    },
  };
}

const baiduOptions = (hooks: UploadSessionHooks) => ({
  appKey: 'app-key',
  secretKey: 'secret-key',
  accessToken: 'access-token',
  refreshToken: 'refresh-token',
  tokenExpiresAt: Date.now() + 3600_000,
  remoteBasePath: '/apps/obsidian-dual-sync',
  retryDelayMs: 0,
  credentialFingerprint: 'cred-baidu',
  ...hooks,
});

const quarkOptions = (hooks: UploadSessionHooks) => ({
  cookie: '__pus=s; __puus=u',
  remoteDirName: 'Sync',
  retryDelayMs: 0,
  credentialFingerprint: 'cred-quark',
  ...hooks,
});

test('Baidu superfile2 persists uploadid and resumes only missing chunks', async () => {
  const content = new Uint8Array(CHUNK_SIZE * 2 + 7);
  content.fill(9);
  const root = '/apps/obsidian-dual-sync';
  const { hooks, sessions } = sessionStore();
  const uploaded = new Set<number>();
  let failChunkOne = true;
  const http = new MockHttp((request) => {
    const url = new URL(request.url);
    const method = url.searchParams.get('method');
    if (method === 'filemanager') return { body: { errno: 0, info: [{ path: `${root}/notes/big.bin`, errno: 0 }] } };
    if (method === 'precreate') {
      const uploadid = url.searchParams.get('uploadid');
      if (uploadid === 'u-resume') {
        return { body: { errno: 0, return_type: 1, uploadid, block_list: [0, 1, 2].filter((i) => !uploaded.has(i)) } };
      }
      return { body: { errno: 0, return_type: 1, uploadid: 'u-resume', block_list: [0, 1, 2] } };
    }
    if (url.hostname === 'pcs.baidu.com') {
      const partseq = Number(url.searchParams.get('partseq'));
      if (partseq === 1 && failChunkOne) throw new Error('网络请求失败：请求超时（120 秒）');
      uploaded.add(partseq);
      return { body: { errno: 0 } };
    }
    if (method === 'create') return { body: { errno: 0, fs_id: 7 } };
    throw new Error(`unexpected request ${request.method} ${url.hostname}${url.pathname}`);
  });

  const options = baiduOptions(hooks);
  await assert.rejects(
    () => new BaiduCloudProvider(http, options).write('notes/big.bin', content, { overwrite: true }),
    /请求超时/,
  );
  assert.equal(sessions.get('notes/big.bin')?.baidu?.uploadId, 'u-resume');
  assert.deepEqual([...uploaded], [0], 'chunk 0 succeeded before the failure');

  failChunkOne = false;
  await new BaiduCloudProvider(http, options).write('notes/big.bin', content, { overwrite: true });
  assert.deepEqual([...uploaded].sort(), [0, 1, 2], 'completed chunk 0 is not uploaded again');
  assert.equal(sessions.has('notes/big.bin'), false, 'session is cleared once the file commits');
  assert.ok(http.requests.some((r) => new URL(r.url).searchParams.get('uploadid') === 'u-resume'));
});

test('Quark multipart upload persists ETags and SHA-1 context to resume after a failed part', async () => {
  const content = new TextEncoder().encode('q'.repeat(200)); // 4 parts of 64 bytes
  const { hooks, sessions } = sessionStore();
  let failPartTwo = true;
  let uploaded = false;
  let preCalls = 0;
  let commitXml = '';
  const putParts: number[] = [];
  const http = new MockHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/file/upload/pre')) {
      preCalls += 1;
      return { body: ok({
        task_id: 'task', auth_info: 'auth', obj_key: 'path/to/obj', bucket: 'bucket-1',
        upload_id: 'u-q', upload_url: 'pds.quark.cn', callback: '{}', metadata: { part_size: 64 },
      }) };
    }
    if (url.pathname.endsWith('/file/update/hash')) return { body: ok({}) };
    if (url.pathname.endsWith('/file/upload/auth')) return { body: ok({ auth_key: 'signature' }) };
    if (url.hostname === 'bucket-1.pds.quark.cn' && request.method === 'PUT') {
      const partNumber = Number(url.searchParams.get('partNumber'));
      putParts.push(partNumber);
      if (partNumber === 2 && failPartTwo) return { status: 500, body: 'server error' };
      return { status: 200, body: '', headers: { etag: `"a1b2c3d4${partNumber}"` } };
    }
    if (url.hostname === 'bucket-1.pds.quark.cn' && request.method === 'POST') {
      commitXml = new TextDecoder().decode(request.body as Uint8Array);
      return { status: 200, body: '' };
    }
    if (url.pathname.endsWith('/file/upload/finish')) {
      uploaded = true;
      return { body: ok({}) };
    }
    if (url.pathname.endsWith('/file/sort') && url.searchParams.get('pdir_fid') === '0') {
      return { body: ok({ total: 1, list: [{ fid: 'root-fid', file_name: 'Sync', dir: 1 }] }) };
    }
    if (url.pathname.endsWith('/file/sort') && url.searchParams.get('pdir_fid') === 'root-fid') {
      return { body: ok(uploaded
        ? { total: 1, list: [{ fid: 'f-1', file_name: 'big.bin', dir: 0, size: content.byteLength }] }
        : { total: 0, list: [] }) };
    }
    throw new Error(`unexpected request ${request.method} ${url.hostname}${url.pathname}`);
  });

  const options = quarkOptions(hooks);
  await assert.rejects(
    () => new QuarkCloudProvider(http, options).write('big.bin', content),
    /夸克分片 2 上传失败/,
  );
  const saved = sessions.get('big.bin')?.quark;
  assert.deepEqual(saved?.etags, ['a1b2c3d41']);
  assert.ok(saved?.sha1State, 'incremental SHA-1 state must be persisted for X-Oss-Hash-Ctx');

  failPartTwo = false;
  const beforeRetry = putParts.length;
  await new QuarkCloudProvider(http, options).write('big.bin', content);
  assert.equal(preCalls, 1, 'resumed upload skips /file/upload/pre');
  assert.deepEqual(putParts.slice(beforeRetry), [2, 3, 4], 'already uploaded part 1 is not re-sent');
  const resumedPartTwo = http.requests.filter((r) => r.method === 'PUT' && new URL(r.url).searchParams.get('partNumber') === '2').at(-1);
  assert.ok(resumedPartTwo?.headers?.['X-Oss-Hash-Ctx'], 'SHA-1 hash context is restored from the session');
  assert.equal((commitXml.match(/<Part>/g) ?? []).length, 4);
  assert.match(commitXml, /<ETag>"a1b2c3d41"<\/ETag>/);
  assert.equal(sessions.has('big.bin'), false, 'session is cleared once the file commits');
});

test('upload sessions are rejected when content or credential scope changes', () => {
  const session: UploadSession = {
    provider: 'baidu',
    path: 'notes/a.md',
    fingerprint: 'known-hash',
    size: 5,
    credentialFingerprint: 'cred-1',
    baidu: { uploadId: 'u-old', blockList: ['a'], chunkSize: CHUNK_SIZE },
    updatedAt: Date.now(),
  };
  assert.equal(isUsableUploadSession(session, 'baidu', 'notes/a.md', 'known-hash', 5, 'cred-1'), true);
  assert.equal(isUsableUploadSession(session, 'baidu', 'notes/a.md', 'other-hash', 5, 'cred-1'), false);
  assert.equal(isUsableUploadSession(session, 'baidu', 'notes/a.md', 'known-hash', 5, 'cred-2'), false);
  assert.equal(isUsableUploadSession(session, 'quark', 'notes/a.md', 'known-hash', 5, 'cred-1'), false);
});
