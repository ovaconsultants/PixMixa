import { Wllama } from "@wllama/wllama/esm/index.js";
import wasm from "@wllama/wllama/esm/single-thread/wllama.wasm?url";

const url =
  "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_0.gguf";
const digest =
  "7671c0c304e6ce5a7fc577bcb12aba01e2c155cc2efd29b2213c95b18edaf6ed";
const bytes = 428730208;
let engine;

async function weights(signal, progress, allowDownload) {
  const cache = await window.caches?.open("pixmixa-qwen-v1").catch(() => null);
  // Reuse an existing model download without duplicating its 429 MB of data.
  const saved =
    (await cache?.match(url)) ??
    (await window.caches?.match(url, { cacheName: "framista-qwen-v1" }).catch(() => null));
  if (!saved && !allowDownload) throw Error("Model download required");
  const response =
    saved ||
    (await fetch(url, {
      signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
    }));
  if (!response.ok) throw Error("Download failed");
  const reader = response.body.getReader();
  const buffer = new Uint8Array(bytes);
  let position = 0;
  while (true) {
    signal.throwIfAborted();
    const { value, done } = await reader.read();
    if (done) break;
    buffer.set(value, position);
    position += value.length;
    progress(
      (saved ? "Reading" : "Downloading") +
        " Qwen " +
        Math.floor((position * 100) / bytes) +
        "%",
    );
  }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  if (
    position !== bytes ||
    Array.from(hash, (v) => v.toString(16).padStart(2, "0")).join("") !== digest
  ) {
    await cache?.delete(url);
    throw Error("Model verification failed");
  }
  const blob = new Blob([buffer]);
  if (!saved) await cache?.put(url, new Response(blob)).catch(() => {});
  return blob;
}

export async function devicePlan(
  payload,
  signal,
  progress,
  allowDownload = false,
) {
  if (!engine) {
    const model = await weights(signal, progress, allowDownload);
    signal.throwIfAborted();
    progress("Starting Qwen on this device…");
    const llm = new Wllama({ "single-thread/wllama.wasm": wasm });
    try {
      await llm.loadModel([model], { n_ctx: 1024, n_threads: 1, n_batch: 32 });
      engine = llm;
    } catch (error) {
      await llm.exit().catch(() => {});
      throw error;
    }
  }
  signal.throwIfAborted();
  progress("Interpreting with Qwen on this device…");
  const instruction = payload.prompt.replaceAll("<", " ");
  // A constrained label selects a known, preview-only operation.
  const choices = [
    ["bright", { type: "adjust", key: "Brightness", value: 12 }],
    ["dark", { type: "adjust", key: "Brightness", value: -12 }],
    ["sharp", { type: "adjust", key: "Sharpness", value: 10 }],
    ["color", { type: "adjust", key: "Vibrance", value: 12 }],
    ["warm", { type: "adjust", key: "Temperature", value: 9 }],
    ["cool", { type: "adjust", key: "Temperature", value: -9 }],
    ["portrait", { type: "enhance", preset: "portrait" }],
    ["restore", { type: "enhance", preset: "restore" }],
    ["hair", { type: "extend_hair" }],
    ["advice", { type: "advice", topic: "recommend" }],
    ["other", null],
  ];
  const labels = choices.map(([name]) => name);
  const grammar =
    "root ::= " + labels.map((x) => JSON.stringify(x)).join(" | ");
  const prompt = `<|im_start|>system
Choose a photo edit from ${labels.join(", ")}. Reply with one word.<|im_end|>
<|im_start|>user
${instruction}<|im_end|>
<|im_start|>assistant
`;
  // Stop as soon as the first complete label arrives. Some labels span tokens.
  const completed = new AbortController();
  const raw = await engine.createCompletion(prompt, {
    nPredict: 4,
    useCache: true,
    abortSignal: AbortSignal.any([signal, completed.signal]),
    onNewToken: (_, __, text) => {
      if (labels.includes(text.trim())) completed.abort();
    },
    sampling: { temp: 0, grammar },
  });
  signal.throwIfAborted();
  const op = choices[labels.indexOf(raw.trim())]?.[1];
  if (!op) throw Error("Unrecognized edit");
  return { status: 200, data: { operations: [op] }, device: true };
}
