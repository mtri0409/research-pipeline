import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { loadEnvironment } from "./environment.ts";
import { qwenTokenizer } from "./qwen-context.ts";
import { defaultContextPolicy, generateAnswers, hybridSearch, selectContext, type GenerationTrace } from "./rag.ts";
import { openRouterBackend, puterBackend } from "./remote-generation.ts";

const references = {
  Q01: "TAN (total ammonia nitrogen), nitrite and nitrate.",
  Q03: "Both nitrite and nitrate stayed at 0 mg/L from day 4 through day 15 in T2.",
  Q08: "Sinodina ashima, từ hang đá vôi ở huyện Shilin, tỉnh Vân Nam, Trung Quốc.",
  Q14: "Adiaké, Bassam, Grand-Béréby và San Pedro.",
  Q15: "Cirata Reservoir, Margalaksana Village.",
  Q20: "Công nghệ ozone nanobubbles (bọt nano ozone).",
  Q31: "Detect/classify shrimp diseases from images. Images collected in Bangladesh.",
  Q32: "Oxy hòa tan tăng và amoniac tổng giảm.",
  Q33: "Insufficient evidence. The paper does not report a retail camera price.",
  Q35: "Insufficient evidence. The trial does not report five-year survival outcomes.",
};
const outputs = new URL("../outputs/", import.meta.url);
const questions = new URL("rag-dual-model-20261212/questions.tsv", outputs);
// Each anchor describes one fact, evaluated only in passages from the expected DOI.
const evidenceAnchors: Partial<Record<keyof typeof references, Record<string, RegExp>>> = {
  Q01: {
    TAN: /maintained low TAN|controlled ammonia|total ammonia nitrogen \(TAN\) and nitrite/iu,
    Nitrite: /TAN.{0,35}and nitrite|controlled ammonia.{0,40}and nitrite/iu,
    Nitrate: /for nitrate, both the control and treatment tanks|nitrate levels were below|nitrate increase represented/iu,
  },
  Q03: {
    "Nitrit gần hoặc bằng 0 mg/L từ ngày 4": /nitrite (?:and nitrate )?concentrations (?:remained |stabilized )at 0 mg\/L from day 4|nitrite and nitrate concentrations, reaching nearly 0 mg\/L from day 4/iu,
    "Nitrat gần hoặc bằng 0 mg/L từ ngày 4": /nitrite and nitrate concentrations(?: stabilized at 0 mg\/L|, reaching nearly 0 mg\/L) from day 4/iu,
  },
  Q08: {
    "Tên loài": /Sinodina ashima/iu,
    "Hang đá vôi tại Shilin, Vân Nam": /limestone cave in Shilin(?: County)?, Yunnan/iu,
  },
  Q14: {
    "Đủ bốn thành phố": /Adiaké, Bassam, Grand-Béréby,? and San Pedro/iu,
  },
  Q15: {
    "Hồ Cirata": /Cirata Reservoir/iu,
    "Làng Margalaksana": /Margalaksana Village/iu,
  },
  Q20: {
    "Ozone nanobubbles": /ozone nanobubbles/iu,
  },
  Q31: {
    "Mục đích phát hiện bệnh": /detect(?:ing)? shrimp diseases|shrimp disease detection/iu,
    "Ảnh thu tại Bangladesh": /images.{0,210}(?:sourced.{0,75}in Bangladesh|collected.{0,70}in Bagerhat)|images from different regions of the same country \(Bangladesh\)/iu,
  },
  Q32: {
    "DO tăng": /increased dissolved oxygen|DO increased|DO levels were significantly increased/iu,
    "TAN giảm": /decreased total ammonia|total ammonia nitrogen.{0,125}values decreased/iu,
  },
};
type Selection = ReturnType<typeof selectContext>;
type Question = {
  id: keyof typeof references; question: string; language: "vi" | "en"; expectedDoi: string | null;
};
type Result = {
  question: Question; search: Awaited<ReturnType<typeof hybridSearch>>; selection: Selection; elapsedMs: number;
  answers: { provider: string; result: Awaited<ReturnType<typeof generateAnswers>>[number]; trace: GenerationTrace }[];
};

