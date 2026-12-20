import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeft,
  FileText,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  UploadCloud,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  isFinished,
  type IngestEntry,
  type IngestEntryStatus,
  type IngestJob,
  type IngestMode,
  type IngestStageName,
  type IngestStageStatus,
  type PipelineStatus,
} from "../shared/knowledge.ts";

export const Route = createFileRoute("/knowledge")({ component: KnowledgePage });

const maxFiles = 20;

const entryLabels: Record<IngestEntryStatus, string> = {
  queued: "Đang chờ",
  duplicate: "Bỏ qua (trùng)",
  running: "Đang xử lý",
  completed: "Hoàn tất",
  failed: "Thất bại",
};

const entryClasses: Record<IngestEntryStatus, string> = {
  queued: "",
  duplicate: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  running: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  completed: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  failed: "border-destructive/40 bg-destructive/10 text-destructive",
};

const jobLabels: Record<IngestJob["status"], string> = {
  queued: "Đang chờ",
  running: "Đang xử lý",
  completed: "Hoàn tất",
  partial: "Hoàn tất một phần",
  failed: "Thất bại",
};

const jobClasses: Record<IngestJob["status"], string> = {
  queued: "",
  running: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  completed: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  partial: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  failed: "border-destructive/40 bg-destructive/10 text-destructive",
};

const stageLabels: Record<IngestStageName, string> = {
  docling: "Docling",
  semantic: "Chunking",
  ingest: "Embedding & DB",
};

const stageStatusLabels: Record<IngestStageStatus, string> = {
  pending: "Chờ",
  running: "Đang chạy",
  done: "Xong",
  failed: "Lỗi",
  skipped: "Bỏ qua",
};

const stageDotClasses: Record<IngestStageStatus, string> = {
  pending: "bg-muted-foreground/30",
  running: "animate-pulse bg-amber-500",
  done: "bg-emerald-500",
  failed: "bg-destructive",
  skipped: "bg-muted-foreground/20",
};

