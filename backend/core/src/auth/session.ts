import crypto from "node:crypto";
import { assertValidSessionSecret } from "../security/redaction.js";

export const SESSION_COOKIE_NAME = "seo_engine_session";
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashSessionToken(
  rawToken: string,
  sessionSecret: string,
  nodeEnv = process.env.NODE_ENV,
): string {
  const validSecret = assertValidSessionSecret(sessionSecret, nodeEnv);
  return crypto
    .createHmac("sha256", validSecret)
    .update(rawToken, "utf8")
    .digest("hex");
}