const seconds = (ms?: number) => ms === undefined ? "—" : `${(ms / 1000).toFixed(2)} s`;
const statusLabels = { answered: "Có trả lời", insufficient_evidence: "Thiếu bằng chứng", error: "Lỗi" };
const cell = (value: string) => value.replaceAll("|", "\\|").replace(/\s*\r?\n\s*/g, " ");

function searchReport(results: Result[]) {
  const stages = [
    { label: "Keyword", get: (row: Result) => row.search.lexical },
    { label: "Vector", get: (row: Result) => row.search.vector },
    { label: "Hybrid RRF", get: (row: Result) => row.search.passages },
    { label: "Context", get: (row: Result) => row.selection.context },
  ];
  const ranks = results.map((row) => ({
    row,
    ranks: stages.map(({ get }) => row.question.expectedDoi
      ? get(row).findIndex(({ doi }) => doi === row.question.expectedDoi) + 1 : 0),
  }));
  const answerable = ranks.filter(({ row }) => row.question.expectedDoi);
  const summary = stages.map(({ label }, index) => {
    const values = answerable.map(({ ranks }) => ranks[index]);
    const hits = (k: number) => values.filter((rank) => rank > 0 && rank <= k).length;
    const mrr = values.length ? values.reduce((sum, rank) => sum + (rank ? 1 / rank : 0), 0) / values.length : 0;
    return `| ${label} | ${hits(5)}/${values.length} | ${hits(10)}/${values.length} | ${hits(Infinity)}/${values.length} | ${mrr.toFixed(3)} |`;
  });
  return [
    "## Hybrid Search và chọn context", "",
    "| Danh sách | DOI đích @5 | DOI đích @10 | DOI đích toàn danh sách | MRR DOI |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...summary, "",
    "Hạng DOI lấy chunk đầu tiên thuộc tài liệu đích. Độ phủ đáp án cần đối chiếu nội dung chunk và đoạn trích.", "",
    "| Câu | Hạng DOI keyword | Vector | Hybrid | Context | Chunk gửi / ứng viên Hybrid | Tạo từ khóa | Embedding | SQL Hybrid | Chọn context | Toàn lượt |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...ranks.map(({ row: { question, search, selection, elapsedMs }, ranks }) =>
      `| ${question.id} | ${ranks.map((rank) => rank || "—").join(" | ")} | ${selection.context.length}/${search.passages.length} | ${seconds(search.timings.queryMs)} | ${seconds(search.timings.embeddingMs)} | ${seconds(search.timings.retrievalMs)} | ${seconds(selection.contextMs)} | ${seconds(elapsedMs)} |`),
    "",
  ];
}

function evidenceReport(results: Result[]) {
  const lines = [
    "## Độ phủ bằng chứng cho từng ý", "",
    "Mỗi ý dùng các cụm nhận diện đã đối chiếu với tài liệu đích. Hạng Hybrid đánh dấu chunk đầu tiên khớp. ID S là đoạn thực tế trong prompt. Các cụm này đo độ phủ trên tập nhãn đã xác định, có thể bỏ qua cách diễn đạt tương đương.", "",
    "| Câu | Ý cần cung cấp | Hạng Hybrid | Đoạn gửi Generation |",
    "| --- | --- | ---: | --- |",
  ];
  let total = 0;
  let found = 0;
  let selected = 0;
  let fullHybrid = 0;
  let fullContext = 0;
  let answerable = 0;
  for (const { question, search, selection } of results) {
    const anchors = Object.entries(evidenceAnchors[question.id] ?? {});
    if (!anchors.length) continue;
    answerable++;
    let questionFound = 0;
    let questionSelected = 0;
    for (const [fact, anchor] of anchors) {
      const matches = (text: string) => anchor.test(text.replace(/\s+/g, " "));
      const rank = search.passages.findIndex(({ doi, content }) => doi === question.expectedDoi && matches(content)) + 1;
      const excerpts = selection.input.passages.flatMap(({ excerpts }, index) =>
        selection.context[index].doi === question.expectedDoi ? excerpts.filter(({ text }) => matches(text)) : []);
      total++;
      if (rank) questionFound++;
      if (excerpts.length) questionSelected++;
      lines.push(`| ${question.id} | ${fact} | ${rank || "—"} | ${excerpts.map(({ id }) => id).join(", ") || "—"} |`);
    }
    found += questionFound;
    selected += questionSelected;
    if (questionFound === anchors.length) fullHybrid++;
    if (questionSelected === anchors.length) fullContext++;
  }
  lines.push("", `Hybrid phủ **${found}/${total} ý** và đủ toàn bộ ý ở **${fullHybrid}/${answerable} câu**. Context giữ **${selected}/${total} ý** và đủ toàn bộ ý ở **${fullContext}/${answerable} câu**.`, "");
  return lines;
}

