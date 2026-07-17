import test from "node:test";
import assert from "node:assert/strict";
import { stableStringify, logicalRecordHash } from "../src/normalization.js";

test("stableStringify sorts object keys recursively", () => {
  assert.equal(stableStringify({ b: 1, a: { d: 2, c: 3 } }), stableStringify({ a: { c: 3, d: 2 }, b: 1 }));
});

test("logicalRecordHash ignores PocketBase collection metadata", () => {
  const one = logicalRecordHash({ id: "abc", collectionId: "old", collectionName: "inspecciones", estado: "ok" });
  const two = logicalRecordHash({ id: "abc", collectionId: "new", collectionName: "inspecciones", estado: "ok" });
  assert.equal(one, two);
});
