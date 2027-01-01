import test from "node:test";
import assert from "node:assert/strict";
import {
  countries,
  dimensions,
  layout,
  papers,
  walgreens,
  px,
} from "./passportSpec.mjs";

test("Walgreens US and India layouts use their own physical dimensions", () => {
  const us = countries.US.formats[0];
  const [printed, digital] = countries.IN.formats;
  const [sheet] = layout(us, walgreens, 4);
  assert.deepEqual([px(sheet.W), px(sheet.H)], [1200, 1800]);
  assert.equal(sheet.photos.length, 4);
  for (const [, , w, h] of sheet.photos)
    assert.deepEqual([px(w), px(h)], [600, 600]);
  assert.equal(layout(us, walgreens, 5).length, 2);
  assert.equal(layout(printed, walgreens, 6)[0].photos.length, 6);
  assert.deepEqual(dimensions(printed), [413, 531]);
  assert.deepEqual(dimensions(digital), [630, 810]);
  assert.throws(() => layout(digital, walgreens, 1));
  for (const n of [-1, 0, 2.2, 101, NaN])
    assert.throws(() => layout(us, walgreens, n));
});
test("all print presets preserve size, page bounds, white gutters and calibration", () => {
  const eps = 0.00001;
  for (const { formats } of Object.values(countries))
    for (const spec of formats.filter((f) => f.mm))
      for (const paper of Object.keys(papers))
        for (const count of [1, 2, 4, 6, 8, 12, 33, 100]) {
          const pages = layout(spec, paper, count);
          assert.equal(pages.flatMap((p) => p.photos).length, count);
          for (const { W, H, photos, ruler, cuts } of pages) {
            assert.ok(Math.abs(ruler[0][2] - ruler[0][0] - 25.4) < eps);
            for (const [i, [x, y, w, h]] of photos.entries()) {
              assert.deepEqual([w, h], spec.mm);
              assert.ok(
                x >= -eps && y >= 0 && x + w <= W + eps && y + h <= H + eps,
              );
              for (const [a, b] of photos.slice(i + 1))
                assert.ok(a >= x + w - eps || b >= y + h - eps);
              for (const [a, b, c, d] of [...ruler, ...cuts]) {
                assert.ok(a >= 0 && c <= W && b >= 0 && d <= H);
                assert.ok(c < x || a > x + w || d < y || b > y + h);
              }
            }
          }
        }
});
