const labels = {
  history: "Historial",
  inspect: "Inspeccionar",
  "schema-generate": "Generar esquema",
  "schema-validate": "Validar esquema",
  "pb-local-init": "Inicializar PB",
  "pb-local-migrate": "Migrar PB local",
  "pb-local-verify": "Verificar PB",
  "dry-run": "Dry run",
  execute: "Migrar datos",
  verify: "Verificar migracion"
};

const commandKinds = {
  execute: "danger",
  "dry-run": "primary",
  inspect: "primary",
  "pb-local-verify": "primary"
};

const $ = (id) => document.getElementById(id);

let polling = null;
let initializedOptions = false;

function valueOrDash(value) {
  return value === undefined || value === null || value === "" ? "--" : value;
}

function boolText(value) {
  if (value === true) return "OK";
  if (value === false) return "Pendiente";
  return "--";
}

function setLoading(isLoading) {
  document.body.classList.toggle("is-loading", isLoading);
}

function latestOutput(summary) {
  const run = summary.activeRun ?? summary.runs?.[0];
  if (!run) return "No hay salida reciente.";
  const finished = run.finishedAt ? `\n\n# Finalizado: ${new Date(run.finishedAt).toLocaleString()} · exit ${run.exitCode}` : "";
  return `$ ${labels[run.command] ?? run.command}\n\n${run.output || "Proceso iniciado..."}${finished}`;
}

function renderCommands(summary) {
  const container = $("commands");
  container.innerHTML = "";
  for (const command of summary.commands ?? []) {
    const button = document.createElement("button");
    const kind = commandKinds[command] ?? "";
    button.className = `command-button ${kind}`.trim();
    button.type = "button";
    button.textContent = labels[command] ?? command;
    button.disabled = Boolean(summary.activeRun);
    button.setAttribute("aria-label", `Ejecutar ${labels[command] ?? command}`);
    button.addEventListener("click", () => runCommand(command));
    container.appendChild(button);
  }
}

function currentOptions() {
  const all = $("all-records").checked;
  const limit = Number.parseInt($("limit").value, 10);
  return {
    destination: $("destination").value,
    all,
    limit: Number.isFinite(limit) && limit > 0 ? limit : 5
  };
}

function artifactStatus(artifact) {
  if (artifact.type === "run") return { label: "Run", className: "success" };
  if (artifact.name?.includes("latest")) return { label: "Actual", className: "warning" };
  return { label: "Archivo", className: "neutral" };
}

function renderArtifacts(artifacts) {
  const table = $("artifacts");
  const empty = $("artifacts-empty");
  table.innerHTML = "";

  if (!artifacts?.length) {
    empty.hidden = false;
    return;
  }

  empty.hidden = true;
  for (const artifact of artifacts.slice(0, 10)) {
    const status = artifactStatus(artifact);
    const row = document.createElement("tr");
    row.innerHTML = `
      <td><span class="truncate" title="${artifact.name}">${artifact.name}</span></td>
      <td>${artifact.type}</td>
      <td><span class="badge ${status.className}">${status.label}</span></td>
    `;
    table.appendChild(row);
  }
}

