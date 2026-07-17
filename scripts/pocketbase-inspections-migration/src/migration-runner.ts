import { mkdir, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Command, FieldMapping, MigrationConfig, MigrationState, PocketBaseCollection, RecordBackup, RecordPlan } from "./types.js";
import { health } from "./http-client.js";
import { PocketBaseClient } from "./pocketbase-client.js";
import { compareSchemas, fieldsOf, findInspectionCandidates, schemaDiagnostics } from "./schema-inspector.js";
import { logicalRecordHash, sha256, stableStringify } from "./normalization.js";
import { detectFileEntries, checkFiles, appendFilesToForm } from "./file-migrator.js";
import { inspectRelations } from "./relation-mapper.js";
import { planRecord } from "./duplicate-detector.js";
import { transformRecord } from "./transformer.js";
import { generateReports } from "./report-generator.js";
import { loadState, runId, saveState, sourceSetHash, writeJson, readJson } from "./state.js";
import { verifyMigration } from "./verifier.js";
import { logger } from "./logger.js";

export async function run(command: Command, config: MigrationConfig): Promise<{ outputDir: string; state: MigrationState }> {
  const startedAt = new Date().toISOString();
  const healthResults = await Promise.all([
    health("source", config.source.url, config.timeoutMs),
    health("destination", config.destination.url, config.timeoutMs)
  ]);
  await mkdir(config.outputRoot, { recursive: true });
  if (healthResults.some((item) => !item.ok)) {
    throw new Error(`Connectivity check failed: ${JSON.stringify(healthResults)}`);
  }
  logger.info("health-check-ok", healthResults);

  const sourceClient = new PocketBaseClient(config.source, config.timeoutMs, config.maxRetries);
  const destinationClient = new PocketBaseClient(config.destination, config.timeoutMs, config.maxRetries);
  await sourceClient.ensureAuth();
  await destinationClient.ensureAuth();

  const sourceCollections = await sourceClient.listCollections();
  const destinationCollections = await destinationClient.listCollections();
  const { sourceCollection, destinationCollection, sourceRecords } = await resolveCollections(config, sourceClient, sourceCollections, destinationCollections);
  const destinationSchema = destinationCollections.find((collection) => collection.name === destinationCollection.name || collection.id === destinationCollection.id) ?? await destinationClient.getCollection(destinationCollection.name);
  const mapping = compareSchemas(sourceCollection, destinationSchema);
  const backup: RecordBackup = {
    total: sourceRecords.length,
    ids: sourceRecords.map((record) => record.id),
    records: sourceRecords,
    hashes: Object.fromEntries(sourceRecords.map((record) => [record.id, logicalRecordHash(record)]))
  };
  const outputDir = await prepareOutputDir(command, config, backup, mapping);

  await writeCoreFiles(outputDir, backup, sourceCollection, destinationSchema, mapping);
  await writeJson(join(outputDir, "schema-diff.json"), schemaDiagnostics(sourceCollection, destinationSchema));
  await enforceCount(config, backup.total, command);
  enforceSchema(mapping, command);

  const fileEntries = detectFileEntries(sourceRecords, sourceCollection, sourceClient, mapping);
  const checkedFiles = await checkFiles(sourceClient, fileEntries, join(config.tmpRoot, runId()), config.downloadFiles && command !== "inspect");
  const relations = await inspectRelations(sourceRecords, sourceCollection, destinationClient, mapping);
  const plans = await buildPlans(sourceRecords, destinationClient, destinationSchema.name, mapping, checkedFiles, relations);
  const blockedRelations = relations.filter((relation) => relation.status === "pending");
  for (const relation of blockedRelations) {
    plans[relation.recordId].action = "blocked";
    plans[relation.recordId].errors.push(`missing relation ${relation.field}:${relation.sourceRelationId} in ${relation.relatedCollection}`);
  }
  const failedFiles = checkedFiles.filter((file) => file.status === "failed");
  for (const file of failedFiles) {
    plans[file.recordId].action = "blocked";
    plans[file.recordId].errors.push(`file failed ${file.field}:${file.sourceName}: ${file.error ?? "unknown"}`);
  }

  const state: MigrationState = {
    runId: outputDir.split("/").pop() ?? runId(),
    command,
    sourceCollection: sourceCollection.name,
    destinationCollection: destinationSchema.name,
    sourceIds: backup.ids,
    sourceHash: sha256(sourceSetHash(backup.ids)),
    schemaHash: mapping.schemaHash,
    dryRunSuccess: command === "dry-run" && Object.values(plans).every((plan) => !["blocked", "conflict", "already-exists-different"].includes(plan.action)) && mapping.blockers.length === 0,
    createdDestinationIds: [],
    records: plans,
    startedAt,
    updatedAt: startedAt
  };

  if (command === "execute" || command === "resume") {
    await requireSuccessfulDryRun(config, state);
    await executeMigration(state, backup, sourceClient, destinationClient, mapping, checkedFiles, config, outputDir);
  }

  if (command === "verify" || command === "execute" || command === "resume") {
    await verifyMigration(backup, destinationClient, destinationSchema.name, mapping, state);
  }

  await saveState(outputDir, state);
  await writeJson(join(outputDir, "files-manifest.json"), checkedFiles);
  await writeJson(join(outputDir, "relations.json"), relations);
  await writeJson(join(outputDir, "errors.json"), collectErrors(mapping, plans));
  await writeJson(join(outputDir, "rollback-manifest.json"), { createdDestinationIds: state.createdDestinationIds, destinationCollection: destinationSchema.name, note: "Manual rollback only; preexisting records are not included." });
  await generateReports({
    outputDir,
    sourceUrl: config.source.url,
    destinationUrl: config.destination.url,
    sourceCollection: sourceCollection.name,
    destinationCollection: destinationSchema.name,
    sourceVersion: healthResults[0]?.version,
    destinationVersion: healthResults[1]?.version,
    startedAt,
    finishedAt: new Date().toISOString(),
    health: healthResults,
    backup,
    mapping,
    files: checkedFiles,
    relations,
    state,
    errors: collectErrors(mapping, plans)
  });
  return { outputDir, state };
}

