import test from "node:test";
import assert from "node:assert/strict";
import { planRecord } from "../src/duplicate-detector.js";
import type { FieldMapping } from "../src/types.js";

const mapping: FieldMapping = {
  sourceCollection: "inspecciones",
  destinationCollection: "inspecciones",
  schemaHash: "x",
  blockers: [],
  fields: {
    direccion: { source: "direccion", destination: "direccion", strategy: "copy", compatible: true }
  }
};

test("planRecord creates when destination id is absent", async () => {
  const destination = { getRecord: async () => undefined };
  const plan = await planRecord({ id: "r1", direccion: "A" }, destination as never, "inspecciones", mapping);
  assert.equal(plan.action, "create");
});

test("planRecord detects identical existing record", async () => {
  const destination = { getRecord: async () => ({ id: "r1", direccion: "A" }) };
  const plan = await planRecord({ id: "r1", direccion: "A" }, destination as never, "inspecciones", mapping);
  assert.equal(plan.action, "already-migrated-identical");
});
