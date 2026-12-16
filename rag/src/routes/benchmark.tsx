import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Cloud, FlaskConical, Gauge, Play, Server, ShieldCheck } from "lucide-react";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";

export const Route = createFileRoute("/benchmark")({ component: BenchmarkPage });

const providers = [
  {
    name: "Ollama",
    model: "qwen3:4b",
    location: "Cục bộ",
    description: "Sinh câu trả lời trực tiếp trên máy chủ qua Ollama.",
    icon: Server,
    active: false,
  },
  {
    name: "OpenRouter",
    model: "nvidia/nemotron-3-ultra-550b-a55b:free",
    location: "Remote",
    description: "Mô hình Nemotron qua OpenRouter để đối chiếu chất lượng.",
    icon: Cloud,
    active: false,
  },
  {
    name: "Puter",
    model: "DeepSeek · PUTER_MODEL",
    location: "Remote",
    description: "Cấu hình đang được dùng cho trang Trò chuyện.",
    icon: Gauge,
    active: true,
  },
] as const;

function BenchmarkPage() {
  return (
    <main id="main-content" className="page-shell">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            Trang chủ
          </Link>
          <p className="eyebrow mt-7"><span /> So sánh mô hình</p>
          <h1 className="font-serif text-3xl leading-tight tracking-tight text-foreground sm:text-4xl">
            Benchmark đa mô hình
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">
            Không gian đối chiếu ba cấu hình generation trên cùng bộ câu hỏi và cùng pipeline truy hồi. Trang này hiện chỉ
            dựng giao diện, chưa kết nối backend benchmark.
          </p>
        </div>
        <Badge className="border-border bg-muted px-3 py-1 text-[11px] uppercase tracking-wider">UI only</Badge>
      </div>

      <div className="mt-8 grid gap-3 sm:grid-cols-3">
        <Summary label="Cấu hình so sánh" value="3 provider" detail="Ollama · OpenRouter · Puter" />
        <Summary label="Đang dùng cho Chat" value="Puter" detail="DeepSeek qua PUTER_MODEL" />
        <Summary label="Trạng thái benchmark" value="Chưa chạy" detail="Chưa gọi Retrieval hoặc Generation" />
      </div>

      <section className="mt-10" aria-labelledby="providers-title">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="providers-title" className="text-base font-semibold text-foreground">Cấu hình provider</h2>
          <span className="text-xs text-muted-foreground">Ba mô hình, cùng một pipeline</span>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          {providers.map(({ name, model, location, description, icon: Icon, active }) => (
            <article key={name} className="flex flex-col rounded-xl border border-border bg-card p-5">
              <div className="flex items-start justify-between gap-3">
                <span className="tile-icon"><Icon size={21} /></span>
                <Badge className={active ? "border-foreground/20 bg-muted text-foreground" : undefined}>
                  {active ? "Đang dùng cho Chat" : "Benchmark"}
                </Badge>
              </div>
              <h3 className="mt-4 text-base font-semibold text-foreground">{name}</h3>
              <p className="mt-1 break-all font-mono text-[11px] leading-4 text-muted-foreground">{model}</p>
              <p className="mt-3 flex-1 text-sm leading-6 text-muted-foreground">{description}</p>
              <div className="mt-4 flex items-center justify-between border-t border-border pt-3 text-[11px] text-muted-foreground">
                <span>{location}</span>
                <span>Chưa chạy</span>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="mt-10 rounded-xl border border-border bg-card p-5" aria-labelledby="run-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="run-title" className="text-base font-semibold text-foreground">Lượt chạy benchmark</h2>
            <p className="mt-1 text-xs text-muted-foreground">Cấu hình câu hỏi và phạm vi so sánh.</p>
          </div>
          <Badge>Chưa triển khai</Badge>
        </div>
        <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
          <div>
            <label htmlFor="benchmark-question" className="text-xs font-medium text-foreground">Câu hỏi benchmark</label>
            <textarea
              id="benchmark-question"
              disabled
              placeholder="Backend benchmark chưa được kết nối…"
              className="mt-2 min-h-28 w-full resize-none rounded-lg border border-input bg-background px-3 py-2.5 text-sm text-foreground disabled:cursor-not-allowed disabled:opacity-60"
            />
            <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
              Khi được triển khai, cùng một câu hỏi sẽ chạy qua Hybrid Search, Context Selection và ba provider generation.
            </p>
          </div>
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/40 p-4">
            <p className="text-xs font-medium text-foreground">Phạm vi so sánh</p>
            <ul className="flex flex-col gap-1.5 text-[11px] text-muted-foreground">
              <li className="flex items-center gap-2"><ShieldCheck className="size-3.5" /> Cùng bằng chứng truy hồi</li>
              <li className="flex items-center gap-2"><ShieldCheck className="size-3.5" /> Cùng validator</li>
              <li className="flex items-center gap-2"><ShieldCheck className="size-3.5" /> Độ trễ và nguồn riêng</li>
            </ul>
            <Button type="button" disabled className="mt-auto w-full">
              <Play className="size-4" />
              Chạy benchmark
            </Button>
          </div>
        </div>
      </section>

      <section className="mt-10" aria-labelledby="results-title">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="results-title" className="text-base font-semibold text-foreground">Kết quả</h2>
          <span className="text-xs text-muted-foreground">Chưa có dữ liệu</span>
        </div>
        <div className="mt-4 overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[44rem] border-collapse text-left text-sm">
            <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">Provider</th>
                <th className="px-4 py-3 font-medium">Trạng thái</th>
                <th className="px-4 py-3 font-medium">Độ trễ</th>
                <th className="px-4 py-3 font-medium">Findings</th>
                <th className="px-4 py-3 font-medium">Nguồn</th>
              </tr>
            </thead>
            <tbody>
              {providers.map(({ name }) => (
                <tr key={name} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 font-medium text-foreground">{name}</td>
                  <td className="px-4 py-3"><Badge>Chưa chạy</Badge></td>
                  <td className="px-4 py-3 text-muted-foreground">—</td>
                  <td className="px-4 py-3 text-muted-foreground">—</td>
                  <td className="px-4 py-3 text-muted-foreground">—</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[11px] leading-5 text-muted-foreground">
          Bảng chưa có số liệu vì backend benchmark chưa được triển khai. Trang Trò chuyện chỉ dùng Puter · DeepSeek.
        </p>
      </section>

      <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <FlaskConical className="size-4" />
          So sánh ba provider được tách khỏi luồng Chat.
        </p>
        <Button asChild variant="outline" size="sm">
          <Link to="/chat">Mở Trò chuyện <ArrowRight className="size-4" /></Link>
        </Button>
      </div>
    </main>
  );
}

function Summary({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-xl border border-border bg-card px-4 py-3">
      <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-semibold text-foreground">{value}</p>
      <p className="mt-0.5 text-[11px] text-muted-foreground">{detail}</p>
    </div>
  );
}
