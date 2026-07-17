import type { EndpointConfig, PocketBaseCollection, PocketBaseRecord } from "./types.js";
import { authenticate } from "./auth.js";
import { requestBinary, requestJson } from "./http-client.js";

interface ListResponse<T> {
  page: number;
  perPage: number;
  totalItems: number;
  totalPages: number;
  items: T[];
}

export class PocketBaseClient {
  private token?: string;

  constructor(
    private readonly endpoint: EndpointConfig,
    private readonly timeoutMs: number,
    private readonly retries: number
  ) {}

  get baseUrl(): string {
    return this.endpoint.url;
  }

  async ensureAuth(): Promise<void> {
    if (!this.token) this.token = await authenticate(this.endpoint, this.timeoutMs, this.retries);
  }

  async listCollections(): Promise<PocketBaseCollection[]> {
    await this.ensureAuth();
    return this.paginate<PocketBaseCollection>("/api/collections", 100);
  }

  async getCollection(nameOrId: string): Promise<PocketBaseCollection> {
    await this.ensureAuth();
    return requestJson<PocketBaseCollection>(`${this.baseUrl}/api/collections/${encodeURIComponent(nameOrId)}`, {
      timeoutMs: this.timeoutMs,
      retries: this.retries,
      token: this.token
    });
  }

  async listRecords(collection: string, perPage = 100): Promise<PocketBaseRecord[]> {
    await this.ensureAuth();
    return this.paginate<PocketBaseRecord>(`/api/collections/${encodeURIComponent(collection)}/records`, perPage);
  }

  async countRecords(collection: string): Promise<number> {
    await this.ensureAuth();
    const url = new URL(`${this.baseUrl}/api/collections/${encodeURIComponent(collection)}/records`);
    url.searchParams.set("page", "1");
    url.searchParams.set("perPage", "1");
    const response = await requestJson<ListResponse<PocketBaseRecord>>(url.toString(), {
      timeoutMs: this.timeoutMs,
      retries: this.retries,
      token: this.token
    });
    return response.totalItems;
  }

  async getRecord(collection: string, id: string): Promise<PocketBaseRecord | undefined> {
    await this.ensureAuth();
    try {
      return await requestJson<PocketBaseRecord>(`${this.baseUrl}/api/collections/${encodeURIComponent(collection)}/records/${encodeURIComponent(id)}`, {
        timeoutMs: this.timeoutMs,
        retries: this.retries,
        token: this.token
      });
    } catch (error) {
      if (error instanceof Error && /HTTP 404/.test(error.message)) return undefined;
      throw error;
    }
  }

  async createRecord(collection: string, body: Record<string, unknown> | FormData): Promise<PocketBaseRecord> {
    await this.ensureAuth();
    return requestJson<PocketBaseRecord>(`${this.baseUrl}/api/collections/${encodeURIComponent(collection)}/records`, {
      method: "POST",
      body: body instanceof FormData ? body : JSON.stringify(body),
      timeoutMs: this.timeoutMs,
      retries: this.retries,
      token: this.token
    });
  }

  fileUrl(collectionIdOrName: string, recordId: string, filename: string): string {
    return `${this.baseUrl}/api/files/${encodeURIComponent(collectionIdOrName)}/${encodeURIComponent(recordId)}/${encodeURIComponent(filename)}`;
  }

  async downloadFile(url: string): Promise<{ data: ArrayBuffer; contentType?: string; size: number }> {
    await this.ensureAuth();
    return requestBinary(url, { timeoutMs: this.timeoutMs, retries: this.retries, token: this.token });
  }

  private async paginate<T>(path: string, perPage: number): Promise<T[]> {
    const items: T[] = [];
    let page = 1;
    let totalPages = 1;
    do {
      const url = new URL(`${this.baseUrl}${path}`);
      url.searchParams.set("page", String(page));
      url.searchParams.set("perPage", String(perPage));
      const response = await requestJson<ListResponse<T>>(url.toString(), {
        timeoutMs: this.timeoutMs,
        retries: this.retries,
        token: this.token
      });
      items.push(...response.items);
      totalPages = response.totalPages || 1;
      page += 1;
    } while (page <= totalPages);
    return items;
  }
}
