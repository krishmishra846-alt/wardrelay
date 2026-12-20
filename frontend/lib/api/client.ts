import { getSupabaseBrowserClient } from "@/lib/supabase/client";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/+$/, "") || "http://localhost:8000";

const DEMO_TOKEN_KEY = "wardrelay_demo_token";
const DEFAULT_TIMEOUT_MS = 25000;

export function setDemoToken(token: string): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.setItem(DEMO_TOKEN_KEY, token);
  const secureFlag = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `wardrelay_demo_active=1; path=/; max-age=${12 * 3600}; SameSite=Lax${secureFlag}`;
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
    this.name = "ApiError";
  }
}

export interface ApiFetchOptions extends RequestInit {
  timeoutMs?: number;
}

function defaultMessageForStatus(status: number): string {
  if (status === 401) return "Your session has expired. Sign in or relaunch the interactive demo.";
  if (status === 403) return "Permission denied for your current role.";
  if (status === 404) return "Requested record was not found or was removed.";
  if (status === 409) return "This item changed concurrently. Refresh and try again.";
  if (status === 429) return "Too many requests in a short window. Wait a moment and retry.";
  if (status >= 500) {
    return `Backend service temporarily unavailable (HTTP ${status}). Wait a moment and retry.`;
  }
  return `Request failed (${status})`;
}

export async function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, signal: callerSignal, ...fetchOptions } = options;
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const headers = new Headers(fetchOptions.headers || {});

  if (!(fetchOptions.body instanceof FormData) && !headers.has("Content-Type")) {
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

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${normalizedPath}`, {
      ...fetchOptions,
      headers,
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new ApiError(
        408,
        "Request timed out while waiting for the WardRelay backend (server may be waking up). Please retry."
      );
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiError(499, "Request was cancelled.");
    }
    throw new ApiError(
      0,
      "Cannot connect to WardRelay backend API. Check your network connection or wait a moment for the server to respond."
    );
  } finally {
    clearTimeout(timer);
    if (callerSignal) {
      callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }

  const rawText = await res.text().catch(() => "");
  let parsedBody: unknown = null;
  if (rawText) {
    try {
      parsedBody = JSON.parse(rawText);
    } catch {
      parsedBody = null;
    }
  }

  if (!res.ok) {
    const serverDetail =
      parsedBody && typeof parsedBody === "object" && "detail" in parsedBody
        ? String((parsedBody as { detail?: unknown }).detail || "").trim()
        : "";
    throw new ApiError(res.status, serverDetail || defaultMessageForStatus(res.status));
  }

  if (!rawText) {
    return {} as T;
  }
  if (parsedBody === null) {
    throw new ApiError(502, "Unexpected non-JSON response received from WardRelay API.");
  }
  return parsedBody as T;
}

export function getDocumentContentUrl(documentId: string): string {
  return `${API_BASE}/api/v1/documents/${documentId}/content`;
}
