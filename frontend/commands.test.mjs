import { test } from "node:test";
import assert from "node:assert/strict";
import { interpret } from "./commands.mjs";
const ops = (s) => interpret(s).operations;
test("group removal precedes the garden background", () => {
  const [a, b] = ops(
    "Remove the person on the right and change the background to a garden.",
  );
  assert.equal(a.target, "1");
  assert.equal(a.position, "right");
  assert.equal(b.scene, "gardens");
  assert.equal(b.kind, "Image");
});
test("resolves common object names and orders independent commands", () => {
  const plan = ops(
    "Make the background blurry, increase brightness, and remove the chair.",
  );
  assert.deepEqual(
    plan.map((o) => o.type),
    ["remove", "background", "adjust"],
  );
  assert.equal(plan[0].target, "62");
  assert.equal(plan[1].kind, "Blur");
  assert.equal(plan[2].value, 15);
  assert.equal(ops("Remove the table.")[0].target, "67");
  assert.equal(ops("Remove the car from the background.")[0].target, "3");
  assert.equal(ops("Remove text from an image")[0].target, "text");
});
test("identity and depth require clarification", () => {
  assert.equal(ops("Remove everyone except me")[0].position, "keep");
  assert.ok(ops("Remove the person standing behind me")[0].ask);
  assert.ok(ops("Remove my unwanted object")[0].ask);
  assert.ok(ops("Remove blemishes")[0].ask);
});
test("scenes and colors use fixed values", () => {
  assert.equal(
    ops("Replace the background with a modern office.")[0].scene,
    "offices",
  );
  assert.equal(ops("Put me in front of a mountain")[0].scene, "mountains");
  assert.equal(
    ops("Use my uploaded image as the background")[0].scene,
    undefined,
  );
  assert.equal(
    ops("Remove the background and replace it with a beach")[0].scene,
    "beaches",
  );
  assert.equal(ops("Change background to red")[0].kind, "Solid");
  assert.equal(ops("Replace sky with my uploaded photo")[0].sky, true);
  assert.equal(ops("Remove background")[0].kind, "Transparent");
});
test("quoted captions stay literal", () => {
  const [crop, resize, filter, text] = ops(
    'Add text "Summer, and then remove people" at the top, crop to 4:5, resize to 800 x 1000 and make it black and white',
  );
  assert.equal(text.text, "Summer, and then remove people");
  assert.equal(text.y, 12);
  assert.equal(filter.filter, "Black and white");
  assert.equal(crop.ratio, 0.8);
  assert.equal(resize.height, 1000);
});
test("unsupported or unsafe ranges cannot partially execute", () => {
  for (const s of [
    "",
    "resize to 8000 x 8000",
    "crop to 0:3",
    "increase brightness by 300",
    "make it brighter and run arbitrary code",
    "remove background and blur background",
    "do not remove the person",
    "eval('document.cookie')",
    "a".repeat(601),
  ]) {
    assert.throws(() => ops(s), undefined, s);
  }
});
test("removal followed by a replacement produces one background operation", () => {
  for (const prompt of [
    "remove background and add new year background",
    "Remove the background, then add a New Year's Eve backdrop",
    "replace background with fireworks",
  ]) {
    const plan = ops(prompt);
    assert.equal(plan.length, 1);
    assert.equal(plan[0].type, "background");
    assert.equal(plan[0].scene, "new-year");
    assert.equal(plan[0].kind, "Image");
  }
  assert.equal(
    ops("remove background and add a garden background")[0].scene,
    "gardens",
  );
  assert.equal(
    ops("remove background and add a blue background")[0].kind,
    "Solid",
  );
  assert.equal(
    ops("remove background and use my uploaded image as background")[0].kind,
    "Image",
  );
  assert.throws(() => ops("add garden background and add beach background"));
});
test("person to keep supplies the background mask", () => {
  const plan = ops("keep the left person and change background to New Year");
  assert.equal(plan.length, 1);
  assert.equal(plan[0].person, "left");
  assert.equal(plan[0].scene, "new-year");
  assert.equal(
    ops(
      "Replace background with a beach and keep only the person on the right",
    )[0].person,
    "right",
  );
  assert.equal(ops("Keep the middle person")[0].person, "middle");
  assert.equal(ops("Keep me and add a garden background")[0].askPerson, true);
  assert.equal(ops("Remove the left person")[0].type, "remove");
});
