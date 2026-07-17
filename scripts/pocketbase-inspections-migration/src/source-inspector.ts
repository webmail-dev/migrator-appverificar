import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import type {
  FieldMapping,
  FieldUsageSummary,
  FileManifestEntry,
  MigrationConfig,
  PocketBaseCollection,
  PocketBaseRecord,
  RecordBackup,
  SourceRelationSummary
} from "./types.js";
import { PocketBaseClient } from "./pocketbase-client.js";
import { fieldsOf, findInspectionCandidates } from "./schema-inspector.js";
import { logicalRecordHash, sha256, stableStringify } from "./normalization.js";
import { detectFileEntries, checkFiles } from "./file-migrator.js";
import { runId, sourceSetHash, writeJson } from "./state.js";
import { updateStatus } from "./status-manager.js";
import { discoverCollections } from "./collection-discovery.js";
import { resolveDependencyGraph } from "./dependency-resolver.js";
import { buildCollectionSchemaArtifact, writeCollectionSchemaArtifacts } from "./schema-artifacts.js";

export interface SourceInspectionResult {
  outputDir: string;
  sourceCollection: PocketBaseCollection;
  sourceRecords: PocketBaseRecord[];
  backup: RecordBackup;
  relatedCollections: PocketBaseCollection[];
  relationSummaries: SourceRelationSummary[];
  fileManifest: FileManifestEntry[];
  fieldUsage: FieldUsageSummary[];
  proposedSchema: Record<string, unknown>;
}

export async function inspectSourceOnly(config: MigrationConfig, sourceClient: PocketBaseClient, destinationCollections: PocketBaseCollection[] = []): Promise<SourceInspectionResult> {
  const sourceCollections = await sourceClient.listCollections();
  await writeDiscoveryArtifacts(config, sourceClient, sourceCollections, destinationCollections);
  const sourceCollection = await resolveSourceCollection(config, sourceClient, sourceCollections);
  const sourceRecords = await sourceClient.listRecords(sourceCollection.name);
  const backup: RecordBackup = {
    total: sourceRecords.length,
    ids: sourceRecords.map((record) => record.id),
    records: sourceRecords,
    hashes: Object.fromEntries(sourceRecords.map((record) => [record.id, logicalRecordHash(record)]))
  };
  const outputDir = join(config.outputRoot, runId());
  const relatedCollections = collectRelatedCollections(sourceCollection, sourceCollections);
  const relationSummaries = await summarizeRelations(sourceCollection, sourceRecords, sourceClient, sourceCollections, destinationCollections);
  const syntheticMapping: FieldMapping = {
    sourceCollection: sourceCollection.name,
    destinationCollection: sourceCollection.name,
    schemaHash: sha256(stableStringify(fieldsOf(sourceCollection))),
    blockers: [],
    fields: Object.fromEntries(fieldsOf(sourceCollection).map((field) => [field.name, {
      source: field.name,
      destination: field.name,
      strategy: field.type === "file" ? "download-and-upload" : field.type === "relation" ? "relation-map" : "copy",
      compatible: true,
      sourceType: field.type,
      destinationType: field.type
    }]))
  };
  const detectedFiles = detectFileEntries(sourceRecords, sourceCollection, sourceClient, syntheticMapping);
  const fileManifest = await checkFiles(sourceClient, detectedFiles, join(config.tmpRoot, runId()), config.downloadFiles);
  const fieldUsage = summarizeFieldUsage(sourceCollection, sourceRecords);
  const proposedSchema = buildProposedSchema(sourceCollection, relatedCollections, relationSummaries);

  await writeJson(join(outputDir, "source-schema.json"), sourceCollection);
  await writeJson(join(outputDir, "source-records.json"), backup);
  await writeJson(join(outputDir, "source-relations.json"), relationSummaries);
  await writeJson(join(outputDir, "source-files-manifest.json"), fileManifest);
  await writeJson(join(outputDir, "source-field-usage.json"), fieldUsage);
  await writeJson(join(outputDir, "source-dependent-collections.json"), relatedCollections);
  await writeJson(join(outputDir, "source-api-rules.json"), apiRules(sourceCollection, relatedCollections));
  await writeJson(join(outputDir, "proposed-destination-api-rules.json"), proposedRules(sourceCollection, relatedCollections));
  await writeJson(join(outputDir, "proposed-destination-schema.json"), proposedSchema);
  await writeJson(join(outputDir, "latest-source-inspection.json"), { outputDir, sourceCollection: sourceCollection.name, total: backup.total });
  await writeJson(join(config.outputRoot, "latest-source-inspection.json"), { outputDir, sourceCollection: sourceCollection.name, total: backup.total });
  await writeFile(join(outputDir, "proposed-migration-plan.md"), migrationPlanMarkdown(sourceCollection, backup.total, relationSummaries, fileManifest, fieldUsage), "utf8");
  await updateStatus(config, {
    source: { url: config.source.url, version: "0.19.0", collection: sourceCollection.name, recordCount: backup.total },
    lastBlockingReason: destinationCollections.some((collection) => collection.name === sourceCollection.name) ? null : "Destination collection not found",
    nextActions: [
      "Review proposed-destination-schema.json",
      "Generate pb_migrations",
      "Validate generated migrations with an isolated local PocketBase instance",
      "Run local sample migration only"
    ]
  });
  return { outputDir, sourceCollection, sourceRecords, backup, relatedCollections, relationSummaries, fileManifest, fieldUsage, proposedSchema };
}

