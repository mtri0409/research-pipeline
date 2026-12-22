import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, CircleHelp, ShieldAlert } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Action, Actions } from "../components/ai-elements/actions.tsx";
import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
} from "../components/ai-elements/conversation.tsx";
import { Loader } from "../components/ai-elements/loader.tsx";
import { Message, MessageAvatar, MessageContent } from "../components/ai-elements/message.tsx";
import {
  PromptInput,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
} from "../components/ai-elements/prompt-input.tsx";
import { Response } from "../components/ai-elements/response.tsx";
import { Source, Sources, SourcesTitle, type Citation } from "../components/ai-elements/sources.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import type { ChatAnswer, ChatResponse } from "../shared/chat-response.ts";

export const Route = createFileRoute("/chat")({ component: ChatPage });

type UserMessage = { id: string; role: "user"; content: string };
type AssistantMessage = { id: string; role: "assistant"; answers?: ChatAnswer[]; error?: string };
type ChatMessage = UserMessage | AssistantMessage;
type CompletedAnswer = Extract<ChatAnswer, { status: "answered" | "insufficient_evidence" }>;
type FailedAnswer = Extract<ChatAnswer, { status: "error" }>;

const maxQuestionBytes = 1500;
const simulationQuestionCount = 100;

async function loadSimulationCheckpoint(sessionId: string, signal: AbortSignal) {
  const response = await fetch(`/api/chat?simulation=${encodeURIComponent(sessionId)}`, { signal });
  if (response.status === 409) return null;
  if (!response.ok) {
    const result = await response.json().catch(() => undefined) as { error?: string } | undefined;
    throw new Error(result?.error ?? "Không đọc được checkpoint mô phỏng.");
  }
  const checkpoint = await response.json() as { completed: number; total: number };
  if (checkpoint.total !== simulationQuestionCount || !Number.isInteger(checkpoint.completed) ||
      checkpoint.completed < 0 || checkpoint.completed > checkpoint.total) {
    throw new Error("Checkpoint mô phỏng không hợp lệ.");
  }
  return checkpoint.completed;
}

function removeSimulationResumeLink(sessionId: string) {
  const address = new URL(window.location.href);
  if (address.searchParams.get("resume") !== sessionId) return;
  address.searchParams.delete("resume");
  window.history.replaceState(window.history.state, "", address);
}

const incompatibleSimulationNotice = "Phiên đã lưu dùng danh sách câu hỏi khác. Bấm Chạy mô phỏng 100 câu để mở phiên mới.";

