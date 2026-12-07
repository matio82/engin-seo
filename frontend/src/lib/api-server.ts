import { cookies } from "next/headers";

export function getServerApiBaseUrl(): string {
  const raw =
    process.env.API_BASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_API_BASE_URL?.trim() ||
    "http://localhost:4000";
  return raw.replace(/\/+$/, "");
}

export async function fetchBackendApi<T>(
  path: string,
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const cookieStore = await cookies();
  const cookieHeader = cookieStore
    .getAll()
    .map((c) => `${c.name}=${encodeURIComponent(c.value)}`)
    .join("; ");

  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  try {
    const res = await fetch(`${getServerApiBaseUrl()}${normalizedPath}`, {
      method: "GET",
      headers: cookieHeader ? { cookie: cookieHeader } : {},
      cache: "no-store",
    });
    if (!res.ok) {
      return { ok: false, status: res.status, data: null };
    }
    const data = (await res.json()) as T;
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: 503, data: null };
  }
}

export interface FrontendSessionContext {
  user: {
    id: string;
    email: string;
    fullName: string;
  };
  workspace: {
    id: string;
    name: string;
    slug: string;
    maxZipSizeMb: number;
  };
  scope: {
    userId: string;
    workspaceId: string;
    role: "owner" | "admin" | "member" | "viewer";
  };
}

export async function getServerSession(): Promise<FrontendSessionContext | null> {
  const res = await fetchBackendApi<FrontendSessionContext>("/api/me");
  if (!res.ok || !res.data) {
    return null;
  }
  return res.data;
}
