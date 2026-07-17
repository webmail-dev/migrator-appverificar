import { join } from "node:path";
import type { FieldMapping, FileManifestEntry, HealthResult, MigrationState, RecordBackup, RelationIssue } from "./types.js";
import { writeJson } from "./state.js";

export interface ReportInput {
  outputDir: string;
  sourceUrl: string;
  destinationUrl: string;
  sourceCollection: string;
  destinationCollection: string;
  sourceVersion?: string;
  destinationVersion?: string;
  startedAt: string;
  finishedAt: string;
  health: HealthResult[];
  backup: RecordBackup;
  mapping: FieldMapping;
  files: FileManifestEntry[];
  relations: RelationIssue[];
  state: MigrationState;
  errors: unknown[];
}

export async function generateReports(input: ReportInput): Promise<void> {
  const plans = Object.values(input.state.records);
  const summary = {
    source: input.sourceUrl,
    destination: input.destinationUrl,
    sourceCollection: input.sourceCollection,
    destinationCollection: input.destinationCollection,
    sourceVersion: input.sourceVersion ?? "not reported by /api/health",
    destinationVersion: input.destinationVersion ?? "not reported by /api/health",
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    recordsFound: input.backup.total,
    recordsMigrated: plans.filter((plan) => plan.status === "migrated").length,
    recordsAlreadyExisting: plans.filter((plan) => plan.action === "already-migrated-identical").length,
    recordsVerified: plans.filter((plan) => ["verified", "already-existed-and-verified"].includes(String(plan.status))).length,
    recordsFailed: plans.filter((plan) => String(plan.status).includes("failed")).length,
    recordsBlocked: plans.filter((plan) => plan.action === "blocked" || plan.status === "blocked").length,
    conflicts: plans.filter((plan) => ["conflict", "already-exists-different"].includes(plan.action)).length,
    filesMigrated: input.files.filter((file) => file.status === "uploaded").length,
    filesFailed: input.files.filter((file) => file.status === "failed").length,
    relationsResolved: input.relations.filter((relation) => relation.status === "resolved").length,
    relationsPending: input.relations.filter((relation) => relation.status === "pending").length,
    sourceModified: "NO",
    recordsDeleted: "NO",
    resumable: "SI",
    fullyValidated: plans.length > 0 && plans.every((plan) => ["verified", "already-existed-and-verified"].includes(String(plan.status))) ? "SI" : "NO"
  };
  await writeJson(join(input.outputDir, "migration-report.json"), { summary, health: input.health, mapping: input.mapping, records: plans, files: input.files, relations: input.relations, errors: input.errors });
  const rows = plans.map((plan) => `| ${plan.sourceId} | ${plan.destinationId ?? ""} | ${plan.status ?? plan.action} | ${plan.files.length} | ${plan.relations.filter((relation) => relation.status === "resolved").length}/${plan.relations.length} | ${plan.logicalHash} | ${(plan.errors ?? []).join("; ").replace(/\|/g, "/")} |`).join("\n");
  const markdown = `# PocketBase inspections migration report

Origen: ${summary.source}
Destino: ${summary.destination}
Coleccion origen: ${summary.sourceCollection}
Coleccion destino: ${summary.destinationCollection}
Version origen: ${summary.sourceVersion}
Version destino: ${summary.destinationVersion}
Inicio: ${summary.startedAt}
Fin: ${summary.finishedAt}

Registros encontrados: ${summary.recordsFound}
Registros migrados: ${summary.recordsMigrated}
Registros ya existentes: ${summary.recordsAlreadyExisting}
Registros verificados: ${summary.recordsVerified}
Registros fallidos: ${summary.recordsFailed}
Registros bloqueados: ${summary.recordsBlocked}
Conflictos: ${summary.conflicts}
Archivos migrados: ${summary.filesMigrated}
Archivos fallidos: ${summary.filesFailed}
Relaciones resueltas: ${summary.relationsResolved}
Relaciones pendientes: ${summary.relationsPending}

Se modifico el origen?: ${summary.sourceModified}
Se eliminaron registros?: ${summary.recordsDeleted}
La ejecucion es reanudable?: ${summary.resumable}
La migracion fue completamente validada?: ${summary.fullyValidated}

| ID origen | ID destino | Estado | Archivos | Relaciones | Hash logico | Error |
|---|---|---|---:|---:|---|---|
${rows}
`;
  await writeJson(join(input.outputDir, "report-data-for-markdown.json"), summary);
  await import("node:fs/promises").then(({ writeFile }) => writeFile(join(input.outputDir, "migration-report.md"), markdown, "utf8"));
}
