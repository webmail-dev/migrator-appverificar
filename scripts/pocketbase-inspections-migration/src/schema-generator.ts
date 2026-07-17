import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { MigrationConfig, PocketBaseCollection, PocketBaseField } from "./types.js";
import { readJson, writeJson } from "./state.js";
import { fieldsOf } from "./schema-inspector.js";
import { sha256 } from "./normalization.js";
import { updateStatus } from "./status-manager.js";
import { buildCollectionSchemaArtifact, writeCollectionSchemaArtifacts } from "./schema-artifacts.js";

interface LatestInspection {
  outputDir: string;
  sourceCollection: string;
  total: number;
}

export async function generateSchemaMigrations(config: MigrationConfig): Promise<{ migrationFile: string; planPath: string }> {
  const latest = await latestInspection(config);
  const sourceCollection = await readJson<PocketBaseCollection>(join(latest.outputDir, "source-schema.json"));
  const relatedCollections = existsSync(join(latest.outputDir, "source-dependent-collections.json"))
    ? await readJson<PocketBaseCollection[]>(join(latest.outputDir, "source-dependent-collections.json"))
    : [];
  const migrationsDir = resolve(process.cwd(), "pb_migrations");
  await mkdir(migrationsDir, { recursive: true });
  const collections = dedupeCollections([sourceCollection, ...relatedCollections]);
  const artifacts = collections.map((collection) => buildCollectionSchemaArtifact(collection, collections));
  await writeCollectionSchemaArtifacts(latest.outputDir, artifacts);
  const timestamp = Math.floor(Date.now() / 1000);
  const migrationFile = join(migrationsDir, `${timestamp}_create_inspections_schema.js`);
  const content = renderMigration(collections);
  await writeFile(migrationFile, content, "utf8");
  const planPath = join(latest.outputDir, "generated-migrations.json");
  await writeJson(planPath, {
    migrationFile,
    perCollectionSchemas: artifacts.map((artifact) => ({
      collection: artifact.collection,
      schemaPath: join(latest.outputDir, "schemas", `${artifact.collection}.schema.json`),
      migrationPath: join(latest.outputDir, "migrations", `${artifact.collection}.js`),
      dependencies: artifact.dependencies
    })),
    collections: collections.map((collection) => ({ id: collection.id, name: collection.name, type: collection.type ?? "base", fields: fieldsOf(collection).length })),
    generatedAt: new Date().toISOString(),
    generatorHash: sha256(content)
  });
  await updateStatus(config, {
    destination: { url: config.destination.url, version: "0.39.6", collection: sourceCollection.name, schemaCreated: false },
    lastBlockingReason: "Generated migrations are not yet applied to destination",
    nextActions: [
      "Validate local PocketBase binary version",
      "Run npm run pb:local:init",
      "Run npm run pb:local:migrate",
      "Run npm run pb:local:verify"
    ]
  });
  return { migrationFile, planPath };
}

export async function generateSelectedSchemaArtifacts(config: MigrationConfig, collections: PocketBaseCollection[]): Promise<{ outputDir: string; manifestPath: string; schemas: string[] }> {
  const latest = await latestInspection(config);
  const selected = config.selectedCollections.length > 0
    ? collections.filter((collection) => config.selectedCollections.includes(collection.name))
    : collections;
  if (selected.length === 0) throw new Error("No selected collections found for schema generation");
  const artifacts = selected.map((collection) => buildCollectionSchemaArtifact(collection, collections));
  await writeCollectionSchemaArtifacts(latest.outputDir, artifacts);
  const manifestPath = join(latest.outputDir, "manifest.json");
  await writeJson(manifestPath, {
    runId: latest.outputDir.split("/").pop(),
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    source: { url: config.source.url },
    destination: { url: config.destination.url },
    collections: selected.map((collection) => collection.name),
    order: artifacts[0]?.dependencyOrder ?? [],
    schemas: artifacts.map((artifact) => join(latest.outputDir, "schemas", `${artifact.collection}.schema.json`)),
    migrations: artifacts.map((artifact) => join(latest.outputDir, "migrations", `${artifact.collection}.js`)),
    result: "schema-generated",
    warnings: [],
    errors: []
  });
  return {
    outputDir: latest.outputDir,
    manifestPath,
    schemas: artifacts.map((artifact) => join(latest.outputDir, "schemas", `${artifact.collection}.schema.json`))
  };
}

