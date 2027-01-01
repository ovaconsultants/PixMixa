import { dimensions } from "./passportSpec.mjs";
import { cropFrame } from "./passportMotion.mjs";
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export function headRange(spec) {
  return (
    spec.head?.map((v) => v / spec.mm[1]) ?? spec.face?.map((v) => v / 100)
  );
}
export function eyeRange(spec) {
  return spec.eyesFromBottom?.map((n) => 1 - n / spec.mm[1]).reverse();
}
export function headTarget(spec) {
  const range = headRange(spec);
  return range ? (range[0] + range[1]) / 2 : 0.73;
}

// All landmarks are in pixels of the upright, uncropped source.
export function fitPortrait(face, spec) {
  const [width, height] = dimensions(spec),
    ratio = width / height;
  const { W, H, angle, center, top, chin, eyeY, left, right } = face;
  const maxH = Math.min(H, W / ratio);
  const head = chin - top;
  const [low, high] = headRange(spec) ?? [0.66, 0.8];
  const desired = headTarget(spec),
    eyes = eyeRange(spec);
  // Search the allowed interval for the nearest fit with space for hair,
  // shoulders and equal side margins. Never extend outside the source.
  let best;
  for (let i = 0; i <= 100; i++) {
    const fraction = low + ((high - low) * i) / 100;
    const h = clamp(head / fraction, maxH / 6, maxH),
      w = h * ratio;
    const x = clamp(center - w / 2, 0, W - w);
    const ideal = eyes
      ? eyeY - ((eyes[0] + eyes[1]) / 2) * h
      : top - (h - head) * 0.32;
    const minY = Math.max(0, chin - 0.91 * h),
      maxY = Math.min(H - h, face.hair - 0.035 * h);
    const y = clamp(minY <= maxY ? clamp(ideal, minY, maxY) : ideal, 0, H - h);
    const off = Math.abs((center - x) / w - 0.5);
    const cut = Math.max(
      0,
      0.03 - (face.hair - y) / h,
      (chin - y) / h - 0.92,
      (x - left) / w + 0.04,
      (right - x) / w - 0.96,
    );
    const score =
      20 * cut +
      4 * off +
      Math.abs(y - ideal) / h +
      Math.abs(head / h - desired);
    if (!best || score < best.score) best = { x, y, w, h, score, off, cut };
  }
  const { x, y, w, h, off, cut } = best;
  const norm = (p, room) =>
    room < 1e-6 ? 0 : clamp(1 - (2 * p) / room, -1, 1);
  const pose = { angle, zoom: maxH / h, x: norm(x, W - w), y: norm(y, H - h) };
  const eyePosition = (eyeY - y) / h;
  const limited =
    (eyes && (eyePosition < eyes[0] || eyePosition > eyes[1])) ||
    cut > 0.001 ||
    off > 0.05 ||
    head / h > high + 0.001 ||
    head / h < low - 0.001 ||
    face.hair <= 1 ||
    chin >= H - 1;
  return { pose, limited };
}

export function projectedHead(face, image, pose, ratio) {
  if (!face || face.angle !== pose.angle) return null;
  const { W, H, w, h } = cropFrame(image, pose, ratio);
  const x = ((W - w) * (1 - pose.x)) / 2,
    y = ((H - h) * (1 - pose.y)) / 2;
  return {
    top: (face.top - y) / h,
    fraction: (face.chin - face.top) / h,
    center: (face.center - x) / w,
    eyes: (face.eyeY - y) / h,
    clipped:
      face.hair <= y ||
      face.chin >= y + h ||
      face.left <= x ||
      face.right >= x + w,
  };
}
