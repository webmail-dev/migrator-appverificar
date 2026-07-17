import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { MigrationConfig } from "./types.js";

function loadDotEnv(path: string): void {
  if (!existsSync(path)) return;
  const raw = readFileSync(path, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const index = trimmed.indexOf("=");
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim().replace(/^["']|["']$/g, "");
    if (!(key in process.env)) process.env[key] = value;
  }
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

function optional(...names: string[]): string | undefined {
  for (const name of names) {
    const value = process.env[name];
    if (value) return value;
  }
  return undefined;
}

function int(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) throw new Error(`${name} must be a positive integer`);
  return parsed;
}

function optionalInt(name: string): number | undefined {
  const value = process.env[name];
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) throw new Error(`${name} must be a positive integer`);
  return parsed;
}

function bool(name: string, fallback: boolean): boolean {
  const value = process.env[name];
  if (value === undefined) return fallback;
  return ["1", "true", "yes", "y"].includes(value.toLowerCase());
}

export function loadConfig(): MigrationConfig {
  const cwd = process.cwd();
  loadDotEnv(join(cwd, ".env"));
  loadDotEnv(resolve(cwd, "../../.env"));
  return {
    source: {
      label: "source",
      url: required("PB_SOURCE_URL").replace(/\/+$/, ""),
      email: optional("PB_SOURCE_SUPERUSER_EMAIL", "PB_SOURCE_ADMIN_EMAIL"),
      password: optional("PB_SOURCE_SUPERUSER_PASSWORD", "PB_SOURCE_ADMIN_PASSWORD"),
      authToken: optional("PB_SOURCE_AUTH_TOKEN")
    },
    destination: {
      label: "destination",
      url: required("PB_DESTINATION_URL").replace(/\/+$/, ""),
      email: optional("PB_DESTINATION_SUPERUSER_EMAIL", "PB_DESTINATION_ADMIN_EMAIL"),
      password: optional("PB_DESTINATION_SUPERUSER_PASSWORD", "PB_DESTINATION_ADMIN_PASSWORD"),
      authToken: optional("PB_DESTINATION_AUTH_TOKEN")
    },
    sourceCollection: optional("PB_SOURCE_COLLECTION"),
    destinationCollection: optional("PB_DESTINATION_COLLECTION"),
    selectedCollections: parseList(optional("PB_COLLECTIONS")),
    batchSize: int("MIGRATION_BATCH_SIZE", 20),
    concurrency: int("MIGRATION_CONCURRENCY", 2),
    dryRun: bool("MIGRATION_DRY_RUN", true),
    downloadFiles: bool("MIGRATION_DOWNLOAD_FILES", true),
    preserveIds: bool("MIGRATION_PRESERVE_IDS", true),
    verifyChecksums: bool("MIGRATION_VERIFY_CHECKSUMS", true),
    timeoutMs: int("MIGRATION_TIMEOUT_MS", 60_000),
    maxRetries: int("MIGRATION_MAX_RETRIES", 5),
    expectedApproximateCount: int("MIGRATION_EXPECTED_APPROXIMATE_COUNT", 141),
    migrationLimit: optionalInt("MIGRATION_LIMIT"),
    outputRoot: join(cwd, "migration-output"),
    tmpRoot: join(cwd, "tmp-files"),
    localBinaryPath: optional("PB_LOCAL_BINARY_PATH"),
    localDataDir: optional("PB_LOCAL_DATA_DIR") ?? join(cwd, ".local-pocketbase-test", "pb_data"),
    localHttpAddress: optional("PB_LOCAL_HTTP_ADDRESS") ?? "127.0.0.1:8099",
    sampleEnabled: bool("MIGRATION_SAMPLE_ENABLED", false),
    sampleSize: int("MIGRATION_SAMPLE_SIZE", 3),
    sampleIds: optional("MIGRATION_SAMPLE_IDS"),
    confirmSampleCleanup: optional("CONFIRM_SAMPLE_CLEANUP")
  };
}

function parseList(value: string | undefined): string[] {
  if (!value) return [];
  return [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))];
}
