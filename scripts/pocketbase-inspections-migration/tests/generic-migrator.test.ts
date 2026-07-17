import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isSystemCollection, validateCollectionNames } from "../src/collection-discovery.js";
import { resolveDependencyGraph } from "../src/dependency-resolver.js";
import { buildCollectionSchemaArtifact } from "../src/schema-artifacts.js";
import { loadIdMap, recordIdMapping, resolveMappedId } from "../src/id-map-store.js";
import type { PocketBaseCollection } from "../src/types.js";

const sequences: PocketBaseCollection = {
  id: "seq000000000000",
  name: "sequences",
  type: "base",
  fields: [{ name: "current", type: "number", required: true }]
};

const inspections: PocketBaseCollection = {
  id: "ins000000000000",
  name: "inspections",
  type: "base",
  fields: [{ name: "sequence", type: "relation", collectionId: sequences.id, required: false }]
};

const images: PocketBaseCollection = {
  id: "img000000000000",
  name: "images",
  type: "base",
  fields: [
    { name: "inspection", type: "relation", collectionId: inspections.id, required: true },
    { name: "file", type: "file", required: true, options: { maxSelect: 1, maxSize: 1024 } }
  ]
};

test("system collections are excluded and collection names are validated", () => {
  assert.equal(isSystemCollection({ id: "x", name: "_superusers", type: "auth", fields: [] }), true);
  assert.equal(isSystemCollection({ id: "x", name: "inspections", type: "base", fields: [] }), false);
  assert.deepEqual(validateCollectionNames([" inspections ", "images", "images"]), ["inspections", "images"]);
  assert.throws(() => validateCollectionNames(["../../pb_data"]));
});

test("dependency graph orders related collections before dependents", () => {
  const graph = resolveDependencyGraph([images, inspections, sequences]);
  assert.deepEqual(graph.dependencies.images, ["inspections"]);
  assert.deepEqual(graph.dependencies.inspections, ["sequences"]);
  assert.equal(graph.order.indexOf("sequences") < graph.order.indexOf("inspections"), true);
  assert.equal(graph.order.indexOf("inspections") < graph.order.indexOf("images"), true);
});

test("dependency graph reports cycles for circular relations", () => {
  const a: PocketBaseCollection = { id: "aaaaaaaaaaaaaaa", name: "a", type: "base", fields: [{ name: "b", type: "relation", collectionId: "bbbbbbbbbbbbbbb" }] };
  const b: PocketBaseCollection = { id: "bbbbbbbbbbbbbbb", name: "b", type: "base", fields: [{ name: "a", type: "relation", collectionId: "aaaaaaaaaaaaaaa" }] };
  const graph = resolveDependencyGraph([a, b]);
  assert.equal(graph.cycles.length, 1);
  assert.deepEqual(graph.cycles[0].sort(), ["a", "b"]);
});

test("schema artifact contains copyable formats for a single collection", () => {
  const artifact = buildCollectionSchemaArtifact(images, [sequences, inspections, images], "2026-07-17T00:00:00.000Z");
  assert.equal(artifact.collection, "images");
  assert.deepEqual(artifact.dependencies, ["inspections"]);
  assert.equal(typeof artifact.formats.pocketbaseMigrationJs, "string");
  assert.match(artifact.formats.pocketbaseMigrationJs, /new Collection/);
});

test("id map store records and resolves migrated ids", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pb-id-map-"));
  try {
    assert.deepEqual(await loadIdMap(dir, "images"), {});
    await recordIdMapping(dir, "images", "source1", "dest1");
    const map = await loadIdMap(dir, "images");
    assert.equal(resolveMappedId(map, "source1"), "dest1");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
