import crypto from "node:crypto";

/**
 * Resolves the public origin for server-generated OAuth callbacks and links.
 */
export function resolveAppBaseUrl(fallback = "http://localhost:3000"): string {
  const explicitAppUrl = process.env.APP_URL?.trim();
  const vercelProdHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const vercelHost = process.env.VERCEL_URL?.trim();
  const raw =
    explicitAppUrl ||
    (vercelProdHost ? `https://${vercelProdHost}` : "") ||
    (vercelHost ? `https://${vercelHost}` : "") ||
    fallback;
  return raw.replace(/\/+$/, "");
}

/**
 * Resolves the 32+ character HMAC/encryption secret for OAuth state tokens.
 */
export function resolveOAuthSigningSecret(explicitSecret?: string): string {
  return (
    explicitSecret?.trim() ||
    process.env.GSC_TOKEN_ENCRYPTION_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    ""
  );
}

/**
 * Signs an OAuth state payload with HMAC-SHA256 using an explicit domain prefix.
 */
export function signOAuthStatePayload(
  payload: object,
  purposePrefix: string,
  secret: string,
): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`${purposePrefix}:${encoded}`, "utf8")
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export class OAuthStateValidationError extends Error {
  constructor(
    message: string,
    public readonly reason: "invalid_format" | "invalid_signature" | "expired",
  ) {
    super(message);
    this.name = "OAuthStateValidationError";
  }
}

/**
 * Verifies an HMAC-SHA256 signed OAuth state payload and checks its TTL.
 */
export function verifyOAuthStatePayload<T extends { issuedAt: number }>(
  token: string,
  purposePrefix: string,
  secret: string,
  ttlMs: number,
): T {
  const parts = token.split(".");
  if (parts.length !== 2) {
    throw new OAuthStateValidationError(
      "توکن وضعیت OAuth معتبر نیست.",
      "invalid_format",
    );
  }
  const [encoded, providedSig] = parts as [string, string];
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(`${purposePrefix}:${encoded}`, "utf8")
    .digest("base64url");

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    throw new OAuthStateValidationError(
      "امضای امنیتی OAuth نامعتبر است.",
      "invalid_signature",
    );
  }

  let parsed: T;
  try {
    parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as T;
  } catch {
    throw new OAuthStateValidationError(
      "قالب وضعیت OAuth نامعتبر است.",
      "invalid_format",
    );
  }

  if (
    typeof parsed.issuedAt !== "number" ||
    Date.now() - parsed.issuedAt > ttlMs
  ) {
    throw new OAuthStateValidationError(
      "نشست احراز هویت منقضی شده است؛ لطفاً دوباره تلاش کنید.",
      "expired",
    );
  }

  return parsed;
}
