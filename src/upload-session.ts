import type { Sha1State } from './hash.ts';
import type { ProviderId } from './types.ts';

/** Baidu superfile2 upload session: precreate uploadid + content-addressed block list. */
export interface BaiduUploadSession {
  uploadId: string;
  blockList: string[];
  chunkSize: number;
}

/** Quark OSS multipart upload session: task/auth + uploaded part ETags. */
export interface QuarkUploadSession {
  taskId: string;
  authInfo: string;
  objectKey: string;
  bucket: string;
  uploadId: string;
  uploadHost: string;
  partSize: number;
  callback: string;
  totalParts: number;
  /** Completed part ETags in order; length equals the number of uploaded parts. */
  etags: string[];
  /** Incremental SHA-1 state over completed parts when partSize % 64 === 0. */
  sha1State?: Sha1State;
}

export interface UploadSession {
  provider: ProviderId;
  /** Path relative to the provider sync root. */
  path: string;
  /** SHA-256 of the exact content bytes being uploaded. */
  fingerprint: string;
  size: number;
  /** Irreversible fingerprint of the account/app scope; prevents cross-account reuse. */
  credentialFingerprint: string;
  baidu?: BaiduUploadSession;
  quark?: QuarkUploadSession;
  updatedAt: number;
}

export interface UploadSessionHooks {
  getUploadSession?: (path: string) => UploadSession | undefined;
  onUploadSessionChange?: (path: string, session: UploadSession | null) => void | Promise<void>;
}

export function isUsableUploadSession(
  session: UploadSession | undefined,
  provider: ProviderId,
  path: string,
  fingerprint: string,
  size: number,
  credentialFingerprint: string,
): boolean {
  return !!session
    && session.provider === provider
    && session.path === path
    && session.fingerprint === fingerprint
    && session.size === size
    && session.credentialFingerprint === credentialFingerprint
    && (provider === 'baidu' ? !!session.baidu?.uploadId : !!session.quark?.uploadId);
}
