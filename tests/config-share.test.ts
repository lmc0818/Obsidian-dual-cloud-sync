import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CONFIG_PREFIX,
  exportPairingCode,
  importPairingCode,
  validateShareableConfig,
  type ShareableConfig,
} from '../src/config-share.ts';

function sample(): ShareableConfig {
  return {
    version: 1,
    provider: 'baidu',
    baidu: {
      appKey: 'app-key',
      secretKey: 'secret-key',
      remoteBasePath: '/apps/obsidian-dual-sync',
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      tokenExpiresAt: 1_900_000_000_000,
    },
    quark: {
      cookie: '__pus=abc; __puus=def',
      remoteDirName: 'Obsidian Dual Sync',
    },
    sync: {
      syncOnStartup: true,
      autoSyncIntervalMinutes: 15,
      syncOnModifyDebounceSeconds: 3,
      maxFileBytes: 50 * 1024 * 1024,
      confirmBeforeFirstSync: true,
      excludePatterns: ['**/private', '*.tmp'],
    },
    exportedAt: 1_767_000_000_000,
  };
}

test('pairing code round-trips credentials and preferences without leaking device state', async () => {
  const config = sample();
  const code = await exportPairingCode(config, '123456');
  assert.ok(code.startsWith(CONFIG_PREFIX));
  assert.ok(!code.includes('secret-key'));
  assert.ok(!code.includes('access-token'));
  const restored = await importPairingCode(code, '123456');
  assert.deepEqual(restored, config);
  assert.equal('deviceId' in (restored as unknown as Record<string, unknown>), false);
  assert.equal('states' in (restored as unknown as Record<string, unknown>), false);
});

test('wrong password fails AES-GCM authentication', async () => {
  const code = await exportPairingCode(sample(), 'correct-pin');
  await assert.rejects(() => importPairingCode(code, 'wrong-pin'), /解密失败|保护密码不正确/);
});

test('tampered ciphertext is rejected', async () => {
  const code = await exportPairingCode(sample(), 'correct-pin');
  const payload = code.slice(CONFIG_PREFIX.length);
  const bytes = Buffer.from(payload, 'base64');
  bytes[bytes.length - 1] ^= 0x01;
  const tampered = CONFIG_PREFIX + bytes.toString('base64');
  await assert.rejects(() => importPairingCode(tampered, 'correct-pin'), /解密失败/);
});

test('rejects invalid prefix, short passwords and truncated payloads', async () => {
  const config = sample();
  await assert.rejects(() => exportPairingCode(config, '12345'), /至少需要 6 个字符/);
  await assert.rejects(() => importPairingCode('BDSYNC:v1:AAAA', '123456'), /DCSYNC:v1:/);
  await assert.rejects(() => importPairingCode(CONFIG_PREFIX + Buffer.from('short').toString('base64'), '123456'), /不完整/);
  await assert.rejects(() => importPairingCode(CONFIG_PREFIX + '!!!not-base64!!!', '123456'), /Base64/);
});

test('validator rejects injected fields and out-of-range values', () => {
  assert.throws(() => validateShareableConfig(null), /格式无效/);
  assert.throws(() => validateShareableConfig({ ...sample(), version: 2 }), /版本/);
  assert.throws(() => validateShareableConfig({ ...sample(), provider: 'unknown' }), /后端/);
  const withInjectedState = validateShareableConfig({
    ...sample(),
    deviceId: 'clone',
    states: { forged: true },
  });
  assert.equal('deviceId' in withInjectedState, false);
  assert.equal('states' in withInjectedState, false);
  assert.throws(() => validateShareableConfig({
    ...sample(),
    sync: { ...sample().sync, autoSyncIntervalMinutes: 99999 },
  }), /autoSyncIntervalMinutes/);
  assert.throws(() => validateShareableConfig({
    ...sample(),
    sync: { ...sample().sync, excludePatterns: ['a'.repeat(300)] },
  }), /排除规则/);
});
