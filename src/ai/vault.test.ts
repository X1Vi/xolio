import { beforeEach, describe, expect, it } from 'vitest';
import { defaultConfig } from './settings';
import {
  VAULT_KDF_ITERATIONS,
  VAULT_STORAGE_KEY,
  clearStoredVault,
  decryptVault,
  encryptVault,
  readStoredVault,
  storeVault,
} from './vault';

const passphrase = 'a long local vault password';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return window.btoa(binary);
}

/** Write a vault envelope in the legacy provider-only payload shape. */
async function encryptLegacyPayload(payload: object, password: string): Promise<string> {
  const subtle = window.crypto.subtle;
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const material = await subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  const key = await subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: VAULT_KDF_ITERATIONS },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const ciphertext = await subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: new TextEncoder().encode('xolio-ai-vault:v1'),
    },
    key,
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  return JSON.stringify({
    version: 1,
    kdf: 'PBKDF2-SHA-256',
    iterations: VAULT_KDF_ITERATIONS,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext)),
  });
}

beforeEach(() => {
  window.localStorage.clear();
});

describe('encrypted AI key vault', () => {
  it('round-trips an API key without placing it in the stored envelope', async () => {
    const config = { ...defaultConfig(), providerId: 'anthropic' as const, apiKey: 'secret-key' };
    const envelope = await encryptVault(config, passphrase);
    expect(envelope).not.toContain('secret-key');
    expect(JSON.parse(envelope)).toMatchObject({
      version: 1,
      kdf: 'PBKDF2-SHA-256',
      iterations: VAULT_KDF_ITERATIONS,
    });
    await expect(decryptVault(envelope, passphrase)).resolves.toEqual({
      apiKey: 'secret-key', providerId: 'anthropic', baseUrl: '', mekoApiKey: '',
    });
  });

  it('encrypts a provider key and a Meko key together under the same password', async () => {
    const envelope = await encryptVault(
      {
        ...defaultConfig(),
        providerId: 'deepseek',
        model: 'deepseek-flash',
        apiKey: 'sk-deepseek-secret',
        baseUrl: 'https://api.deepseek.com/v1',
      },
      passphrase,
      'mko_tkn_secret',
    );
    expect(envelope).not.toContain('sk-deepseek-secret');
    expect(envelope).not.toContain('mko_tkn_secret');
    await expect(decryptVault(envelope, passphrase)).resolves.toEqual({
      apiKey: 'sk-deepseek-secret',
      providerId: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      mekoApiKey: 'mko_tkn_secret',
    });
  });

  it('decrypts legacy provider-only vaults with an empty Meko key', async () => {
    const legacy = await encryptLegacyPayload(
      { apiKey: 'sk-legacy-key', providerId: 'deepseek', baseUrl: '' },
      passphrase,
    );
    await expect(decryptVault(legacy, passphrase)).resolves.toEqual({
      apiKey: 'sk-legacy-key',
      providerId: 'deepseek',
      baseUrl: '',
      mekoApiKey: '',
    });
  });

  it('supports a Meko-only vault and rejects empty vaults or short passwords', async () => {
    const envelope = await encryptVault(
      { ...defaultConfig(), apiKey: '' },
      passphrase,
      'mko_tkn_only',
    );
    await expect(decryptVault(envelope, passphrase)).resolves.toMatchObject({
      apiKey: '',
      mekoApiKey: 'mko_tkn_only',
    });
    await expect(encryptVault({ ...defaultConfig(), apiKey: '' }, passphrase, '')).rejects.toThrow(
      /API key/,
    );
    await expect(encryptVault({ ...defaultConfig(), apiKey: 'secret' }, 'short')).rejects.toThrow(
      /12/,
    );
  });

  it('fails closed for a wrong password or modified ciphertext', async () => {
    const envelope = await encryptVault({ ...defaultConfig(), apiKey: 'secret-key' }, passphrase);
    await expect(decryptVault(envelope, 'a different vault password')).rejects.toThrow(/could not unlock/i);
    const parsed = JSON.parse(envelope) as Record<string, unknown>;
    parsed['ciphertext'] = `${String(parsed['ciphertext']).slice(0, -2)}AA`;
    await expect(decryptVault(JSON.stringify(parsed), passphrase)).rejects.toThrow(/could not unlock/i);
  });

  it('requires a meaningful password and a non-empty key', async () => {
    await expect(encryptVault({ ...defaultConfig(), apiKey: 'secret-key' }, 'short')).rejects.toThrow(/12/);
    await expect(encryptVault(defaultConfig(), passphrase)).rejects.toThrow(/API key/);
  });

  it('stores and removes only the encrypted envelope', async () => {
    const envelope = await encryptVault({ ...defaultConfig(), apiKey: 'secret-key' }, passphrase);
    storeVault(envelope);
    expect(readStoredVault()).toBe(envelope);
    expect(window.localStorage.getItem(VAULT_STORAGE_KEY)).not.toContain('secret-key');
    clearStoredVault();
    expect(readStoredVault()).toBeNull();
  });
});