export async function discoverSourceCollections(config: MigrationConfig, sourceClient: PocketBaseClient, destinationCollections: PocketBaseCollection[] = []): Promise<{ outputDir: string; collections: Awaited<ReturnType<typeof discoverCollections>>["collections"] }> {
  const sourceCollections = await sourceClient.listCollections();
  const outputDir = await writeDiscoveryArtifacts(config, sourceClient, sourceCollections, destinationCollections);
  const discovery = await discoverCollections(config, sourceClient, destinationCollections);
  await updateStatus(config, {
    source: { url: config.source.url, version: "unknown", collection: "multiple", recordCount: discovery.collections.reduce((sum, collection) => sum + (collection.recordCount ?? 0), 0) },
    lastBlockingReason: null,
    nextActions: [
      "Seleccionar colecciones migrables",
      "Generar esquemas seleccionados",
      "Comparar con destino",
      "Ejecutar dry run antes de escribir"
    ]
  });
  return { outputDir, collections: discovery.collections };
}

async function writeDiscoveryArtifacts(
  config: MigrationConfig,
  sourceClient: PocketBaseClient,
  sourceCollections: PocketBaseCollection[],
  destinationCollections: PocketBaseCollection[]
): Promise<string> {
  const outputDir = join(config.outputRoot, runId());
  const discovery = await discoverCollections(config, sourceClient, destinationCollections);
  const migrable = sourceCollections.filter((collection) => discovery.collections.some((item) => item.name === collection.name && item.migrable));
  const graph = resolveDependencyGraph(migrable);
  const selectedNames = config.selectedCollections.length > 0 ? config.selectedCollections : migrable.map((collection) => collection.name);
  const selectedCollections = migrable.filter((collection) => selectedNames.includes(collection.name));
  const artifacts = selectedCollections.map((collection) => buildCollectionSchemaArtifact(collection, migrable));

  await writeJson(join(outputDir, "collections.json"), discovery);
  await writeJson(join(outputDir, "dependency-graph.json"), graph);
  await writeJson(join(outputDir, "latest-collections-discovery.json"), { outputDir, collections: discovery.collections.length, selected: selectedCollections.map((collection) => collection.name) });
  await writeJson(join(config.outputRoot, "latest-collections-discovery.json"), { outputDir, collections: discovery.collections.length, selected: selectedCollections.map((collection) => collection.name) });
  if (artifacts.length > 0) await writeCollectionSchemaArtifacts(outputDir, artifacts);
  await writeJson(join(outputDir, "manifest.json"), {
    runId: outputDir.split("/").pop(),
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    source: { url: config.source.url },
    destination: { url: config.destination.url },
    collections: selectedCollections.map((collection) => collection.name),
    order: graph.order,
    dryRun: false,
    result: "inspected",
    recordCounts: Object.fromEntries(discovery.collections.map((collection) => [collection.name, collection.recordCount])),
    errors: [],
    warnings: discovery.collections.filter((collection) => !collection.migrable).map((collection) => ({ collection: collection.name, message: collection.excludedReason }))
  });
  return outputDir;
}

