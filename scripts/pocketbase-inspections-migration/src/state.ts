import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import type { MigrationState } from "./types.js";
import { stableStringify } from "./normalization.js";

export function runId(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

export async function saveState(outputDir: string, state: MigrationState): Promise<void> {
  state.updatedAt = new Date().toISOString();
  await writeJson(join(outputDir, "migration-state.json"), state);
}

export async function loadState(outputDir: string): Promise<MigrationState | undefined> {
  const path = join(outputDir, "migration-state.json");
  if (!existsSync(path)) return undefined;
  return readJson<MigrationState>(path);
}

export function sourceSetHash(ids: string[]): string {
  return stableStringify([...ids].sort());
}
