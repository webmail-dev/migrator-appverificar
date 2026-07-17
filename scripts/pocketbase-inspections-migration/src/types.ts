export type Command =
  | "history"
  | "inspect"
  | "backup-source"
  | "collections:discover"
  | "schema:generate"
  | "schema:generate-selected"
  | "schema:validate"
  | "pb:local:init"
  | "pb:local:migrate"
  | "pb:local:start"
  | "pb:local:verify"
  | "test-sample"
  | "test-sample:verify"
  | "test-sample:cleanup"
  | "dry-run"
  | "execute"
  | "verify"
  | "resume";

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export interface EndpointConfig {
  label: "source" | "destination";
  url: string;
  email?: string;
  password?: string;
  authToken?: string;
}

export interface MigrationConfig {
  source: EndpointConfig;
  destination: EndpointConfig;
  sourceCollection?: string;
  destinationCollection?: string;
  selectedCollections: string[];
  batchSize: number;
  concurrency: number;
  dryRun: boolean;
  downloadFiles: boolean;
  preserveIds: boolean;
  verifyChecksums: boolean;
  timeoutMs: number;
  maxRetries: number;
  expectedApproximateCount: number;
  migrationLimit?: number;
  outputRoot: string;
  tmpRoot: string;
  localBinaryPath?: string;
  localDataDir: string;
  localHttpAddress: string;
  sampleEnabled: boolean;
  sampleSize: number;
  sampleIds?: string;
  confirmSampleCleanup?: string;
}

export interface HealthResult {
  label: string;
  url: string;
  status: number;
  ok: boolean;
  responseMs: number;
  redirected: boolean;
  finalUrl: string;
  version?: string;
  tlsError?: string;
  error?: string;
}

export interface PocketBaseField {
  id?: string;
  name: string;
  type: string;
  required?: boolean;
  unique?: boolean;
  options?: Record<string, unknown>;
  maxSelect?: number;
  collectionId?: string;
  cascadeDelete?: boolean;
}

export interface PocketBaseCollection {
  id: string;
  name: string;
  type?: string;
  schema?: PocketBaseField[];
  fields?: PocketBaseField[];
  listRule?: string | null;
  viewRule?: string | null;
  createRule?: string | null;
  updateRule?: string | null;
  deleteRule?: string | null;
  indexes?: string[];
  system?: boolean;
  options?: Record<string, unknown>;
  [key: string]: unknown;
}

export type CollectionStatus =
  | "not-inspected"
  | "inspected"
  | "schema-not-generated"
  | "schema-generated"
  | "missing-in-destination"
  | "exists-in-destination"
  | "matches-destination"
  | "has-differences"
  | "pending-schema-apply"
  | "ready-for-dry-run"
  | "ready-to-migrate"
  | "partially-migrated"
  | "migrated"
  | "verified"
  | "error"
  | "blocked-by-dependency";

export interface CollectionDiscoveryItem {
  id: string;
  name: string;
  type: string;
  system: boolean;
  migrable: boolean;
  excludedReason?: string;
  recordCount: number | null;
  fieldCount: number;
  requiredFields: string[];
  uniqueFields: string[];
  indexes: string[];
  rules: {
    list: string | null;
    view: string | null;
    create: string | null;
    update: string | null;
    delete: string | null;
  };
  fieldTypes: Record<string, number>;
  hasRelations: boolean;
  hasFiles: boolean;
  hasSelects: boolean;
  hasJson: boolean;
  hasDates: boolean;
  hasNumbers: boolean;
  dependsOn: string[];
  dependedOnBy: string[];
  destination: {
    exists: boolean;
    id?: string;
    status: CollectionStatus;
  };
  status: CollectionStatus;
}

export interface DependencyGraph {
  order: string[];
  dependencies: Record<string, string[]>;
  dependents: Record<string, string[]>;
  cycles: string[][];
  blocked: Record<string, string[]>;
}

export interface CollectionSchemaArtifact {
  collection: string;
  collectionId: string;
  type: string;
  generatedAt: string;
  dependencyOrder: string[];
  dependencies: string[];
  schema: PocketBaseCollection;
  formats: {
    collectionJson: unknown;
    adminApiPayload: unknown;
    simplifiedReview: unknown;
    pocketbaseMigrationJs: string;
  };
}

export interface PocketBaseRecord {
  id: string;
  collectionId?: string;
  collectionName?: string;
  created?: string;
  updated?: string;
  expand?: Record<string, unknown>;
  [key: string]: unknown;
}

export type FieldStrategy =
  | "copy"
  | "rename"
  | "convert"
  | "relation-map"
  | "download-and-upload"
  | "ignore-system-field"
  | "manual-review"
  | "unsupported";

export interface FieldMappingEntry {
  source?: string;
  destination?: string;
  strategy: FieldStrategy;
  compatible: boolean;
  reason?: string;
  sourceType?: string;
  destinationType?: string;
  requiredDestination?: boolean;
}

export interface FieldMapping {
  sourceCollection: string;
  destinationCollection: string;
  fields: Record<string, FieldMappingEntry>;
  blockers: string[];
  schemaHash: string;
}

export interface RecordBackup {
  total: number;
  ids: string[];
  records: PocketBaseRecord[];
  hashes: Record<string, string>;
}

export interface RelationIssue {
  recordId: string;
  field: string;
  sourceRelationId: string;
  relatedCollection: string;
  status: "resolved" | "pending" | "empty";
  destinationRelationId?: string;
}

export interface FileManifestEntry {
  recordId: string;
  field: string;
  sourceName: string;
  sourceUrl?: string;
  sourceSize?: number;
  sourceSha256?: string;
  destinationName?: string;
  destinationSize?: number;
  destinationSha256?: string;
  status: "detected" | "checked" | "uploaded" | "failed" | "skipped";
  error?: string;
}

export interface SourceRelationSummary {
  field: string;
  multiple: boolean;
  required: boolean;
  relatedCollectionId: string;
  relatedCollectionName: string;
  usedIds: string[];
  usedCount: number;
  relatedRecordsFound: number;
  destinationCollectionExists: boolean;
  shouldCreateCollection: boolean;
  shouldMigrateRecords: boolean;
  canCreateFirstWithoutData: boolean;
  canPostponeTemporarily: boolean;
}

export interface FieldUsageSummary {
  name: string;
  type: string;
  required: boolean;
  presentCount: number;
  emptyCount: number;
  nonEmptyCount: number;
  distinctCount: number;
  sampleValues: unknown[];
}

export interface RecordPlan {
  sourceId: string;
  destinationId?: string;
  action: "create" | "already-migrated-identical" | "already-exists-different" | "conflict" | "skip" | "blocked";
  logicalHash: string;
  files: FileManifestEntry[];
  relations: RelationIssue[];
  diffs?: Record<string, { source: unknown; destination: unknown }>;
  errors: string[];
}

export interface MigrationState {
  runId: string;
  command: Command;
  sourceCollection: string;
  destinationCollection: string;
  sourceIds: string[];
  sourceHash: string;
  schemaHash: string;
  dryRunSuccess: boolean;
  createdDestinationIds: string[];
  records: Record<string, RecordPlan & { status?: string }>;
  startedAt: string;
  updatedAt: string;
}
