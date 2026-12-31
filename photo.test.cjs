const { chromium } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright-core",
);
const assert = require("node:assert/strict");
async function run() {
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
  });
  try {
    const p = await browser.newPage({ viewport: { width: 1380, height: 950 } });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    p.setDefaultTimeout(45000);
    await p.goto(
      (process.env.STUDIO_URL || "http://localhost:5173") + "/photo-editor",
    );
    await p.locator("input[type=file]").first().setInputFiles(process.argv[2]);
    const c = p.locator(".stage canvas");
    const click = (name) =>
      p.getByRole("button", { name, exact: true }).click();
    async function ready() {
      await p.locator("progress").first().waitFor({ state: "hidden" });
      assert.deepEqual(await p.getByRole("alert").allTextContents(), []);
    }
    async function snap() {
      await ready();
      return c.evaluate((c) => c.toDataURL());
    }
    await click("AI tools");
    const original = await snap();
    for (const x of [0.16, 0.35]) {
      const r = await c.boundingBox();
      const res = p.waitForResponse((r) =>
        r.url().endsWith("/api/photo/person"),
      );
      await c.click({ position: { x: r.width * x, y: r.height * 0.57 } });
      assert.equal((await res).status(), 200);
      await ready();
    }
    await click("Remove");
    await ready();
    await c.waitFor();
    await p.waitForFunction(
      () => document.querySelector("canvas")?.width === 810,
    );
    const after = await snap();
    assert.notEqual(after, original);
    const [download] = await Promise.all([
      p.waitForEvent("download"),
      click("Export PNG"),
    ]);
    if (process.argv[3]) await download.saveAs(process.argv[3]);
    const stats = await p.evaluate(
      async ({ original, after }) => {
        const ctx = document.createElement("canvas").getContext("2d");
        async function pixels(url) {
          const img = await createImageBitmap(await (await fetch(url)).blob());
          ctx.canvas.width = img.width;
          ctx.canvas.height = img.height;
          ctx.drawImage(img, 0, 0);
          return ctx.getImageData(0, 0, img.width, img.height).data;
        }
        const a = await pixels(original),
          b = await pixels(after);
        return [0.16, 0.35, 0.75].map((x) => {
          let sum = 0;
          for (let y = 480; y < 790; y++)
            for (let i = -25; i < 25; i++) {
              const j = 4 * (810 * y + Math.round(x * 810) + i);
              sum += Math.abs(a[j] - b[j]);
            }
          return sum / 15500;
        });
      },
      { original, after },
    );
    console.log("Mean red channel change", stats);
    assert.ok(stats[0] > 10 && stats[1] > 10 && stats[2] === 0);
    await click("Undo");
    await click("Redo");
    await p.waitForFunction(
      () => document.querySelector("canvas")?.width === 810,
    );
    assert.equal(await snap(), after);
    await click("Background");
    await click("Remove background");
    await ready();
    await p
      .getByRole("combobox", { name: "Backdrop", exact: true })
      .selectOption("Gradient");
    assert.notEqual(await snap(), after);
    assert.deepEqual(errors, []);
    console.log("AI smoke passed");
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
