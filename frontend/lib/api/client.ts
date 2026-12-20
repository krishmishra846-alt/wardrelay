import { getSupabaseBrowserClient } from "@/lib/supabase/client";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") || "http://localhost:8000";

const DEMO_TOKEN_KEY = "wardrelay_demo_token";

export function setDemoToken(token: string): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.setItem(DEMO_TOKEN_KEY, token);
  document.cookie = `wardrelay_demo_active=1; path=/; max-age=${12 * 3600}; SameSite=Lax`;
}

export function getDemoToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.sessionStorage.getItem(DEMO_TOKEN_KEY);
}

export function clearDemoToken(): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.removeItem(DEMO_TOKEN_KEY);
  document.cookie = "wardrelay_demo_active=; path=/; max-age=0";
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  if (typeof window !== "undefined") {
    let hasRealAuth = false;
    const supabase = getSupabaseBrowserClient();
    if (supabase) {
      const { data } = await supabase.auth.getSession();
      if (data.session?.access_token) {
        headers.set("Authorization", `Bearer ${data.session.access_token}`);
        hasRealAuth = true;
      }
    }
    if (!hasRealAuth) {
      const demoToken = getDemoToken();
      if (demoToken) {
        headers.set("X-Judge-Demo-Token", demoToken);
      }
    }
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: "include",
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
