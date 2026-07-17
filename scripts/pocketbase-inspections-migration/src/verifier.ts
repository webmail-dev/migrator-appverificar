import type { FieldMapping, MigrationState, PocketBaseRecord, RecordBackup } from "./types.js";
import { PocketBaseClient } from "./pocketbase-client.js";
import { comparableRecord } from "./transformer.js";
import { stableStringify } from "./normalization.js";

export async function verifyMigration(
  backup: RecordBackup,
  destination: PocketBaseClient,
  destinationCollection: string,
  mapping: FieldMapping,
  state: MigrationState
): Promise<MigrationState> {
  for (const source of backup.records) {
    const plan = state.records[source.id];
    const destinationId = plan?.destinationId ?? source.id;
    const destinationRecord = await destination.getRecord(destinationCollection, destinationId);
    if (!destinationRecord) {
      state.records[source.id] = { ...plan, sourceId: source.id, action: plan?.action ?? "blocked", logicalHash: backup.hashes[source.id], files: plan?.files ?? [], relations: plan?.relations ?? [], errors: [...(plan?.errors ?? []), "destination record not found during verify"], status: "failed" };
      continue;
    }
    const sourceComparable = comparableRecord(source as PocketBaseRecord, mapping);
    const destinationComparable = comparableRecord(destinationRecord, mapping);
    const matches = stableStringify(sourceComparable) === stableStringify(destinationComparable);
    state.records[source.id] = {
      ...plan,
      sourceId: source.id,
      destinationId: destinationRecord.id,
      action: plan?.action ?? "create",
      logicalHash: backup.hashes[source.id],
      files: plan?.files ?? [],
      relations: plan?.relations ?? [],
      errors: matches ? (plan?.errors ?? []) : [...(plan?.errors ?? []), "field verification mismatch"],
      status: matches ? (plan?.action === "already-migrated-identical" ? "already-existed-and-verified" : "verified") : "failed"
    };
  }
  return state;
}
