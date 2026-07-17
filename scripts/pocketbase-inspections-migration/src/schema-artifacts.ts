import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CollectionSchemaArtifact, PocketBaseCollection, PocketBaseField } from "./types.js";
import { fieldsOf } from "./schema-inspector.js";
import { sha256 } from "./normalization.js";
import { resolveDependencyGraph } from "./dependency-resolver.js";
import { writeJson } from "./state.js";

export function sanitizeSchemaForExport(collection: PocketBaseCollection): PocketBaseCollection {
  const copy = JSON.parse(JSON.stringify(collection)) as PocketBaseCollection;
  delete copy.created;
  delete copy.updated;
  return copy;
}

export function buildCollectionSchemaArtifact(collection: PocketBaseCollection, allCollections: PocketBaseCollection[], generatedAt = new Date().toISOString()): CollectionSchemaArtifact {
  const graph = resolveDependencyGraph(allCollections);
  const schema = sanitizeSchemaForExport(collection);
  const dependencies = graph.dependencies[collection.name] ?? [];
  const collectionJson = schema;
  const adminApiPayload = toV039Collection(schema, false);
  const migration = renderSingleMigration(schema);
  return {
    collection: collection.name,
    collectionId: collection.id,
    type: collection.type ?? "base",
    generatedAt,
    dependencyOrder: graph.order,
    dependencies,
    schema,
    formats: {
      collectionJson,
      adminApiPayload,
      simplifiedReview: simplifiedReview(schema, dependencies),
      pocketbaseMigrationJs: migration
    }
  };
}

export async function writeCollectionSchemaArtifacts(outputDir: string, artifacts: CollectionSchemaArtifact[]): Promise<void> {
  await mkdir(join(outputDir, "schemas"), { recursive: true });
  await mkdir(join(outputDir, "migrations"), { recursive: true });
  await mkdir(join(outputDir, "reports"), { recursive: true });
  for (const artifact of artifacts) {
    const safeName = safeFileName(artifact.collection);
    await writeJson(join(outputDir, "schemas", `${safeName}.schema.json`), artifact);
    await writeFile(join(outputDir, "migrations", `${safeName}.js`), artifact.formats.pocketbaseMigrationJs, "utf8");
    await writeJson(join(outputDir, "reports", `${safeName}-schema-report.json`), {
      collection: artifact.collection,
      type: artifact.type,
      fields: fieldsOf(artifact.schema).length,
      dependencies: artifact.dependencies,
      generatedAt: artifact.generatedAt
    });
  }
}

export function renderSingleMigration(collection: PocketBaseCollection): string {
  const payload = JSON.stringify(toV039Collection(collection, true), null, 2);
  return `/// <reference path="../pb_data/types.d.ts" />

const config = ${payload}

migrate((app) => {
  try {
    app.findCollectionByNameOrId(config.name)
    return
  } catch {}
  const collection = new Collection(config)
  app.save(collection)
}, (app) => {
  const collection = app.findCollectionByNameOrId(config.name)
  app.delete(collection)
})
`;
}

export function toV039Collection(collection: PocketBaseCollection, restrictRules = false): Record<string, unknown> {
  return {
    id: safeCollectionId(collection.id, collection.name),
    name: collection.name,
    type: collection.type ?? "base",
    system: false,
    listRule: restrictRules ? null : collection.listRule ?? null,
    viewRule: restrictRules ? null : collection.viewRule ?? null,
    createRule: restrictRules ? null : collection.createRule ?? null,
    updateRule: restrictRules ? null : collection.updateRule ?? null,
    deleteRule: restrictRules ? null : collection.deleteRule ?? null,
    fields: fieldsOf(collection).map(toV039Field),
    indexes: Array.isArray(collection.indexes) ? collection.indexes : [],
    options: collection.options ?? {}
  };
}

function safeCollectionId(id: string, name: string): string {
  if (/^[A-Za-z0-9_]{15}$/.test(id)) return id;
  return sha256(name).slice(0, 15);
}

function toV039Field(field: PocketBaseField): Record<string, unknown> {
  const options = field.options ?? {};
  const merged: Record<string, unknown> = {
    id: field.id,
    name: field.name,
    type: field.type,
    required: Boolean(field.required),
    presentable: Boolean(options.presentable ?? false)
  };
  for (const key of [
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
    "collectionId",
    "noDecimal"
  ]) {
    const value = (field as unknown as Record<string, unknown>)[key] ?? options[key];
    if (value !== undefined) merged[key] = value;
  }
  if (field.type === "relation" && !merged.maxSelect) merged.maxSelect = 1;
  if (field.type === "select" && !merged.maxSelect) merged.maxSelect = 1;
  return merged;
}

function simplifiedReview(collection: PocketBaseCollection, dependencies: string[]): Record<string, unknown> {
  return {
    name: collection.name,
    id: collection.id,
    type: collection.type ?? "base",
    fields: fieldsOf(collection).map((field) => ({
      name: field.name,
      type: field.type,
      required: Boolean(field.required),
      unique: Boolean(field.unique),
      options: field.options ?? {}
    })),
    indexes: collection.indexes ?? [],
    rules: {
      list: collection.listRule ?? null,
      view: collection.viewRule ?? null,
      create: collection.createRule ?? null,
      update: collection.updateRule ?? null,
      delete: collection.deleteRule ?? null
    },
    dependencies
  };
}

function safeFileName(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]+/g, "_");
}