async function resolveSourceCollection(config: MigrationConfig, sourceClient: PocketBaseClient, sourceCollections: PocketBaseCollection[]): Promise<PocketBaseCollection> {
  if (config.sourceCollection) return sourceClient.getCollection(config.sourceCollection);
  const counts = new Map<string, number>();
  for (const collection of sourceCollections) {
    if (collection.type === "auth" || collection.name.startsWith("_")) continue;
    try {
      counts.set(collection.name, await sourceClient.countRecords(collection.name));
    } catch {
      counts.set(collection.name, 0);
    }
  }
  const candidates = findInspectionCandidates(sourceCollections, counts, config.expectedApproximateCount);
  const tolerance = Math.max(10, Math.ceil(config.expectedApproximateCount * 0.15));
  const countMatched = candidates.filter((collection) => Math.abs((counts.get(collection.name) ?? 0) - config.expectedApproximateCount) <= tolerance);
  if (candidates.length !== 1 && countMatched.length !== 1) {
    throw new Error(`Expected exactly one source inspection collection candidate, found ${candidates.length}: ${candidates.map((collection) => `${collection.name}(${counts.get(collection.name) ?? 0})`).join(", ")}`);
  }
  return countMatched[0] ?? candidates[0]!;
}

function collectRelatedCollections(sourceCollection: PocketBaseCollection, sourceCollections: PocketBaseCollection[]): PocketBaseCollection[] {
  const byId = new Map(sourceCollections.map((collection) => [collection.id, collection]));
  const related = new Map<string, PocketBaseCollection>();
  for (const field of fieldsOf(sourceCollection).filter((field) => field.type === "relation")) {
    const id = String(field.collectionId ?? field.options?.collectionId ?? "");
    const collection = byId.get(id);
    if (collection) related.set(collection.id, collection);
  }
  return [...related.values()];
}

async function summarizeRelations(
  sourceCollection: PocketBaseCollection,
  records: PocketBaseRecord[],
  sourceClient: PocketBaseClient,
  sourceCollections: PocketBaseCollection[],
  destinationCollections: PocketBaseCollection[]
): Promise<SourceRelationSummary[]> {
  const byId = new Map(sourceCollections.map((collection) => [collection.id, collection]));
  const destinationNames = new Set(destinationCollections.map((collection) => collection.name));
  const summaries: SourceRelationSummary[] = [];
  for (const field of fieldsOf(sourceCollection).filter((candidate) => candidate.type === "relation")) {
    const relatedCollectionId = String(field.collectionId ?? field.options?.collectionId ?? "");
    const relatedCollection = byId.get(relatedCollectionId);
    const usedIds = [...new Set(records.flatMap((record) => {
      const value = record[field.name];
      if (Array.isArray(value)) return value.map(String).filter(Boolean);
      return value ? [String(value)] : [];
    }))].sort();
    let found = 0;
    if (relatedCollection) {
      for (const id of usedIds) {
        if (await sourceClient.getRecord(relatedCollection.name, id)) found += 1;
      }
    }
    summaries.push({
      field: field.name,
      multiple: Number(field.maxSelect ?? field.options?.maxSelect ?? 1) !== 1,
      required: Boolean(field.required),
      relatedCollectionId,
      relatedCollectionName: relatedCollection?.name ?? relatedCollectionId,
      usedIds,
      usedCount: usedIds.length,
      relatedRecordsFound: found,
      destinationCollectionExists: relatedCollection ? destinationNames.has(relatedCollection.name) : false,
      shouldCreateCollection: relatedCollection ? !destinationNames.has(relatedCollection.name) : true,
      shouldMigrateRecords: usedIds.length > 0,
      canCreateFirstWithoutData: !field.required || usedIds.length === 0,
      canPostponeTemporarily: !field.required
    });
  }
  return summaries;
}