function render(summary) {
  const status = summary.status ?? {};
  const source = status.source ?? {};
  const destination = status.destination ?? {};
  const migration = status.migration ?? {};
  const health = summary.health ?? {};
  const localInit = summary.localInit ?? {};

  if (!initializedOptions) {
    $("limit").value = summary.options?.defaultLimit ?? 5;
    $("source-control-url").value = summary.options?.sourceUrl ?? "https://db.buckapi.online:8095";
    initializedOptions = true;
  }

  $("source-count").textContent = valueOrDash(source.recordCount);
  $("source-url").textContent = valueOrDash(source.url || summary.options?.sourceUrl);
  $("destination-state").textContent = destination.schemaCreated ? "Esquema listo" : "Pendiente";
  $("destination-url").textContent = valueOrDash(destination.url ?? health.url);
  $("dry-run-state").textContent = boolText(migration.dryRunSuccessful);
  $("updated-at").textContent = status.lastUpdatedAt ? new Date(status.lastUpdatedAt).toLocaleString() : "Sin actualizacion";
  $("verify-state").textContent = boolText(migration.verified);
  $("pb-latency").textContent = health.ok ? `${health.responseMs} ms` : valueOrDash(health.error);

  $("source-collection").textContent = valueOrDash(source.collection);
  $("destination-collection").textContent = valueOrDash(destination.collection);
  $("local-version").textContent = valueOrDash(localInit.version ?? destination.version);
  $("blocking").textContent = status.lastBlockingReason || "Sin bloqueos registrados.";

  const pill = $("pb-pill");
  pill.textContent = health.ok ? "PocketBase local activo" : "PocketBase local caido";
  pill.className = `status-pill ${health.ok ? "ok" : "bad"}`;

  const dot = document.querySelector(".status-dot");
  dot.className = `status-dot ${health.ok ? "ok" : "bad"}`;
  $("sidebar-health").textContent = health.ok ? "Local conectado" : "Local sin respuesta";

  $("active-run").textContent = summary.activeRun ? `Ejecutando: ${labels[summary.activeRun.command]}` : "Sin proceso activo";
  $("log-badge").textContent = summary.activeRun ? "Activo" : "Logs";
  $("log-badge").className = `badge ${summary.activeRun ? "warning" : "neutral"}`;
  $("logs").textContent = latestOutput(summary);

  renderCommands(summary);
  renderArtifacts(summary.artifacts);
}

async function load() {
  setLoading(true);
  try {
    const response = await fetch("/api/summary", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    render(await response.json());
  } catch (error) {
    $("logs").textContent = `Error cargando el resumen del panel.\n\n${error instanceof Error ? error.message : String(error)}\n\nReintenta con el boton Actualizar.`;
    $("pb-pill").textContent = "Panel con error";
    $("pb-pill").className = "status-pill bad";
  } finally {
    setLoading(false);
  }
}

async function runCommand(command) {
  const options = currentOptions();
  if (command === "execute" && options.destination === "production") {
    const scope = options.all ? "todos los registros" : `${options.limit} registros`;
    const ok = window.confirm(`Vas a migrar ${scope} al destino de PRODUCCION. Continua solo si ya corriste un dry-run exitoso con la misma seleccion.`);
    if (!ok) return;
  }

  await fetch("/api/run", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ command, options })
  });
  await load();
  if (!polling) polling = setInterval(load, 1500);
}

function closeDrawer() {
  $("sidebar").classList.remove("open");
  $("drawer-backdrop").hidden = true;
  $("menu-toggle").setAttribute("aria-expanded", "false");
}

function toggleDrawer() {
  const open = !$("sidebar").classList.contains("open");
  $("sidebar").classList.toggle("open", open);
  $("drawer-backdrop").hidden = !open;
  $("menu-toggle").setAttribute("aria-expanded", String(open));
}

$("refresh").addEventListener("click", load);
$("menu-toggle").addEventListener("click", toggleDrawer);
$("drawer-backdrop").addEventListener("click", closeDrawer);
$("profile-button").addEventListener("click", () => {
  const dropdown = $("profile-dropdown");
  const open = dropdown.hidden;
  dropdown.hidden = !open;
  $("profile-button").setAttribute("aria-expanded", String(open));
});
$("theme-toggle").addEventListener("click", () => {
  document.body.classList.toggle("theme-contrast");
});
$("all-records").addEventListener("change", () => {
  $("limit").disabled = $("all-records").checked;
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeDrawer();
    $("profile-dropdown").hidden = true;
    $("profile-button").setAttribute("aria-expanded", "false");
  }
});

document.querySelectorAll(".nav-item").forEach((item) => {
  item.addEventListener("click", () => {
    document.querySelectorAll(".nav-item").forEach((navItem) => navItem.classList.remove("active"));
    item.classList.add("active");
    closeDrawer();
  });
});

load();
setInterval(load, 8000);
