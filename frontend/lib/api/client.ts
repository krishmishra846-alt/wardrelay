import type { Role } from "@/types/wardrelay";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") || "http://localhost:8000";

const ROLE_STORAGE_KEY = "wardrelay_demo_role";

export function getStoredDemoRole(): Role {
  if (typeof window === "undefined") return "administrator";
  const saved = window.localStorage.getItem(ROLE_STORAGE_KEY) as Role | null;
  return saved || "administrator";
}

export function setStoredDemoRole(role: Role): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(ROLE_STORAGE_KEY, role);
}

export function clearStoredDemoRole(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(ROLE_STORAGE_KEY);
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  roleOverride?: Role
): Promise<T> {
  const role = roleOverride || getStoredDemoRole();
  const headers = new Headers(options.headers || {});
  headers.set("X-Demo-Role", role);
  if (typeof window !== "undefined" && !headers.has("Authorization")) {
    const supabase = getSupabaseBrowserClient();
    if (supabase) {
      const { data } = await supabase.auth.getSession();
      if (data.session?.access_token) {
        headers.set("Authorization", `Bearer ${data.session.access_token}`);
      }
    }
  }
  if (!(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    cache: "no-store",
  });

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody?.detail) detail = errBody.detail;
    } catch {
      // ignore parse failure
    }
    throw new ApiError(res.status, detail);
  }

  return res.json() as Promise<T>;
}

export function getDocumentContentUrl(documentId: string): string {
  return `${API_BASE}/api/v1/documents/${documentId}/content`;
}
