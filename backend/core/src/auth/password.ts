import crypto from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(crypto.scrypt);
const KEY_LEN = 64;
const MIN_PASSWORD_LEN = 8;
const MAX_PASSWORD_LEN = 128;

export class PasswordValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PasswordValidationError";
  }
}

export function validatePasswordStrength(password: string): void {
  if (password.length < MIN_PASSWORD_LEN) {
    throw new PasswordValidationError(
      `رمز عبور باید حداقل ${MIN_PASSWORD_LEN} کاراکتر باشد.`,
    );
  }
  if (password.length > MAX_PASSWORD_LEN) {
    throw new PasswordValidationError(
      `رمز عبور نمی‌تواند بیشتر از ${MAX_PASSWORD_LEN} کاراکتر باشد.`,
    );
  }
}

export async function hashPassword(password: string): Promise<string> {
  validatePasswordStrength(password);
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt, KEY_LEN)) as Buffer;
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  if (password.length === 0 || password.length > MAX_PASSWORD_LEN) {
    return false;
  }

  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }

  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) {
    return false;
  }

  const expectedBuf = Buffer.from(expectedHex, "hex");
  const derived = (await scryptAsync(password, salt, KEY_LEN)) as Buffer;
  if (derived.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(derived, expectedBuf);
}

// Precomputed dummy scrypt hash used to keep login timing constant when user does not exist
const DUMMY_SALT = "00000000000000000000000000000000";
export async function performDummyPasswordCheck(
  password: string,
): Promise<void> {
  const safeInput = password.slice(0, MAX_PASSWORD_LEN) || "dummy-password";
  await scryptAsync(safeInput, DUMMY_SALT, KEY_LEN);
}
