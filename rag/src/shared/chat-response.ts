import type { RagAnswer } from "../server/rag/rag.ts";

type PublicSource = Pick<RagAnswer["sources"][number], "id" | "title" | "doi" | "section" | "pageStart" | "pageEnd">;

export type ChatAnswer = { provider: string; model: string } & (
  | { status: "answered" | "insufficient_evidence"; findings: RagAnswer["findings"]; sources: PublicSource[]; unanswered?: string }
  | { status: "needs_clarification"; clarification: string }
  | { status: "error"; error: string }
);

export type ChatResponse = { answers: ChatAnswer[] } | { error: string };
