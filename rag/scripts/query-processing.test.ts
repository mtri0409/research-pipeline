import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { hybridSearch, prepareQuery } from "../src/server/rag/rag.ts";
import { keywordPrompt } from "../src/server/rag/rag-prompt.ts";
import { openRouterBackend, queryModel } from "../src/server/rag/remote-generation.ts";

const ollama = { host: "http://example.test", chatModel: "query-model" };
const clear = { status: "clear", missing: [], question: null };
const lookup = { intent: "lookup", entities: [], constraints: [], requirements: ["dose"], comparison: null, ambiguity: clear };

test("Nemotron Lightning supplies the Phase 1 query plan through OpenRouter", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, "nvidia/nemotron-3.5-lightning:free");
    assert.equal(body.tool_choice.function.name, "query_plan");
    assert.deepEqual(body.tools[0].function.parameters.required, ["language", "keywords", "understanding"]);
    return Response.json({ choices: [{ message: { tool_calls: [{ function: {
      name: "query_plan",
      arguments: JSON.stringify({ language: "en", keywords: ["dose"], understanding: lookup }),
    } }] } }], usage: { prompt_tokens: 100, completion_tokens: 45 } });
  });
  const trace: NonNullable<Parameters<typeof prepareQuery>[3]> = { start: "unknown" };
  const plan = await prepareQuery(
    { ...ollama, queryBackend: openRouterBackend("test-key", queryModel) }, "What dose was used?", {}, trace,
  );
  assert.equal(request.mock.callCount(), 1);
  assert.equal(plan.lexicalQuery, '"dose"');
  assert.equal(plan.understanding?.intent, "lookup");
  assert.equal(trace.outputTokens, 45);
});

function mockQuery(t: TestContext, payload: object) {
  return t.mock.method(globalThis, "fetch", async (url: string, _request?: RequestInit) => {
    assert.equal(url, "http://example.test/api/chat");
    return Response.json({ message: { content: JSON.stringify(payload) } });
  });
}

test("a clarification skips embedding and database retrieval", async (t) => {
  const ambiguity = { status: "clarify", missing: ["experiment"], question: "Which experiment do you mean?" };
  const fetch = mockQuery(t, { language: "en", keywords: ["dose"], understanding: { ...lookup, ambiguity } });
  const db = { execute: t.mock.fn(async () => []) };
  const search = await hybridSearch(db as unknown as Parameters<typeof hybridSearch>[0], ollama, "What dose did they use?");
  assert.deepEqual(search.queryPlan.understanding?.ambiguity, ambiguity);
  assert.deepEqual(search.passages, []);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(db.execute.mock.callCount(), 0);
});

test("verification still runs search with the original SQL entry point", async (t) => {
  const fetch = mockQuery(t, {
    language: "en", keywords: ["river trial", "dose"],
    understanding: { ...lookup, entities: ["river trial"], ambiguity: { ...clear, status: "verify" } },
  });
  const db = { execute: t.mock.fn(async () => []) };
  const search = await hybridSearch(db as unknown as Parameters<typeof hybridSearch>[0], ollama, "What dose did the river trial use?", { mode: "keyword" });
  assert.equal(search.queryPlan.understanding?.ambiguity.status, "verify");
  assert.equal(search.queryPlan.lexicalQuery, '"river" OR "trial" OR "dose"');
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(db.execute.mock.callCount(), 1);
});

test("invalid keywords preserve the valid understanding and original constraints", async (t) => {
  const question = "Nồng độ sau 14 ngày ở 22 °C là bao nhiêu?";
  mockQuery(t, {
    language: "vi", keywords: ["15 days"],
    understanding: { ...lookup, requirements: ["nồng độ"], constraints: ["14 ngày"] },
  });
  const plan = await prepareQuery(ollama, `7. ${question}`);
  assert.equal(plan.method, "fallback");
  assert.equal(plan.language, "vi");
  assert.equal(plan.question, question);
  assert.deepEqual(plan.understanding?.constraints, ["14 ngày", "22 °C"]);
  assert.equal(plan.understanding?.intent, "lookup");
  assert.doesNotMatch(plan.lexicalQuery, /15/);
});