function report(results: Result[], models: { name: string; model: string }[]) {
  const lines = [
    "# Đánh giá RAG trực tiếp trên PostgreSQL với 10 câu", "",
    "Mẫu chọn từ bộ 36 câu đã chạy ngày 12/12/2026, gồm 8 câu có đáp án và 2 câu kiểm tra từ chối.",
    "Mỗi câu chạy keyword tự động, vector và RRF qua Hybrid Search mặc định. Context dùng tối đa 4.096 token và 12 chunk, rồi được gửi chung cho ba model song song. System prompt quy định ngôn ngữ của mọi trường văn bản trả lời.", "",
    ...searchReport(results),
    ...evidenceReport(results),
    "## Kết quả Generation", "",
    "| Provider | Model | Có trả lời | Thiếu bằng chứng | Lỗi | Dẫn DOI đích | Từ chối đúng | Generation P50 |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  const answerable = results.filter(({ question }) => question.expectedDoi).length;
  for (const { name, model } of models) {
    const runs = results.map((row) => ({ ...row, ...row.answers.find(({ provider }) => provider === name)! }));
    const count = (status: keyof typeof statusLabels) => runs.filter(({ result }) => result.status === status).length;
    const cited = runs.filter(({ question, result }) => question.expectedDoi && result.status === "answered"
      && result.sources.some(({ doi }) => doi === question.expectedDoi)).length;
    const abstained = runs.filter(({ question, result }) => !question.expectedDoi && result.status === "insufficient_evidence").length;
    const times = runs.flatMap(({ result, trace }) => result.status !== "error" && trace.generationMs !== undefined ? [trace.generationMs] : []).sort((a, b) => a - b);
    const middle = Math.floor(times.length / 2);
    const median = times.length ? (times[Math.floor((times.length - 1) / 2)] + times[middle]) / 2 : undefined;
    lines.push(`| ${name} | \`${cell(model)}\` | ${count("answered")} | ${count("insufficient_evidence")} | ${count("error")} | ${cited}/${answerable} | ${abstained}/${results.length - answerable} | ${seconds(median)} |`);
  }
  lines.push("", "## Câu trả lời và trích dẫn", "");
  for (const { question, search, selection, answers, elapsedMs } of results) {
    lines.push(`### ${question.id}`, "", question.question, "", `**Đáp án đối chiếu** · ${references[question.id]}`, "",
      `**Keyword (${search.queryPlan.method})** · ${cell(search.queryPlan.lexicalQuery)}`, "",
      `**Context** · ${selection.context.length} chunk · ${selection.budget?.payloadTokens ?? "—"} token · toàn lượt ${seconds(elapsedMs)}`, "");
    for (const { provider, result, trace } of answers) {
      lines.push(`**${provider}** · ${statusLabels[result.status]} · ${seconds(trace.generationMs)}`, "");
      if (result.status === "error") lines.push(result.error, "");
      if (result.status !== "answered") continue;
      for (const { text, evidence } of result.findings) {
        lines.push(`- ${cell(text)}`);
        for (const { source, quote } of evidence) {
          const ref = result.sources.find(({ id }) => id === source);
          lines.push(`  - [${source}] ${ref?.doi ?? ref?.sourcePath ?? ""} · ${cell(quote)}`);
        }
      }
      lines.push("");
    }
  }
  return lines.join("\n") + "\n";
}

async function main() {
  if (process.argv[2] === "--report") {
    const reportPath = process.argv[3];
    if (!reportPath) throw new Error("Pass the path to results.json after --report");
    const results = JSON.parse(await readFile(reportPath, "utf8")) as Result[];
    const models = results[0].answers.map(({ provider, result }) => ({ name: provider, model: result.model }));
    const reportFile = fileURLToPath(new URL("report.md", pathToFileURL(reportPath)));
    await writeFile(reportFile, report(results, models));
    return { reportPath: reportFile, exitCode: 0 };
  }
  const rows = (await readFile(questions, "utf8")).trim().split(/\r?\n/).slice(1).map((line): Question => {
    const [id, language, , doi, question] = line.split("\t");
    return { id: id as Question["id"], language: language as Question["language"], expectedDoi: doi || null, question };
  })
    .filter(({ id }) => Object.hasOwn(references, id));
  if (rows.length !== Object.keys(references).length) throw new Error("The TSV does not contain all ten benchmark questions");
  const env = loadEnvironment();
  const url = env("DATABASE_URL");
  if (!url) throw new Error("Set DATABASE_URL in the repository .env");
  const ollama = { host: env("OLLAMA_HOST") || "http://127.0.0.1:11434", chatModel: env("OLLAMA_CHAT_MODEL") || "qwen3:4b" };
  const remotes = [openRouterBackend(env("OPENROUTER_API_KEY")), puterBackend(env("PUTER_AUTH_TOKEN"), env("PUTER_MODEL"))];
  const models = [{ name: "Ollama", model: ollama.chatModel }, ...remotes];
  const tokenizer = await qwenTokenizer(ollama.host, ollama.chatModel);
  const directory = new URL(`rag-three-models-db-${new Date().toISOString().replace(/[:.]/g, "-")}/`, outputs);
  await mkdir(directory);
  const results: Result[] = [];
  const client = postgres(url, { max: 1, connect_timeout: 5 });
  try {
    const db = drizzle(client);
    for (const question of rows) {
      const started = performance.now();
      const search = await hybridSearch(db, ollama, question.question);
      const language = search.queryPlan.language;
      const selection = selectContext(question.question, search.passages, undefined, {
        ...tokenizer, policy: defaultContextPolicy, language,
      });
      const traces = Object.fromEntries(models.map(({ name }) => [name, {} as GenerationTrace]));
      const answers = await generateAnswers(ollama, remotes, question.question, [], { selection, language, profile: true }, traces);
      results.push({
        question, search, selection, elapsedMs: performance.now() - started,
        answers: answers.map((result, index) => ({ provider: models[index].name, result, trace: traces[models[index].name] })),
      });
      await writeFile(new URL("results.json", directory), JSON.stringify(results, null, 2) + "\n");
      await writeFile(new URL("report.md", directory), report(results, models));
      console.log(`${question.id} (${search.passages.length} Hybrid → ${selection.context.length} chunk): ${answers.map(({ status }) => status).join(", ")}`);
    }
  } finally {
    await client.end({ timeout: 5 });
  }
  const exitCode = results.some(({ answers }) => answers.some(({ result }) => result.status === "error")) ? 1 : 0;
  return { reportPath: fileURLToPath(new URL("report.md", directory)), exitCode };
}

// Puter can keep background handles open after the report has been written.
main().then(
  ({ reportPath, exitCode }) => process.stdout.write(reportPath + "\n", () => process.exit(exitCode)),
  (error: unknown) => {
    const message = error instanceof Error ? error.message : "Benchmark failed";
    process.stderr.write(message + "\n", () => process.exit(1));
  },
);