function isPdf(file: File) {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

function fileKey(file: File) {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatSeconds(value: number | null) {
  if (value == null) return "";
  if (value < 60) return `${value.toFixed(1)}s`;
  const minutes = Math.floor(value / 60);
  const seconds = Math.round(value % 60);
  return `${minutes}m ${seconds}s`;
}

function errorFrom(data: unknown, status: number) {
  if (data && typeof data === "object" && "detail" in data) {
    const detail = (data as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail.trim()) return detail;
    if (detail && typeof detail === "object" && "error" in detail) {
      const message = (detail as { error?: unknown }).error;
      if (typeof message === "string" && message.trim()) return message;
    }
  }
  return `Máy chủ trả về HTTP ${status}.`;
}

function readinessIssues(status: PipelineStatus) {
  const issues: string[] = [];
  const { checks } = status;
  if (!checks.python?.ok) issues.push("Không tìm thấy trình thông dịch Python của pipeline.");
  if (!checks.modules?.ok) {
    issues.push(`Thiếu module Python: ${checks.modules.missing?.join(", ") || "không xác định"}.`);
  }
  if (!checks.scripts?.ok) {
    issues.push(`Thiếu script: ${checks.scripts.missing?.join(", ") || "không xác định"}.`);
  }
  if (!checks.database?.ok) {
    issues.push(`PostgreSQL: ${checks.database.error || "không kết nối được"}.`);
  }
  if (!checks.ollama?.ok) {
    const models = checks.ollama.models as Record<string, boolean> | undefined;
    const missing = models ? Object.entries(models).filter(([, ok]) => !ok).map(([name]) => name) : [];
    issues.push(`Ollama: ${missing.length ? `thiếu model ${missing.join(", ")}` : checks.ollama.error || "không sẵn sàng"}.`);
  }
  return issues;
}

function EntryRow({ entry }: { entry: IngestEntry }) {
  return (
    <li className="px-3.5 py-3">
      <div className="flex flex-wrap items-start gap-3">
        <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-sm text-foreground">{entry.filename}</p>
            <Badge className={entryClasses[entry.status]}>{entryLabels[entry.status]}</Badge>
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {formatSize(entry.size)} · SHA-256 {entry.sha256.slice(0, 12)}…
            {entry.documentId ? ` · ${entry.documentId}` : ""}
          </p>
          {entry.status !== "duplicate" ? (
            <ol className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              {entry.stages.map((stage) => (
                <li key={stage.name} className="inline-flex items-center gap-1.5">
                  <span
                    className={`inline-block size-1.5 rounded-full ${stageDotClasses[stage.status]}`}
                    aria-hidden="true"
                  />
                  <span className={stage.status === "running" ? "font-medium text-foreground" : undefined}>
                    {stageLabels[stage.name]}
                  </span>
                  <span>
                    · {stageStatusLabels[stage.status]}
                    {stage.seconds != null ? ` ${formatSeconds(stage.seconds)}` : ""}
                  </span>
                </li>
              ))}
            </ol>
          ) : null}
          {entry.message ? <p className="mt-1.5 text-xs text-muted-foreground">{entry.message}</p> : null}
          {entry.error ? (
            <pre className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap break-words rounded-md border border-destructive/30 bg-destructive/5 p-2 text-[11px] leading-4 text-destructive">
              {entry.error}
            </pre>
          ) : null}
        </div>
        {entry.seconds != null ? (
          <span className="shrink-0 text-[11px] text-muted-foreground">{formatSeconds(entry.seconds)}</span>
        ) : null}
      </div>
    </li>
  );
}

function KnowledgePage() {
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [mode, setMode] = useState<IngestMode>("sequential");
  const [workers, setWorkers] = useState(2);
  const [status, setStatus] = useState<PipelineStatus>();
  const [statusError, setStatusError] = useState<string>();
  const [checking, setChecking] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string>();
  const [job, setJob] = useState<IngestJob>();

  const loadStatus = useCallback(async () => {
    setChecking(true);
    setStatusError(undefined);
    try {
      const response = await fetch("/api/knowledge", { headers: { accept: "application/json" } });
      const data: unknown = await response.json().catch(() => undefined);
      if (!response.ok) {
        setStatus(undefined);
        setStatusError(errorFrom(data, response.status));
        return;
      }
      setStatus(data as PipelineStatus);
    } catch {
      setStatus(undefined);
      setStatusError("Không kết nối được máy chủ TanStack.");
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (!status) return;
    setWorkers((current) => Math.min(Math.max(current, 2), status.config.maxWorkers));
  }, [status]);

  const jobId = job?.id;
  const jobFinished = job ? isFinished(job.status) : true;

  useEffect(() => {
    if (!jobId || jobFinished) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const response = await fetch(`/api/knowledge/${jobId}`, { headers: { accept: "application/json" } });
        if (!response.ok) return;
        const next = (await response.json()) as IngestJob;
        if (!cancelled) setJob(next);
      } catch {
        // Keep polling while the API or dev server is restarting.
      }
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [jobId, jobFinished]);

  const ready = Boolean(status?.ready);
  const busy = submitting || (job !== undefined && !isFinished(job.status));
  const maxWorkers = status?.config.maxWorkers ?? 8;

  function addFiles(list: FileList | null) {
    if (!list?.length || busy) return;
    const incoming = Array.from(list);
    const pdfs = incoming.filter(isPdf);
    const rejected = incoming.length - pdfs.length;
    const unique = pdfs.filter((file) => !files.some((current) => fileKey(current) === fileKey(file)));
    const next = [...files, ...unique].slice(0, maxFiles);
    const overflow = files.length + unique.length > maxFiles;

    setFiles(next);
    if (rejected > 0 && overflow) setNotice(`Đã bỏ qua ${rejected} tệp không phải PDF. Chỉ giữ tối đa ${maxFiles} tệp.`);
    else if (rejected > 0) setNotice(`Đã bỏ qua ${rejected} tệp không phải PDF.`);
    else if (overflow) setNotice(`Chỉ giữ tối đa ${maxFiles} tệp trong phiên này.`);
    else setNotice(undefined);
  }

  function removeFile(key: string) {
    if (busy) return;
    setFiles((current) => current.filter((file) => fileKey(file) !== key));
  }

  async function startIngest() {
    if (!files.length || submitting || busy) return;
    setSubmitting(true);
    setSubmitError(undefined);
    try {
      const form = new FormData();
      for (const file of files) form.append("files", file, file.name);
      form.append("mode", mode);
      if (mode === "parallel") form.append("workers", String(workers));
      const response = await fetch("/api/knowledge", { method: "POST", body: form });
      const data: unknown = await response.json().catch(() => undefined);
      if (!response.ok) {
        setSubmitError(errorFrom(data, response.status));
        return;
      }
      setJob(data as IngestJob);
      setFiles([]);
      setNotice(undefined);
    } catch {
      setSubmitError("Không kết nối được API nạp tri thức. Kiểm tra dịch vụ FastAPI và thử lại.");
    } finally {
      setSubmitting(false);
    }
  }

  const issues = status && !status.ready ? readinessIssues(status) : [];

  return (
    <main id="main-content" className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
        <Button asChild variant="ghost" size="sm">
          <Link to="/">
            <ArrowLeft className="size-4" />
            Trang chủ
          </Link>
        </Button>
        <Badge
          className={
            ready
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : undefined
          }
        >
          {checking ? "Đang kiểm tra" : ready ? "Sẵn sàng" : "Chưa sẵn sàng"}
        </Badge>
      </div>

      <header className="mb-8">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Knowledge Ingestion
        </p>
        <h1 className="font-serif text-3xl tracking-tight text-foreground sm:text-4xl">Nạp tri thức</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">
          Tải lên một hoặc nhiều tài liệu PDF để chạy Docling, tạo semantic chunks, sinh embedding và ghi vào kho
          tri thức PostgreSQL. Tệp trùng nội dung sẽ được kiểm tra và bỏ qua trước khi xử lý.
        </p>
      </header>

      {statusError ? (
        <div
          className="mb-6 flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/5 px-3.5 py-3 text-xs text-destructive"
          role="alert"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">Không kết nối được dịch vụ nạp tri thức</p>
            <p className="mt-1 break-words leading-5">{statusError}</p>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={checking} onClick={() => void loadStatus()}>
            <RefreshCw className={checking ? "size-3.5 animate-spin" : "size-3.5"} />
            Thử lại
          </Button>
        </div>
      ) : status && !status.ready ? (
        <div
          className="mb-6 flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3.5 py-3 text-xs text-amber-800 dark:text-amber-300"
          role="alert"
        >
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">Dịch vụ chưa sẵn sàng</p>
            <ul className="mt-1 list-inside list-disc space-y-0.5 leading-5">
              {issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={checking} onClick={() => void loadStatus()}>
            <RefreshCw className={checking ? "size-3.5 animate-spin" : "size-3.5"} />
            Kiểm tra lại
          </Button>
        </div>
      ) : ready && status ? (
        <p className="mb-6 flex items-start gap-2 rounded-lg border border-border bg-muted/30 px-3.5 py-2.5 text-xs leading-5 text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            Pipeline sẵn sàng với embedding <span className="font-medium text-foreground">{status.config.embeddingModel}</span>{" "}
            ({status.config.embeddingDimensions} chiều). Tối đa {status.config.maxFiles} tệp mỗi lượt, mỗi tệp không quá{" "}
            {status.config.maxFileMb} MB.
          </span>
        </p>
      ) : null}

      <section
        aria-label="Chọn tài liệu PDF"
        aria-disabled={busy}
        className={`flex flex-col items-center rounded-xl border border-dashed px-5 py-12 text-center transition-colors ${
          busy ? "cursor-not-allowed opacity-60" : dragging ? "border-foreground/40 bg-muted/60" : "border-border bg-muted/20"
        }`}
        onDragEnter={(event) => {
          event.preventDefault();
          if (!busy) setDragging(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          if (!busy) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          addFiles(event.dataTransfer.files);
        }}
      >
        <span className="mb-4 inline-flex size-12 items-center justify-center rounded-full border border-border bg-card text-muted-foreground">
          <UploadCloud className="size-5" aria-hidden="true" />
        </span>
        <p className="text-sm font-medium text-foreground">Kéo thả tài liệu PDF vào đây</p>
        <p className="mt-1 text-xs text-muted-foreground">hoặc chọn tệp từ máy của bạn</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-5"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          Chọn tài liệu
        </Button>
        <input
          ref={input}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          disabled={busy}
          className="sr-only"
          onChange={(event) => {
            addFiles(event.target.files);
            event.target.value = "";
          }}
        />
        <p className="mt-4 max-w-sm text-[11px] leading-4 text-muted-foreground">
          Tệp được tải lên máy chủ nội bộ để xử lý và lưu bản gốc phục vụ chạy lại khi cần.
        </p>
      </section>

      {notice ? (
        <p className="mt-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground" role="status">
          {notice}
        </p>
      ) : null}

      <fieldset className="mt-6 rounded-lg border border-border bg-card p-4" disabled={busy}>
        <legend className="px-1 text-[11px] font-semibold uppercase tracking-[0.13em] text-muted-foreground">
          Chế độ xử lý
        </legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors ${
              mode === "sequential" ? "border-foreground/40 bg-muted/50" : "border-border bg-background hover:bg-muted/30"
            }`}
          >
            <input
              type="radio"
              name="ingest-mode"
              value="sequential"
              checked={mode === "sequential"}
              onChange={() => setMode("sequential")}
              className="mt-0.5 accent-foreground"
            />
            <span>
              <span className="block text-sm font-medium text-foreground">Tuần tự</span>
              <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                Xử lý lần lượt từng tệp, phù hợp khi cần ưu tiên ổn định tài nguyên.
              </span>
            </span>
          </label>
          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors ${
              mode === "parallel" ? "border-foreground/40 bg-muted/50" : "border-border bg-background hover:bg-muted/30"
            }`}
          >
            <input
              type="radio"
              name="ingest-mode"
              value="parallel"
              checked={mode === "parallel"}
              onChange={() => setMode("parallel")}
              className="mt-0.5 accent-foreground"
            />
            <span>
              <span className="block text-sm font-medium text-foreground">Song song</span>
              <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                Chia các tệp cho nhiều tiến trình chạy đồng thời để rút ngắn tổng thời gian.
              </span>
            </span>
          </label>
        </div>
        {mode === "parallel" ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label htmlFor="ingest-workers" className="text-xs text-muted-foreground">
              Số tiến trình đồng thời
            </label>
            <input
              id="ingest-workers"
              type="number"
              min={2}
              max={maxWorkers}
              value={workers}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (Number.isFinite(value)) {
                  setWorkers(Math.max(2, Math.min(maxWorkers, Math.trunc(value))));
                }
              }}
              className="w-16 rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground"
            />
            <span className="text-xs text-muted-foreground">từ 2 đến {maxWorkers}</span>
          </div>
        ) : null}
      </fieldset>

      {files.length ? (
        <section className="mt-6" aria-label="Tệp đã chọn">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-muted-foreground">
              Tệp đã chọn ({files.length})
            </h2>
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setFiles([])}>
              Bỏ chọn tất cả
            </Button>
          </div>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
            {files.map((file) => (
              <li key={fileKey(file)} className="flex items-center gap-3 px-3.5 py-3">
                <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-foreground">{file.name}</p>
                  <p className="text-[11px] text-muted-foreground">{formatSize(file.size)} · Sẵn sàng để nạp</p>
                </div>
                <button
                  type="button"
                  aria-label={`Bỏ chọn ${file.name}`}
                  disabled={busy}
                  className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                  onClick={() => removeFile(fileKey(file))}
                >
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {submitError ? (
        <p
          className="mt-4 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          role="alert"
        >
          {submitError}
        </p>
      ) : null}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button type="button" disabled={!ready || submitting || busy || !files.length} onClick={() => void startIngest()}>
          {submitting ? <Loader2 className="size-4 animate-spin" /> : <UploadCloud className="size-4" />}
          {submitting ? "Đang gửi tệp..." : "Bắt đầu nạp tri thức"}
        </Button>
        {files.length ? (
          <span className="text-xs text-muted-foreground">
            {files.length} tệp · {mode === "parallel" ? `${workers} tiến trình song song` : "xử lý tuần tự"}
          </span>
        ) : null}
      </div>

      {job ? (
        <section className="mt-8" aria-label="Tiến trình nạp tri thức">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-muted-foreground">
                Kết quả nạp
              </h2>
              <p className="mt-1 text-sm text-foreground" aria-live="polite">
                {job.total} tệp · {job.completed} hoàn tất · {job.duplicates} bỏ qua · {job.failed} lỗi
                {job.pending > 0 ? ` · ${job.pending} đang xử lý` : ""} ·{" "}
                {job.mode === "parallel" ? `${job.workers} tiến trình song song` : "tuần tự"}
              </p>
            </div>
            <Badge className={jobClasses[job.status]}>{jobLabels[job.status]}</Badge>
          </div>
          {job.error ? (
            <p className="mb-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {job.error}
            </p>
          ) : null}
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
            {job.entries.map((entry, index) => (
              <EntryRow key={`${entry.sha256}-${index}`} entry={entry} />
            ))}
          </ul>
        </section>
      ) : null}

      <aside className="mt-8 flex items-start gap-2.5 border-l-2 border-border pl-4">
        <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div>
          <h2 className="text-sm font-medium text-foreground">Chống trùng tự động</h2>
          <p className="mt-1 text-[0.8125rem] leading-6 text-muted-foreground">
            Mỗi tệp được băm SHA-256 trước khi xử lý. Tệp trùng nội dung đã có đủ embedding trong kho hoặc trùng trong
            cùng yêu cầu sẽ được bỏ qua; tệp đã có nhưng còn thiếu embedding sẽ được chạy tiếp.
          </p>
        </div>
      </aside>
    </main>
  );
}
