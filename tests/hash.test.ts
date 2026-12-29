import assert from 'node:assert/strict';
import test from 'node:test';
import {
  encodeSha1HashContext,
  INITIAL_SHA1_STATE,
  md5Base64,
  md5Hex,
  sha1Hex,
  sha256Hex,
  updateSha1State,
} from '../src/hash.ts';

const bytes = (text: string) => new TextEncoder().encode(text);

test('MD5 matches RFC 1321 test vectors', () => {
  assert.equal(md5Hex(bytes('')), 'd41d8cd98f00b204e9800998ecf8427e');
  assert.equal(md5Hex(bytes('abc')), '900150983cd24fb0d6963f7d28e17f72');
  assert.equal(md5Hex(bytes('message digest')), 'f96b697d7cb7938d525a2f31aaf161d0');
  assert.equal(md5Base64(bytes('abc')), 'kAFQmDzST7DWlj99KOF/cg==');
});

test('SHA-256 and SHA-1 match known digests', async () => {
  assert.equal(
    await sha256Hex(bytes('abc')),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
  assert.equal(await sha1Hex(bytes('abc')), 'a9993e364706816aba3e25717850c26c9cd0d89d');
});

test('incremental SHA-1 state and upload hash context are deterministic', () => {
  const data = new Uint8Array(128);
  for (let i = 0; i < data.length; i += 1) data[i] = i;
  const state1 = updateSha1State(INITIAL_SHA1_STATE, data.subarray(0, 64));
  const state2 = updateSha1State(state1, data.subarray(64, 128));
  assert.deepEqual(state1, updateSha1State(INITIAL_SHA1_STATE, data.subarray(0, 64)));
  assert.notDeepEqual(state1, INITIAL_SHA1_STATE);
  assert.notDeepEqual(state2, state1);

  const context = encodeSha1HashContext(state1, 64);
  const decoded = JSON.parse(Buffer.from(context, 'base64').toString('utf8')) as Record<string, string>;
  assert.equal(decoded.hash_type, 'sha1');
  assert.equal(decoded.h0, String(state1.h0 >>> 0));
  assert.equal(decoded.h4, String(state1.h4 >>> 0));
  assert.equal(decoded.Nl, '512');
  assert.equal(decoded.Nh, '0');
  assert.equal(encodeSha1HashContext(INITIAL_SHA1_STATE, 0), '');
  assert.throws(() => updateSha1State(INITIAL_SHA1_STATE, bytes('short')));
});
