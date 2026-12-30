/** Short-lived in-memory cache for the browse-only remote file listing. */
export const REMOTE_LIST_TTL_MS = 3 * 60 * 1000;
export const LOCAL_INDEX_HASH_BUDGET_BYTES = 128 * 1024 * 1024;

export interface RemoteListCache<T> {
  key: string;
  at: number;
  value: T;
}

/** Compact one-way fingerprint; never stores credentials in plaintext. */
export function fingerprint(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Separate cached listings by provider, configured root and credential. */
export function makeRemoteListCacheKey(providerId: string, remoteRoot: string, credential: string): string {
  return `${providerId}:${fingerprint(remoteRoot)}:${fingerprint(credential)}`;
}

/** Return the cache only when the key matches and the entry is still fresh. */
export function freshRemoteListCache<T>(
  cache: RemoteListCache<T> | null | undefined,
  key: string,
  now = Date.now(),
  ttlMs = REMOTE_LIST_TTL_MS,
): RemoteListCache<T> | null {
  if (!cache || cache.key !== key) return null;
  const age = now - cache.at;
  if (age < 0 || age >= ttlMs) return null;
  return cache;
}
