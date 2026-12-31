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
    assert.equal(
      await p.locator(".railTools").getByText("Assistant").count(),
      0,
    );
    assert.equal(await p.locator(".draftMic,.voiceControls").count(), 0);
    const text = p.getByLabel("Text on photo");
    await p.screenshot({ path: ".tools/chat-final.png" });
    await click("Add text");
    await text.fill("Happy New Year");
    await p.waitForFunction(
      (src) => document.querySelector(".stage canvas").toDataURL() !== src,
      orig,
    );
    await click("Bottom");
    const box = await canvas.boundingBox();
    await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
    await click("Top");
    await click("Minimize assistant");
    await click("Assistant");
    assert.equal(await text.inputValue(), "Happy New Year");
    await click("Cancel");
    assert.ok((await snap()) === orig);
    await send("write New Year text");
    await text.waitFor({ timeout: 99000 });
    assert.equal(await text.inputValue(), "New Year");
    await click("Apply changes");
    assert.ok((await snap()) !== orig);
    await click("Undo edit");
    assert.ok((await snap()) === orig);
    await send("how can I write text on this image");
    await text.waitFor({ timeout: 99000 });
    assert.equal(await text.inputValue(), "");
    await click("Cancel");
    await p.setViewportSize({ width: 375, height: 812 });
    await click("Minimize assistant");
    await click("Assistant");
    await p.waitForTimeout(450);
    await p.screenshot({ path: ".tools/chat-mobile.png" });
    await click("Add text");
    await text.fill("New Year");
    await p.waitForTimeout(250);
    await p.screenshot({ path: ".tools/text-mobile.png" });
    const applyRect = await button("Apply changes").boundingBox();
    assert.ok(applyRect.y + applyRect.height <= 744);
    await click("Apply changes");
    assert.ok((await snap()) !== orig);
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    assert.deepEqual(errors, []);
    console.log("Floating chat and text layer tests passed");
  } finally {
    await b.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
