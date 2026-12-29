import { sha256Hex } from './hash.ts';

/**
 * Content codec boundary. First release stores plaintext blobs; this interface
 * keeps the cloud layout ready for optional AES-256-GCM E2EE without changing
 * the DAG or provider implementations.
 *
 * When enabling encryption later, derive the key locally with PBKDF2-SHA256
 * and prefix each ciphertext blob with a versioned magic header + random salt
 * + IV. Never derive the key from cloud data or store the password in data.json.
 */
export interface ContentCodec {
  readonly id: 'plaintext';
  encode(plain: Uint8Array): Promise<Uint8Array>;
  decode(stored: Uint8Array): Promise<Uint8Array>;
  /** Hash of the plaintext, used for content addressing and DAG events. */
  contentHash(plain: Uint8Array): Promise<string>;
}

export const plaintextCodec: ContentCodec = {
  id: 'plaintext',
  encode: async (plain) => plain,
  decode: async (stored) => stored,
  contentHash: sha256Hex,
};