async function resolveCollections(
  config: MigrationConfig,
  sourceClient: PocketBaseClient,
  sourceCollections: PocketBaseCollection[],
  destinationCollections: PocketBaseCollection[]
): Promise<{ sourceCollection: PocketBaseCollection; destinationCollection: PocketBaseCollection; sourceRecords: RecordBackup["records"] }> {
  if (config.sourceCollection) {
    const sourceCollection = await sourceClient.getCollection(config.sourceCollection);
    const destinationName = config.destinationCollection ?? config.sourceCollection;
    const destinationCollection = await resolveDestinationCollection(config, destinationName, destinationCollections, undefined);
    return { sourceCollection, destinationCollection, sourceRecords: limitRecords(await sourceClient.listRecords(sourceCollection.name), config) };
  }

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
    throw new Error(`Expected exactly one inspection collection candidate, found ${candidates.length}: ${candidates.map((collection) => `${collection.name}(${counts.get(collection.name) ?? 0})`).join(", ")}`);
  }
  const sourceCollection = countMatched[0] ?? candidates[0]!;
  const destinationName = config.destinationCollection ?? sourceCollection.name;
  const destinationCollection = await resolveDestinationCollection(config, destinationName, destinationCollections, counts.get(sourceCollection.name));
  return { sourceCollection, destinationCollection, sourceRecords: limitRecords(await sourceClient.listRecords(sourceCollection.name), config) };
}

function limitRecords(records: RecordBackup["records"], config: MigrationConfig): RecordBackup["records"] {
  if (!config.migrationLimit) return records;
  return records.slice(0, config.migrationLimit);
}

async function resolveDestinationCollection(
  config: MigrationConfig,
  requestedName: string,
  destinationCollections: PocketBaseCollection[],
  sourceCount?: number
): Promise<PocketBaseCollection> {
  const exact = destinationCollections.find((collection) => collection.name === requestedName || collection.id === requestedName);
  if (exact) return exact;
  if (config.destinationCollection) throw new Error(`Destination collection not found: ${requestedName}`);
  const textCandidates = destinationCollections.filter((collection) => /inspec|inspection|solicitudes/i.test(collection.name) && !collection.name.startsWith("_"));
  if (textCandidates.length === 1) return textCandidates[0]!;
  const available = destinationCollections
    .filter((collection) => !collection.name.startsWith("_"))
    .map((collection) => collection.name)
    .sort()
    .join(", ");
  throw new Error(`Destination collection not found: ${requestedName}. Candidates: ${textCandidates.map((collection) => collection.name).join(", ") || "none"}. Available destination collections: ${available || "none"}. Set PB_DESTINATION_COLLECTION explicitly.${sourceCount ? ` Source count is ${sourceCount}.` : ""}`);
}

async function prepareOutputDir(command: Command, config: MigrationConfig, backup: RecordBackup, mapping: FieldMapping): Promise<string> {
  if (command === "verify" || command === "resume") {
    const latestPath = join(config.outputRoot, "latest-run.json");
    if (existsSync(latestPath)) {
      const latest = await readJson<{ outputDir: string }>(latestPath);
      return latest.outputDir;
    }
  }
  const outputDir = join(config.outputRoot, runId());
  await mkdir(outputDir, { recursive: true });
  await writeJson(join(config.outputRoot, "latest-run.json"), { outputDir, sourceHash: sha256(sourceSetHash(backup.ids)), schemaHash: mapping.schemaHash, createdAt: new Date().toISOString() });
  return outputDir;
}

async function writeCoreFiles(outputDir: string, backup: RecordBackup, sourceCollection: PocketBaseCollection, destinationSchema: PocketBaseCollection, mapping: FieldMapping): Promise<void> {
  await writeJson(join(outputDir, "source-records.json"), backup);
  await writeJson(join(outputDir, "source-schema.json"), sourceCollection);
  await writeJson(join(outputDir, "destination-schema.json"), destinationSchema);
  await writeJson(join(outputDir, "field-mapping.json"), mapping);
  await writeJson(join(outputDir, "source-ids-manifest.json"), backup.ids);
}

