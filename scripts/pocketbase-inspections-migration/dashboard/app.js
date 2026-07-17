const labels = {
  history: "Historial",
  inspect: "Inspeccionar",
  "collections-discover": "Descubrir colecciones",
  "schema-generate": "Generar esquema",
  "schema-generate-selected": "Generar esquemas seleccionados",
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
  "collections-discover": "primary",
  "pb-local-verify": "primary"
};

const $ = (id) => document.getElementById(id);

let polling = null;
let initializedOptions = false;
let selectedCollections = new Set();
let collectionsCache = [];
let currentSchema = null;
let currentSchemaFormat = "simplifiedReview";

const steps = [
  "Conectar",
  "Inspeccionar origen",
  "Seleccionar colecciones",
  "Generar esquemas",
  "Revisar diferencias",
  "Aplicar esquemas",
  "Dry run",
  "Migrar datos",
  "Verificar",
  "Finalizar"
];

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
    limit: Number.isFinite(limit) && limit > 0 ? limit : 5,
    collections: [...selectedCollections]
  };
}

function recommendedStep(summary) {
  const collections = summary.collections?.collections ?? [];
  const selected = selectedCollections.size;
  const destination = $("destination")?.value ?? "local";
  if (!collections.length) return "Inspecciona el origen para detectar colecciones.";
  if (!selected) return "Selecciona las colecciones que deseas migrar.";
  if (collections.some((item) => selectedCollections.has(item.name) && item.status === "blocked-by-dependency")) return "Resuelve o selecciona dependencias antes de migrar.";
  if (!summary.latestReport && destination === "production") return "Ejecuta un dry run local antes de escribir en produccion.";
  if (summary.status?.migration?.dryRunSuccessful !== true) return "Ejecuta un dry run antes de escribir registros.";
  if (summary.status?.migration?.verified !== true) return "Migra pocos registros y verifica el resultado.";
  return "Verifica la migracion completada y revisa los artefactos.";
}

function renderStepper(summary) {
  const container = $("workflow-stepper");
  const collections = summary.collections?.collections ?? [];
  const selected = selectedCollections.size;
  const dryRun = summary.status?.migration?.dryRunSuccessful === true;
  const verified = summary.status?.migration?.verified === true;
  const completed = [
    Boolean(summary.health),
    collections.length > 0,
    selected > 0,
    collections.some((item) => item.status === "inspected" || item.status === "schema-generated"),
    false,
    summary.status?.destination?.schemaCreated === true,
    dryRun,
    Boolean(summary.latestReport?.summary),
    verified,
    verified
  ];
  container.innerHTML = steps.map((step, index) => `
    <div class="workflow-step ${completed[index] ? "done" : index === completed.findIndex((item) => !item) ? "active" : ""}">
      <span>${index + 1}</span>
      <strong>${step}</strong>
    </div>
  `).join("");
}

function collectionBadge(value, trueLabel = "Si") {
  return value ? `<span class="badge success">${trueLabel}</span>` : `<span class="badge neutral">No</span>`;
}

function filteredCollections() {
  const search = $("collection-search")?.value.trim().toLowerCase() ?? "";
  const type = $("collection-type-filter")?.value ?? "";
  const capability = $("collection-capability-filter")?.value ?? "";
  const sort = $("collection-sort")?.value ?? "name";
  const rows = collectionsCache.filter((collection) => {
    if (search && !collection.name.toLowerCase().includes(search)) return false;
    if (type && collection.type !== type) return false;
    if (capability === "files" && !collection.hasFiles) return false;
    if (capability === "relations" && !collection.hasRelations) return false;
    return true;
  });
  return rows.sort((a, b) => {
    if (sort === "records") return (b.recordCount ?? -1) - (a.recordCount ?? -1) || a.name.localeCompare(b.name);
    if (sort === "dependencies") return (b.dependsOn.length + b.dependedOnBy.length) - (a.dependsOn.length + a.dependedOnBy.length) || a.name.localeCompare(b.name);
    return a.name.localeCompare(b.name);
  });
}

