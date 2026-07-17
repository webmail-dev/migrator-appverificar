import type { FieldMapping, FieldMappingEntry, PocketBaseCollection, PocketBaseField, PocketBaseRecord } from "./types.js";
import { sha256, stableStringify } from "./normalization.js";

const CANDIDATE_NAMES = ["inspecciones", "inspections", "inspection", "inspeccion", "solicitudes_inspeccion"];
const SYSTEM_FIELDS = new Set(["id", "created", "updated", "collectionId", "collectionName", "expand"]);

export function fieldsOf(collection: PocketBaseCollection): PocketBaseField[] {
  return collection.fields ?? collection.schema ?? [];
}

export function findInspectionCandidates(collections: PocketBaseCollection[], counts: Map<string, number>, expected: number): PocketBaseCollection[] {
  return collections.filter((collection) => {
    const name = collection.name.toLowerCase();
    const count = counts.get(collection.name) ?? 0;
    const byName = CANDIDATE_NAMES.includes(name) || name.includes("inspec");
    const byCount = Math.abs(count - expected) <= Math.max(10, Math.ceil(expected * 0.15));
    const byFields = fieldsOf(collection).some((field) => /foto|firma|inspector|vehiculo|direccion|estado|cliente/i.test(field.name));
    return byName || (byCount && byFields);
  });
}

export function compareSchemas(source: PocketBaseCollection, destination: PocketBaseCollection): FieldMapping {
  const sourceFields = new Map(fieldsOf(source).map((field) => [field.name, field]));
  const destinationFields = new Map(fieldsOf(destination).map((field) => [field.name, field]));
  const fields: Record<string, FieldMappingEntry> = {};
  const blockers: string[] = [];
  const names = new Set([...sourceFields.keys(), ...destinationFields.keys(), ...SYSTEM_FIELDS]);

  for (const name of [...names].sort()) {
    const sourceField = sourceFields.get(name);
    const destinationField = destinationFields.get(name);
    if (SYSTEM_FIELDS.has(name)) {
      fields[name] = { source: name, destination: name, strategy: "ignore-system-field", compatible: true };
      continue;
    }
    if (sourceField && destinationField) {
      const compatible = sourceField.type === destinationField.type;
      const strategy = strategyFor(sourceField, destinationField, compatible);
      const entry: FieldMappingEntry = {
        source: name,
        destination: name,
        strategy,
        compatible: compatible || strategy === "convert",
        sourceType: sourceField.type,
        destinationType: destinationField.type,
        requiredDestination: Boolean(destinationField.required)
      };
      if (!entry.compatible) {
        entry.reason = `type mismatch ${sourceField.type} -> ${destinationField.type}`;
        if (destinationField.required) blockers.push(`${name}: required destination field has incompatible type`);
      }
      fields[name] = entry;
      continue;
    }
    if (sourceField && !destinationField) {
      fields[name] = {
        source: name,
        strategy: "manual-review",
        compatible: false,
        sourceType: sourceField.type,
        reason: "field exists only in source"
      };
      continue;
    }
    if (!sourceField && destinationField) {
      const entry: FieldMappingEntry = {
        destination: name,
        strategy: destinationField.required ? "unsupported" : "manual-review",
        compatible: !destinationField.required,
        destinationType: destinationField.type,
        requiredDestination: Boolean(destinationField.required),
        reason: "field exists only in destination"
      };
      if (destinationField.required) blockers.push(`${name}: required destination field is missing in source`);
      fields[name] = entry;
    }
  }

  const schemaHash = sha256(stableStringify({ source: fieldsOf(source), destination: fieldsOf(destination), fields }));
  return { sourceCollection: source.name, destinationCollection: destination.name, fields, blockers, schemaHash };
}

function strategyFor(source: PocketBaseField, destination: PocketBaseField, compatible: boolean): FieldMappingEntry["strategy"] {
  if (source.type === "file" && destination.type === "file") return "download-and-upload";
  if (source.type === "relation" && destination.type === "relation") return "relation-map";
  if (!compatible && canConvert(source.type, destination.type)) return "convert";
  return compatible ? "copy" : "unsupported";
}

function canConvert(source: string, destination: string): boolean {
  return (source === "number" && destination === "text") || (source === "text" && destination === "editor");
}

export function schemaDiagnostics(source: PocketBaseCollection, destination: PocketBaseCollection): unknown[] {
  const destinationFields = new Map(fieldsOf(destination).map((field) => [field.name, field]));
  const diagnostics: unknown[] = fieldsOf(source).map((field) => {
    const dest = destinationFields.get(field.name);
    return {
      name: field.name,
      sourceType: field.type,
      destinationType: dest?.type ?? null,
      sourceRequired: Boolean(field.required),
      destinationRequired: Boolean(dest?.required),
      sourceUnique: Boolean(field.unique),
      destinationUnique: Boolean(dest?.unique),
      sourceMaxSelect: field.maxSelect ?? field.options?.maxSelect ?? null,
      destinationMaxSelect: dest?.maxSelect ?? dest?.options?.maxSelect ?? null,
      sourceCollectionId: field.collectionId ?? field.options?.collectionId ?? null,
      destinationCollectionId: dest?.collectionId ?? dest?.options?.collectionId ?? null,
      sourceOptions: field.options ?? null,
      destinationOptions: dest?.options ?? null,
      onlyInSource: !dest,
      onlyInDestination: false
    };
  });
  diagnostics.push(...fieldsOf(destination).filter((field) => !fieldsOf(source).some((sourceField) => sourceField.name === field.name)).map((field) => ({
    name: field.name,
    sourceType: null,
    destinationType: field.type,
      sourceRequired: false,
      destinationRequired: Boolean(field.required),
      sourceUnique: false,
      destinationUnique: Boolean(field.unique),
      sourceMaxSelect: null,
      destinationMaxSelect: field.maxSelect ?? field.options?.maxSelect ?? null,
      sourceCollectionId: null,
      destinationCollectionId: field.collectionId ?? field.options?.collectionId ?? null,
      sourceOptions: null,
    destinationOptions: field.options ?? null,
    onlyInSource: false,
    onlyInDestination: true
  })));
  return diagnostics;
}

export function sampleCounts(recordsByCollection: Map<string, PocketBaseRecord[]>): Map<string, number> {
  return new Map([...recordsByCollection].map(([name, records]) => [name, records.length]));
}
