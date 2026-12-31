import { bitmap, surface } from "./surface";
export { bitmap, surface } from "./surface";
import { composite } from "./composite";
import { adjust } from "./pixels";
let worker,
  serial = 0;
const pending = new Map();
function processPixels(d, soft, settings) {
  if (!window.Worker || d.length < 400000) return adjust(d, soft, settings);
  if (!worker) {
    worker = new Worker(new URL("./grade.worker.js", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({ data: { id, d } }) => {
      pending.get(id).resolve(d);
      pending.delete(id);
    };
    worker.onerror = () => {
      for (const job of pending.values())
        job.reject(Error("Pixel processing failed"));
      pending.clear();
      worker.terminate();
      worker = null;
    };
  }
  return new Promise((resolve, reject) => {
    const id = ++serial;
    pending.set(id, { resolve, reject });
    worker.postMessage(
      { id, d, soft, settings },
      soft ? [d.buffer, soft.buffer] : [d.buffer],
    );
  });
}
let engine,
  queue = Promise.resolve();
const masks = new WeakMap();
async function person(c) {
  if (!engine) {
    await new Promise((ok, no) => {
      let script = document.createElement("script");
      script.src = "/segment/selfie_segmentation.js";
      script.onload = ok;
      script.onerror = () => no(Error("Cannot load local segmentation."));
      document.head.append(script);
    });
    engine = new window.SelfieSegmentation({
      locateFile: (f) => "/segment/" + f,
    });
    engine.setOptions({ modelSelection: 0, selfieMode: false });
  }
  let mask = surface(c.width, c.height);
  engine.onResults((r) =>
    mask
      .getContext("2d")
      .drawImage(r.segmentationMask, 0, 0, c.width, c.height),
  );
  await engine.send({ image: c });
  return mask;
}
export function segment(c) {
  if (!masks.has(c)) {
    const task = queue.then(() => person(c));
    queue = task.catch(() => {});
    masks.set(c, task);
  }
  return masks.get(c);
}
export const controls = [
  "Brightness",
  "Contrast",
  "Saturation",
  "Exposure",
  "Highlights",
  "Shadows",
  "Temperature",
  "Tint",
  "Vibrance",
  "Sharpness",
  "Clarity",
  "Gamma",
  "Hue",
  "White balance",
  "Noise reduction",
  "Skin smoothing",
  "Red eye",
  "Low light",
  "Lightness",
  "Red balance",
  "Green balance",
  "Blue balance",
  "Blur",
  "Vignette",
  "Monochrome",
  "Sepia",
];
const looks = {
  "Black and white": "grayscale(1) contrast(1.5)",
  Grayscale: "grayscale(1)",
  Vintage: "sepia(.55) contrast(.85)",
  Sepia: "sepia(1)",
  Cinematic: "contrast(1.25) saturate(.68) hue-rotate(-12deg)",
  Warm: "sepia(.4) saturate(1.4)",
  Cool: "hue-rotate(23deg) saturate(1.25)",
  HDR: "contrast(1.35) saturate(1.45)",
  Blur: "blur(5px)",
  "Gaussian blur": "blur(12px)",
  Artistic: "hue-rotate(140deg) contrast(2)",
};
export const filters = [
  "None",
  ...Object.keys(looks),
  "Pixelate",
  "Vignette",
  "Grain",
  "Glitch",
  "Glow",
  "Motion blur",
];
async function grade(c, s) {
  const w = c.width,
    h = c.height,
    g = c.getContext("2d");
  if (!controls.some((k) => s[k])) return;
  const pixels = g.getImageData(0, 0, w, h),
    d = pixels.data;
  let soft;
  if (s.Sharpness || s.Clarity || s["Skin smoothing"] || s["Noise reduction"]) {
    const b = surface(w, h).getContext("2d");
    b.filter = "blur(" + Math.max(1, w / 450) + "px)";
    b.drawImage(c, 0, 0);
    soft = b.getImageData(0, 0, w, h).data;
  }
  const settings = Object.fromEntries(controls.map((k) => [k, s[k]]));
  const corrected = await processPixels(d, soft, settings);
  g.putImageData(new ImageData(corrected, w, h), 0, 0);
  if (s.Hue) {
    g.filter = "hue-rotate(" + s.Hue + "deg)";
    g.globalCompositeOperation = "copy";
    g.drawImage(c, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.filter = "none";
  }
}
function effect(c, s) {
  const k = s.filter,
    w = c.width,
    h = c.height,
    g = c.getContext("2d");
  if (!k || k === "None") return;
  g.save();
  g.globalAlpha = (s.intensity ?? 80) / 100;
  if (k === "Vignette") {
    const grad = g.createRadialGradient(
      w / 2,
      h / 2,
      0,
      w / 2,
      h / 2,
      Math.hypot(w, h) / 2,
    );
    grad.addColorStop(0.35, "transparent");
    grad.addColorStop(1, "black");
    g.fillStyle = grad;
    g.globalCompositeOperation = "source-atop";
    g.fillRect(0, 0, w, h);
  } else if (k === "Pixelate") {
    const mini = surface(65, (65 * h) / w);
    mini.getContext("2d").drawImage(c, 0, 0, mini.width, mini.height);
    g.imageSmoothingEnabled = false;
    g.drawImage(mini, 0, 0, w, h);
  } else if (k === "Grain") {
    const p = g.getImageData(0, 0, w, h);
    for (let i = 0; i < p.data.length; i += 4) {
      let n = (Math.random() - 0.5) * 75 * g.globalAlpha;
      for (let j = 0; j < 3; j++) p.data[i + j] += n;
    }
    g.putImageData(p, 0, 0);
  } else if (k === "Glitch") {
    for (let i = 0; i < 12; i++)
      g.drawImage(
        c,
        0,
        (h * i) / 12,
        w,
        h / 32,
        w * 0.03,
        (h * i) / 12,
        w,
        h / 32,
      );
  } else if (k === "Motion blur") {
    g.globalAlpha *= 0.18;
    for (let i = 1; i < 9; i++) g.drawImage(c, (w * i) / 400, 0);
  } else {
    if (k === "Glow") g.globalCompositeOperation = "screen";
    g.filter = looks[k] || "blur(9px)";
    g.drawImage(c, 0, 0);
  }
  g.restore();
}
function shape(g, p, w, h) {
  const pts = p.points;
  g.save();
  g.fillStyle = g.strokeStyle = "white";
  g.lineWidth = Math.max(1, (p.size * w) / 100);
  g.lineJoin = g.lineCap = "round";
  g.beginPath();
  if (p.tool === "Rectangle") {
    let [x, y] = pts[0],
      [a, b] = pts.at(-1);
    g.rect(x * w, y * h, (a - x) * w, (b - y) * h);
  } else for (const [x, y] of pts) g.lineTo(x * w, y * h);
  if (["Brush", "Erase", "Restore"].includes(p.tool)) {
    if (pts.length === 1) {
      g.arc(pts[0][0] * w, pts[0][1] * h, g.lineWidth / 2, 0, 7);
      g.fill();
    } else g.stroke();
  } else g.fill();
  g.restore();
}
function key(c, s) {
  const w = c.width,
    h = c.height,
    m = surface(w, h),
    g = m.getContext("2d");
  const data = c.getContext("2d").getImageData(0, 0, w, h),
    d = data.data;
  const rgb = (s.key || "#00ff00")
    .slice(1)
    .match(/../g)
    .map((x) => parseInt(x, 16));
  for (let i = 0; i < d.length; i += 4) {
    let dist = Math.sqrt(
      (rgb[0] - d[i]) ** 2 +
        (rgb[1] - d[i + 1]) ** 2 +
        (rgb[2] - d[i + 2]) ** 2,
    );
    d[i + 3] =
      255 *
      Math.min(
        1,
        Math.max(0, (dist - (s.tolerance ?? 70)) / ((s.edge || 0) + 1)),
      );
  }
  g.putImageData(data, 0, 0);
  return m;
}
// Shared by the live caption preview, committed layer and export.
export function drawCaption(g, l) {
  const { width: w, height: h } = g.canvas;
  g.save();
  const size = (w * l.size) / 100;
  g.font = "bold " + size + "px " + l.font;
  const width = g.measureText(l.text).width;
  const scale = Math.min(1, (w * 0.94) / Math.max(width, 1), (h * 0.85) / size);
  const dx = (width * scale) / 2 + 0.02 * w,
    dy = size * scale * 0.55;
  g.translate(
    Math.min(w - dx, Math.max(dx, (w * l.x) / 100)),
    Math.min(h - dy, Math.max(dy, (h * l.y) / 100)),
  );
  g.rotate((l.angle * Math.PI) / 180);
  g.globalAlpha = l.alpha / 100;
  g.scale(scale, scale);
  g.fillStyle = l.color;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.shadowColor = "rgba(0,0,0,.72)";
  g.shadowBlur = size * 0.09;
  g.shadowOffsetY = size * 0.036 * scale;
  g.fillText(l.text, 0, 0);
  g.restore();
}

export async function render(c, s, time = 0, total = Infinity) {
  const w = c.width,
    h = c.height,
    g = c.getContext("2d");
  let mask;
  if (s.mode === "Smart" && s.matte) {
    mask = surface(w, h);
    mask.getContext("2d").drawImage(await bitmap(s.matte), 0, 0, w, h);
  }
  if (s.mode === "Paint") mask = surface(w, h);
  if (s.mode === "Person") mask = await segment(c);
  if (s.mode === "Color key") mask = key(c, s);
  if (s.mode === "Selection" && s.path) {
    mask = surface(w, h);
    shape(mask.getContext("2d"), s.path, w, h);
  }
  if (mask || s.marks?.length) {
    const matte = surface(w, h),
      ctx = matte.getContext("2d");
    if (mask) ctx.drawImage(mask, 0, 0);
    else ctx.fillRect(0, 0, w, h);
    for (const p of s.marks || []) {
      ctx.globalCompositeOperation =
        p.tool === "Restore" ? "source-over" : "destination-out";
      shape(ctx, p, w, h);
    }
    if (total === Infinity) {
      await composite(c, matte, s, grade);
      if (s.maskPreview) return c;
    } else {
      let bg = surface(w, h),
        b = bg.getContext("2d");
      if (s.bg === "Original") b.drawImage(c, 0, 0);
      if (s.bg === "Gradient") {
        const grad = b.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, s.color || "#6843db");
        grad.addColorStop(1, s.endColor || "#f6bd91");
        b.fillStyle = grad;
        b.fillRect(0, 0, w, h);
      }
      if (s.bg === "Blur") {
        b.filter = "blur(" + Math.max(2, (w * (s.depth ?? 25)) / 1000) + "px)";
        b.drawImage(c, -w * 0.1, -h * 0.1, w * 1.2, h * 1.2);
      }
      if (s.bg === "Image" && s.back)
        b.drawImage(await bitmap(s.back), 0, 0, w, h);
      if (s.bg === "Solid") {
        b.fillStyle = s.color || "#6843db";
        b.fillRect(0, 0, w, h);
      }
      g.save();
      g.globalCompositeOperation = "destination-in";
      if (s.feather) g.filter = "blur(" + (s.feather * w) / 1000 + "px)";
      g.drawImage(matte, 0, 0);
      g.restore();
      g.save();
      g.globalCompositeOperation = "destination-over";
      g.globalAlpha = (s.opacity ?? 100) / 100;
      g.filter =
        "brightness(" +
        (100 + (s.bgLight || 0)) +
        "%)" +
        (s.cinema ? " contrast(1.2) saturate(.65) hue-rotate(-12deg)" : "");
      g.drawImage(bg, 0, 0);
      g.restore();
    }
  }
  await grade(c, s);
  if (s.Blur || s.Monochrome || s.Sepia) {
    g.save();
    g.filter =
      "blur(" +
      ((s.Blur || 0) * w) / 4000 +
      "px) grayscale(" +
      (s.Monochrome || 0) +
      "%) sepia(" +
      (s.Sepia || 0) +
      "%)";
    g.globalCompositeOperation = "copy";
    g.drawImage(c, 0, 0);
    g.restore();
  }
  if (s.Vignette) effect(c, { filter: "Vignette", intensity: s.Vignette });
  effect(c, s);
  for (const l of s.layers || []) {
    if (time < (l.start || 0) || time > (l.end ?? total)) continue;
    g.save();
    if (l.kind === "Text" && l.caption) {
      drawCaption(g, l);
      g.restore();
      continue;
    }
    g.translate((w * l.x) / 100, (h * l.y) / 100);
    g.rotate((l.angle * Math.PI) / 180);
    g.globalAlpha = l.alpha / 100;
    const size = (w * l.size) / 100;
    if (l.animation === "Fade")
      g.globalAlpha *= Math.min(1, (time - l.start) * 2);
    if (l.animation === "Slide")
      g.translate(-w * Math.max(0, 1 - (time - l.start) * 2), 0);
    g.fillStyle = g.strokeStyle = l.color;
    if (l.file) {
      let img = await bitmap(l.file),
        height = (size * img.height) / img.width;
      g.drawImage(img, -size / 2, -height / 2, size, height);
    } else if (["Text", "Sticker"].includes(l.kind)) {
      g.font = "bold " + size + "px " + l.font;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(l.text, 0, 0);
    } else if (l.kind === "Border") {
      g.lineWidth = size;
      g.strokeRect(-w / 2, -h / 2, w, h);
    } else if (l.kind === "Circle") {
      g.beginPath();
      g.arc(0, 0, size / 2, 0, 7);
      g.fill();
    } else g.fillRect(-size / 2, -size / 2, size, size);
    g.restore();
  }
  return c;
}
export function drawPath(g, p) {
  shape(g, p, g.canvas.width, g.canvas.height);
}
