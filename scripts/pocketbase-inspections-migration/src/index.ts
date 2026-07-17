import { loadConfig } from "./config.js";
import type { Command } from "./types.js";
import { run } from "./migration-runner.js";
import { logger } from "./logger.js";
import { PocketBaseClient } from "./pocketbase-client.js";
import { discoverSourceCollections, inspectSourceOnly } from "./source-inspector.js";
import { generateSchemaMigrations, generateSelectedSchemaArtifacts, validateGeneratedSchema } from "./schema-generator.js";
import { findPocketBaseBinary, localInit, localMigrate, localStart, localVerify } from "./local-pocketbase.js";
import { selectSampleRecords } from "./sample-selector.js";
import { readStatus, updateStatus } from "./status-manager.js";
import type { PocketBaseCollection } from "./types.js";

const command = process.argv[2] as Command | undefined;
const allowed: Command[] = [
  "history",
  "inspect",
  "backup-source",
  "collections:discover",
  "schema:generate",
  "schema:generate-selected",
  "schema:validate",
  "pb:local:init",
  "pb:local:migrate",
  "pb:local:start",
  "pb:local:verify",
  "test-sample",
  "test-sample:verify",
  "test-sample:cleanup",
  "dry-run",
  "execute",
  "verify",
  "resume"
];

if (!command || !allowed.includes(command)) {
  process.stderr.write(`Usage: node dist/src/index.js ${allowed.join("|")}\n`);
  process.exit(2);
}

try {
  const config = loadConfig();
  if (command === "history") {
    logger.info("migration-status", await readStatus(config));
  } else if (command === "inspect" || command === "backup-source" || command === "collections:discover") {
    const source = new PocketBaseClient(config.source, config.timeoutMs, config.maxRetries);
    const destination = new PocketBaseClient(config.destination, config.timeoutMs, config.maxRetries);
    await source.ensureAuth();
    let destinationCollections: PocketBaseCollection[] = [];
    try {
      await destination.ensureAuth();
      destinationCollections = await destination.listCollections();
    } catch (error) {
      logger.warn("destination-collection-list-failed", { error: error instanceof Error ? error.message : String(error) });
    }
    if (command === "collections:discover") {
      const result = await discoverSourceCollections(config, source, destinationCollections);
      logger.info("collections-discovery-finished", { outputDir: result.outputDir, collections: result.collections.length });
    } else {
      const result = await inspectSourceOnly(config, source, destinationCollections);
      logger.info("source-inspection-finished", { outputDir: result.outputDir, sourceCollection: result.sourceCollection.name, total: result.backup.total });
    }
  } else if (command === "schema:generate") {
    const result = await generateSchemaMigrations(config);
    logger.info("schema-migrations-generated", result);
  } else if (command === "schema:generate-selected") {
    const source = new PocketBaseClient(config.source, config.timeoutMs, config.maxRetries);
    await source.ensureAuth();
    const collections = await source.listCollections();
    const result = await generateSelectedSchemaArtifacts(config, collections);
    logger.info("selected-schema-artifacts-generated", result);
  } else if (command === "schema:validate") {
    const result = await validateGeneratedSchema(config);
    logger.info("schema-validation-finished", result);
    if (!result.ok) process.exitCode = 1;
  } else if (command === "pb:local:init") {
    const binary = await findPocketBaseBinary(config);
    await localInit(config);
    logger.info("local-pocketbase-init-finished", { binary: binary ?? null });
  } else if (command === "pb:local:migrate") {
    await localMigrate(config);
    await updateStatus(config, { destination: { url: `http://${config.localHttpAddress}`, version: "0.39.x", collection: "inspections", schemaCreated: true } });
    logger.info("local-pocketbase-migrations-applied");
  } else if (command === "pb:local:start") {
    await localStart(config);
    logger.info("local-pocketbase-started", { address: config.localHttpAddress });
  } else if (command === "pb:local:verify") {
    const result = await localVerify(config);
    logger.info("local-pocketbase-verify-finished", result);
    if (!result.ok) process.exitCode = 1;
  } else if (command === "test-sample") {
    const records = await selectSampleRecords(config);
    await updateStatus(config, { lastBlockingReason: "Sample migration execution is not implemented for writes until local schema verification succeeds" });
    logger.warn("sample-selected-but-not-written", { count: records.length, ids: records.map((record) => record.id) });
  } else if (command === "test-sample:verify") {
    logger.warn("sample-verify-not-run", { reason: "No sample write manifest exists yet" });
  } else if (command === "test-sample:cleanup") {
    if (config.confirmSampleCleanup !== "YES") throw new Error("Refusing cleanup without CONFIRM_SAMPLE_CLEANUP=YES");
    logger.warn("sample-cleanup-not-run", { reason: "No sample write manifest exists yet" });
  } else {
    const result = await run(command, config);
    logger.info("migration-command-finished", {
      command,
      outputDir: result.outputDir,
      dryRunSuccess: result.state.dryRunSuccess,
      sourceCollection: result.state.sourceCollection,
      destinationCollection: result.state.destinationCollection,
      total: result.state.sourceIds.length
    });
  }
} catch (error) {
  logger.error("migration-command-failed", { command, error: error instanceof Error ? error.message : String(error) });
  process.exit(1);
}
