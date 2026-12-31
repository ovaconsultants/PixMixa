import { interpret } from "./commands.mjs";

// Only use the editor's bounded command set when the planner cannot respond.
// A server validation failure must still go through its clarification flow.
function browserPlan(prompt) {
  const line = prompt.trim().replace(/[.!?]+$/, "");
  const one = (op) => ({ operations: [op] });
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

export async function requestPlan(payload, signal) {
  let response;
  try {
    response = await fetch("/api/assistant/plan", {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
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
    return { status: 503, data: {} };
  }
}
