import { join } from "node:path";
import type { FileManifestEntry, MigrationConfig, PocketBaseRecord, SourceRelationSummary } from "./types.js";
import { readJson, writeJson } from "./state.js";

interface LatestInspection {
  outputDir: string;
}

export async function selectSampleRecords(config: MigrationConfig): Promise<PocketBaseRecord[]> {
  const latest = await readJson<LatestInspection>(join(config.outputRoot, "latest-source-inspection.json"));
  const backup = await readJson<{ records: PocketBaseRecord[] }>(join(latest.outputDir, "source-records.json"));
  const relations = await readJson<SourceRelationSummary[]>(join(latest.outputDir, "source-relations.json"));
  const files = await readJson<FileManifestEntry[]>(join(latest.outputDir, "source-files-manifest.json"));
  const explicitIds = config.sampleIds?.split(",").map((id) => id.trim()).filter(Boolean);
  const selected = explicitIds?.length
    ? backup.records.filter((record) => explicitIds.includes(record.id)).slice(0, config.sampleSize)
    : chooseRepresentative(backup.records, relations, files, config.sampleSize);
  await writeJson(join(latest.outputDir, "sample-selection-report.json"), selected.map((record) => ({
    id: record.id,
    reason: reasonFor(record, relations, files),
    fields: Object.keys(record).sort(),
    relationFields: relations.filter((relation) => relation.usedIds.some((id) => Object.values(record).flat().map(String).includes(id))).map((relation) => relation.field),
    files: files.filter((file) => file.recordId === record.id).map((file) => ({ field: file.field, name: file.sourceName, size: file.sourceSize }))
  })));
  return selected;
}

function chooseRepresentative(records: PocketBaseRecord[], relations: SourceRelationSummary[], files: FileManifestEntry[], size: number): PocketBaseRecord[] {
  const fileRecordIds = new Set(files.map((file) => file.recordId));
  const relationIds = new Set(relations.flatMap((relation) => relation.usedIds));
  const hasRelation = (record: PocketBaseRecord) => Object.values(record).flat().some((value) => relationIds.has(String(value)));
  const picks: PocketBaseRecord[] = [];
  const simple = records.find((record) => !fileRecordIds.has(record.id) && !hasRelation(record));
  if (simple) picks.push(simple);
  const related = records.find((record) => hasRelation(record) && !picks.some((pick) => pick.id === record.id));
  if (related) picks.push(related);
  const withFile = records.find((record) => fileRecordIds.has(record.id) && !picks.some((pick) => pick.id === record.id));
  if (withFile) picks.push(withFile);
  for (const record of records) {
    if (picks.length >= size) break;
    if (!picks.some((pick) => pick.id === record.id)) picks.push(record);
  }
  return picks.slice(0, size);
}

function reasonFor(record: PocketBaseRecord, relations: SourceRelationSummary[], files: FileManifestEntry[]): string {
  const hasFiles = files.some((file) => file.recordId === record.id);
  const relationIds = new Set(relations.flatMap((relation) => relation.usedIds));
  const hasRelations = Object.values(record).flat().some((value) => relationIds.has(String(value)));
  if (!hasFiles && !hasRelations) return "simple record without detected files or relations";
  if (hasRelations && !hasFiles) return "record with relations";
  if (hasFiles) return "record with files or complex binary data";
  return "fallback representative record";
}