export async function validateGeneratedSchema(config: MigrationConfig): Promise<{ ok: boolean; issues: string[] }> {
  const latest = await latestInspection(config);
  const generated = await readJson<{ migrationFile: string }>(join(latest.outputDir, "generated-migrations.json"));
  const content = await readFile(generated.migrationFile, "utf8");
  const issues: string[] = [];
  if (!content.includes("migrate((app) =>")) issues.push("migration file does not contain migrate((app) =>");
  if (content.includes('listRule: ""') || content.includes('viewRule: ""') || content.includes('createRule: ""')) {
    issues.push("migration contains public empty-string API rule");
  }
  if (!content.includes("new Collection")) issues.push("migration does not create collections");
  await writeJson(join(latest.outputDir, "schema-validation.json"), { ok: issues.length === 0, issues, checkedAt: new Date().toISOString() });
  return { ok: issues.length === 0, issues };
}

async function latestInspection(config: MigrationConfig): Promise<LatestInspection> {
  const path = join(config.outputRoot, "latest-source-inspection.json");
  if (!existsSync(path)) throw new Error("No source inspection found. Run npm run migration:inspect first.");
  return readJson<LatestInspection>(path);
}

function dedupeCollections(collections: PocketBaseCollection[]): PocketBaseCollection[] {
  const byName = new Map<string, PocketBaseCollection>();
  for (const collection of collections) {
    if (collection.name.startsWith("_")) continue;
    byName.set(collection.name, collection);
  }
  return [...byName.values()];
}

function renderMigration(collections: PocketBaseCollection[]): string {
  const body = JSON.stringify(collections.map(toV039Collection), null, 2);
  const names = collections.map((collection) => collection.name);
  return `/// <reference path="../pb_data/types.d.ts" />

const collections = ${body}

migrate((app) => {
  for (const config of collections) {
    try {
      app.findCollectionByNameOrId(config.name)
      continue
    } catch {}
    const collection = new Collection(config)
    app.save(collection)
  }
}, (app) => {
  for (const name of ${JSON.stringify([...names].reverse())}) {
    try {
      const collection = app.findCollectionByNameOrId(name)
      app.delete(collection)
    } catch {}
  }
})
`;
}

function toV039Collection(collection: PocketBaseCollection): Record<string, unknown> {
  return {
    id: safeCollectionId(collection.id, collection.name),
    name: collection.name,
    type: collection.type ?? "base",
    system: false,
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: fieldsOf(collection).map(toV039Field),
    indexes: Array.isArray(collection.indexes) ? collection.indexes : []
  };
}

function safeCollectionId(id: string, name: string): string {
  if (/^[A-Za-z0-9_]{15}$/.test(id)) return id;
  return sha256(name).slice(0, 15);
}

function toV039Field(field: PocketBaseField): Record<string, unknown> {
  const options = field.options ?? {};
  const merged: Record<string, unknown> = {
    name: field.name,
    type: field.type,
    required: Boolean(field.required),
    presentable: Boolean(options.presentable ?? false)
  };
  for (const key of [
    "id",
    "min",
    "max",
    "pattern",
    "exceptDomains",
    "onlyDomains",
    "values",
    "maxSelect",
    "cascadeDelete",
    "mimeTypes",
    "thumbs",
    "maxSize",
    "protected",
    "convertUrls",
    "collectionId"
  ]) {
    const value = (field as unknown as Record<string, unknown>)[key] ?? options[key];
    if (value !== undefined) merged[key] = value;
  }
  if (field.type === "relation" && !merged.maxSelect) merged.maxSelect = 1;
  if (field.type === "select" && !merged.maxSelect) merged.maxSelect = 1;
  return merged;
}
