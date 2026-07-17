import { join, resolve } from "node:path";
import { existsSync } from "node:fs";
import type { MigrationConfig } from "./types.js";
import { readJson, writeJson } from "./state.js";

export interface MigrationStatusFile {
  project: string;
  source: {
    url: string;
    version: string;
    collection: string | null;
    recordCount: number | null;
  };
  destination: {
    url: string;
    version: string;
    collection: string | null;
    schemaCreated: boolean;
  };
  migration: {
    implementationCreated: boolean;
    dryRunSuccessful: boolean;
    executed: boolean;
    verified: boolean;
  };
  lastBlockingReason: string | null;
  lastUpdatedAt: string;
  nextActions: string[];
  [key: string]: unknown;
}

export function statusPath(config: MigrationConfig): string {
  return join(resolve(config.outputRoot, ".."), "MIGRATION_STATUS.json");
}

export async function readStatus(config: MigrationConfig): Promise<MigrationStatusFile> {
  const path = statusPath(config);
  if (!existsSync(path)) {
    return {
      project: "pocketbase-inspections-migration",
      source: { url: config.source.url, version: "0.19.0", collection: config.sourceCollection ?? null, recordCount: null },
      destination: { url: config.destination.url, version: "0.39.6", collection: config.destinationCollection ?? null, schemaCreated: false },
      migration: { implementationCreated: true, dryRunSuccessful: false, executed: false, verified: false },
      lastBlockingReason: null,
      lastUpdatedAt: new Date().toISOString(),
      nextActions: []
    };
  }
  return readJson<MigrationStatusFile>(path);
}

export async function updateStatus(config: MigrationConfig, patch: Partial<MigrationStatusFile>): Promise<MigrationStatusFile> {
  const current = await readStatus(config);
  const next: MigrationStatusFile = {
    ...current,
    ...patch,
    source: { ...current.source, ...(patch.source ?? {}) },
    destination: { ...current.destination, ...(patch.destination ?? {}) },
    migration: { ...current.migration, ...(patch.migration ?? {}) },
    lastUpdatedAt: new Date().toISOString()
  };
  await writeJson(statusPath(config), next);
  return next;
}
