import crypto from "node:crypto";

const AES_ALGORITHM = "aes-256-gcm";
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;

function deriveEncryptionKey(keyMaterial?: string): Buffer {
  const raw =
    keyMaterial?.trim() ||
    process.env.GSC_TOKEN_ENCRYPTION_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    "";

  if (raw.length < 32) {
    throw new Error(
      "GSC_TOKEN_ENCRYPTION_KEY or SESSION_SECRET (min 32 chars) is required to encrypt OAuth tokens.",
    );
  }

  const derived = crypto.hkdfSync(
    "sha256",
    Buffer.from(raw, "utf8"),
    Buffer.from("seo-engine-oauth-salt-v1", "utf8"),
    Buffer.from("seo-engine-gsc-token-key", "utf8"),
    32,
  );
  return Buffer.from(derived);
}

/**
 * Encrypts sensitive OAuth tokens (`refresh_token` / `access_token`) with AES-256-GCM
 * before persisting them to PostgreSQL.
 */
export function encryptOAuthToken(
  plaintext: string,
  keyMaterial?: string,
): string {
  const key = deriveEncryptionKey(keyMaterial);
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv(AES_ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `v1.${iv.toString("base64url")}.${authTag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptOAuthToken(
  ciphertext: string,
  keyMaterial?: string,
): string {
  const parts = ciphertext.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted OAuth token envelope.");
  }

  const iv = Buffer.from(parts[1]!, "base64url");
  const authTag = Buffer.from(parts[2]!, "base64url");
  const encrypted = Buffer.from(parts[3]!, "base64url");

  if (iv.length !== IV_LENGTH_BYTES || authTag.length !== AUTH_TAG_LENGTH_BYTES) {
    throw new Error("Malformed encrypted OAuth token parameters.");
  }

  const key = deriveEncryptionKey(keyMaterial);
  const decipher = crypto.createDecipheriv(AES_ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function hashOpaqueInviteToken(
  rawToken: string,
  secretMaterial?: string,
): string {
  const key = deriveEncryptionKey(secretMaterial);
  return crypto.createHmac("sha256", key).update(rawToken, "utf8").digest("hex");
}
