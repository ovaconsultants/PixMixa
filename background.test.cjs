const { chromium } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright-core",
);
const assert = require("node:assert/strict");
const fs = require("node:fs");
async function run() {
  const b = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
  });
  try {
    const p = await b.newPage({ viewport: { width: 1360, height: 940 } });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    let requests = 0;
    p.on("request", (r) => {
      if (r.url().endsWith("/api/photo/foreground")) requests++;
    });
    p.setDefaultTimeout(45000);
    await p.goto(
      (process.env.STUDIO_URL || "http://localhost:5173") + "/photo-editor",
    );
    const canvas = p.locator(".stage canvas");
    const button = (name) => p.getByRole("button", { name, exact: true });
    async function ready() {
      await p.locator("progress").first().waitFor({ state: "hidden" });
      assert.deepEqual(await p.getByRole("alert").allTextContents(), []);
    }
    async function click(name) {
      await button(name).click();
      await ready();
    }
    async function range(name, v) {
      await p.getByRole("slider", { name, exact: true }).fill(String(v));
      await ready();
    }
    async function snap() {
      await ready();
      return canvas.evaluate((c) => c.toDataURL());
    }
    await p.locator("input[type=file]").first().setInputFiles(process.argv[2]);
    await click("Background");
    const orig = await snap();
    await click("Change Background");
    const fc = p.waitForEvent("filechooser");
    await click("Upload Background Image");
    await (await fc).setFiles("frontend/public/backdrops/beaches.jpg");
    const composite = await snap();
    assert.notEqual(composite, orig);
    const [d] = await Promise.all([
      p.waitForEvent("download"),
      click("Export PNG"),
    ]);
    const png = fs.readFileSync(await d.path()).toString("base64");
    await click("Remove background");
    const matte = await snap();
    const stats = await p.evaluate(
      async ({ orig, png, matte }) => {
        async function decode(url) {
          const im = await createImageBitmap(await (await fetch(url)).blob());
          const g = document.createElement("canvas").getContext("2d");
          g.canvas.width = im.width;
          g.canvas.height = im.height;
          g.drawImage(im, 0, 0);
          return g.getImageData(0, 0, im.width, im.height).data;
        }
        const a = await decode(orig),
          b = await decode("data:image/png;base64," + png),
          m = await decode(matte);
        let inside = 0,
          altered = 0,
          replaced = 0;
        for (let i = 0; i < a.length; i += 4) {
          if (m[i + 3] === 255) {
            inside++;
            if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2])
              altered++;
          }
          if (!m[i + 3] && b[i + 3] === 255 && a[i] !== b[i]) replaced++;
        }
        return { inside, altered, replaced };
      },
      { orig, png, matte },
    );
    console.log(stats);
    assert.ok(
      stats.inside > 1000 && stats.altered === 0 && stats.replaced > 1000,
    );
    await click("Replace Background");
    await click("Background Gallery");
    await p.waitForFunction(() =>
      [...document.querySelectorAll(".bgGallery img")].every(
        (i) => i.naturalWidth > 0,
      ),
    );
    if (process.argv[3])
      await p.locator(".bgGallery").screenshot({ path: process.argv[3] });
    await click("Mountains");
    assert.equal(requests, 1);
    await range("Background rotation", 34);
    await range("Background horizontal", 18);
    await range("Background zoom", 125);
    await range("Background blur", 3);
    await p.getByText("Crop background", { exact: true }).click();
    await range("Crop width", 65);
    await p.getByText("Adjust Subject", { exact: true }).click();
    await range("Subject size", 75);
    await click("Flip subject");
    await range("Subject horizontal", 10);
    await p.getByText("Blend edges and light", { exact: true }).click();
    await click("Match lighting");
    await range("Contact shadow", 70);
    const changed = await snap();
    assert.notEqual(changed, composite);
    await p.getByText("Saved", { exact: true }).waitFor();
    await p.reload();
    await click("Background");
    assert.equal(await snap(), changed);
    await p.getByText("Choose subjects", { exact: true }).click();
    await click("Start over");
    for (const x of [0.16, 0.35]) {
      const r = await canvas.boundingBox();
      await canvas.click({ position: { x: r.width * x, y: r.height * 0.57 } });
      await ready();
    }
    await click("Erase");
    await canvas.click({ position: { x: 88, y: 210 } });
    await ready();
    await click("Restore");
    await canvas.click({ position: { x: 88, y: 210 } });
    await ready();
    await click("Done");
    for (const width of [360, 768, 1360]) {
      await p.setViewportSize({ width, height: 800 });
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        "overflow " + width,
      );
    }
    assert.deepEqual(errors, []);
    console.log("Background studio passed");
  } finally {
    await b.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
