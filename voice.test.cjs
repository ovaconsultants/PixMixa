const { chromium } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright-core",
);
const assert = require("node:assert/strict");
const path = require("node:path");

async function test(clip, scenario, mobile = false, denied = false, photo) {
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
    args: [
      "--use-fake-device-for-media-stream",
      "--use-file-for-fake-audio-capture=" + path.resolve(clip),
    ],
  });
  const page = await browser.newPage({
    permissions: denied ? [] : ["microphone"],
    viewport: mobile
      ? { width: 375, height: 812 }
      : { width: 1360, height: 960 },
    isMobile: mobile,
    hasTouch: mobile,
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.url().includes("transcribe")) console.log("Whisper", r.status());
  });
  page.setDefaultTimeout(20000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const click = (name) => button(name).click();

  const draft = page.getByLabel("Editing instructions");
  const pixels = async () => {
    await page.locator("progress").first().waitFor({ state: "hidden" });
    return page.locator(".stage canvas").evaluate((c) => c.toDataURL());
  };
  try {
    await page.goto(
      (process.env.STUDIO_URL || "http://localhost:5173") + "/photo-editor",
    );
    const data = await page.evaluate(() => {
      let c = document.createElement("canvas");
      c.width = 600;
      c.height = 400;
      let g = c.getContext("2d");
      g.fillStyle = "#888";
      g.fillRect(0, 0, 600, 400);
      return c.toDataURL().split(",")[1];
    });
    await page
      .locator("input[type=file]")
      .first()
      .setInputFiles(
        photo || {
          name: "gray.png",
          mimeType: "image/png",
          buffer: Buffer.from(data, "base64"),
        },
      );
    await click("Assistant");
    const original = await pixels();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await scenario({
      page,
      click,
      button,
      draft,
      pixels,
      original,
    });
    assert.deepEqual(errors, []);
  } catch (e) {
    console.log(
      await page
        .locator(".assistantBox")
        .innerText()
        .catch(() => ""),
    );
    throw e;
  } finally {
    await browser.close();
  }
}
async function run() {
  const clip = process.argv[2];
  await test(clip, async ({ page, click, draft, pixels, original, button }) => {
    let plans = 0;
    page.on("request", (r) => {
      if (r.url().includes("/assistant/plan")) plans++;
    });
    await draft.fill("Please");
    // One busy response must retry the same clip against the real server.
    await page.route(
      "**/api/voice/transcribe**",
      (route) => route.fulfill({ status: 429 }),
      { times: 1 },
    );
    let submitted;
    page.on("request", (r) => {
      if (r.url().includes("/assistant/plan"))
        submitted = r.postDataJSON().prompt;
    });
    await click("Dictate instruction");
    await button("Stop").waitFor();
    await page.waitForTimeout(2950);
    const upload = page.waitForResponse(
      (r) => r.url().includes("/voice/transcribe") && r.status() !== 429,
    );
    await click("Stop");
    const response = await upload;
    const request = response.request();
    assert.equal(response.status(), 200);
    const transcript = (await response.json()).text;
    assert.match(transcript, /brighter/i);
    console.log(request.headers()["content-type"], transcript);
    assert.match(request.headers()["content-type"], /^audio\//);
    await page.waitForFunction(() =>
      /brighter/i.test(document.querySelector(".assistantBox textarea").value),
    );
    assert.match(await draft.inputValue(), /^Please .*brighter/i);
    await page.waitForFunction(
      () =>
        document.activeElement ===
        document.querySelector(".assistantBox textarea"),
    );
    assert.equal(plans, 0);
    assert.equal(await pixels(), original);
    await draft.fill("Make this photo brighter.");
    await click("Send");
    await button("Apply changes").waitFor({ timeout: 100000 });
    assert.equal(plans, 1);
    assert.equal(submitted, "Make this photo brighter.");
    await click("Apply changes");
    assert.notEqual(await pixels(), original);
    console.log("Whisper, review, Send, LLM and brightness passed");
  });
  await test(
    clip,
    async ({ page, click, button, draft }) => {
      await draft.fill("Draft");
      await click("Dictate instruction");
      await button("Stop").waitFor();
      const started = Date.now();
      await button("Stop").waitFor({ state: "hidden" });
      const elapsed = Date.now() - started;
      console.log("Auto-stop", elapsed);
      assert.ok(elapsed >= 10500 && elapsed < 16000);
      await page.waitForFunction(() =>
        /brighter/i.test(
          document.querySelector(".assistantBox textarea").value,
        ),
      );
      const first = await draft.inputValue();
      assert.match(first, /^Draft .*brighter/i);
      await click("Dictate instruction");
      await button("Stop").waitFor();
      await click("Cancel");
      assert.equal(await draft.inputValue(), first);
      await click("Dictate instruction");
      await button("Stop").waitFor();
      await page.waitForTimeout(3000);
      await click("Stop");
      await page.waitForFunction(() =>
        /brighter.*brighter/i.test(
          document.querySelector(".assistantBox textarea").value,
        ),
      );
      assert.equal(await button("Apply changes").count(), 0);
    },
    true,
  );
  await test(clip, async ({ page, click, draft, button }) => {
    await draft.fill("Preserve me");
    await page.route("**/api/voice/transcribe**", (route) => route.abort());
    await click("Dictate instruction");
    await button("Stop").waitFor();
    await page.waitForTimeout(600);
    await click("Stop");
    await page.getByText(/Cannot reach the transcription server/).waitFor();
    assert.equal(await draft.inputValue(), "Preserve me");
    console.log("Network failure preserved draft");
  });
  if (process.argv[3])
    await test(process.argv[3], async ({ page, click, draft, button }) => {
      await draft.fill("Silent");
      await click("Dictate instruction");
      await button("Stop").waitFor();
      await page.getByText(/No clear speech/).waitFor();
      assert.equal(await draft.inputValue(), "Silent");
      console.log("Silence handled");
    });
  await test(
    clip,
    async ({ page, click, draft }) => {
      await click("Dictate instruction");
      await page.getByRole("alert").waitFor();
      await draft.fill("Still editable");
    },
    false,
    true,
  );
}
run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