test("Phase 1 extracts keywords independently from the structured analysis", async (t) => {
  const fetch = mockQuery(t, {
    language: "en", keywords: ["mercury concentration", "tissue samples"],
    understanding: { ...lookup, entities: ["haddock"], requirements: ["mercury concentration"] },
  });
  const plan = await prepareQuery(ollama, "What was the mercury concentration in most haddock tissue samples?");
  const request = JSON.parse(String(fetch.mock.calls[0].arguments[1]?.body));
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(request.messages[0].content, keywordPrompt);
  assert.deepEqual(request.format.required, ["language", "keywords", "understanding"]);
  assert.deepEqual(plan.terms, ["mercury concentration", "tissue samples"]);
  assert.equal(plan.lexicalQuery, '"mercury" OR "concentration" OR "tissue" OR "samples"');
  assert.deepEqual(plan.understanding?.entities, ["haddock"]);
  assert.deepEqual(plan.understanding?.constraints, ["most"]);
});

test("older query plans and manual search options work without a model call", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch");
  const question = "How do wetlands remove nitrogen?";
  assert.equal((await prepareQuery(ollama, question, { keywords: "nitrogen" })).lexicalQuery, "nitrogen");
  assert.equal((await prepareQuery(ollama, question, { mode: "vector" })).method, "disabled");
  assert.equal((await prepareQuery(ollama, question, { automatic: false })).method, "original");
  const queryPlan = { method: "manual", lexicalQuery: "nitrogen" } as const;
  const db = { execute: t.mock.fn(async () => []) };
  const search = await hybridSearch(db as unknown as Parameters<typeof hybridSearch>[0], ollama, question, { queryPlan, mode: "keyword" });
  assert.equal(search.queryPlan, queryPlan);
  assert.equal(fetch.mock.callCount(), 0);
});

test("an incomplete clarification cannot block a general question", async (t) => {
  mockQuery(t, {
    language: "en", keywords: ["wetlands", "remove nitrogen"],
    understanding: {
      ...lookup, intent: "synthesize", requirements: ["remove nitrogen"],
      ambiguity: { status: "clarify", missing: [], question: null },
    },
  });
  const plan = await prepareQuery(ollama, "How do wetlands remove nitrogen?");
  assert.equal(plan.method, "automatic");
  assert.equal(plan.understanding, undefined);
  assert.match(plan.warning ?? "", /understanding unavailable/);
});

test("a Vietnamese query receives a Vietnamese follow-up even if the model writes it in English", async (t) => {
  mockQuery(t, {
    language: "en", keywords: ["sampling depth"],
    understanding: {
      ...lookup, requirements: ["độ sâu lấy mẫu"], constraints: [""],
      ambiguity: { status: "clarify", missing: ["sampling site"], question: "Which site do you mean?" },
    },
  });
  const plan = await prepareQuery(ollama, "Ở điểm đó, nhóm đã lấy mẫu ở độ sâu nào?");
  assert.equal(plan.language, "vi");
  assert.deepEqual(plan.understanding?.constraints, []);
  assert.match(plan.understanding?.ambiguity.question ?? "", /Bạn .* nghiên cứu/u);
});

test("explicitly distinct studies cannot be labeled as groups within one study", async (t) => {
  const question = "Hai nghiên cứu về rạn san hô và rừng ngập mặn đo chỉ tiêu nào?";
  mockQuery(t, {
    language: "vi", keywords: ["coral reefs", "mangroves", "measured endpoints"],
    understanding: {
      ...lookup, intent: "compare", requirements: ["chỉ tiêu từng nghiên cứu"],
      comparison: { subjects: ["coral reefs", "mangroves"], criteria: ["measured endpoints"], scope: "within_study" },
    },
  });
  const plan = await prepareQuery(ollama, question);
  assert.equal(plan.method, "automatic");
  assert.equal(plan.understanding?.comparison?.scope, "across_studies");
  assert.equal(plan.question, question);
});
