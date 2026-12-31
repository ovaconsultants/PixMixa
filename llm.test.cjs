// Integration checks against a running Framista API and real local weights.
const assert = require("node:assert/strict");
const base = process.env.STUDIO_URL || "http://127.0.0.1:5173";
const post = (data) =>
  fetch(base + "/api/ai/interpret", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(95000),
  });

async function run() {
  const health = await (await fetch(base + "/api/ai/health")).json();
  assert.equal(health.status, "ready");
  assert.equal(health.loaded, true);
  console.log("Local model", health.model, health.device);
  for (const bad of [
    { prompt: "a".repeat(601) },
    { prompt: "Edit", code: "extra" },
  ]) {
    assert.equal((await post(bad)).status, 422);
  }
  for (const prompt of [
    "Get rid of the person.",
    "Remove the person.",
    "Delete the person.",
    "Erase the person.",
    "Make that person disappear.",
  ]) {
    const response = await post({ prompt });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.deepEqual(
      body.operations,
      [{ type: "remove", target: "1", position: "single", ask: false }],
      prompt,
    );
    console.log("Passed", prompt);
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
