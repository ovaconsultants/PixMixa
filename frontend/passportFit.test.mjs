import { test } from "node:test";
import assert from "node:assert/strict";
import { countries, dimensions } from "./passportSpec.mjs";
import { fitPortrait, projectedHead, headRange } from "./passportFit.mjs";

const face = {
  angle: 0,
  W: 1800,
  H: 2000,
  center: 1200,
  left: 1040,
  right: 1360,
  top: 450,
  hair: 445,
  eyeY: 685,
  chin: 880,
};
function project(face, spec) {
  const { pose, limited } = fitPortrait(face, spec);
  const [w, h] = dimensions(spec);
  assert.ok(pose.zoom >= 1 && pose.zoom <= 6);
  assert.ok(Math.abs(pose.x) <= 1 && Math.abs(pose.y) <= 1);
  return {
    ...projectedHead(face, { width: face.W, height: face.H }, pose, w / h),
    limited,
    pose,
  };
}
test("Fits an off-center portrait to each document using only original pixels", () => {
  for (const { formats } of Object.values(countries))
    for (const spec of formats) {
      const result = project(face, spec);
      assert.equal(result.limited, false, spec.title);
      assert.equal(result.clipped, false);
      assert.ok(Math.abs(result.center - 0.5) < 0.001);
      const range = headRange(spec);
      if (range)
        assert.ok(result.fraction >= range[0] && result.fraction <= range[1]);
      if (spec.eyesFromBottom)
        assert.ok(Math.abs(result.eyes - (1 - 31.5 / 50.8)) < 0.001);
    }
});
test("Tight, clipped and distant sources stay within crop limits", () => {
  const spec = countries.US.formats[0];
  for (const change of [
    {
      W: 480,
      H: 480,
      center: 240,
      left: 70,
      right: 410,
      top: 4,
      hair: 0,
      chin: 461,
      eyeY: 229,
    },
    { center: 90, left: -70, right: 250 },
    { W: 8000, H: 8000 },
  ]) {
    assert.equal(project({ ...face, ...change }, spec).limited, true);
  }
});
test("Projecting the crop accounts for manual zoom and rotation", () => {
  const spec = countries.US.formats[0],
    { pose } = project(face, spec);
  const image = { width: face.W, height: face.H };
  assert.equal(projectedHead(face, image, { ...pose, angle: 90 }, 1), null);
  assert.ok(projectedHead(face, image, { ...pose, zoom: 6 }, 1).clipped);
});