function summarizeFieldUsage(collection: PocketBaseCollection, records: PocketBaseRecord[]): FieldUsageSummary[] {
  return fieldsOf(collection).map((field) => {
    const values = records.map((record) => record[field.name]);
    const empty = values.filter(isEmpty).length;
    const distinct = new Set(values.filter((value) => !isEmpty(value)).map((value) => stableStringify(value)));
    return {
      name: field.name,
      type: field.type,
      required: Boolean(field.required),
      presentCount: values.filter((value) => value !== undefined).length,
      emptyCount: empty,
      nonEmptyCount: records.length - empty,
      distinctCount: distinct.size,
      sampleValues: [...distinct].slice(0, 10).map((value) => JSON.parse(value) as unknown)
    };
  });
}

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
}

function buildProposedSchema(sourceCollection: PocketBaseCollection, relatedCollections: PocketBaseCollection[], relations: SourceRelationSummary[]): Record<string, unknown> {
  return {
    collections: [sourceCollection, ...relatedCollections].map((collection) => ({
      sourceId: collection.id,
      name: collection.name,
      type: collection.type ?? "base",
      fields: fieldsOf(collection),
      indexes: collection.indexes ?? [],
      rules: apiRules(collection, [])
    })),
    dependencyGraph: {
      [sourceCollection.name]: relations.map((relation) => relation.relatedCollectionName)
    },
    relationStrategy: "create collections first, then add relation fields with deterministic collection IDs"
  };
}

function apiRules(collection: PocketBaseCollection, related: PocketBaseCollection[]): Record<string, unknown> {
  const rules = (item: PocketBaseCollection) => ({
    collection: item.name,
    listRule: item.listRule ?? null,
    viewRule: item.viewRule ?? null,
    createRule: item.createRule ?? null,
    updateRule: item.updateRule ?? null,
    deleteRule: item.deleteRule ?? null
  });
  return { collections: [rules(collection), ...related.map(rules)] };
}

function proposedRules(collection: PocketBaseCollection, related: PocketBaseCollection[]): Record<string, unknown> {
  const rules = (item: PocketBaseCollection) => ({
    collection: item.name,
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    note: "null keeps access restricted to superusers; empty string is not used because it would be public"
  });
  return { collections: [rules(collection), ...related.map(rules)] };
}

function migrationPlanMarkdown(collection: PocketBaseCollection, total: number, relations: SourceRelationSummary[], files: FileManifestEntry[], usage: FieldUsageSummary[]): string {
  const relationRows = relations.map((relation) => `| ${relation.field} | ${relation.relatedCollectionName} | ${relation.usedCount} | ${relation.required ? "yes" : "no"} | ${relation.shouldCreateCollection ? "yes" : "no"} |`).join("\n");
  const fileRows = files.map((file) => `| ${file.recordId} | ${file.field} | ${file.sourceName} | ${file.sourceSize ?? ""} | ${file.status} |`).join("\n");
  const unused = usage.filter((field) => field.nonEmptyCount === 0).map((field) => field.name).join(", ") || "none";
  return `# Proposed migration plan

Source collection: ${collection.name}
Records: ${total}
Fields: ${fieldsOf(collection).length}
Unused fields: ${unused}

## Dependency graph

${relations.map((relation) => `${relation.relatedCollectionName}\n  -> ${collection.name} (${relation.field})`).join("\n") || "No relation fields detected."}

## Relations

| Field | Related collection | Used IDs | Required | Create collection |
|---|---|---:|---|---|
${relationRows}

## Files

| Record | Field | File | Size | Status |
|---|---|---|---:|---|
${fileRows}

## Execution strategy

1. Generate PocketBase v0.39.x migrations with restrictive API rules.
2. Apply migrations to isolated local pb_data only.
3. Run sample migration with maximum 3 representative records.
4. Verify data and files before any remote schema or data write.
`;
}
