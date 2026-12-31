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
    const errors = [];
    p.on("pageerror", (e) => {
      errors.push(e.message);
      console.log(e.message);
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
    await p.locator("input[type=file]").first().setInputFiles(process.argv[2]);
    await click("Assistant");
    const orig = await snap();
    await p.getByText("People", { exact: true }).waitFor();
    await p
      .locator(".assistantBox")
      .screenshot({ path: ".tools/coach-start.png" });
    await click("How can I emphasize the people?");
    await click("Preview adjustments");
    await click("Compare before");
    assert.ok((await snap()) === orig);
    await click("Show preview");
    assert.ok((await snap()) !== orig);
    await click("Discard");
    await click("Clear conversation");
    await p.setViewportSize({ width: 375, height: 812 });
    await p.screenshot({ path: ".tools/coach-mobile.png" });
    await click("Improve My Photo");
    await click("Apply changes");
    const edited = await snap();
    assert.ok(edited !== orig);
    await click("Undo edit");
    assert.ok((await snap()) === orig);
    await click("Redo edit");
    assert.ok((await snap()) === edited);
    await p.setViewportSize({ width: 1370, height: 930 });
    await click("Clear conversation");
    await send("Can you make this photo look more professional?");
    await button("Keep it natural").waitFor();
    await send("Keep it natural.");
    await click("Discard");
    await send("Make my picture brighter.");
    await button("Just a little").waitFor();
    const bright = await snap();
    await send("Just a little.");
    await p
      .locator(".assistantLog")
      .getByText("Brightness +5")
      .last()
      .waitFor();
    await button("Apply changes").waitFor();

    const subtle = await snap();
    assert.ok(subtle !== bright && subtle !== edited);
    await send("Yes, and improve contrast too.");
    await click("Compare before");
    assert.ok((await snap()) === subtle);
    await click("Show preview");
    assert.ok((await snap()) !== subtle);
    await click("Discard");
    await p.route("**/api/ai/analyze", (route) => route.abort());
    await click("Undo edit");
    await click("Clear conversation");
    await p.getByText(/Subject detection unavailable/).waitFor();
    await click("Improve My Photo");
    await click("Discard");
    await p.route("**/api/assistant/plan", (route) => route.abort());
    await send("Increase brightness by 12");
    await p.getByText(/built-in command parser/).waitFor();
    await button("Apply changes").waitFor();
    assert.ok((await snap()) !== edited);
    await click("Discard");
    assert.ok((await snap()) === edited);
    await send("Invent an entirely new hairstyle");
    await p.getByText(/language model is unavailable/).waitFor();
    await click("Preview adjustments");
    await click("Discard");
    if (process.argv[3]) {
      await p.unroute("**/api/assistant/plan");
      await p.unroute("**/api/ai/analyze");
      await p
        .locator("input[type=file]")
        .first()
        .setInputFiles(process.argv[3]);
      await p.getByText("Open sky", { exact: true }).waitFor();
      const pixels = () => canvas.evaluate((c) => c.toDataURL());
      const sky = await pixels();
      await click("Next suggestion");
      await p.getByText("Deepen the sky").waitFor();
      await click("Preview this edit");
      await button("Apply changes").waitFor();
      await click("What changed?");
      await p.getByText(/Average brightness went/).waitFor();
      assert.ok(sky !== (await pixels()));
      await click("Discard");
      await send("Rotate the image to the left");
      await button("Apply changes").waitFor();
      await p.waitForFunction(() => {
        const c = document.querySelector(".stage canvas");
        return c.height > c.width;
      });
      await click("Discard");
    }
    assert.deepEqual(errors, []);
    console.log("Photo coach checks passed");
  } finally {
    await b.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
