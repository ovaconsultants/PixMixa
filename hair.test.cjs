const { chromium } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright-core",
);
const assert = require("node:assert/strict");
async function run() {
  const b = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
  });
  try {
    const p = await b.newPage({ viewport: { width: 1370, height: 930 } });
    const errors = [],
      actions = [];
    p.on("pageerror", (e) => {
      errors.push(e.message);
      console.log(e.message);
    });
    p.on("response", (r) => {
      // Several faces must trigger a tap request.
      if (
        !(r.url().endsWith("/api/photo/hair") && r.status() === 409) &&
        r.status() >= 400 &&
        !(r.url().includes("/assistant/plan") && r.status() === 422)
      )
        errors.push(r.url());
      if (r.url().includes("/api/photo/")) {
        actions.push(r.url().split("/").at(-1));
        console.log(r.status(), actions.at(-1));
      }
    });
    p.setDefaultTimeout(60000);
    await p.goto(
      (process.env.STUDIO_URL || "http://localhost:5173") + "/photo-editor",
    );
    const canvas = p.locator(".stage canvas");
    const button = (name) => p.getByRole("button", { name, exact: true });
    const click = (name) => button(name).click();
    async function snap() {
      await canvas.waitFor();
      await p
        .getByRole("progressbar", { name: "Rendering" })
        .waitFor({ state: "hidden" });
      await p.waitForFunction(
        () => document.querySelector(".stage canvas")?.width === 810,
      );
      return canvas.evaluate((c) => c.toDataURL());
    }
    async function send(t) {
      await p.getByLabel("Editing instructions").fill(t);
      await click("Send");
    }
    async function review() {
      await button("Apply changes").waitFor({ timeout: 90000 });
      assert.ok(
        await button("Apply changes").count(),
        await p.getByRole("log").innerText(),
      );
    }
    await p.locator("input[type=file]").first().setInputFiles(process.argv[2]);
    await click("Assistant");
    const orig = await snap();
    await send("grow Man's hair a bit");
    await p
      .getByText(/Tap the hair you want to lengthen/)
      .waitFor({ timeout: 100000 });
    const box = await canvas.boundingBox();
    await canvas.click({
      position: { x: (box.width * 128) / 810, y: (box.height * 409) / 1080 },
    });
    await review();
    const changed = await snap();
    assert.ok(changed !== orig);
    const counts = await canvas.evaluate(async (c, url) => {
      const im = await createImageBitmap(await (await fetch(url)).blob());
      const temp = document.createElement("canvas");
      temp.width = c.width;
      temp.height = c.height;
      const g = temp.getContext("2d");
      g.drawImage(im, 0, 0);
      const src = g.getImageData(0, 0, c.width, c.height).data;
      const dst = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let inside = 0,
        outside = 0;
      for (let i = 0; i < src.length; i += 4) {
        if (
          src[i] === dst[i] &&
          src[i + 1] === dst[i + 1] &&
          src[i + 2] === dst[i + 2]
        )
          continue;
        const x = (i / 4) % c.width,
          y = Math.floor(i / 4 / c.width);
        if (x >= 90 && x < 170 && y >= 380 && y < 446) inside++;
        else outside++;
      }
      return { inside, outside };
    }, orig);
    console.log(counts);
    assert.ok(counts.inside > 40 && counts.outside === 0);
    await click("Compare before");
    assert.ok((await snap()) === orig);
    await click("Show preview");
    await click("Apply changes");
    assert.ok((await snap()) === changed);
    await click("Undo edit");
    assert.ok((await snap()) === orig);
    assert.deepEqual(errors, []);
    console.log("Hair preview, apply and undo passed");
  } finally {
    await b.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
