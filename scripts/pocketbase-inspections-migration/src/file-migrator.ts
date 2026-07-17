import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FieldMapping, FileManifestEntry, PocketBaseCollection, PocketBaseRecord } from "./types.js";
import { fieldsOf } from "./schema-inspector.js";
import { PocketBaseClient } from "./pocketbase-client.js";
import { sha256 } from "./normalization.js";

export function detectFileEntries(records: PocketBaseRecord[], collection: PocketBaseCollection, sourceClient: PocketBaseClient, mapping: FieldMapping): FileManifestEntry[] {
  const entries: FileManifestEntry[] = [];
  const fileFields = fieldsOf(collection).filter((field) => field.type === "file");
  const collectionRef = collection.id || collection.name;
  for (const record of records) {
    for (const field of fileFields) {
      const entry = mapping.fields[field.name];
      if (!entry || entry.strategy !== "download-and-upload") continue;
      const raw = record[field.name];
      const names = Array.isArray(raw) ? raw : raw ? [raw] : [];
      for (const value of names) {
        const sourceName = String(value);
        entries.push({
          recordId: record.id,
          field: field.name,
          sourceName,
          sourceUrl: sourceClient.fileUrl(collectionRef, record.id, sourceName),
          status: "detected"
        });
      }
    }
  }
  return entries;
}

export async function checkFiles(sourceClient: PocketBaseClient, entries: FileManifestEntry[], tmpRoot: string, download: boolean): Promise<FileManifestEntry[]> {
  await mkdir(tmpRoot, { recursive: true });
  const checked: FileManifestEntry[] = [];
  for (const entry of entries) {
    if (!download || !entry.sourceUrl) {
      checked.push({ ...entry, status: "skipped" });
      continue;
    }
    try {
      const file = await sourceClient.downloadFile(entry.sourceUrl);
      const fileHash = sha256(file.data);
      const tmpPath = join(tmpRoot, `${entry.recordId}-${entry.field}-${fileHash.slice(0, 12)}`);
      await writeFile(tmpPath, Buffer.from(file.data));
      checked.push({ ...entry, sourceSize: file.size, sourceSha256: fileHash, status: "checked" });
      await rm(tmpPath, { force: true });
    } catch (error) {
      checked.push({ ...entry, status: "failed", error: error instanceof Error ? error.message : String(error) });
    }
  }
  return checked;
}

export async function appendFilesToForm(sourceClient: PocketBaseClient, form: FormData, record: PocketBaseRecord, entries: FileManifestEntry[]): Promise<FileManifestEntry[]> {
  const updated: FileManifestEntry[] = [];
  for (const entry of entries.filter((candidate) => candidate.recordId === record.id)) {
    try {
      if (!entry.sourceUrl) throw new Error("missing sourceUrl");
      const downloaded = await sourceClient.downloadFile(entry.sourceUrl);
      const blob = new Blob([downloaded.data]);
      form.append(entry.field, blob, entry.sourceName);
      updated.push({ ...entry, sourceSize: downloaded.size, sourceSha256: sha256(downloaded.data), status: "checked" });
    } catch (error) {
      updated.push({ ...entry, status: "failed", error: error instanceof Error ? error.message : String(error) });
    }
  }
  return updated;
}
