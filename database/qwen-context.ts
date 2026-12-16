// Qwen3 GGUF uses the qwen2 byte-level BPE pre-tokenizer. Read its merges from
// the installed model so context budgeting requires no tokenizer download.
const pieces = /'(?:s|t|re|ve|m|ll|d)|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+/giu;
const byteAlphabet = Array.from({ length: 256 }, (_, byte) => byte);
let escaped = 256;
const byteCharacters = byteAlphabet.map((byte) => String.fromCharCode(
  (byte >= 33 && byte <= 126) || (byte >= 161 && byte <= 172) || byte >= 174 ? byte : escaped++,
));

type Tokenizer = { count: (text: string) => number; modelWindow: number };
const tokenizers = new Map<string, Promise<Tokenizer>>();

async function readTokenizer(host: string, model: string): Promise<Tokenizer> {
  const base = host.includes("://") ? host : `http://${host}`;
  const response = await fetch(`${base.replace(/\/$/, "")}/api/show`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, verbose: true }), signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Ollama could not read tokenizer for ${model} (HTTP ${response.status})`);
  const { model_info: info = {} } = await response.json() as { model_info?: Record<string, unknown> };
  const merges = info["tokenizer.ggml.merges"];
  const architecture = info["general.architecture"];
  const window = info[`${architecture}.context_length`];
  if (info["tokenizer.ggml.pre"] !== "qwen2" || !Array.isArray(merges) || !merges.length
    || typeof window !== "number" || !Number.isInteger(window) || window < 1) {
    throw new Error(`Expected a Qwen GGUF tokenizer and context length from Ollama for ${model}`);
  }
  const ranks = new Map<string, number>(merges.map((merge: string, rank: number) => [merge, rank]));
  const cache = new Map<string, number>();
  function count(text: string) {
    let total = 0;
    for (const [piece] of text.matchAll(pieces)) {
      const existing = cache.get(piece);
      if (existing !== undefined) {
        total += existing;
        continue;
      }
      const symbols = Array.from(Buffer.from(piece), (byte) => byteCharacters[byte]);
      while (symbols.length > 1) {
        let best = Infinity;
        let at = -1;
        for (let i = 0; i + 1 < symbols.length; i++) {
          const rank = ranks.get(`${symbols[i]} ${symbols[i + 1]}`);
          if (rank !== undefined && rank < best) {
            best = rank;
            at = i;
          }
        }
        if (at === -1) break;
        symbols.splice(at, 2, symbols[at] + symbols[at + 1]);
      }
      if (cache.size < 50_000) cache.set(piece, symbols.length);
      total += symbols.length;
    }
    return total;
  }
  return { count, modelWindow: window };
}

export function qwenTokenizer(host: string, model: string) {
  const key = JSON.stringify([host, model]);
  const cached = tokenizers.get(key);
  if (cached) return cached;
  const pending = readTokenizer(host, model).catch((error: unknown) => {
    tokenizers.delete(key);
    throw error;
  });
  tokenizers.set(key, pending);
  return pending;
}
