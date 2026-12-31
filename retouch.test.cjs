const { chromium } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright-core",
);
const assert = require("node:assert/strict");
async function run() {
  const b = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
  });
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 870 } });
    p.setDefaultTimeout(30000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await p.goto(
      (process.env.STUDIO_URL || "http://localhost:5173") + "/photo-editor",
    );
    const c = p.locator(".stage canvas"),
      input = p.locator("input[type=file]").first();
    async function ready() {
      await c.waitFor();
      await p.locator("progress").first().waitFor({ state: "hidden" });
      assert.deepEqual(await p.getByRole("alert").allTextContents(), []);
    }
    async function click(name) {
      await p.getByRole("button", { name, exact: true }).click();
      await ready();
    }
    async function snap() {
      await ready();
      return c.evaluate((c) => c.toDataURL());
    }
    await input.setInputFiles(process.argv[2]);
    await click("AI tools");
    await click("Magic eraser");
    await c.dragTo(c, {
      sourcePosition: { x: 80, y: 70 },
      targetPosition: { x: 150, y: 150 },
    });
    await click("Copy");
    await click("Invert");
    await click("Clear");
    await input.setInputFiles(process.argv[3]);
    await click("Paste as layer");
    await p.getByLabel("Rotation", { exact: true }).fill("50");
    await click("Reset");
    const orig = await snap();
    await click("Background");
    await click("Edit sky");
    await p.getByRole("slider", { name: "Backdrop brightness" }).fill("-55");
    assert.notEqual(await snap(), orig);
    await click("Reset");
    await click("Adjust");
    for (const name of [
      "Monochrome",
      "Lightness",
      "Vignette",
      "Sepia",
      "Blur",
      "Blue balance",
      "Red balance",
      "Green balance",
    ]) {
      const slider = p.getByRole("slider", { name, exact: true });
      await slider.fill("40");
      assert.notEqual(await snap(), orig, name);
      await slider.fill("0");
      await ready();
    }
    await click("AI enhance");
    assert.notEqual(await snap(), orig);
    await click("AI upscale 2×");
    await p.getByRole("spinbutton", { name: "Width" }).waitFor();
    assert.equal(
      await p.getByRole("spinbutton", { name: "Width" }).inputValue(),
      "1280",
    );
    await click("Before");
    assert.equal(await snap(), orig);
    await click("Show edits");
    for (const format of ["WebP", "JPG"]) {
      await p.getByLabel("File format").selectOption(format);
      const [d] = await Promise.all([
        p.waitForEvent("download"),
        click("Export " + format),
      ]);
      assert.equal(await d.failure(), null);
    }
    assert.deepEqual(errors, []);
    console.log(
      "Brush, paste, sky, adjustments, AI enhancement, upscale and exports passed",
    );
  } finally {
    await b.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
