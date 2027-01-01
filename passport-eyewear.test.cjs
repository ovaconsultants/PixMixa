const { chromium } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright-core",
);
const assert = require("node:assert/strict");
const fs = require("node:fs");
(async () => {
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
  });
  try {
    const page = await browser.newPage({
      hasTouch: true,
      viewport: { width: 390, height: 844 },
    });
    page.setDefaultTimeout(100000);
    const base = process.env.STUDIO_URL || "http://127.0.0.1:5173";
    const requests = [];
    page.on("request", (r) => {
      if (r.method() === "POST") requests.push(r.url());
    });
    if (process.env.LOCAL_PHOTO_API)
      await page.route("**/api/photo/remove", async (route) => {
        const response = await route.fetch({
          url: "http://127.0.0.1:8000/api/photo/remove",
          timeout: 90000,
        });
        await route.fulfill({ response });
      });
    await page.goto(base + "/passport-photo-maker");
    const button = (name) => page.getByRole("button", { name, exact: true });
    const upload = (path) =>
      page.locator(".pp input[type=file]").setInputFiles(path);
    const pixels = () =>
      page.locator(".ppFrame canvas").evaluate((c) => c.toDataURL());
    await upload(process.argv[2]);
    await button("Keep Original").waitFor();
    const original = await pixels();
    await button("Keep Original").tap();
    assert.ok(original === (await pixels()));
    await button("Show glasses options").tap();
    assert.equal(requests.length, 0);
    await button("Remove Glasses with AI").tap();
    await button("Accept AI preview").waitFor();
    assert.equal(requests.length, 1);
    assert.ok(original === (await pixels()));
    const edit = await page
      .locator(".ppEyewear canvas")
      .last()
      .evaluate((c) => c.toDataURL());
    assert.ok(original !== edit);
    await button("Accept AI preview").tap();
    assert.ok(edit === (await pixels()));
    const file = page.waitForEvent("download");
    await button("Download Passport Photo").tap();
    const download = await file;
    assert.match(download.suggestedFilename(), /AI-reference/);
    assert.ok(fs.statSync(await download.path()).size > 0);
    await button("Restore original photo").tap();
    assert.ok(original === (await pixels()));
    await page.getByLabel("Select Country").selectOption("CA");
    await page.getByText(/Clear prescription glasses/).waitFor();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    if (process.argv[3]) {
      const next = page.waitForEvent("filechooser");
      await button("Upload Another Photo").tap();
      await (await next).setFiles(process.argv[3]);
      await page.getByText(/No glasses detected/).waitFor();
    }
    console.log(
      "Eyewear check, removal, downloads, restore and country change passed.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