function renderCollections(summary) {
  collectionsCache = summary.collections?.collections ?? [];
  const table = $("collections");
  const empty = $("collections-empty");
  const note = summary.collections?.note;
  if (note) $("system-note").textContent = note;
  table.innerHTML = "";
  const rows = filteredCollections();
  empty.hidden = rows.length > 0;
  for (const collection of rows) {
    const selected = selectedCollections.has(collection.name);
    const disabled = !collection.migrable;
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><input type="checkbox" data-select="${collection.name}" ${selected ? "checked" : ""} ${disabled ? "disabled" : ""} aria-label="Seleccionar ${collection.name}"></td>
      <td><strong>${collection.name}</strong><small>${collection.id}</small></td>
      <td>${collection.type}</td>
      <td>${valueOrDash(collection.recordCount)}</td>
      <td>${collectionBadge(collection.hasFiles)}</td>
      <td>${collectionBadge(collection.hasRelations)}</td>
      <td><span title="${collection.dependsOn.join(", ")}">${collection.dependsOn.length}</span></td>
      <td><span class="badge ${collection.destination.exists ? "success" : "warning"}">${collection.destination.exists ? "Existe" : "No existe"}</span></td>
      <td class="row-actions">
        <button class="button ghost compact" data-schema="${collection.name}" type="button">Ver</button>
        <button class="button ghost compact" data-copy="${collection.name}" type="button">Copiar</button>
      </td>
    `;
    table.appendChild(tr);
  }
  table.querySelectorAll("[data-select]").forEach((input) => {
    input.addEventListener("change", () => {
      if (input.checked) selectedCollections.add(input.dataset.select);
      else selectedCollections.delete(input.dataset.select);
      $("selected-count").textContent = String(selectedCollections.size);
    });
  });
  table.querySelectorAll("[data-schema]").forEach((button) => button.addEventListener("click", () => openSchema(button.dataset.schema)));
  table.querySelectorAll("[data-copy]").forEach((button) => button.addEventListener("click", async () => {
    await openSchema(button.dataset.copy, false);
    await copyCurrentSchema(button);
  }));
  $("selected-count").textContent = String(selectedCollections.size);
}

async function openSchema(collection, show = true) {
  const response = await fetch(`/api/schema?collection=${encodeURIComponent(collection)}`, { cache: "no-store" });
  const body = await response.json();
  if (body.error) {
    window.alert(body.error);
    return;
  }
  currentSchema = body.artifact;
  currentSchemaFormat = "simplifiedReview";
  $("schema-title").textContent = collection;
  renderSchemaContent();
  if (show) $("schema-modal").hidden = false;
}

function renderSchemaContent() {
  if (!currentSchema) return;
  const value = currentSchema.formats?.[currentSchemaFormat] ?? currentSchema.schema ?? currentSchema;
  $("schema-content").textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  document.querySelectorAll(".schema-tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.format === currentSchemaFormat));
}

async function copyCurrentSchema(button = $("schema-copy")) {
  const text = $("schema-content").textContent ?? "";
  try {
    await navigator.clipboard.writeText(text);
    const old = button.textContent;
    button.textContent = "Copiado";
    setTimeout(() => { button.textContent = old; }, 1400);
  } catch {
    const range = document.createRange();
    range.selectNodeContents($("schema-content"));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    window.alert("El navegador bloqueo el portapapeles. El esquema quedo seleccionado para copiar manualmente.");
  }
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
  $("next-step").textContent = recommendedStep(summary);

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
  renderStepper(summary);
  renderCollections(summary);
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
    const text = window.prompt(`Vas a migrar ${scope} al destino de PRODUCCION. Escribe MIGRAR A PRODUCCION para continuar.`);
    if (text !== "MIGRAR A PRODUCCION") return;
    options.productionConfirmation = text;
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
$("select-all-collections").addEventListener("click", () => {
  selectedCollections = new Set(collectionsCache.filter((collection) => collection.migrable).map((collection) => collection.name));
  renderCollections({ collections: { collections: collectionsCache, note: $("system-note").textContent } });
});
$("clear-collections").addEventListener("click", () => {
  selectedCollections.clear();
  renderCollections({ collections: { collections: collectionsCache, note: $("system-note").textContent } });
});
["collection-search", "collection-type-filter", "collection-capability-filter", "collection-sort"].forEach((id) => {
  $(id).addEventListener("input", () => renderCollections({ collections: { collections: collectionsCache, note: $("system-note").textContent } }));
});
$("schema-close").addEventListener("click", () => { $("schema-modal").hidden = true; });
$("schema-copy").addEventListener("click", () => copyCurrentSchema());
$("schema-download").addEventListener("click", () => {
  const text = $("schema-content").textContent ?? "";
  const blob = new Blob([text], { type: currentSchemaFormat.includes("Migration") ? "text/javascript" : "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${$("schema-title").textContent}.${currentSchemaFormat}.txt`;
  link.click();
  URL.revokeObjectURL(link.href);
});
document.querySelectorAll(".schema-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    currentSchemaFormat = tab.dataset.format;
    renderSchemaContent();
  });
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