function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function ChatPage() {
  const [sessionId] = useState(() => newId());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [status, setStatus] = useState<"ready" | "submitted">("ready");
  const [inputError, setInputError] = useState<string>();
  const [simulation, setSimulation] = useState<{ completed: number; total: number; running: boolean; error?: string }>();
  const [simulationSessionId, setSimulationSessionId] = useState<string>();
  const [loadingCheckpoint, setLoadingCheckpoint] = useState(true);
  const simulationController = useRef<AbortController | null>(null);
  const sending = useRef(false);
  const resumableSessionId = simulation?.completed === simulationQuestionCount ? undefined : simulationSessionId;
  const simulationDisabled = loadingCheckpoint || status === "submitted";

  useEffect(() => {
    const controller = new AbortController();
    const savedSessionId = new URL(window.location.href).searchParams.get("resume");
    if (savedSessionId) {
      setSimulationSessionId(savedSessionId);
      void loadSimulationCheckpoint(savedSessionId, controller.signal)
        .then((completed) => {
          if (controller.signal.aborted) return;
          if (completed === null) {
            removeSimulationResumeLink(savedSessionId);
            setSimulationSessionId(undefined);
            setSimulation({ completed: 0, total: simulationQuestionCount, running: false, error: incompatibleSimulationNotice });
            return;
          }
          setSimulation({ completed, total: simulationQuestionCount, running: false });
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) setSimulation({
            completed: 0, total: simulationQuestionCount, running: false,
            error: error instanceof Error ? error.message : "Không đọc được checkpoint mô phỏng.",
          });
        })
        .finally(() => { if (!controller.signal.aborted) setLoadingCheckpoint(false); });
    } else {
      setLoadingCheckpoint(false);
    }
    return () => {
      controller.abort();
      simulationController.current?.abort();
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = input.trim();
    if (!question || sending.current || simulationController.current) return;
    if (new TextEncoder().encode(question).length > maxQuestionBytes) {
      setInputError(`Câu hỏi tối đa ${maxQuestionBytes.toLocaleString("vi-VN")} byte UTF-8.`);
      return;
    }

    setInputError(undefined);
    setInput("");
    await sendQuestion(question, sessionId);
  }

  async function sendQuestion(question: string, requestSessionId: string, signal?: AbortSignal, simulationIndex?: number) {
    sending.current = true;
    setStatus("submitted");
    setMessages((current) => [...current, { id: newId(), role: "user", content: question }]);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, sessionId: requestSessionId, simulationIndex }),
        signal,
      });
      let data: ChatResponse | undefined;
      try {
        data = (await response.json()) as ChatResponse;
      } catch {
        data = undefined;
      }
      if (signal?.aborted) return;
      const completedHeader = response.headers.get("X-Simulation-Completed");
      const completed = completedHeader === null ? undefined : Number(completedHeader);
      if (!response.ok) {
        const error = data && "error" in data ? data.error : `Máy chủ trả về HTTP ${response.status}.`;
        setMessages((current) => [...current, data && "answers" in data
          ? { id: newId(), role: "assistant", answers: data.answers }
          : { id: newId(), role: "assistant", error }]);
        return completed;
      }
      if (!data || !("answers" in data)) {
        setMessages((current) => [
          ...current,
          { id: newId(), role: "assistant", error: "Phản hồi của máy chủ không đúng định dạng." },
        ]);
        return;
      }
      setMessages((current) => [...current, { id: newId(), role: "assistant", answers: data.answers }]);
      return completed;
    } catch {
      if (signal?.aborted) return;
      setMessages((current) => [
        ...current,
        {
          id: newId(),
          role: "assistant",
          error: "Không kết nối được tới API. Kiểm tra máy chủ và thử lại.",
        },
      ]);
    } finally {
      sending.current = false;
      setStatus("ready");
    }
  }

  async function runChatSimulation(action: "resume" | "restart") {
    if (loadingCheckpoint || sending.current || simulationController.current) return;
    const controller = new AbortController();
    const resumeId = action === "resume" ? resumableSessionId : undefined;
    const runSessionId = resumeId ?? newId();
    simulationController.current = controller;
    setSimulation({ completed: resumeId ? simulation?.completed ?? 0 : 0, total: simulationQuestionCount, running: true });
    try {
      const address = new URL(window.location.href);
      address.searchParams.set("resume", runSessionId);
      window.history.replaceState(window.history.state, "", address);
      setSimulationSessionId(runSessionId);
      const { default: questions } = await import("../../benchmarks/benchmark_100/questions.json");
      const encoder = new TextEncoder();
      if (
        questions.length !== simulationQuestionCount ||
        questions.some((question) => !question.trim() || encoder.encode(question).length > maxQuestionBytes)
      ) {
        throw new Error(`Bộ mô phỏng phải có đúng ${simulationQuestionCount} câu hỏi hợp lệ.`);
      }
      let index = resumeId ? await loadSimulationCheckpoint(resumeId, controller.signal) : 0;
      if (controller.signal.aborted) return;
      if (index === null) {
        removeSimulationResumeLink(runSessionId);
        setSimulationSessionId(undefined);
        setSimulation({ completed: 0, total: simulationQuestionCount, running: false, error: incompatibleSimulationNotice });
        return;
      }
      setSimulation({ completed: index, total: questions.length, running: true });
      while (index < questions.length && !controller.signal.aborted) {
        const completed = await sendQuestion(questions[index], runSessionId, controller.signal, index);
        if (controller.signal.aborted) break;
        if (completed === undefined || !Number.isInteger(completed) || completed <= index || completed > questions.length) {
          throw new Error(`Câu ${index + 1} chưa được xác nhận lưu. Bấm Tiếp tục để đọc lại checkpoint.`);
        }
        index = completed;
        setSimulation({ completed: index, total: questions.length, running: true });
      }
    } catch (error) {
      if (!controller.signal.aborted) setSimulation((current) => current && {
        ...current,
        error: error instanceof Error ? error.message : "Không tải được bộ câu hỏi.",
      });
    } finally {
      simulationController.current = null;
      setSimulation((current) => current && { ...current, running: false });
    }
  }

  return (
    <main id="main-content" className="flex h-[calc(100dvh-var(--header-height))] flex-col overflow-hidden">
      <div className="border-b border-border">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <h1 className="truncate font-serif text-lg text-foreground">Trò chuyện nghiên cứu</h1>
            <p className="truncate text-xs text-muted-foreground">
              Puter · DeepSeek · câu trả lời kèm trích dẫn
            </p>
          </div>
          <Button asChild variant="ghost" size="sm" className="shrink-0">
            <Link to="/">
              <ArrowLeft className="size-4" />
              <span className="hidden sm:inline">Trang chủ</span>
            </Link>
          </Button>
        </div>
      </div>

      <Conversation>
        <ConversationContent>
          {messages.length === 0 ? (
            <ConversationEmptyState
              title="Hỏi kho tri thức"
              description="Đặt câu hỏi bằng tiếng Việt hoặc tiếng Anh. Hệ thống truy hồi bằng chứng từ tài liệu và chỉ hiển thị các phát hiện đã qua hậu kiểm."
            >
              <div className="mt-5 flex flex-wrap justify-center gap-1.5 text-[11px] text-muted-foreground">
                <span className="rounded-full border border-border px-2.5 py-1">Hybrid Search</span>
                <span className="rounded-full border border-border px-2.5 py-1">Reciprocal Rank Fusion</span>
                <span className="rounded-full border border-border px-2.5 py-1">Evidence Validation</span>
              </div>
            </ConversationEmptyState>
          ) : (
            messages.map((message) =>
              message.role === "user" ? (
                <Message key={message.id} from="user">
                  <MessageContent>
                    <p className="whitespace-pre-wrap">{message.content}</p>
                  </MessageContent>
                </Message>
              ) : (
                <Message key={message.id} from="assistant">
                  <MessageAvatar aria-hidden="true">R</MessageAvatar>
                  <MessageContent>
                    {message.error ? <ErrorNotice message={message.error} /> : null}
                    {message.answers ? <AnswerGroup answers={message.answers} /> : null}
                  </MessageContent>
                </Message>
              ),
            )
          )}
          {status === "submitted" ? (
            <Message from="assistant">
              <MessageAvatar aria-hidden="true">R</MessageAvatar>
              <MessageContent>
                <Loader label="Đang truy hồi và hậu kiểm câu trả lời…" />
              </MessageContent>
            </Message>
          ) : null}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>

      <div className="border-t border-border bg-background">
        <div className="mx-auto w-full max-w-3xl px-4 py-3 sm:px-6">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {simulation?.running ? (
              <Button type="button" variant="outline" size="sm" onClick={() => simulationController.current?.abort()}>
                Dừng mô phỏng
              </Button>
            ) : (
              <>
                <Button type="button" variant="outline" size="sm" disabled={simulationDisabled} onClick={() => void runChatSimulation("resume")}>
                  {loadingCheckpoint ? "Đang đọc checkpoint…" : resumableSessionId
                    ? "Tiếp tục mô phỏng" : `Chạy mô phỏng ${simulationQuestionCount} câu`}
                </Button>
                {resumableSessionId && !loadingCheckpoint && (
                  <Button type="button" variant="outline" size="sm" disabled={simulationDisabled} onClick={() => void runChatSimulation("restart")}>
                    Chạy lại từ đầu
                  </Button>
                )}
              </>
            )}
            {simulation ? (
              <span className="text-xs text-muted-foreground" role="status">
                {simulation.error ?? `Đã xử lý ${simulation.completed}/${simulation.total} câu`}
              </span>
            ) : null}
          </div>
          <PromptInput onSubmit={submit} aria-label="Gửi câu hỏi tới kho tri thức">
            <PromptInputTextarea
              value={input}
              onChange={(event) => {
                setInput(event.target.value);
                if (inputError) setInputError(undefined);
              }}
              placeholder="Nhập câu hỏi về tài liệu trong kho tri thức…"
              aria-label="Câu hỏi"
              disabled={status === "submitted" || simulation?.running}
            />
            <PromptInputFooter>
              <span className="px-1 text-[11px] text-muted-foreground">
                Enter để gửi · Shift+Enter xuống dòng
              </span>
              <PromptInputSubmit
                status={status === "submitted" ? "submitted" : "ready"}
                disabled={!input.trim() || simulation?.running}
              />
            </PromptInputFooter>
          </PromptInput>
          {inputError ? (
            <p className="mt-1.5 px-1 text-xs text-destructive" role="alert">
              {inputError}
            </p>
          ) : null}
          <p className="mt-2 text-center text-[11px] leading-4 text-muted-foreground">
            Câu trả lời do Puter · DeepSeek tạo từ pipeline RAG thực tế. Phản hồi thiếu bằng chứng sẽ không được trình bày như câu trả lời.
          </p>
        </div>
      </div>
    </main>
  );
}

