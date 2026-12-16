import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, FileText, Info, UploadCloud, X } from "lucide-react";
import { useRef, useState } from "react";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";

export const Route = createFileRoute("/knowledge")({ component: KnowledgePage });

const maxFiles = 20;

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

function KnowledgePage() {
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<string>();

  function addFiles(list: FileList | null) {
    if (!list?.length) return;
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
    setFiles((current) => current.filter((file) => fileKey(file) !== key));
  }

  return (
    <main id="main-content" className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
        <Button asChild variant="ghost" size="sm">
          <Link to="/">
            <ArrowLeft className="size-4" />
            Trang chủ
          </Link>
        </Button>
        <Badge className="border-border bg-muted">Đang phát triển</Badge>
      </div>

      <header className="mb-8">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Knowledge Ingestion
        </p>
        <h1 className="font-serif text-3xl tracking-tight text-foreground sm:text-4xl">Nạp tri thức</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">
          Chuẩn bị tài liệu PDF để bổ sung vào kho tri thức RAG. Khu vực này hiện chỉ kiểm tra lựa chọn tệp trong trình
          duyệt; chưa có tải lên, xử lý PDF, chunking hay embedding.
        </p>
      </header>

      <section
        aria-label="Chọn tài liệu PDF"
        className={`flex flex-col items-center rounded-xl border border-dashed px-5 py-12 text-center transition-colors ${
          dragging ? "border-foreground/40 bg-muted/60" : "border-border bg-muted/20"
        }`}
        onDragEnter={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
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
        <Button type="button" variant="outline" size="sm" className="mt-5" onClick={() => input.current?.click()}>
          Chọn tài liệu
        </Button>
        <input
          ref={input}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          className="sr-only"
          onChange={(event) => {
            addFiles(event.target.files);
            event.target.value = "";
          }}
        />
        <p className="mt-4 max-w-sm text-[11px] leading-4 text-muted-foreground">
          Tệp chỉ được giữ trong phiên trình duyệt hiện tại. Không có dữ liệu nào được tải lên máy chủ.
        </p>
      </section>

      {notice ? (
        <p className="mt-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground" role="status">
          {notice}
        </p>
      ) : null}

      {files.length ? (
        <section className="mt-8" aria-label="Tệp đã chọn">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-muted-foreground">
              Tệp đã chọn ({files.length})
            </h2>
            <Button type="button" variant="ghost" size="sm" onClick={() => setFiles([])}>
              Bỏ chọn tất cả
            </Button>
          </div>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
            {files.map((file) => (
              <li key={fileKey(file)} className="flex items-center gap-3 px-3.5 py-3">
                <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-foreground">{file.name}</p>
                  <p className="text-[11px] text-muted-foreground">{formatSize(file.size)} · Chưa nạp</p>
                </div>
                <button
                  type="button"
                  aria-label={`Bỏ chọn ${file.name}`}
                  className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  onClick={() => removeFile(fileKey(file))}
                >
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <aside className="mt-8 flex items-start gap-2.5 border-l-2 border-border pl-4">
        <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div>
          <h2 className="text-sm font-medium text-foreground">Chưa được triển khai</h2>
          <p className="mt-1 text-[0.8125rem] leading-6 text-muted-foreground">
            Nạp tri thức sẽ được bổ sung sau. Phiên bản hiện tại không xác nhận tài liệu đã được xử lý, không tạo
            chunk hay embedding và không ghi vào cơ sở dữ liệu.
          </p>
        </div>
      </aside>
    </main>
  );
}
