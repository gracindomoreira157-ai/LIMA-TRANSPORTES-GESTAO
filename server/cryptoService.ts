import crypto from 'crypto';

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const ALGORITHM = 'aes-256-gcm';

function deriveKey32(rawKey?: string): { key: Buffer; ephemeral: boolean } {
  const trimmed = (rawKey || '').trim();
  if (!trimmed) {
    return { key: crypto.randomBytes(32), ephemeral: true };
  }

  // Accept 64-char hex (32 bytes)
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return { key: Buffer.from(trimmed, 'hex'), ephemeral: false };
  }

  // Accept base64 encoding of 32 bytes
  try {
    const b64 = Buffer.from(trimmed, 'base64');
    if (b64.length === 32 && b64.toString('base64') === trimmed) {
      return { key: b64, ephemeral: false };
    }
  } catch {
    // Fall through to SHA-256 derivation
  }

  // Deterministically derive 32 bytes from arbitrary secret passphrase
  return {
    key: crypto.createHash('sha256').update(trimmed, 'utf8').digest(),
    ephemeral: false,
  };
}

/**
 * Masks an external provider URL so admin GET endpoints never expose
 * the actual hostname, path, or query parameters (e.g. "https://***.com/***").
 */
export function maskBaseUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const parts = parsed.hostname.split('.').filter(Boolean);
    let maskedHost = '***';
    if (parts.length >= 3 && parts[parts.length - 1].length === 2 && parts[parts.length - 2].length <= 3) {
      // e.g. api.serpro.gov.br -> ***.gov.br
      maskedHost = `***.${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
    } else if (parts.length >= 2) {
      // e.g. api.serasa.com -> ***.com
      maskedHost = `***.${parts[parts.length - 1]}`;
    }
    return `${parsed.protocol}//${maskedHost}/***`;
  } catch {
    return 'https://***/***';
  }
}

export class CryptoService {
  private readonly key: Buffer;
  private readonly saltHash: string;
  public readonly isMasterKeyConfigured: boolean;
  public readonly isSaltConfigured: boolean;

  constructor(options?: { masterKey?: string; saltHash?: string }) {
    const derived = deriveKey32(options?.masterKey ?? process.env.MASTER_KEY);
    this.key = derived.key;
    this.isMasterKeyConfigured = !derived.ephemeral;

    const rawSalt = (options?.saltHash ?? process.env.SALT_HASH ?? '').trim();
    if (rawSalt) {
      this.saltHash = rawSalt;
      this.isSaltConfigured = true;
    } else {
      this.saltHash = crypto.randomBytes(32).toString('hex');
      this.isSaltConfigured = false;
    }
  }

  /**
   * Encrypts UTF-8 text with AES-256-GCM.
   * Output format (base64): [12-byte IV][16-byte AuthTag][Ciphertext]
   */
  encrypt(plaintext: string): string {
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, this.key, iv, {
      authTagLength: AUTH_TAG_LENGTH,
    });
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return Buffer.concat([iv, authTag, encrypted]).toString('base64');
  }

  /**
   * Decrypts AES-256-GCM base64 payload and verifies integrity via AuthTag.
   */
  decrypt(ciphertextB64: string): string {
    const raw = Buffer.from(ciphertextB64, 'base64');
    if (raw.length < IV_LENGTH + AUTH_TAG_LENGTH) {
      throw new Error('Ciphertext AES-256-GCM inválido ou corrompido.');
    }
    const iv = raw.subarray(0, IV_LENGTH);
    const authTag = raw.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
    const ciphertext = raw.subarray(IV_LENGTH + AUTH_TAG_LENGTH);

    const decipher = crypto.createDecipheriv(ALGORITHM, this.key, iv, {
      authTagLength: AUTH_TAG_LENGTH,
    });
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  }

  /**
   * Computes a non-reversible salted SHA-256 HMAC hash of a normalized CPF for LGPD audit logs.
   */
  hashCpf(normalizedCpfDigits: string): string {
    return crypto
      .createHmac('sha256', this.saltHash)
      .update(normalizedCpfDigits, 'utf8')
      .digest('hex');
  }
}