async function enforceCount(config: MigrationConfig, total: number, command: Command): Promise<void> {
  if (config.migrationLimit) return;
  const tolerance = Math.max(10, Math.ceil(config.expectedApproximateCount * 0.15));
  if (Math.abs(total - config.expectedApproximateCount) > tolerance && command !== "inspect") {
    throw new Error(`Source returned ${total} records, outside expected approximate count ${config.expectedApproximateCount} +/- ${tolerance}`);
  }
}

function enforceSchema(mapping: FieldMapping, command: Command): void {
  if (mapping.blockers.length > 0 && command !== "inspect") {
    throw new Error(`Schema blockers prevent migration: ${mapping.blockers.join("; ")}`);
  }
}

async function buildPlans(
  sourceRecords: RecordBackup["records"],
  destinationClient: PocketBaseClient,
  destinationCollection: string,
  mapping: FieldMapping,
  files: ReturnType<typeof detectFileEntries>,
  relations: Awaited<ReturnType<typeof inspectRelations>>
): Promise<Record<string, RecordPlan>> {
  const plans: Record<string, RecordPlan> = {};
  for (const record of sourceRecords) {
    const plan = await planRecord(record, destinationClient, destinationCollection, mapping);
    plan.files = files.filter((file) => file.recordId === record.id);
    plan.relations = relations.filter((relation) => relation.recordId === record.id);
    plans[record.id] = plan;
  }
  return plans;
}

async function requireSuccessfulDryRun(config: MigrationConfig, state: MigrationState): Promise<void> {
  const dryState = await findMatchingSuccessfulDryRun(config, state);
  if (!dryState) {
    throw new Error("Refusing real migration: no successful recent dry-run with matching source IDs and schema hash");
  }
}

async function findMatchingSuccessfulDryRun(config: MigrationConfig, state: MigrationState): Promise<MigrationState | null> {
  const entries = await readdir(config.outputRoot, { withFileTypes: true });
  const runDirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .reverse();

  for (const dir of runDirs) {
    const dryState = await loadState(join(config.outputRoot, dir));
    if (
      dryState?.command === "dry-run" &&
      dryState.dryRunSuccess &&
      dryState.sourceHash === state.sourceHash &&
      dryState.schemaHash === state.schemaHash
    ) {
      return dryState;
    }
  }
  return null;
}

async function executeMigration(
  state: MigrationState,
  backup: RecordBackup,
  sourceClient: PocketBaseClient,
  destinationClient: PocketBaseClient,
  mapping: FieldMapping,
  files: ReturnType<typeof detectFileEntries>,
  config: MigrationConfig,
  outputDir: string
): Promise<void> {
  let index = 0;
  for (const source of backup.records) {
    index += 1;
    const plan = state.records[source.id]!;
    if (plan.action === "already-migrated-identical") {
      plan.status = "already-existed-and-verified";
      logger.info(`[${index}/${backup.total}] already exists and matches`, { id: source.id });
      await saveState(outputDir, state);
      continue;
    }
    if (plan.action !== "create") {
      plan.status = plan.action;
      logger.warn(`[${index}/${backup.total}] skipped`, { id: source.id, action: plan.action, errors: plan.errors });
      await saveState(outputDir, state);
      continue;
    }
    try {
      const fileEntries = files.filter((file) => file.recordId === source.id);
      let created;
      if (fileEntries.length > 0) {
        const form = new FormData();
        const transformed = transformRecord(source, mapping, config.preserveIds);
        for (const [key, value] of Object.entries(transformed)) {
          if (value === undefined) continue;
          form.append(key, typeof value === "string" ? value : JSON.stringify(value));
        }
        const appended = await appendFilesToForm(sourceClient, form, source, fileEntries);
        if (appended.some((file) => file.status === "failed")) throw new Error(`one or more files failed before upload`);
        created = await destinationClient.createRecord(state.destinationCollection, form);
      } else {
        created = await destinationClient.createRecord(state.destinationCollection, transformRecord(source, mapping, config.preserveIds));
      }
      plan.destinationId = created.id;
      plan.status = "migrated";
      state.createdDestinationIds.push(created.id);
      logger.info(`[${index}/${backup.total}] migrated`, { sourceId: source.id, destinationId: created.id });
    } catch (error) {
      plan.status = "failed";
      plan.errors.push(error instanceof Error ? error.message : String(error));
      logger.error(`[${index}/${backup.total}] failed`, { sourceId: source.id, error: plan.errors.at(-1) });
    }
    await saveState(outputDir, state);
  }
}

function collectErrors(mapping: FieldMapping, plans: Record<string, RecordPlan>): unknown[] {
  return [
    ...mapping.blockers.map((blocker) => ({ type: "schema-blocker", message: blocker })),
    ...Object.values(plans).flatMap((plan) => plan.errors.map((error) => ({ type: "record", id: plan.sourceId, action: plan.action, message: error })))
  ];
}
