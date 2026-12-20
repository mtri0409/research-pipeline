export type IngestMode = "sequential" | "parallel";
export type IngestJobStatus = "queued" | "running" | "completed" | "partial" | "failed";
export type IngestEntryStatus = "queued" | "duplicate" | "running" | "completed" | "failed";
export type IngestStageName = "docling" | "semantic" | "ingest";
export type IngestStageStatus = "pending" | "running" | "done" | "failed" | "skipped";

export type IngestStage = {
  name: IngestStageName;
  status: IngestStageStatus;
  seconds: number | null;
};

export type IngestEntry = {
  filename: string;
  sha256: string;
  size: number;
  status: IngestEntryStatus;
  stage: string;
  documentId: string | null;
  chunks: number | null;
  embedded: number | null;
  skipped: number | null;
  message: string | null;
  error: string | null;
  seconds: number | null;
  startedAt: number | null;
  finishedAt: number | null;
  stages: IngestStage[];
};

export type IngestJob = {
  id: string;
  status: IngestJobStatus;
  mode: IngestMode;
  workers: number;
  force: boolean;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  total: number;
  completed: number;
  duplicates: number;
  failed: number;
  pending: number;
  error: string | null;
  entries: IngestEntry[];
};

export type PipelineCheck = {
  ok: boolean;
  error?: string | null;
  missing?: string[];
  [key: string]: unknown;
};

export type PipelineStatus = {
  service: "ok" | "degraded";
  ready: boolean;
  checks: {
    python: PipelineCheck;
    modules: PipelineCheck;
    scripts: PipelineCheck;
    database: PipelineCheck;
    ollama: PipelineCheck;
  };
  config: {
    embeddingModel: string;
    embeddingDigest: string | null;
    embeddingDimensions: number;
    outputDir: string;
    uploadDir: string;
    python: string;
    maxFiles: number;
    maxFileMb: number;
    maxWorkers: number;
    defaultWorkers: number;
  };
  jobs: IngestJob[];
};

export function isFinished(status: IngestJobStatus) {
  return status === "completed" || status === "partial" || status === "failed";
}
