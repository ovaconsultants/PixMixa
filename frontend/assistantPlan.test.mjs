import test from "node:test";
import assert from "node:assert/strict";
import { requestPlan } from "./assistantPlan.mjs";

test("planner outages use bounded commands without bypassing validation", async (t) => {
  const controller = new AbortController();
  const plan = (prompt) => requestPlan({ prompt }, controller.signal);
  const api = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("", { status: 503 }),
  );
  const result = await plan("Make it brighter and improve contrast");
  assert.ok(result.local);
  assert.deepEqual(
    result.data.operations.map((op) => op.key),
    ["Brightness", "Contrast"],
  );
  assert.equal(
    (await plan("write New Year text")).data.operations[0].text,
    "New Year",
  );
  assert.equal(
    (await plan("Rotate the image to the left")).data.operations[0].angle,
    -90,
  );
  assert.equal((await plan("Invent a hairstyle")).status, 503);
  assert.equal(
    (await plan("grow Man's hair a bit")).data.operations[0].type,
    "extend_hair",
  );
  assert.equal(
    (await plan("bring out details")).data.operations[0].key,
    "Sharpness",
  );
  assert.equal(
    (await plan("what is wrong with the lighting?")).data.operations[0].topic,
    "lighting",
  );
  assert.equal((await plan("don't change my hair")).status, 422);
  api.mock.mockImplementation(async () =>
    Response.json({ detail: "Clarify" }, { status: 422 }),
  );
  assert.equal((await plan("Make it brighter")).status, 422);
  api.mock.mockImplementation(async () => {
    throw new TypeError("Failed to fetch");
  });
  assert.ok((await plan("Make it brighter")).local);
  controller.abort();
  await assert.rejects(plan("Make it brighter"), { name: "AbortError" });
});
