import { describe, expect, it } from "vitest";
import {
  assertPublicHttpUrl,
  assertValidSessionSecret,
  isBlockedIpAddress,
  normalizePersianText,
  normalizeUrlForComparison,
  redactSensitiveData,
  SsrfPolicyError,
} from "@seo-engine/core";

describe("Security Primitives & Persian Normalization", () => {
  it("blocks private, loopback, link-local, metadata, and IPv4-mapped IPv6 addresses", () => {
    const blockedIps = [
      "127.0.0.1",
      "127.255.0.1",
      "10.0.0.1",
      "172.16.5.4",
      "172.31.255.255",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "::",
      "fe80::1",
      "fc00::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:a9fe:a9fe",
    ];
    for (const ip of blockedIps) {
      expect(isBlockedIpAddress(ip), `Expected ${ip} to be blocked`).toBe(true);
    }

    expect(isBlockedIpAddress("93.184.216.34")).toBe(false);
    expect(isBlockedIpAddress("2606:2800:220:1:248:1893:25c8:1946")).toBe(false);
  });

  it("enforces public HTTP(S) URLs and rejects credentials or internal hosts", () => {
    expect(() => assertPublicHttpUrl("http://localhost:3000")).toThrow(
      SsrfPolicyError,
    );
    expect(() => assertPublicHttpUrl("http://169.254.169.254/latest")).toThrow(
      SsrfPolicyError,
    );
    expect(() =>
      assertPublicHttpUrl("https://user:pass@example.ir/page"),
    ).toThrow(SsrfPolicyError);
    expect(() => assertPublicHttpUrl("file:///etc/passwd")).toThrow(
      SsrfPolicyError,
    );

    const valid = assertPublicHttpUrl("https://example.ir/محصولات/کفش");
    expect(valid.hostname).toBe("example.ir");
  });

  it("redacts sensitive keys and connection credentials from logs", () => {
    const redacted = redactSensitiveData({
      email: "user@example.ir",
      password: "my-secret-password",
      accessToken: "abc.def.ghi",
      nested: {
        authorization: "Bearer secret-jwt-token",
        dbUrl: "postgresql://admin:supersecret@db.internal:5432/app",
      },
    }) as Record<string, unknown>;

    expect(redacted.email).toBe("user@example.ir");
    expect(redacted.password).toBe("[REDACTED]");
    expect(redacted.accessToken).toBe("[REDACTED]");
    const nested = redacted.nested as Record<string, unknown>;
    expect(nested.authorization).toBe("[REDACTED]");
    expect(nested.dbUrl).toBe("postgresql://admin:[REDACTED]@db.internal:5432/app");
  });

  it("rejects weak or placeholder session secrets", () => {
    expect(() => assertValidSessionSecret("short", "development")).toThrow();
    expect(() =>
      assertValidSessionSecret(
        "replace-this-with-a-random-64-char-hex-secret-before-running",
        "production",
      ),
    ).toThrow();
    expect(
      assertValidSessionSecret(
        "0123456789abcdef0123456789abcdef0123456789",
        "production",
      ),
    ).toHaveLength(42);
  });

  it("normalizes Persian characters, digits, ZWNJ, and percent-encoded URLs consistently", () => {
    expect(normalizePersianText("كردستان يزد ۱۲۳ ١٢٣  می‌رود")).toBe(
      "کردستان یزد 123 123 می‌رود",
    );

    const urlA = normalizeUrlForComparison(
      "https://Example.IR/%D9%83%D9%81%D8%B4/?b=2&a=1#section",
    );
    const urlB = normalizeUrlForComparison(
      "https://example.ir/کفش?a=1&b=2",
    );
    expect(urlA).toBe(urlB);
  });
});
