import type { FieldMapping, PocketBaseRecord, RecordPlan } from "./types.js";
import { diffRecords, logicalRecordHash, stableStringify } from "./normalization.js";
import { comparableRecord } from "./transformer.js";
import { PocketBaseClient } from "./pocketbase-client.js";

export async function planRecord(source: PocketBaseRecord, destination: PocketBaseClient, destinationCollection: string, mapping: FieldMapping): Promise<RecordPlan> {
  const logicalHash = logicalRecordHash(source);
  const existingById = await destination.getRecord(destinationCollection, source.id);
  if (!existingById) {
    return { sourceId: source.id, action: "create", logicalHash, files: [], relations: [], errors: [] };
  }
  const sourceComparable = comparableRecord(source, mapping);
  const destComparable = comparableRecord(existingById, mapping);
  const identical = stableStringify(sourceComparable) === stableStringify(destComparable);
  return {
    sourceId: source.id,
    destinationId: existingById.id,
    action: identical ? "already-migrated-identical" : "already-exists-different",
    logicalHash,
    files: [],
    relations: [],
    diffs: identical ? undefined : diffRecords(sourceComparable, destComparable),
    errors: identical ? [] : ["destination record with same id differs"]
  };
}
