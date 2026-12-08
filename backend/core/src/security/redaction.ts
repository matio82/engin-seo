const SENSITIVE_KEY_PATTERN =
  /^(password|passwordhash|pass|apppassword|wpapppassword|encryptedapppassword|dataforseopassword|dataforseobase64token|secret|token|accesstoken|refreshtoken|encryptedrefreshtoken|encryptedaccesstoken|sessiontoken|codeverifier|apikey|geminiapikey|pagespeedapikey|googleclientsecret|githubclientsecret|privatekey|privatekeybase64|authorization|xgoogapikey|cookie|set-cookie|verificationtoken)$/i;

const SECRET_STRING_RULES: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, replacement: "$1[REDACTED]" },
  { pattern: /(Basic\s+)[A-Za-z0-9+/=]{8,}/gi, replacement: "$1[REDACTED]" },
  {
    pattern: /(postgres(?:ql)?:\/\/[^:\s/]+:)([^@\s]+)(@)/gi,
    replacement: "$1[REDACTED]$3",
  },
  { pattern: /(AIza[0-9A-Za-z\-_]{20,})/g, replacement: "[REDACTED_API_KEY]" },
  { pattern: /(AQ\.[A-Za-z0-9\-_]{20,})/g, replacement: "[REDACTED_API_KEY]" },
  { pattern: /(GOCSPX-[0-9A-Za-z\-_]{12,})/g, replacement: "[REDACTED_SECRET]" },
  { pattern: /(ya29\.[0-9A-Za-z\-_.]{20,})/g, replacement: "[REDACTED_TOKEN]" },
  { pattern: /(gh[pousr]_[A-Za-z0-9_]{20,})/g, replacement: "[REDACTED_GITHUB_TOKEN]" },
  { pattern: /(github_pat_[A-Za-z0-9_]{20,})/g, replacement: "[REDACTED_GITHUB_TOKEN]" },
  {
    pattern: /(-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----)/g,
    replacement: "[REDACTED_PRIVATE_KEY]",
  },
];

function redactString(value: string): string {
  let out = value;
  for (const rule of SECRET_STRING_RULES) {
    out = out.replace(rule.pattern, rule.replacement);
  }
  return out;
}

/**
 * Recursively strips sensitive fields and credentials before persisting or printing logs.
 */
export function redactSensitiveData(
  value: unknown,
  seen = new WeakSet<object>(),
): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === "string") {
    return redactString(value);
  }

  if (typeof value !== "object") {
    return value;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
    };
  }

  if (seen.has(value)) {
    return "[CIRCULAR]";
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, seen));
  }

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    const normalizedKey = key.replace(/[_-]/g, "");
    if (SENSITIVE_KEY_PATTERN.test(normalizedKey)) {
      out[key] = "[REDACTED]";
    } else {
      out[key] = redactSensitiveData(entry, seen);
    }
  }
  return out;
}

const KNOWN_PLACEHOLDER_SECRETS = new Set([
  "replace-this-with-a-random-64-char-hex-secret-before-running",
  "changeme",
  "secret",
  "dev-secret",
]);

export function assertValidSessionSecret(
  secret: string | undefined,
  nodeEnv: string | undefined,
): string {
  if (!secret || secret.trim().length < 32) {
    throw new Error(
      "SESSION_SECRET must be set and at least 32 characters long.",
    );
  }

  const trimmed = secret.trim();
  if (
    nodeEnv === "production" &&
    KNOWN_PLACEHOLDER_SECRETS.has(trimmed.toLowerCase())
  ) {
    throw new Error(
      "SESSION_SECRET uses an insecure placeholder value in production.",
    );
  }

  return trimmed;
}
