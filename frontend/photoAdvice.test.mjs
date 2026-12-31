import assert from "node:assert/strict";
import test from "node:test";
import { measure, advise } from "./photoAdvice.mjs";

function sample(r, g = r, b = r, alpha = 255) {
  return measure({
    width: 8,
    height: 8,
    data: Uint8ClampedArray.from(Array(64).fill([r, g, b, alpha]).flat()),
  });
}
test("exposure recommendations depend on visible pixels", () => {
  const dark = advise(sample(32)),
    light = advise(sample(241));
  assert.equal(dark.natural[0].key, "Brightness");
  assert.ok(dark.natural[0].value > 0);
  assert.equal(light.natural[0].key, "Highlights");
  assert.ok(light.natural[0].value < 0);
  assert.throws(() => sample(150, 120, 100, 0), /opaque/);
  assert.equal(
    measure({ width: 2, height: 1, data: [255, 255, 255, 0, 0, 0, 0, 255] })
      .mean,
    0,
  );
});
test("subject-specific edits require positive vision results", () => {
  const m = sample(90, 150, 200);
  const subject = (name) =>
    advise(m, { objects: [{ name, area: 0.3, x: 0.23 }] });
  assert.equal(advise(m).feature, undefined);
  assert.equal(subject("person").feature.ops[0].kind, "Blur");
  assert.equal(subject("bottle").feature.ops[0].kind, "Solid");
  assert.match(subject("bottle").framing, /left/);
  assert.equal(subject("bus").feature, undefined);
  assert.equal(advise(m, { sky: 0.5 }).feature.ops[0].type, "skyColor");
  assert.equal(advise(sample(128), { sky: 0.5 }).feature, undefined);
});
