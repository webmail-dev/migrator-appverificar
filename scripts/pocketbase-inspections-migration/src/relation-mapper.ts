import type { FieldMapping, PocketBaseCollection, PocketBaseRecord, RelationIssue } from "./types.js";
import { fieldsOf } from "./schema-inspector.js";
import { PocketBaseClient } from "./pocketbase-client.js";

export async function inspectRelations(
  records: PocketBaseRecord[],
  sourceCollection: PocketBaseCollection,
  destination: PocketBaseClient,
  mapping: FieldMapping
): Promise<RelationIssue[]> {
  const issues: RelationIssue[] = [];
  const relationFields = fieldsOf(sourceCollection).filter((field) => field.type === "relation");
  const cache = new Map<string, boolean>();

  for (const record of records) {
    for (const field of relationFields) {
      const entry = mapping.fields[field.name];
      if (!entry || entry.strategy !== "relation-map") continue;
      const relatedCollection = String(field.collectionId ?? field.options?.collectionId ?? "");
      const raw = record[field.name];
      const values = Array.isArray(raw) ? raw : raw ? [raw] : [];
      if (values.length === 0) {
        issues.push({ recordId: record.id, field: field.name, sourceRelationId: "", relatedCollection, status: "empty" });
        continue;
      }
      for (const value of values) {
        const sourceRelationId = String(value);
        const cacheKey = `${relatedCollection}:${sourceRelationId}`;
        let exists = cache.get(cacheKey);
        if (exists === undefined) {
          exists = Boolean(await destination.getRecord(relatedCollection, sourceRelationId));
          cache.set(cacheKey, exists);
        }
        issues.push({
          recordId: record.id,
          field: field.name,
          sourceRelationId,
          relatedCollection,
          status: exists ? "resolved" : "pending",
          destinationRelationId: exists ? sourceRelationId : undefined
        });
      }
    }
  }
  return issues;
}
