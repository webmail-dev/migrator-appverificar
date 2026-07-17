import type { FieldMapping, PocketBaseRecord } from "./types.js";
import { normalizeRecordForHash } from "./normalization.js";

export function transformRecord(source: PocketBaseRecord, mapping: FieldMapping, preserveId: boolean): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  if (preserveId) result.id = source.id;
  for (const [sourceName, entry] of Object.entries(mapping.fields)) {
    if (!entry.source || !entry.destination) continue;
    if (entry.strategy === "ignore-system-field" || entry.strategy === "manual-review" || entry.strategy === "unsupported") continue;
    if (entry.strategy === "download-and-upload") continue;
    if (!(sourceName in source)) continue;
    result[entry.destination] = convertValue(source[sourceName], entry.destinationType);
  }
  return result;
}

export function comparableRecord(record: PocketBaseRecord, mapping: FieldMapping): Record<string, unknown> {
  const comparable: Record<string, unknown> = {};
  for (const [sourceName, entry] of Object.entries(mapping.fields)) {
    if (!entry.source || !entry.destination) continue;
    if (!["copy", "rename", "convert", "relation-map"].includes(entry.strategy)) continue;
    comparable[entry.destination] = record[sourceName];
  }
  return normalizeRecordForHash(comparable as PocketBaseRecord, new Set()) as Record<string, unknown>;
}

function convertValue(value: unknown, destinationType?: string): unknown {
  if (value === undefined) return undefined;
  if (destinationType === "text" && typeof value === "number") return String(value);
  return value;
}
