import type { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { verifySameOrigin } from "../lib/http";

function makeMockRequest(
  method: string,
  url: string,
  headersMap: Record<string, string>,
): NextRequest {
  return {
    method,
    nextUrl: new URL(url),
    headers: new Headers(headersMap),
  } as unknown as NextRequest;
}

describe("CSRF / Same-Origin protection", () => {
  it("allows GET requests and same-origin POST requests", () => {
    expect(
      verifySameOrigin(
        makeMockRequest("GET", "http://localhost:3000/api/sites", {
          origin: "https://evil.example",
        }),
      ),
    ).toBe(true);

    expect(
      verifySameOrigin(
        makeMockRequest("POST", "http://localhost:3000/api/sites", {
          origin: "http://localhost:3000",
        }),
      ),
    ).toBe(true);
  });

  it("rejects cross-origin POST requests and cross-site Sec-Fetch-Site headers", () => {
    expect(
      verifySameOrigin(
        makeMockRequest("POST", "http://localhost:3000/api/sites", {
          origin: "https://attacker.example",
        }),
      ),
    ).toBe(false);

    expect(
      verifySameOrigin(
        makeMockRequest("DELETE", "http://localhost:3000/api/workspaces/current", {
          "sec-fetch-site": "cross-site",
        }),
      ),
    ).toBe(false);
  });
});
