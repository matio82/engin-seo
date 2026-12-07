export interface CookieOptions {
  httpOnly?: boolean;
  sameSite?: "lax" | "strict" | "none";
  secure?: boolean;
  path?: string;
  maxAge?: number;
}

function parseCookieHeader(cookieHeader: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      map.set(key, decodeURIComponent(val));
    } catch {
      map.set(key, val);
    }
  }
  return map;
}

function serializeSetCookie(
  name: string,
  value: string,
  options: CookieOptions = {},
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path ?? "/"}`);
  if (typeof options.maxAge === "number") {
    parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAge))}`);
  }
  if (options.httpOnly) parts.push("HttpOnly");
  if (options.secure) parts.push("Secure");
  if (options.sameSite) {
    const capitalized =
      options.sameSite === "none"
        ? "None"
        : options.sameSite === "strict"
          ? "Strict"
          : "Lax";
    parts.push(`SameSite=${capitalized}`);
  }
  return parts.join("; ");
}

export class NextRequest extends Request {
  readonly nextUrl: URL;
  readonly cookies: {
    get: (name: string) => { name: string; value: string } | undefined;
  };

  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, init);
    this.nextUrl = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url,
    );
    const parsed = parseCookieHeader(this.headers.get("cookie"));
    this.cookies = {
      get: (name: string) => {
        const value = parsed.get(name);
        return value !== undefined ? { name, value } : undefined;
      },
    };
  }
}

export class NextResponse extends Response {
  readonly cookies: {
    set: (name: string, value: string, options?: CookieOptions) => void;
    delete: (name: string) => void;
  };

  constructor(body?: BodyInit | null, init?: ResponseInit) {
    super(body, init);
    const headersRef = this.headers;
    this.cookies = {
      set: (name: string, value: string, options?: CookieOptions) => {
        headersRef.append("set-cookie", serializeSetCookie(name, value, options));
      },
      delete: (name: string) => {
        headersRef.append(
          "set-cookie",
          serializeSetCookie(name, "", { path: "/", maxAge: 0 }),
        );
      },
    };
  }

  static override json(data: unknown, init?: ResponseInit): NextResponse {
    const headers = new Headers(init?.headers);
    if (!headers.has("content-type")) {
      headers.set("content-type", "application/json; charset=utf-8");
    }
    return new NextResponse(JSON.stringify(data), {
      ...init,
      headers,
    });
  }

  static override redirect(url: string | URL, status = 307): NextResponse {
    return new NextResponse(null, {
      status,
      headers: {
        location: url.toString(),
      },
    });
  }
}

/**
 * Schedules a non-blocking background task after the HTTP response is sent.
 * Uses Vercel Fluid Compute waitUntil when available, falling back to microtask.
 */
export function after(task: () => void | Promise<void>): void {
  const promise = Promise.resolve()
    .then(task)
    .catch((err) => {
      console.error(
        "[api:after] Background task failed:",
        err instanceof Error ? err.message : err,
      );
    });

  const ctxSymbol = Symbol.for("@vercel/request-context");
  const vercelCtx = (
    globalThis as Record<symbol, { get?: () => { waitUntil?: (p: Promise<unknown>) => void } }>
  )[ctxSymbol]?.get?.();

  if (typeof vercelCtx?.waitUntil === "function") {
    vercelCtx.waitUntil(promise);
  }
}
