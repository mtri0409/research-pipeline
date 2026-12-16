import { ChevronDown, ExternalLink, FileText } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.ts";

export type Citation = {
  id: string;
  title: string;
  doi: string | null;
  section: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  evidence: string[];
};

export function Sources({ className, ...props }: ComponentProps<"section">) {
  return <section className={cn("flex flex-col gap-2", className)} {...props} />;
}

export function SourcesTitle({ className, ...props }: ComponentProps<"h3">) {
  return (
    <h3
      className={cn("text-[11px] font-semibold uppercase tracking-[0.13em] text-muted-foreground", className)}
      {...props}
    />
  );
}

function pageLabel({ pageStart, pageEnd }: Pick<Citation, "pageStart" | "pageEnd">) {
  if (pageStart === null) return null;
  if (pageEnd !== null && pageEnd !== pageStart) return `trang ${pageStart}–${pageEnd}`;
  return `trang ${pageStart}`;
}

export function Source({ citation, className }: { citation: Citation; className?: string }) {
  const pages = pageLabel(citation);
  const meta = [citation.section, pages].filter(Boolean).join(" · ");

  return (
    <details className={cn("group rounded-lg border border-border bg-card", className)}>
      <summary className="flex cursor-pointer list-none items-start gap-3 px-3.5 py-3 [&::-webkit-details-marker]:hidden">
        <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded border border-border bg-muted font-mono text-[10px] font-medium text-muted-foreground">
          {citation.id}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-start gap-2">
            <FileText className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="line-clamp-2 text-sm font-medium leading-5 text-foreground">{citation.title}</span>
          </span>
          <span className="mt-0.5 block pl-5 text-xs text-muted-foreground">
            {meta}
            {meta && citation.doi ? " · " : ""}
            {citation.doi ? `DOI ${citation.doi}` : ""}
          </span>
        </span>
        <ChevronDown
          className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="border-t border-border px-3.5 py-3">
        {citation.doi ? (
          <a
            href={`https://doi.org/${encodeURI(citation.doi)}`}
            target="_blank"
            rel="noreferrer"
            className="mb-3 inline-flex items-center gap-1.5 text-xs font-medium text-foreground underline underline-offset-2"
          >
            Mở DOI <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        ) : null}
        {citation.evidence.length ? (
          <>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.11em] text-muted-foreground">
              Đoạn bằng chứng
            </p>
            <ul className="flex flex-col gap-2">
              {citation.evidence.map((quote, index) => (
                <li
                  key={`${citation.id}-${index}`}
                  className="border-l-2 border-border pl-3 text-[0.8125rem] leading-6 text-muted-foreground"
                >
                  {quote}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    </details>
  );
}
