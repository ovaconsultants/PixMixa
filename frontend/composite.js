import { bitmap, surface } from "./surface";

// Fit the rotated viewport inside the source crop with a single uniform scale.
// Extra overscan keeps panning and the blur kernel clear of transparent edges.
function cover(g, img, s, blur) {
  const { width: w, height: h } = g.canvas;
  const a = ((s.bgAngle || 0) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(a)),
    sin = Math.abs(Math.sin(a));
  const cw = (img.width * (s.cropW ?? 100)) / 100,
    ch = (img.height * (s.cropH ?? 100)) / 100;
  const x = ((img.width - cw) * (s.cropX ?? 50)) / 100,
    y = ((img.height - ch) * (s.cropY ?? 50)) / 100;
  const dx = (w * (s.bgX || 0)) / 100,
    dy = (h * (s.bgY || 0)) / 100;
  const u = w + 2 * Math.abs(dx) + 6 * blur,
    v = h + 2 * Math.abs(dy) + 6 * blur;
  const scale =
    (Math.max((u * cos + v * sin) / cw, (v * cos + u * sin) / ch) *
      (s.bgZoom ?? 100)) /
    100;
  g.save();
  g.translate(w / 2 + dx, h / 2 + dy);
  g.rotate(a);
  g.imageSmoothingQuality = "high";
  g.drawImage(
    img,
    x,
    y,
    cw,
    ch,
    (-cw * scale) / 2,
    (-ch * scale) / 2,
    cw * scale,
    ch * scale,
  );
  g.restore();
}

async function backdrop(c, s) {
  const { width: w, height: h } = c;
  const bg = surface(w, h),
    b = bg.getContext("2d");
  const blur = ((s.bg === "Blur" ? (s.depth ?? 25) : s.bgBlur || 0) * w) / 1000;
  b.filter =
    "brightness(" +
    (100 + (s.bgLight || 0)) +
    "%) contrast(" +
    (100 + (s.bgContrast || 0)) +
    "%) saturate(" +
    (100 + (s.bgSat || 0)) +
    "%)" +
    (s.cinema ? " contrast(1.2) saturate(.65) hue-rotate(-12deg)" : "") +
    (blur ? " blur(" + blur + "px)" : "");
  if (s.bg === "Image" && s.back) cover(b, await bitmap(s.back), s, blur);
  if (s.bg === "Blur" || s.bg === "Original") cover(b, c, s, blur);
  if (s.bg === "Solid" || s.bg === "Gradient") {
    const grad = b.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, s.color || "#6843db");
    grad.addColorStop(1, s.endColor || "#f6bd91");
    b.fillStyle = s.bg === "Solid" ? s.color || "#6843db" : grad;
    b.fillRect(-3 * blur, -3 * blur, w + 6 * blur, h + 6 * blur);
  }
  return bg;
}

// Sample alpha-weighted colors and the visible bounds without reading a full frame.
function measure(c) {
  const n = 96,
    g = surface(n, n).getContext("2d");
  g.drawImage(c, 0, 0, n, n);
  const d = g.getImageData(0, 0, n, n).data;
  let sum = 0,
    light = 0,
    warm = 0,
    left = n,
    right = 0,
    top = n,
    bottom = 0;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    if (a < 0.24) continue;
    const x = (i / 4) % n,
      y = Math.floor(i / 4 / n);
    sum += a;
    light += a * (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    warm += a * (d[i] - d[i + 2]);
    left = Math.min(left, x);
    right = Math.max(right, x + 1);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y + 1);
  }
  if (!sum) return null;
  return {
    light: light / sum,
    warm: warm / sum,
    x: ((left + right) * c.width) / (2 * n),
    y: ((top + bottom) * c.height) / (2 * n),
    floor: (bottom * c.height) / n,
    width: ((right - left) * c.width) / n,
  };
}

function contact(g, subject, strength) {
  const bounds = measure(subject);
  if (!bounds) return;
  g.save();
  g.translate(bounds.x, bounds.floor);
  g.scale(Math.max(1, bounds.width * 0.58), Math.max(1, bounds.width * 0.075));
  const ramp = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  ramp.addColorStop(0, "rgba(12,9,19,.85)");
  ramp.addColorStop(0.55, "rgba(12,9,19,.36)");
  ramp.addColorStop(1, "rgba(12,9,19,0)");
  g.globalAlpha = strength / 100;
  g.fillStyle = ramp;
  g.fillRect(-1, -1, 2, 2);
  g.restore();
}

export async function composite(c, matte, s, grade) {
  const { width: w, height: h } = c,
    g = c.getContext("2d");
  if (s.maskPreview) {
    const tint = matte.getContext("2d");
    tint.globalCompositeOperation = "source-in";
    tint.fillStyle = "#8253ff";
    tint.fillRect(0, 0, w, h);
    g.save();
    g.globalAlpha = 0.43;
    g.drawImage(matte, 0, 0);
    g.restore();
    return;
  }
  const bg = await backdrop(c, s);
  g.save();
  g.globalCompositeOperation = "destination-in";
  if (s.feather) g.filter = "blur(" + (s.feather * w) / 1000 + "px)";
  g.drawImage(matte, 0, 0);
  g.restore();
  const move =
    s.subjectX ||
    s.subjectY ||
    s.subjectAngle ||
    s.mirror ||
    (s.subjectZoom ?? 100) !== 100;
  const bounds = move || s.match ? measure(c) : null;
  let temp = s.subjectTemp || 0,
    light = s.subjectLight || 0;
  if (s.match && bounds) {
    const target = measure(bg);
    if (target) {
      const mix = s.match / 100;
      light +=
        Math.max(-18, Math.min(18, (target.light - bounds.light) * 0.18)) * mix;
      temp +=
        Math.max(-28, Math.min(28, (target.warm - bounds.warm) * 0.48)) * mix;
    }
  }
  if (temp || light || s.subjectContrast)
    await grade(c, {
      Temperature: temp,
      Brightness: light,
      Contrast: s.subjectContrast,
    });
  if (move && bounds) {
    const ctx = matte.getContext("2d");
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, w, h);
    ctx.translate(
      bounds.x + ((s.subjectX || 0) * w) / 100,
      bounds.y + ((s.subjectY || 0) * h) / 100,
    );
    ctx.rotate(((s.subjectAngle || 0) * Math.PI) / 180);
    const scale = (s.subjectZoom ?? 100) / 100;
    ctx.scale(s.mirror ? -scale : scale, scale);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(c, -bounds.x, -bounds.y);
    g.clearRect(0, 0, w, h);
    g.drawImage(matte, 0, 0);
  }
  g.save();
  g.globalCompositeOperation = "destination-over";
  if (s.contact) contact(g, c, s.contact);
  g.globalAlpha = (s.opacity ?? 100) / 100;
  g.drawImage(bg, 0, 0);
  g.restore();
}
