import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assertPublicHttpUrl,
  isBlockedIpAddress,
  safeFetch,
  SsrfPolicyError,
} from "@seo-engine/core";

describe("SSRF-Hardened Safe Fetch", () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/redirect-metadata") {
        res.statusCode = 302;
        res.setHeader("Location", "http://169.254.169.254/latest/meta-data");
        res.end();
        return;
      }
      if (req.url === "/redirect-internal-dns") {
        res.statusCode = 302;
        res.setHeader("Location", "http://internal-dns.example/secret");
        res.end();
        return;
      }
      if (req.url === "/loop-a") {
        res.statusCode = 302;
        res.setHeader("Location", "/loop-b");
        res.end();
        return;
      }
      if (req.url === "/loop-b") {
        res.statusCode = 302;
        res.setHeader("Location", "/loop-a");
        res.end();
        return;
      }
      if (req.url === "/oversized") {
        res.statusCode = 200;
        res.end(Buffer.alloc(4096, "A"));
        return;
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/plain");
      res.end("ok");
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("blocks direct loopback requests by default", async () => {
    await expect(safeFetch(`${baseUrl}/`)).rejects.toBeInstanceOf(
      SsrfPolicyError,
    );
  });

  it("blocks DNS rebinding resolving a public hostname to private or metadata IPs", async () => {
    await expect(
      safeFetch("https://rebind.example.ir/", {
        dnsLookup: async () => [{ address: "169.254.169.254", family: 4 }],
      }),
    ).rejects.toBeInstanceOf(SsrfPolicyError);

    await expect(
      safeFetch("https://rebind6.example.ir/", {
        dnsLookup: async () => [{ address: "::1", family: 6 }],
      }),
    ).rejects.toBeInstanceOf(SsrfPolicyError);
  });

  it("blocks redirect hops pointing to cloud metadata or internal networks", async () => {
    const port = new URL(baseUrl).port;
    await expect(
      safeFetch(`http://public-test.example:${port}/redirect-metadata`, {
        validateInitialUrl: assertPublicHttpUrl,
        dnsLookup: async (host) => {
          if (host === "public-test.example") {
            return [{ address: "127.0.0.1", family: 4 }];
          }
          return [{ address: "169.254.169.254", family: 4 }];
        },
        isBlockedIp: (ip) =>
          ip !== "127.0.0.1" ? isBlockedIpAddress(ip) : false,
      }),
    ).rejects.toBeInstanceOf(SsrfPolicyError);

    await expect(
      safeFetch(`http://public-test.example:${port}/redirect-internal-dns`, {
        validateInitialUrl: assertPublicHttpUrl,
        dnsLookup: async (host) => {
          if (host === "public-test.example") {
            return [{ address: "127.0.0.1", family: 4 }];
          }
          return [{ address: "10.0.0.5", family: 4 }];
        },
        isBlockedIp: (ip) =>
          ip !== "127.0.0.1" ? isBlockedIpAddress(ip) : false,
      }),
    ).rejects.toBeInstanceOf(SsrfPolicyError);
  });

  it("detects redirect loops and enforces response byte caps", async () => {
    const port = new URL(baseUrl).port;
    const loopRes = await safeFetch(`http://127.0.0.1:${port}/loop-a`, {
      validateInitialUrl: (raw) => new URL(raw),
      isBlockedIp: (ip) => (ip === "127.0.0.1" ? false : isBlockedIpAddress(ip)),
    });

    expect(loopRes.redirectLoopDetected).toBe(true);
    expect(loopRes.redirectChain.length).toBeGreaterThanOrEqual(2);

    await expect(
      safeFetch(`http://127.0.0.1:${port}/oversized`, {
        maxBytes: 512,
        maxRetries: 0,
        validateInitialUrl: (raw) => new URL(raw),
        isBlockedIp: (ip) =>
          ip === "127.0.0.1" ? false : isBlockedIpAddress(ip),
      }),
    ).rejects.toThrow(/حجم پاسخ/);
  });
});
