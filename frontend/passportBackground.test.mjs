import test from "node:test";
import assert from "node:assert/strict";
import { assess, backgrounds } from "./passportBackground.mjs";
import { countries } from "./passportSpec.mjs";

function sample(rgb, rule, modify = () => {}) {
  const data = new Uint8ClampedArray(40000),
    mask = new Float32Array(10000);
  for (let i = 0; i < 10000; i++) data.set([...rgb, 255], 4 * i);
  modify(data, mask);
  return assess(data, mask, 100, rule);
}
test("Every preset has a matching reference color", () => {
  for (const [country, entry] of Object.entries(countries)) {
    for (const doc of entry.formats) {
      const rule = doc.backgroundRule ?? backgrounds[country];
      assert.ok(rule.policy);
      assert.deepEqual(
        sample(
          rule.fill
            .slice(1)
            .match(/../g)
            .map((n) => parseInt(n, 16)),
          rule,
        ).issues,
        [],
      );
    }
  }
});
test("Rechecking country distinguishes white, off-white and grey", () => {
  const cream = [236, 234, 227];
  assert.equal(sample(cream, backgrounds.US).issues.length, 0);
  assert.ok(sample(cream, backgrounds.IN).issues.length);
  assert.ok(sample([255, 255, 255], backgrounds.FR).issues.length);
});
test("Foreground is ignored, exposed shadows and patterns are flagged", () => {
  const check = (hidden) =>
    sample([255, 255, 255], backgrounds.US, (data, mask) => {
      for (let i = 0; i < 2000; i += 2) {
        data.set([30, 35, 40], 4 * i);
        mask[i] = hidden;
      }
    });
  assert.deepEqual(check(1).issues, []);
  assert.ok(check(0).issues.some((s) => s.includes("shadows")));
  assert.ok(check(0).issues.some((s) => s.includes("objects")));
  assert.throws(
    () => sample([255, 255, 255], backgrounds.US, (_, m) => m.fill(1)),
    /Too little/,
  );
});
