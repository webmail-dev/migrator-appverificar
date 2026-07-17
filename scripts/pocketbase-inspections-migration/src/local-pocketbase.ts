import { access, mkdir, rm, writeFile } from "node:fs/promises";
import { constants, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawn } from "node:child_process";
import type { MigrationConfig } from "./types.js";
import { health } from "./http-client.js";
import { writeJson } from "./state.js";
import { updateStatus } from "./status-manager.js";

export async function findPocketBaseBinary(config: MigrationConfig): Promise<string | undefined> {
  const candidates = [
    config.localBinaryPath,
    resolve(process.cwd(), "../../pocketbase"),
    resolve(process.cwd(), "../../pocketbase.exe"),
    resolve(process.cwd(), "../../pocketbase_0.39.7_linux_amd64/pocketbase"),
    resolve(process.cwd(), "pocketbase")
  ].filter(Boolean) as string[];
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  return undefined;
}

export async function pocketBaseVersion(binary: string): Promise<string> {
  return runCapture(binary, ["--version"]);
}

export async function localInit(config: MigrationConfig): Promise<void> {
  await mkdir(config.localDataDir, { recursive: true });
  await mkdir(join(dirname(config.localDataDir), "pb_migrations"), { recursive: true });
  const binary = await findPocketBaseBinary(config);
  const version = binary ? await pocketBaseVersion(binary) : "not found";
  await writeJson(join(dirname(config.localDataDir), "local-init.json"), {
    binary: binary ?? null,
    version,
    dataDir: config.localDataDir,
    httpAddress: config.localHttpAddress,
    initializedAt: new Date().toISOString(),
    warning: version.includes("0.39.6") ? null : "Expected PocketBase 0.39.6 for exact validation"
  });
  await updateStatus(config, { lastBlockingReason: version.includes("0.39.6") ? null : `Local PocketBase binary is ${version.trim()}, expected 0.39.6` });
}

export async function localMigrate(config: MigrationConfig): Promise<void> {
  const binary = await requireBinary(config);
  const migrationsDir = resolve(process.cwd(), "pb_migrations");
  await mkdir(config.localDataDir, { recursive: true });
  if (!existsSync(migrationsDir)) throw new Error("pb_migrations does not exist. Run npm run migration:schema:generate first.");
  const output = await runCapture(binary, ["migrate", "up", "--dir", config.localDataDir, "--migrationsDir", migrationsDir]);
  await writeJson(join(dirname(config.localDataDir), "local-migrate.json"), { output, migratedAt: new Date().toISOString() });
}

export async function localStart(config: MigrationConfig): Promise<void> {
  const binary = await requireBinary(config);
  await mkdir(dirname(config.localDataDir), { recursive: true });
  const logPath = join(dirname(config.localDataDir), "pocketbase.log");
  const out = await import("node:fs").then((fs) => fs.openSync(logPath, "a"));
  const child = spawn(binary, ["serve", "--http", config.localHttpAddress, "--dir", config.localDataDir, "--migrationsDir", resolve(process.cwd(), "pb_migrations")], {
    detached: true,
    stdio: ["ignore", out, out]
  });
  child.unref();
  await writeFile(join(dirname(config.localDataDir), "pocketbase.pid"), String(child.pid), "utf8");
}

export async function localVerify(config: MigrationConfig): Promise<{ ok: boolean; version: string | null }> {
  const result = await health("local", `http://${config.localHttpAddress}`, config.timeoutMs);
  await writeJson(join(dirname(config.localDataDir), "local-verify.json"), { health: result, verifiedAt: new Date().toISOString() });
  return { ok: result.ok, version: result.version ?? null };
}

export async function localReset(config: MigrationConfig): Promise<void> {
  await rm(dirname(config.localDataDir), { recursive: true, force: true });
}

async function requireBinary(config: MigrationConfig): Promise<string> {
  const binary = await findPocketBaseBinary(config);
  if (!binary) throw new Error("PocketBase binary not found. Set PB_LOCAL_BINARY_PATH to the PocketBase v0.39.6 executable.");
  return binary;
}

function runCapture(command: string, args: string[]): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => { output += String(chunk); });
    child.stderr.on("data", (chunk) => { output += String(chunk); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolvePromise(output.trim());
      else reject(new Error(output.trim() || `${command} exited with code ${code}`));
    });
  });
}
