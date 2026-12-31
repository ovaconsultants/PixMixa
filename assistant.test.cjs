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
    p.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    p.on("response", (r) => {
      if (r.url().includes("/assistant/plan"))
        r.text()
          .then(console.log)
          .catch(() => {});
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
    await send("keep the left person and change background to New Year");
    await review();
    assert.deepEqual(actions, ["locate"]);
    const keepLeft = await snap();
    const retained = await canvas.evaluate(async (c, url) => {
      const original = await createImageBitmap(await (await fetch(url)).blob());
      const other = document.createElement("canvas");
      other.width = c.width;
      other.height = c.height;
      const g = other.getContext("2d");
      g.drawImage(original, 0, 0);
      const src = g.getImageData(0, 0, c.width, c.height).data;
      const dst = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let left = 0,
        right = 0;
      for (let i = 0; i < src.length; i += 4) {
        if (
          src[i] === dst[i] &&
          src[i + 1] === dst[i + 1] &&
          src[i + 2] === dst[i + 2]
        ) {
          if ((i / 4) % c.width < c.width / 3) left++;
          else right++;
        }
      }
      return { left, right };
    }, orig);
    console.log("Unchanged pixels", retained);
    assert.ok(retained.left > 1000 && retained.right < 100);
    await click("Apply changes");
    assert.equal(await snap(), keepLeft);
    await click("Undo edit");
    assert.equal(await snap(), orig);
    actions.length = 0;
    const fireworks = p.waitForResponse((r) =>
      r.url().endsWith("/backdrops/new-year.jpg"),
    );
    await send("remove background and add new year background");
    await review();
    assert.equal((await fireworks).status(), 200);
    assert.deepEqual(actions, ["foreground"]);
    const newYear = await snap();
    assert.notEqual(newYear, orig);
    await click("Apply changes");
    assert.equal(await snap(), newYear);
    await click("Undo edit");
    assert.equal(await snap(), orig);
    actions.length = 0;
    await send(
      "Remove the person on the right and change the background to a garden.",
    );
    await review();
    assert.deepEqual(actions, ["locate", "remove", "foreground"]);
    const draft = await snap();
    assert.notEqual(draft, orig);
    await click("Compare before");
    assert.equal(await snap(), orig);
    await click("Show preview");
    assert.equal(await snap(), draft);
    if (process.argv[3]) await p.screenshot({ path: process.argv[3] });
    await click("Apply changes");
    assert.equal(await snap(), draft);
    await click("Undo edit");
    assert.equal(await snap(), orig);
    await click("Redo edit");
    assert.equal(await snap(), draft);
    await click("Undo edit");
    await snap();
    await send(
      'Increase brightness by 15 and add text "Travel and adventure" at the top',
    );
    await review();
    assert.notEqual(await snap(), orig);
    await click("Discard");
    assert.equal(await snap(), orig);
    await send("Use my uploaded image as the background");
    await p.getByText(/Attach a background image/).waitFor();
    await p
      .locator(".assistantBox input[type=file]")
      .setInputFiles("frontend/public/backdrops/beaches.jpg");
    await review();
    await click("Discard");
    assert.equal(await snap(), orig);
    await send("Remove everyone except me");
    await p.getByText(/Tap the person to keep/).waitFor();
    await click("Cancel");
    await send("Remove the bus");
    await click("Cancel");
    await p.getByText(/Cancelled. The photo is unchanged/).waitFor();
    assert.equal(await snap(), orig);
    await send("Make it brighter");
    await review();
    await click("Apply changes");
    const final = await snap();
    await p.getByText("Saved", { exact: true }).waitFor();
    await p.reload();
    await click("Assistant");
    assert.equal(await snap(), final);
    await p
      .locator(".assistantLog .fromUser")
      .filter({ hasText: "Make it brighter" })
      .waitFor();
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
    console.log("Assistant passed");
  } finally {
    await b.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
