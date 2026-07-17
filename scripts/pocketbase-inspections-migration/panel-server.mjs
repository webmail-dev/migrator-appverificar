import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { spawn } from "node:child_process";

const root = process.cwd();
const dashboardRoot = join(root, "dashboard");
const host = process.env.PANEL_HOST ?? "127.0.0.1";
const port = Number.parseInt(process.env.PANEL_PORT ?? "5177", 10);
const sourceUrl = process.env.PB_SOURCE_URL ?? "https://db.buckapi.online:8095";
const pbUrl = process.env.PB_PANEL_POCKETBASE_URL ?? "http://127.0.0.1:8099";
const productionDestinationUrl = process.env.PB_PRODUCTION_DESTINATION_URL ?? "https://db.appverificar.online";
const localDestinationUrl = process.env.PB_LOCAL_DESTINATION_URL ?? pbUrl;
const localDestinationEmail = process.env.PB_LOCAL_SUPERUSER_EMAIL ?? "local@appverificar.test";
const localDestinationPassword = process.env.PB_LOCAL_SUPERUSER_PASSWORD ?? "LocalPocketBase12345!";

const commands = {
  history: ["npm", ["run", "migration:history"]],
  inspect: ["npm", ["run", "migration:inspect"]],
  "schema-generate": ["npm", ["run", "migration:schema:generate"]],
  "schema-validate": ["npm", ["run", "migration:schema:validate"]],
  "pb-local-init": ["npm", ["run", "pb:local:init"]],
  "pb-local-migrate": ["npm", ["run", "pb:local:migrate"]],
  "pb-local-verify": ["npm", ["run", "pb:local:verify"]],
  "dry-run": ["npm", ["run", "migration:dry-run"]],
  execute: ["npm", ["run", "migration:execute"]],
  verify: ["npm", ["run", "migration:verify"]]
};

const runs = [];
let activeRun = null;

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
};

function sendJson(res, status, body) {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(payload);
}

async function readJsonFile(path, fallback = null) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return fallback;
  }
}

async function getLatestReport() {
  const outputRoot = join(root, "migration-output");
  try {
    const entries = await readdir(outputRoot, { withFileTypes: true });
    const dirs = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort().reverse();
    for (const dir of dirs) {
      const report = await readJsonFile(join(outputRoot, dir, "migration-report.json"));
      if (report) return { dir, summary: report.summary ?? null, errors: Array.isArray(report.errors) ? report.errors.slice(0, 20) : [] };
    }
  } catch {}
  return null;
}

async function getArtifacts() {
  const outputRoot = join(root, "migration-output");
  try {
    const entries = await readdir(outputRoot, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory() || entry.name.endsWith(".json") || entry.name.endsWith(".md"))
      .map((entry) => ({ name: entry.name, type: entry.isDirectory() ? "run" : "file" }))
      .sort((a, b) => b.name.localeCompare(a.name));
  } catch {
    return [];
  }
}

async function getHealth() {
  const started = Date.now();
  try {
    const response = await fetch(`${pbUrl}/api/health`, { signal: AbortSignal.timeout(2500) });
    const body = await response.json().catch(() => ({}));
    return {
      url: pbUrl,
      ok: response.ok,
      status: response.status,
      responseMs: Date.now() - started,
      body
    };
  } catch (error) {
    return {
      url: pbUrl,
      ok: false,
      status: 0,
      responseMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

async function getSummary() {
  const status = await readJsonFile(join(root, "MIGRATION_STATUS.json"), null);
  const latestSource = await readJsonFile(join(root, "migration-output", "latest-source-inspection.json"), null);
  const localInit = await readJsonFile(join(root, ".local-pocketbase-test", "local-init.json"), null);
  const localVerify = await readJsonFile(join(root, ".local-pocketbase-test", "local-verify.json"), null);
  const latestReport = await getLatestReport();
  return {
    status,
    latestSource,
    localInit,
    localVerify,
    latestReport,
    artifacts: await getArtifacts(),
    health: await getHealth(),
    commands: Object.keys(commands),
    options: {
      defaultLimit: Number.parseInt(process.env.MIGRATION_LIMIT ?? "5", 10),
      sourceUrl,
      localDestinationUrl,
      productionDestinationUrl
    },
    activeRun,
    runs: runs.slice(0, 12)
  };
}

function commandEnv(options = {}) {
  const env = { ...process.env };
  const destination = options.destination === "production" ? "production" : "local";
  env.PB_SOURCE_URL = sourceUrl;
  if (destination === "local") {
    env.PB_DESTINATION_URL = localDestinationUrl;
    env.PB_DESTINATION_SUPERUSER_EMAIL = localDestinationEmail;
    env.PB_DESTINATION_SUPERUSER_PASSWORD = localDestinationPassword;
    delete env.PB_DESTINATION_AUTH_TOKEN;
  } else {
    env.PB_DESTINATION_URL = productionDestinationUrl;
  }

  if (options.all === true) {
    delete env.MIGRATION_LIMIT;
  } else {
    const limit = Number.parseInt(String(options.limit ?? ""), 10);
    if (Number.isFinite(limit) && limit > 0) env.MIGRATION_LIMIT = String(limit);
  }

  return env;
}

function startRun(commandName, options = {}) {
  if (!commands[commandName]) {
    return { error: `Unknown command: ${commandName}` };
  }
  if (activeRun) {
    return { error: `Command already running: ${activeRun.command}` };
  }

  const [command, args] = commands[commandName];
  const run = {
    id: `${Date.now()}`,
    command: commandName,
    options,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    exitCode: null,
    output: ""
  };
  activeRun = run;
  runs.unshift(run);

  const child = spawn(command, args, { cwd: root, env: commandEnv(options), stdio: ["ignore", "pipe", "pipe"] });
  const append = (chunk) => {
    run.output = `${run.output}${String(chunk)}`.slice(-30000);
  };
  child.stdout.on("data", append);
  child.stderr.on("data", append);
  child.on("error", (error) => {
    append(error instanceof Error ? error.message : String(error));
  });
  child.on("close", (code) => {
    run.exitCode = code;
    run.finishedAt = new Date().toISOString();
    activeRun = null;
  });
  return run;
}

async function serveStatic(req, res) {
  const url = new URL(req.url ?? "/", `http://${host}:${port}`);
  const requested = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const filePath = normalize(join(dashboardRoot, requested));
  if (!filePath.startsWith(dashboardRoot)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error("Not a file");
    res.writeHead(200, { "content-type": mimeTypes[extname(filePath)] ?? "application/octet-stream" });
    createReadStream(filePath).pipe(res);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://${host}:${port}`);
    if (url.pathname === "/api/summary" && req.method === "GET") {
      sendJson(res, 200, await getSummary());
      return;
    }
    if (url.pathname === "/api/run" && req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += String(chunk);
      const { command, options } = JSON.parse(body || "{}");
      const run = startRun(command, options);
      sendJson(res, run.error ? 409 : 202, run);
      return;
    }
    await serveStatic(req, res);
  } catch (error) {
    sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
  }
});

server.listen(port, host, () => {
  console.log(`Migration panel: http://${host}:${port}`);
  console.log(`PocketBase health target: ${pbUrl}`);
});
