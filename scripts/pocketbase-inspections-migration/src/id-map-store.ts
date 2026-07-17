import { existsSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJson } from "./state.js";

export type IdMap = Record<string, string>;

export async function loadIdMap(outputDir: string, collection: string): Promise<IdMap> {
  const path = idMapPath(outputDir, collection);
  if (!existsSync(path)) return {};
  return readJson<IdMap>(path);
}

export async function saveIdMap(outputDir: string, collection: string, map: IdMap): Promise<void> {
  await writeJson(idMapPath(outputDir, collection), map);
}

export async function recordIdMapping(outputDir: string, collection: string, sourceId: string, destinationId: string): Promise<void> {
  const map = await loadIdMap(outputDir, collection);
  map[sourceId] = destinationId;
  await saveIdMap(outputDir, collection, map);
}

export function resolveMappedId(map: IdMap, sourceId: string): string | undefined {
  return map[sourceId];
}

function idMapPath(outputDir: string, collection: string): string {
  return join(outputDir, "id-maps", `${collection.replace(/[^A-Za-z0-9_-]+/g, "_")}.json`);
}
