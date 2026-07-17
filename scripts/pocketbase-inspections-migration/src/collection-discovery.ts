import type { CollectionDiscoveryItem, MigrationConfig, PocketBaseCollection } from "./types.js";
import { PocketBaseClient } from "./pocketbase-client.js";
import { fieldsOf } from "./schema-inspector.js";
import { resolveDependencyGraph } from "./dependency-resolver.js";

export const SYSTEM_COLLECTION_NAMES = new Set(["_superusers", "_authOrigins", "_externalAuths", "_mfas", "_otps"]);

export const SYSTEM_COLLECTION_NOTE =
  "Las colecciones internas de PocketBase se excluyen porque contienen datos de autenticacion y metadatos del sistema que no deben copiarse como colecciones de negocio.";

export function isSystemCollection(collection: PocketBaseCollection): boolean {
  return Boolean(collection.system) || collection.name.startsWith("_") || SYSTEM_COLLECTION_NAMES.has(collection.name);
}

export function validateCollectionNames(names: string[]): string[] {
  const unique = [...new Set(names.map((name) => name.trim()).filter(Boolean))];
  for (const name of unique) {
    if (!/^[A-Za-z0-9_ -]{1,80}$/.test(name)) throw new Error(`Invalid collection name: ${name}`);
  }
  return unique;
}

export async function discoverCollections(
  config: MigrationConfig,
  sourceClient: PocketBaseClient,
  destinationCollections: PocketBaseCollection[] = []
): Promise<{ collections: CollectionDiscoveryItem[]; note: string }> {
  const sourceCollections = await sourceClient.listCollections();
  const destinationByName = new Map(destinationCollections.map((collection) => [collection.name, collection]));
  const graph = resolveDependencyGraph(sourceCollections.filter((collection) => !isSystemCollection(collection)));
  const counts = new Map<string, number | null>();

  for (const collection of sourceCollections) {
    if (isSystemCollection(collection)) {
      counts.set(collection.name, null);
      continue;
    }
    try {
      counts.set(collection.name, await sourceClient.countRecords(collection.name));
    } catch {
      counts.set(collection.name, null);
    }
  }

  const collections = sourceCollections.map((collection): CollectionDiscoveryItem => {
    const fields = fieldsOf(collection);
    const fieldTypes = fieldTypeCounts(fields);
    const destination = destinationByName.get(collection.name);
    const system = isSystemCollection(collection);
    const destinationStatus = destination ? "exists-in-destination" : "missing-in-destination";
    const blockedBy = (graph.dependencies[collection.name] ?? []).filter((name) => !destinationByName.has(name));
    const status = system ? "not-inspected" : blockedBy.length > 0 ? "blocked-by-dependency" : "inspected";
    return {
      id: collection.id,
      name: collection.name,
      type: collection.type ?? "base",
      system,
      migrable: !system && collection.type !== "view",
      excludedReason: system ? SYSTEM_COLLECTION_NOTE : collection.type === "view" ? "Las vistas se inspeccionan, pero no se migran como colecciones base." : undefined,
      recordCount: counts.get(collection.name) ?? null,
      fieldCount: fields.length,
      requiredFields: fields.filter((field) => field.required).map((field) => field.name),
      uniqueFields: fields.filter((field) => field.unique).map((field) => field.name),
      indexes: Array.isArray(collection.indexes) ? collection.indexes : [],
      rules: {
        list: collection.listRule ?? null,
        view: collection.viewRule ?? null,
        create: collection.createRule ?? null,
        update: collection.updateRule ?? null,
        delete: collection.deleteRule ?? null
      },
      fieldTypes,
      hasRelations: Boolean(fieldTypes.relation),
      hasFiles: Boolean(fieldTypes.file),
      hasSelects: Boolean(fieldTypes.select),
      hasJson: Boolean(fieldTypes.json),
      hasDates: Boolean(fieldTypes.date),
      hasNumbers: Boolean(fieldTypes.number),
      dependsOn: graph.dependencies[collection.name] ?? [],
      dependedOnBy: graph.dependents[collection.name] ?? [],
      destination: {
        exists: Boolean(destination),
        id: destination?.id,
        status: destinationStatus
      },
      status
    };
  });

  return {
    collections: collections.sort((a, b) => Number(b.migrable) - Number(a.migrable) || a.name.localeCompare(b.name)),
    note: SYSTEM_COLLECTION_NOTE
  };
}

function fieldTypeCounts(fields: ReturnType<typeof fieldsOf>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const field of fields) counts[field.type] = (counts[field.type] ?? 0) + 1;
  return counts;
}
