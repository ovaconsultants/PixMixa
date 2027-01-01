import { surface } from "./surface";
import { px } from "./passportSpec.mjs";

export function drawPage(target, photo, page, guides) {
  const { W, H, photos, cuts, ruler } = page;
  const g = target.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, target.width, target.height);
  g.imageSmoothingQuality = "high";
  const scale = target.width / W;
  for (const [x, y, w, h] of photos) {
    g.drawImage(
      photo,
      Math.round(x * scale),
      Math.round(y * scale),
      Math.round(w * scale),
      Math.round(h * scale),
    );
  }
  g.lineWidth = Math.max(0.7, 0.13 * scale);
  g.strokeStyle = "#525260";
  g.beginPath();
  for (const [x, y, X, Y] of guides ? [...cuts, ...ruler] : ruler) {
    g.moveTo(x * scale, y * scale);
    g.lineTo(X * scale, Y * scale);
  }
  g.stroke();
}

function density(data, png) {
  // Canvas encoders generally tag exports 96 dpi. Preserve pixels and set print density.
  if (!png) {
    const view = new DataView(data.buffer);
    if (view.getUint32(6) === 0x4a464946) {
      data[13] = 1;
      view.setUint16(14, 300);
      view.setUint16(16, 300);
      return [data];
    }
    return [
      data.subarray(0, 2),
      Uint8Array.of(
        255,
        224,
        0,
        16,
        74,
        70,
        73,
        70,
        0,
        1,
        1,
        1,
        1,
        44,
        1,
        44,
        0,
        0,
      ),
      data.subarray(2),
    ];
  }
  const v = new DataView(data.buffer);
  const chunk = Uint8Array.of(
    0,
    0,
    0,
    9,
    112,
    72,
    89,
    115,
    0,
    0,
    46,
    35,
    0,
    0,
    46,
    35,
    1,
    0,
    0,
    0,
    0,
  );
  let crc = -1;
  for (const b of chunk.slice(4, 17)) {
    crc ^= b;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  new DataView(chunk.buffer).setUint32(17, ~crc);
  let i = 33;
  while (i + 8 < data.length && v.getUint32(i + 4) !== 0x49444154) {
    if (v.getUint32(i + 4) === 0x70485973)
      return [data.slice(0, i), chunk, data.slice(i + 21)];
    i += v.getUint32(i) + 12;
  }
  return [data.slice(0, 33), chunk, data.slice(33)];
}
export async function encodePhoto(c, png = false) {
  const type = png ? "image/png" : "image/jpeg";
  const blob = await new Promise((resolve) => c.toBlob(resolve, type, 0.97));
  if (!blob) throw Error("Could not encode this image.");
  return new Blob(density(new Uint8Array(await blob.arrayBuffer()), png), {
    type,
  });
}
export async function sheets(photo, pages, guides, name, progress) {
  const files = {};
  const sheet = surface(1200, 1800);
  for (const [i, page] of pages.entries()) {
    progress("Preparing sheet " + (i + 1) + " of " + pages.length);
    drawPage(sheet, photo, page, guides);
    const jpeg = await encodePhoto(sheet);
    if (pages.length === 1) return [jpeg, name + ".jpg"];
    files[name + "-" + String(i + 1).padStart(2, "0") + ".jpg"] =
      new Uint8Array(await jpeg.arrayBuffer());
  }
  const { zipSync } = await import("fflate");
  return [
    new Blob([zipSync(files, { level: 0 })], { type: "application/zip" }),
    name + ".zip",
  ];
}
export async function makePDF(photo, pages, guides) {
  const { PDFDocument, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const img = await doc.embedJpg(
    await (await encodePhoto(photo)).arrayBuffer(),
  );
  const pt = 72 / 25.4;
  for (const { W, H, photos, cuts, ruler } of pages) {
    const page = doc.addPage([W * pt, H * pt]);
    for (const [x, y, w, h] of photos)
      page.drawImage(img, {
        x: x * pt,
        y: (H - y - h) * pt,
        width: w * pt,
        height: h * pt,
      });
    const point = (x, y) => ({ x: x * pt, y: (H - y) * pt });
    for (const [x, y, X, Y] of guides ? [...cuts, ...ruler] : ruler)
      page.drawLine({
        start: point(x, y),
        end: point(X, Y),
        thickness: 0.36,
        color: rgb(0.32, 0.32, 0.38),
      });
  }
  return new Blob([await doc.save()], { type: "application/pdf" });
}
export function save(blob, name) {
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}
export function printPages(photo, pages, guides) {
  const win = window.open("", "_blank");
  if (!win) throw Error("Allow a print window or download the PDF instead.");
  const { W, H } = pages[0];
  const doc = win.document;
  doc.title = "Framista passport photos";
  const css = doc.createElement("style");
  css.textContent = `@page {size:${W}mm ${H}mm;margin:0}body{margin:0;background:#eee;font:16px system-ui}header{position:sticky;top:0;background:white;padding:16px}button{padding:10px 18px;margin-right:12px}canvas{display:block;width:${W}mm;height:auto;max-width:100%;margin:12px auto} @media print{header{display:none}canvas{height:${H}mm;margin:0;max-width:none;break-inside:avoid;break-after:page}canvas:last-child{break-after:auto}}`;
  doc.head.append(css);
  const header = doc.createElement("header"),
    button = doc.createElement("button");
  button.textContent = "Print";
  button.onclick = () => win.print();
  header.append(
    button,
    "Choose " +
      W +
      " × " +
      H +
      " mm paper, actual size (100%), no margins or headers. Disable Fit to Page. Use PDF if the preview clips edges.",
  );
  doc.body.append(header);
  for (const page of pages) {
    const c = doc.createElement("canvas");
    c.width = px(W);
    c.height = px(H);
    drawPage(c, photo, page, guides);
    doc.body.append(c);
  }
}
