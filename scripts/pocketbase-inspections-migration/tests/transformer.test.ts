import test from "node:test";
import assert from "node:assert/strict";
import { transformRecord } from "../src/transformer.js";
import type { FieldMapping } from "../src/types.js";

const mapping: FieldMapping = {
  sourceCollection: "inspecciones",
  destinationCollection: "inspecciones",
  schemaHash: "x",
  blockers: [],
  fields: {
    id: { source: "id", destination: "id", strategy: "ignore-system-field", compatible: true },
    direccion: { source: "direccion", destination: "direccion", strategy: "copy", compatible: true },
    foto: { source: "foto", destination: "foto", strategy: "download-and-upload", compatible: true },
    created: { source: "created", destination: "created", strategy: "ignore-system-field", compatible: true }
  }
};

test("transformRecord preserves id when requested and skips files/system fields", () => {
  assert.deepEqual(transformRecord({ id: "r1", direccion: "A", foto: "x.jpg", created: "2024-01-01" }, mapping, true), {
    id: "r1",
    direccion: "A"
  });
});
