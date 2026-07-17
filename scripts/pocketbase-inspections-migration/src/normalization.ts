import { createHash } from "node:crypto";
import type { PocketBaseRecord } from "./types.js";

const SYSTEM_FIELDS = new Set(["collectionId", "collectionName", "expand"]);

export function stableNormalize(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(stableNormalize);
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(object)
        .sort()
        .filter((key) => object[key] !== undefined)
        .map((key) => [key, stableNormalize(object[key])])
    );
  }
  return value;
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(stableNormalize(value));
}

export function sha256(value: string | Buffer | ArrayBuffer): string {
  return createHash("sha256").update(value instanceof ArrayBuffer ? Buffer.from(value) : value).digest("hex");
}

export function normalizeRecordForHash(record: PocketBaseRecord, ignored = SYSTEM_FIELDS): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (ignored.has(key)) continue;
    normalized[key] = value;
  }
  return stableNormalize(normalized) as Record<string, unknown>;
}

export function logicalRecordHash(record: PocketBaseRecord): string {
  return sha256(stableStringify(normalizeRecordForHash(record)));
}

export function diffRecords(source: Record<string, unknown>, destination: Record<string, unknown>): Record<string, { source: unknown; destination: unknown }> {
  const diffs: Record<string, { source: unknown; destination: unknown }> = {};
  const keys = new Set([...Object.keys(source), ...Object.keys(destination)]);
  for (const key of keys) {
    if (stableStringify(source[key]) !== stableStringify(destination[key])) {
      diffs[key] = { source: source[key], destination: destination[key] };
    }
  }
  return diffs;
}
