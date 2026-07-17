import type { HealthResult } from "./types.js";

export class HttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body: unknown,
    public readonly url: string
  ) {
    super(message);
  }
}

export interface RequestOptions {
  method?: string;
  headers?: HeadersInit;
  body?: BodyInit | null;
  timeoutMs: number;
  retries: number;
  token?: string;
}

function isTransient(status: number): boolean {
  return [408, 429, 500, 502, 503, 504].includes(status);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function requestJson<T>(url: string, options: RequestOptions): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.token) headers.set("Authorization", `Bearer ${options.token}`);
  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  let lastError: unknown;
  for (let attempt = 0; attempt <= options.retries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs);
    try {
      const response = await fetch(url, {
        method: options.method ?? "GET",
        headers,
        body: options.body,
        redirect: "follow",
        signal: controller.signal
      });
      const text = await response.text();
      const body = text ? JSON.parse(text) as unknown : null;
      if (!response.ok) {
        if (isTransient(response.status) && attempt < options.retries) {
          await sleep(Math.min(30_000, 500 * 2 ** attempt));
          continue;
        }
        throw new HttpError(`HTTP ${response.status} ${response.statusText}`, response.status, body, url);
      }
      return body as T;
    } catch (error) {
      lastError = error;
      if (error instanceof HttpError && !isTransient(error.status)) throw error;
      if (attempt >= options.retries) break;
      await sleep(Math.min(30_000, 500 * 2 ** attempt));
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function requestBinary(url: string, options: RequestOptions): Promise<{ data: ArrayBuffer; contentType?: string; size: number }> {
  const headers = new Headers(options.headers);
  if (options.token) headers.set("Authorization", `Bearer ${options.token}`);
  let lastError: unknown;
  for (let attempt = 0; attempt <= options.retries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs);
    try {
      const response = await fetch(url, { headers, signal: controller.signal });
      if (!response.ok) {
        if (isTransient(response.status) && attempt < options.retries) {
          await sleep(Math.min(30_000, 500 * 2 ** attempt));
          continue;
        }
        throw new HttpError(`HTTP ${response.status} ${response.statusText}`, response.status, await response.text(), url);
      }
      const data = await response.arrayBuffer();
      return { data, contentType: response.headers.get("content-type") ?? undefined, size: data.byteLength };
    } catch (error) {
      lastError = error;
      if (error instanceof HttpError && !isTransient(error.status)) throw error;
      if (attempt >= options.retries) break;
      await sleep(Math.min(30_000, 500 * 2 ** attempt));
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function health(label: string, baseUrl: string, timeoutMs: number): Promise<HealthResult> {
  const start = performance.now();
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/api/health`, { redirect: "follow", signal: controller.signal });
    clearTimeout(timeout);
    const body = await response.json().catch(() => ({})) as Record<string, unknown>;
    return {
      label,
      url: `${baseUrl}/api/health`,
      status: response.status,
      ok: response.ok,
      responseMs: Math.round(performance.now() - start),
      redirected: response.redirected,
      finalUrl: response.url,
      version: typeof body.version === "string" ? body.version : undefined
    };
  } catch (error) {
    return {
      label,
      url: `${baseUrl}/api/health`,
      status: 0,
      ok: false,
      responseMs: Math.round(performance.now() - start),
      redirected: false,
      finalUrl: `${baseUrl}/api/health`,
      tlsError: error instanceof Error && /certificate|TLS|SSL/i.test(error.message) ? error.message : undefined,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}
