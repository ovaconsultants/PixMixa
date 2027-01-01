import { interpret } from "./commands.mjs";
import { apiUrl, apiFetch } from "./api.mjs";

// Only use the editor's bounded command set when the planner cannot respond.
// A server validation failure must still go through its clarification flow.
function browserPlan(prompt) {
  const line = prompt.trim().replace(/[.!?]+$/, "");
  const one = (op) => ({ operations: [op] });
  const simple = line.replace(/^(?:please |could you |can you )/i, "");
  if (
    /^(?:bring out|enhance|improve|define|boost) (?:the )?(?:fine )?details?$/i.test(
      simple,
    )
  )
    return one({ type: "adjust", key: "Sharpness", value: 10 });
  if (
    /^(?:(?:grow|extend|lengthen) (?:\w+(?:['’]s)? )?hair|(?:give|make) (?:\w+(?:['’]s)? )?(?:longer hair|hair longer))(?: a (?:little|bit))?$/i.test(
      simple,
    )
  )
    return one({ type: "extend_hair" });
  if (
    /^(?:what|how|which|why)\b/i.test(line) &&
    !/\b(?:write|remove|add|insert|erase|delete|type)\b/i.test(line)
  ) {
    const topic = [
      [
        /\b(?:lighting|light|shadows?|highlights?|brightness|dark|bright)\b/i,
        "lighting",
      ],
      [/\b(?:colou?rs?|effects?|filters?|look|style)\b/i, "effects"],
      [/\b(?:framing|composition)\b/i, "composition"],
      [/\b(?:edit|editing)\b/i, "guide"],
      [/\b(?:recommend|suggest|improve|better|change)\b/i, "recommend"],
    ].find(([re]) => re.test(line))?.[1];
    if (topic) return one({ type: "advice", topic });
  }
  if (
    /^(?:can you )?make (?:this|my|the) (?:photo|image|picture) (?:look )?(?:more )?professional$/i.test(
      line,
    )
  )
    return one({ type: "advice", topic: "professional" });
  if (
    /^(?:how (?:can|do) i )?(?:add|write|insert) text(?: on (?:this|my|the) (?:photo|image))?$/i.test(
      line,
    )
  )
    return one({ type: "open_text" });
  const caption = line.match(/^write ([^"']{1,180}) text$/i);
  if (caption) return one({ type: "text", text: caption[1], y: 12 });
  const rotation = line.match(
    /^rotate(?: (?:the |my |this )?(?:photo|picture|image|it))?(?: to the)? (left|right|clockwise|counterclockwise|180)$/i,
  );
  if (rotation)
    return one({
      type: "rotate",
      angle:
        rotation[1] === "180"
          ? 180
          : /^(left|counterclockwise)$/i.test(rotation[1])
            ? -90
            : 90,
    });
  return interpret(prompt);
}

async function useDevice(payload, signal, progress, download) {
  try {
    const { devicePlan } = await import("./deviceModel.js");
    return await devicePlan(payload, signal, progress, download);
  } catch (err) {
    signal.throwIfAborted();
    if (err.message === "Unrecognized edit")
      return {
        status: 422,
        data: {
          detail:
            "Qwen couldn’t match that instruction to a supported edit. Can you name the change and the subject?",
        },
      };
    return {
      status: 503,
      data: {
        detail: download
          ? "Qwen couldn’t finish on this device. Check the connection and available memory, or use a suggested edit."
          : undefined,
      },
    };
  }
}

export async function requestPlan(
  payload,
  signal,
  { download = false, progress, submission } = {},
) {
  if (download) return useDevice(payload, signal, progress, true);
  let response;
  try {
    const trace = await submission;
    response = await apiFetch(apiUrl("/assistant/plan"), {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", ...(trace ? {"X-Prompt-ID": trace.id} : {}) },
      body: JSON.stringify(payload),
    });
    if (response.status < 500 && response.status !== 404) {
      const data = await response.json();
      signal.throwIfAborted();
      return { status: response.status, data };
    }
  } catch (error) {
    signal.throwIfAborted();
    if (response && !response.ok) throw error;
    if (!(error instanceof TypeError || error instanceof SyntaxError))
      throw error;
  }
  signal.throwIfAborted();
  try {
    return { status: 200, data: browserPlan(payload.prompt), local: true };
  } catch {
    if (/\b(?:don't|do not|never|without)\b/i.test(payload.prompt))
      return {
        status: 422,
        data: {
          detail: "Please describe just the change you want to preview.",
        },
      };
    if (progress) return useDevice(payload, signal, progress, false);
    return { status: 503, data: {} };
  }
}
