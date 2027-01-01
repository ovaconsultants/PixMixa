import { test } from "node:test";
import assert from "node:assert/strict";
import { eyewearMask, eyewearRules } from "./passportEyewear.mjs";
import { countries } from "./passportSpec.mjs";

test("Every passport preset includes an eyewear advisory", () => {
  for (const key of Object.keys(countries)) assert.ok(eyewearRules[key]);
});
test("Segmentation cannot select unrelated areas above and below the eyes", () => {
  const scores = new Float32Array(65536).fill(-5);
  scores.fill(4, 0, 256);
  scores.fill(3, 128 * 256, 129 * 256);
  scores.fill(2, 255 * 256);
  const data = eyewearMask(scores, 0.5, 0.6, false);
  assert.equal(data[3], 0);
  assert.equal(data[128 * 256 * 4 + 3], 255);
  assert.equal(data.at(-1), 0);
});
test("Empty and oversized masks block inpainting", () => {
  for (const score of [-10, 10])
    assert.throws(
      () => eyewearMask(new Float32Array(65536).fill(score), 0.5, 0.8, true),
      /isolate/,
    );
});
