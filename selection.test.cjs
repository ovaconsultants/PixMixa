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
      // A rejected plan is the scenario under test. It must open selection.
      if (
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
    await click("Select to remove");
    const r = await canvas.boundingBox();
    async function box(x, y) {
      await p.mouse.move(r.x + r.width * x, r.y + r.height * y);
      await p.mouse.down();
      await p.mouse.move(
        r.x + r.width * (x + 0.1),
        r.y + r.height * (y + 0.09),
        { steps: 4 },
      );
      await p.mouse.up();
    }
    await box(0.2, 0.24);
    await box(0.65, 0.26);
    await p.getByText("2 selected", { exact: true }).waitFor();
    assert.ok((await snap()) !== orig);
    await click("Undo selection");
    await click("Clear");
    await click("Cancel");
    assert.ok((await snap()) === orig);
    for (const prompt of [
      "right side object beside the person",
      "back side banner image picture wrtten sansone",
    ]) {
      await send(prompt);
      await button("Preview removal").waitFor({ timeout: 95000 });
      await click("Cancel");
    }
    await send("remove back right side banner and car image");
    await button("Preview removal").waitFor({ timeout: 95000 });
    await canvas.click({ position: { x: r.width * 0.13, y: r.height * 0.53 } });
    await p.getByText("1 selected", { exact: true }).waitFor();
    await box(0.68, 0.24);
    await p.getByText("2 selected", { exact: true }).waitFor();
    await click("Preview removal");
    await review();
    assert.ok(actions.includes("select") && actions.includes("remove"));
    const changed = await snap();
    assert.ok(changed !== orig);
    await click("Compare before");
    assert.ok((await snap()) === orig);
    await click("Show preview");
    await click("Apply changes");
    assert.ok((await snap()) === changed);
    await click("Undo edit");
    assert.ok((await snap()) === orig);
    assert.deepEqual(errors, []);
    console.log("Manual and prompt selection passed");
  } finally {
    await b.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