function ErrorNotice({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-3">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
      <div>
        <p className="text-sm font-medium text-foreground">Không thể hoàn tất yêu cầu</p>
        <p className="mt-0.5 text-[0.8125rem] leading-5 text-muted-foreground">{message}</p>
      </div>
    </div>
  );
}

function AnswerGroup({ answers }: { answers: ChatAnswer[] }) {
  const clarification = answers.find((answer) => answer.status === "needs_clarification");
  if (clarification) return <p className="text-sm leading-6">{clarification.clarification}</p>;

  const completed = answers.filter((answer): answer is CompletedAnswer =>
    answer.status === "answered" || answer.status === "insufficient_evidence");
  const failed = answers.filter((answer): answer is FailedAnswer => answer.status === "error");

  if (!completed.length) {
    return (
      <div className="flex flex-col gap-3">
        <ErrorNotice message="Không có mô hình nào trả về phản hồi đã qua hậu kiểm. Vui lòng thử lại khi dịch vụ sẵn sàng." />
        {failed.length ? (
          <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
            {failed.map((answer) => (
              <li key={answer.provider}>
                <span className="font-medium text-foreground">{answer.provider}</span>: {answer.error}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-7">
      {completed.map((answer, index) => (
        <AnswerBlock key={`${answer.provider}-${answer.model}`} answer={answer} showDivider={index > 0} />
      ))}
      {failed.length ? (
        <p className="text-xs text-muted-foreground">
          Không nhận được phản hồi từ {failed.map((answer) => answer.provider).join(", ")}.
        </p>
      ) : null}
    </div>
  );
}

function AnswerBlock({ answer, showDivider }: { answer: CompletedAnswer; showDivider: boolean }) {
  const citations = citationsFor(answer);
  const copyText = copyTextFor(answer);

  return (
    <article className={showDivider ? "flex flex-col gap-4 border-t border-border pt-6" : "flex flex-col gap-4"}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge className="border-border bg-muted text-foreground">{answer.provider}</Badge>
        <span className="font-mono text-[11px] text-muted-foreground">{answer.model}</span>
      </div>

      {answer.status === "insufficient_evidence" ? (
        <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 px-3.5 py-3">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div>
            <p className="text-sm font-medium text-foreground">Chưa đủ bằng chứng</p>
            <p className="mt-0.5 text-[0.8125rem] leading-5 text-muted-foreground">
              Kho tri thức hiện có không chứa đủ đoạn bằng chứng đã qua hậu kiểm để trả lời câu hỏi này. Hệ thống không
              tạo câu trả lời thay thế.
            </p>
          </div>
        </div>
      ) : (
        <>
          <section className="flex flex-col gap-2" aria-label="Kết quả chính">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-muted-foreground">
              Kết quả chính
            </h3>
            <ul className="flex flex-col gap-4">
              {answer.findings.map((finding, index) => (
                <li key={`${answer.provider}-finding-${index}`} className="flex gap-3">
                  <span className="mt-2.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/60" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <Response>{finding.text}</Response>
                    {finding.sources.length ? (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {finding.sources.map((source) => (
                          <span
                            key={source}
                            className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                          >
                            {source}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </section>

          {answer.unanswered ? (
            <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 px-3.5 py-3">
              <CircleHelp className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div>
                <p className="text-sm font-medium text-foreground">Chưa có bằng chứng</p>
                <p className="mt-0.5 text-[0.8125rem] leading-5 text-muted-foreground">{answer.unanswered}</p>
              </div>
            </div>
          ) : null}

          {citations.length ? (
            <Sources>
              <SourcesTitle>Nguồn tham khảo</SourcesTitle>
              {citations.map((citation) => (
                <Source key={`${answer.provider}-${citation.id}`} citation={citation} />
              ))}
            </Sources>
          ) : null}

          <Actions>
            <Action text={copyText} label="Sao chép câu trả lời" />
          </Actions>
        </>
      )}
    </article>
  );
}

function citationsFor(answer: CompletedAnswer): Citation[] {
  const evidence = new Map<string, string[]>();
  for (const finding of answer.findings) {
    for (const item of finding.evidence) {
      const quote = item.quote.trim();
      if (!quote) continue;
      const quotes = evidence.get(item.source) ?? [];
      if (!quotes.includes(quote)) quotes.push(quote);
      evidence.set(item.source, quotes);
    }
  }
  return answer.sources.map((source) => ({ ...source, evidence: evidence.get(source.id) ?? [] }));
}

function pageRange(source: CompletedAnswer["sources"][number]) {
  if (source.pageStart === null) return null;
  return source.pageEnd !== null && source.pageEnd !== source.pageStart
    ? `${source.pageStart}–${source.pageEnd}`
    : String(source.pageStart);
}

function groupedSources(sources: CompletedAnswer["sources"]) {
  const groups = new Map<string, { ids: string[]; title: string; doi: string | null; pages: string[] }>();
  for (const source of sources) {
    const key = (source.doi ?? source.title).trim().toLowerCase();
    let group = groups.get(key);
    if (!group) {
      group = { ids: [], title: source.title || source.doi || "Không có tiêu đề", doi: source.doi, pages: [] };
      groups.set(key, group);
    }
    if (!group.ids.includes(source.id)) group.ids.push(source.id);
    const pages = pageRange(source);
    if (pages && !group.pages.includes(pages)) group.pages.push(pages);
  }
  return [...groups.values()].map((group) => ({
    ...group,
    pages: group.pages.sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10)),
  }));
}

function copyTextFor(answer: CompletedAnswer) {
  const findings = answer.findings
    .map((finding) => `- ${finding.text}${finding.sources.length ? ` ${finding.sources.map((id) => `[${id}]`).join(" ")}` : ""}`)
    .join("\n");
  const sources = groupedSources(answer.sources)
    .map((source) => {
      const meta = [
        source.doi ? `DOI: ${source.doi}` : null,
        source.pages.length ? `Trang: ${source.pages.join(", ")}` : null,
      ].filter(Boolean).join(" · ");
      return `[${source.ids.join(", ")}] ${source.title}${meta ? `\n${meta}` : ""}`;
    })
    .join("\n\n");
  return [
    findings ? `KẾT QUẢ CHÍNH\n${findings}` : "",
    answer.unanswered ? `CHƯA CÓ BẰNG CHỨNG\n- ${answer.unanswered}` : "",
    sources ? `NGUỒN THAM KHẢO\n${sources}` : "",
  ].filter(Boolean).join("\n\n");
}
