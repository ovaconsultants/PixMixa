const { chromium } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright-core",
);
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs");
// A valid uncompressed RGB PNG above the former 32 MiB limit.
function largePhoto() {
  const { crc32, deflateSync } = require("node:zlib");
  function chunk(type, bytes) {
    const result = Buffer.alloc(bytes.length + 12);
    result.writeUInt32BE(bytes.length);
    result.write(type, 4);
    bytes.copy(result, 8);
    result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
    return result;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(3000);
  header.writeUInt32BE(4000, 4);
  header[8] = 8;
  header[9] = 2;
  const rows = Buffer.alloc(4000 * 9001, 190);
  for (let i = 0; i < rows.length; i += 9001) rows[i] = 0;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 0 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
async function run() {
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
  });
  const dir =
    process.env.OUTPUT_DIR ||
    fs.mkdtempSync(path.join(require("node:os").tmpdir(), "passport-"));
  const base = process.env.STUDIO_URL || "http://127.0.0.1:5173";
  console.log(dir);
  try {
    const p = await browser.newPage({
      viewport: { width: 1350, height: 1010 },
      acceptDownloads: true,
      hasTouch: true,
    });
    const errors = [];
    p.setDefaultTimeout(12000);
    p.on("pageerror", (e) => {
      errors.push(e.message);
      console.log(e.message);
    });
    p.on("console", (m) => {
      if (m.type() === "error") console.log(m.text().slice(0, 150));
    });
    p.on("request", (r) => {
      if (r.method() !== "GET" || r.url().includes("/api/"))
        errors.push(r.url().slice(0, 90));
    });
    const btn = (name) => p.getByRole("button", { name, exact: true });
    const click = (name) => btn(name).click();
    const select = (label, value) => p.getByLabel(label).selectOption(value);
    const download = async (label, name) => {
      const [file] = await Promise.all([
        p.waitForEvent("download"),
        p.viewportSize().width < 500 ? btn(label).tap() : click(label),
      ]);
      await file.saveAs(path.join(dir, name));
      console.log(file.suggestedFilename());
    };
    const store = "Download for Walgreens (4 × 6 Photo Print)",
      pdf = "Download Printable PDF",
      one = "Download Passport Photo";
    await p.goto(base);
    await p.locator('.choices a[href="/passport-photo-maker"]').click();
    await btn("Upload photo").waitFor();
    assert.equal(await btn(store).isDisabled(), true);
    await p.locator(".pp input[type=file]").setInputFiles({
      name: "invalid.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("not a photo"),
    });
    await p.getByRole("alert").waitFor();
    const large = path.join(dir, "large-input.png");
    fs.writeFileSync(large, largePhoto());
    assert.ok(fs.statSync(large).size > 32 * 1024 * 1024);
    await p.locator(".pp input[type=file]").setInputFiles(large);
    await p.getByText(/Automatically reduced/).waitFor();
    const reduced = await p.locator(".ppDrop img").evaluate(async (img) => {
      await img.decode();
      return [
        img.naturalWidth,
        img.naturalHeight,
        (await (await fetch(img.src)).blob()).size,
      ];
    });
    assert.ok(
      Math.abs(reduced[0] / reduced[1] - 0.75) < 0.001 &&
        reduced[0] < 3000 &&
        reduced[2] < 32 * 1024 * 1024,
    );
    console.log("Reduced PNG (width, height, bytes)", reduced);
    await download(one, "reduced-export.jpg");
    await click("Remove photo");
    await p.screenshot({ path: path.join(dir, "empty.png"), fullPage: true });
    await p.locator(".pp input[type=file]").setInputFiles(process.argv[2]);
    await btn("Crop").waitFor();
    const snapshot = () =>
      p.locator(".ppFrame canvas").evaluate((c) => c.toDataURL());

    const waitFit = () =>
      p
        .locator(".ppFit")
        .filter({ hasNotText: "Finding eyes" })
        .waitFor({ timeout: 30000 });
    await waitFit();
    const adjusted = await snapshot();
    if (process.env.TEST_BACKGROUND) {
      assert.ok(Number(await p.getByLabel("Zoom").inputValue()) > 1);
      await p.getByLabel("Zoom").fill("4");
      await click("Auto Adjust Photo");
      await waitFit();
      assert.ok(adjusted === (await snapshot()));
    }
    if (process.env.TEST_BACKGROUND) {
      const use = "Use AI reference";
      await btn(use).waitFor({ timeout: 30000 });
      const compare = p.locator(".ppCompare canvas");
      assert.equal(await compare.count(), 2);
      const modified = await compare.last().evaluate((c) => c.toDataURL());
      assert.ok(adjusted !== modified);
      await click(use);
      assert.ok((await snapshot()) === modified);
      await select("Single photo format", "PNG");
      await download(one, "reference.png");
      assert.ok(
        await p.evaluate(
          async (data) => {
            const bitmap = await createImageBitmap(new Blob([data]));
            const copy = document.createElement("canvas");
            copy.width = bitmap.width;
            copy.height = bitmap.height;
            copy.getContext("2d").drawImage(bitmap, 0, 0);
            return (
              copy.toDataURL() ===
              document.querySelector(".ppFrame canvas").toDataURL()
            );
          },
          new Uint8Array(fs.readFileSync(path.join(dir, "reference.png"))),
        ),
      );
      await select("Single photo format", "JPEG");
      await download(one, "reference.jpg");
      await download(store, "reference-sheet.jpg");
      await download(pdf, "reference.pdf");

      await click("Restore original");
      assert.ok(adjusted === (await snapshot()));
      await click(use);
      await select("Select Country", "GB");
      await btn(use).waitFor();
      assert.equal(
        await compare
          .last()
          .evaluate((c) => c.getContext("2d").getImageData(0, 0, 1, 1).data[0]),
        222,
      );
      await select("Select Country", "US");
      await btn(use).waitFor();
      assert.ok(adjusted === (await snapshot()));
    }
    if (process.env.TEST_BACKGROUND) {
      await p
        .locator(".pp input[type=file]")
        .setInputFiles(path.join(dir, "reference.png"));
      await p.getByText(/Original retained/).waitFor();
      assert.equal(await p.locator(".ppCompare").count(), 0);
      await p.locator(".pp input[type=file]").setInputFiles(process.argv[2]);
      await btn("Use AI reference").waitFor();
    }
    await click("Reset");
    const initialCrop = await snapshot();
    const vertical = p.getByLabel("Vertical");
    await vertical.fill("-0.65");
    const up = await snapshot();
    await vertical.fill("0.65");
    assert.notEqual(up === (await snapshot()), true);
    await click("Reset");
    const preview = p.locator(".ppFrame canvas");
    await preview.scrollIntoViewIfNeeded();
    const bounds = await preview.boundingBox();
    await p.mouse.move(
      bounds.x + bounds.width / 2,
      bounds.y + bounds.height / 2,
    );
    await p.mouse.down();
    await p.mouse.move(
      bounds.x + bounds.width / 2,
      bounds.y + bounds.height / 2 + 24,
      { steps: 5 },
    );
    await p.mouse.up();
    assert.ok(Number(await vertical.inputValue()) > 0);
    await click("Reset");
    await click("Crop");
    const boxLocator = p.locator(".ppCropBox");
    const resize = async () => {
      const corner = await boxLocator
        .locator('[data-corner="se"]')
        .boundingBox();
      await p.mouse.move(corner.x + 17, corner.y + 17);
      await p.mouse.down();
      await p.mouse.move(corner.x - 43, corner.y - 43, { steps: 5 });
      await p.mouse.up();
    };
    await resize();
    assert.ok(initialCrop !== (await snapshot()));
    await click("Cancel crop");
    assert.ok(initialCrop === (await snapshot()));
    await click("Crop");
    await resize();
    const boxRect = await boxLocator.boundingBox();
    assert.ok(Math.abs(boxRect.width - boxRect.height) < 0.1);
    const beforeMove = await snapshot();
    await p.mouse.move(
      boxRect.x + boxRect.width / 2,
      boxRect.y + boxRect.height / 2,
    );
    await p.mouse.down();
    await p.mouse.move(
      boxRect.x + boxRect.width / 2 + 28,
      boxRect.y + boxRect.height / 2 + 24,
      { steps: 4 },
    );
    await p.mouse.up();
    const afterMove = await snapshot();
    assert.ok(beforeMove !== afterMove);
    await p.screenshot({
      path: path.join(dir, "cropping.png"),
      fullPage: true,
    });
    await download(one, "live-crop.jpg");
    await click("Use crop");
    assert.ok(afterMove === (await snapshot()));
    await download(one, "applied-crop.jpg");
    assert.ok(
      fs
        .readFileSync(path.join(dir, "live-crop.jpg"))
        .equals(fs.readFileSync(path.join(dir, "applied-crop.jpg"))),
    );
    await click("Reset");
    const zoom = p.getByLabel("Zoom");
    await zoom.fill("3.4");
    await p.getByLabel("Vertical").fill("0.8");
    await p.getByLabel("Horizontal").fill("0.15");
    await p.getByLabel("Show background samples").check();
    await p.locator(".ppSamples").waitFor();
    await p
      .getByText("Checking the crop", { exact: false })
      .waitFor({ state: "hidden", timeout: 30000 });
    console.log(await p.locator(".ppChecks").innerText());
    await p.screenshot({ path: path.join(dir, "us.png"), fullPage: true });
    await download(store, "us.jpg");
    await p.getByLabel("Measured line length (mm)").fill("25.4");
    await p.getByText(/The line matches/).waitFor();
    await download(one, "single.jpg");
    await download(pdf, "us.pdf");
    await click("Preview");
    await click("Close preview");
    const opened = p.waitForEvent("popup");
    await click("Print Photos");
    const print = await opened;
    await print.locator("canvas").waitFor();
    await print.pdf({
      path: path.join(dir, "print.pdf"),
      preferCSSPageSize: true,
    });
    await print.close();
    await select("Select Country", "IN");
    await select("Number of Passport Photos", "6");
    await download(store, "india.jpg");
    await download(pdf, "india.pdf");
    await select("Number of Passport Photos", "custom");
    await p.getByLabel(/Custom copies/).fill("33");
    await select("Print paper size", "A4");
    await click("Preview 4 × 6 sheet");
    await p
      .getByRole("dialog")
      .getByRole("button", { name: "Next sheet" })
      .click();
    await click("Close preview");
    await select("Print paper size", "A4");
    await download(pdf, "a4.pdf");
    await select("Print paper size", "Letter");
    await download(pdf, "letter.pdf");
    await download(store, "pages.zip");
    await select("Select Document Type", "1");
    assert.equal(await btn(store).count(), 0);
    await download(one, "digital.jpg");
    await select("Single photo format", "PNG");
    await download(one, "digital.png");
    await click("Rotate right");
    await click("Reset");
    await click("Remove photo");
    assert.equal(await btn(one).isDisabled(), true);
    await select("Select Country", "US");
    await select("Number of Passport Photos", "4");
    for (const width of [1024, 780, 390, 320]) {
      await p.setViewportSize({ width, height: 845 });
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        "overflow " + width,
      );
    }
    await p.setViewportSize({ width: 390, height: 845 });
    await p.locator(".pp input[type=file]").setInputFiles(process.argv[2]);
    await select("Select Country", "IN");

    if (process.env.TEST_BACKGROUND) {
      await btn("Use AI reference").tap();
      await btn("Restore original").tap();
    }
    await btn("Reset").tap();
    await btn("Crop").tap();
    const session = await p.context().newCDPSession(p);
    await boxLocator.scrollIntoViewIfNeeded();

    const original = await boxLocator.boundingBox();
    for (const [type, n] of [
      ["touchStart", 0],
      ["touchMove", 24],
      ["touchEnd", null],
    ]) {
      await session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          n === null
            ? []
            : [
                {
                  x: original.x + original.width / 2,
                  y: original.y + original.height / 2 + n,
                },
              ],
      });
    }
    assert.ok(Number(await vertical.inputValue()) < 0);
    await btn("Reset").tap();
    await boxLocator.scrollIntoViewIfNeeded();
    const handle = await boxLocator.locator('[data-corner="nw"]').boundingBox();
    for (const [type, n] of [
      ["touchStart", 0],
      ["touchMove", 40],
      ["touchEnd", null],
    ]) {
      await session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          n === null ? [] : [{ x: handle.x + 17 + n, y: handle.y + 17 + n }],
      });
    }
    const frame = await boxLocator.boundingBox();
    assert.ok(Math.abs(frame.width / frame.height - 35 / 45) < 0.002);
    assert.ok(Number(await zoom.inputValue()) > 1);
    await btn("Use crop").tap();
    await select("Select Country", "US");
    await btn("Reset").tap();
    await zoom.fill("2.6");
    const canvas = p.locator(".ppFrame canvas");
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    for (const [type, offset] of [
      ["touchStart", 0],
      ["touchMove", 22],
      ["touchEnd", null],
    ]) {
      await session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          offset === null ? [] : [{ x: box.x + 60 + offset, y: box.y + 70 }],
      });
    }
    assert.ok(Number(await p.getByLabel("Horizontal").inputValue()) > 0);
    await download(one, "mobile.png");
    await download(pdf, "mobile.pdf");
    await p.screenshot({
      path: path.join(dir, "mobile.jpg"),
      fullPage: true,
    });
    const read = (name) => fs.readFileSync(path.join(dir, name));
    const fromFrontend = require("node:module").createRequire(
      path.resolve("frontend/package.json"),
    );
    const { PDFDocument } = fromFrontend("pdf-lib");
    for (const [name, width, height, total] of [
      ["us", 288, 432, 1],
      ["india", 288, 432, 1],
      ["print", 288, 432, 1],
      ["a4", (210 * 72) / 25.4, (297 * 72) / 25.4, 2],
      ["letter", 612, 792, 2],
    ]) {
      const doc = await PDFDocument.load(read(name + ".pdf"));
      assert.equal(doc.getPageCount(), total);
      for (const page of doc.getPages()) {
        assert.ok(Math.abs(page.getWidth() - width) < 0.01);
        assert.ok(Math.abs(page.getHeight() - height) < 0.01);
      }
    }
    const zip = fromFrontend("fflate").unzipSync(read("pages.zip"));
    assert.equal(Object.keys(zip).length, 6);
    for (const [name, w, h] of [
      ["single.jpg", 600, 600],
      ["us.jpg", 1200, 1800],
      ["india.jpg", 1200, 1800],
      ["digital.jpg", 630, 810],
      ["digital.png", 630, 810],
    ]) {
      const file = read(name);
      const size = await p.evaluate(async (data) => {
        const img = await createImageBitmap(new Blob([data]));
        return [img.width, img.height];
      }, new Uint8Array(file));
      assert.deepEqual(size, [w, h]);
      if (name.endsWith(".jpg")) {
        assert.equal(file[13], 1);
        assert.equal(file.readUInt16BE(14), 300);
        assert.equal(file.readUInt16BE(16), 300);
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
