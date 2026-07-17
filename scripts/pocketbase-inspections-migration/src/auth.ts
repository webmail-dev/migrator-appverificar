import type { EndpointConfig } from "./types.js";
import { requestJson } from "./http-client.js";

interface AuthResponse {
  token?: string;
  admin?: unknown;
  record?: unknown;
}

const AUTH_ENDPOINTS = [
  "/api/collections/_superusers/auth-with-password",
  "/api/admins/auth-with-password",
  "/api/admins/authWithPassword"
];

export async function authenticate(endpoint: EndpointConfig, timeoutMs: number, retries: number): Promise<string> {
  if (endpoint.authToken) return endpoint.authToken;
  if (!endpoint.email || !endpoint.password) {
    throw new Error(`${endpoint.label}: missing auth token or email/password credentials`);
  }
  const body = JSON.stringify({ identity: endpoint.email, email: endpoint.email, password: endpoint.password });
  const errors: string[] = [];
  for (const path of AUTH_ENDPOINTS) {
    try {
      const response = await requestJson<AuthResponse>(`${endpoint.url}${path}`, {
        method: "POST",
        body,
        timeoutMs,
        retries
      });
      if (response.token) return response.token;
      errors.push(`${path}: no token in response`);
    } catch (error) {
      errors.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`${endpoint.label}: authentication failed on all known admin/superuser endpoints: ${errors.join("; ")}`);
}
