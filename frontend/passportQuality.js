import { surface } from "./surface";
import { assess, backgrounds } from "./passportBackground.mjs";
let segmenter;
async function personEngine() {
  const [{ ImageSegmenter }, files] = await Promise.all([
    import("@mediapipe/tasks-vision"),
    visionFiles(),
  ]);
  return ImageSegmenter.createFromOptions(files, {
    baseOptions: { modelAssetPath: "/passport-selfie.tflite" },
    runningMode: "IMAGE",
    outputConfidenceMasks: true,
    outputCategoryMask: false,
  });
}

async function analyzeBackground(photo, small, box, rule) {
  let result;
  try {
    segmenter ??= personEngine();
    result = (await segmenter).segment(small);
  } catch {
    segmenter = null;
    throw Error(
      "Background detection unavailable. Check the original manually or retry.",
    );
  }
  const { width: w, height: h } = small;
  let mask;
  try {
    const m = result.confidenceMasks[0];
    mask = new Float32Array(m.getAsFloat32Array());
  } finally {
    result.close();
  }
  const x = box.originX + box.width / 2,
    y = box.originY + box.height / 2;
  if (mask.length !== w * h || !(mask[Math.floor(y) * w + Math.floor(x)] > 0.8))
    throw Error(
      "Could not isolate the portrait reliably. Try a clearer solo photo.",
    );
  const pixels = small.getContext("2d").getImageData(0, 0, w, h);

  // Exclude a narrow margin around hair and clothing from measurements only.
  const excluded = new Uint8Array(w * h);
  const margin = 5;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] <= 0.08) continue;
    const row = Math.floor(i / w),
      col = i % w;
    for (
      let r = Math.max(0, row - margin);
      r <= Math.min(h - 1, row + margin);
      r++
    )
      excluded.fill(
        1,
        r * w + Math.max(0, col - margin),
        r * w + Math.min(w, col + margin + 1),
      );
  }
  const report = assess(pixels.data, excluded, w, rule);
  const overlay = surface(w, h);
  const tint = overlay.getContext("2d"),
    samples = tint.createImageData(w, h);
  for (let i = 0; i < excluded.length; i++)
    if (!excluded[i]) samples.data.set([114, 70, 230, 68], 4 * i);
  tint.putImageData(samples, 0, 0);
  report.overlay = overlay.toDataURL();
  if (!report.issues.length) return report;
  // Interpolate the confidence matte, never the source portrait.
  const matte = surface(w, h),
    ctx = matte.getContext("2d");
  for (let i = 0; i < mask.length; i++)
    pixels.data[i * 4 + 3] = Math.round(mask[i] * 255);
  ctx.putImageData(pixels, 0, 0);
  const preview = surface(photo.width, photo.height),
    g = preview.getContext("2d");
  g.drawImage(matte, 0, 0, photo.width, photo.height);
  const full = g.getImageData(0, 0, photo.width, photo.height);
  for (let j = 3; j < full.data.length; j += 4) {
    const a = Math.max(0, Math.min(1, (full.data[j] - 32) / 176));
    full.data[j] = 255 * a * a * (3 - 2 * a);
  }
  g.putImageData(full, 0, 0);
  // Protect the face interior even if the segmentation has small holes.
  g.save();
  g.scale(photo.width / w, photo.height / h);
  g.beginPath();
  g.ellipse(x, y, box.width * 0.44, box.height * 0.48, 0, 0, 2 * Math.PI);
  g.fill();
  g.restore();
  g.globalCompositeOperation = "source-in";
  g.drawImage(photo, 0, 0);
  g.globalCompositeOperation = "destination-over";
  g.fillStyle = rule.fill;
  g.fillRect(0, 0, photo.width, photo.height);
  return { ...report, preview, original: photo };
}

let detector;
async function visionFiles() {
  const [{ default: wasmLoaderPath }, { default: wasmBinaryPath }] =
    await Promise.all([
      import("@mediapipe/tasks-vision/vision_wasm_internal.js?url"),
      import("@mediapipe/tasks-vision/vision_wasm_internal.wasm?url"),
    ]);
  return { wasmLoaderPath, wasmBinaryPath };
}
async function faceEngine() {
  const { FaceDetector } = await import("@mediapipe/tasks-vision");
  return FaceDetector.createFromOptions(await visionFiles(), {
    baseOptions: { modelAssetPath: "/passport-face.tflite" },
    runningMode: "IMAGE",
    minDetectionConfidence: 0.48,
  });
}

export function crop(target, img, pose) {
  const { width: w, height: h } = target;
  const turn = pose.angle % 180 !== 0;
  const iw = turn ? img.height : img.width,
    ih = turn ? img.width : img.height;
  const scale = Math.max(w / iw, h / ih) * pose.zoom;
  const dx = Math.max(0, (iw * scale - w) / 2),
    dy = Math.max(0, (ih * scale - h) / 2);
  const g = target.getContext("2d");
  g.save();
  g.clearRect(0, 0, w, h);
  g.translate(w / 2 + pose.x * dx, h / 2 + pose.y * dy);
  g.rotate((pose.angle * Math.PI) / 180);
  g.imageSmoothingQuality = "high";
  g.drawImage(
    img,
    (-img.width * scale) / 2,
    (-img.height * scale) / 2,
    img.width * scale,
    img.height * scale,
  );
  g.restore();
  return { scale, dx, dy, ratio: iw / ih };
}
export async function inspect(photo, spec, meta, country) {
  const w = 300,
    h = Math.round((w * photo.height) / photo.width);
  const small = surface(w, h);
  const g = small.getContext("2d");
  g.drawImage(photo, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const warn = [];
  if (meta.scale > 1.005)
    warn.push(
      "Low resolution at this zoom. Zoom out or use a larger original.",
    );
  if (Math.abs(meta.ratio / (photo.width / photo.height) - 1) > 0.025)
    warn.push(
      "The original has a different aspect ratio. Check the edges of the crop.",
    );
  const grey = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++)
    grey[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
  let faces;
  try {
    detector ??= faceEngine();
    faces = (await detector).detect(small).detections;
  } catch {
    detector = null;
    warn.push(
      "Face detection unavailable. Check face count, position and head size manually.",
    );
  }
  if (faces?.length === 0)
    warn.push(
      "No clear face found. Show one full face, looking straight ahead.",
    );
  if (faces?.length > 1)
    warn.push("Multiple faces found. Use a solo portrait.");
  const box = faces?.[0]?.boundingBox;
  let cx = 0.5,
    cy = 0.46,
    head;
  if (box) {
    cx = (box.originX + box.width / 2) / w;
    cy = (box.originY + box.height / 2) / h;
    const fraction = (box.height * 1.28) / h;
    head = spec.mm
      ? Math.round(fraction * spec.mm[1]) + " mm"
      : Math.round(fraction * 100) + "%";
    if (Math.abs(cx - 0.5) > 0.065 || cy < 0.34 || cy > 0.62)
      warn.push(
        "Center the face horizontally and align the eyes with the guide.",
      );
    if (
      box.originY - box.height * 0.28 < 0 ||
      box.originY + box.height >= h ||
      box.originX < 1 ||
      box.originX + box.width >= w - 1
    )
      warn.push(
        "Part of the head may be outside the photo. Zoom out or retake.",
      );
    const range =
      spec.head?.map((n) => n / spec.mm[1]) || spec.face?.map((n) => n / 100);
    if (range && (fraction < range[0] || fraction > range[1]))
      warn.push(
        "Estimated head size looks " +
          (fraction < range[0] ? "small. Zoom in." : "large. Zoom out.") +
          " Verify crown to chin manually.",
      );
    const [a, b] = faces[0].keypoints || [];
    if (a && b && Math.abs(a.y - b.y) > 0.032)
      warn.push("Eyes may be tilted. Retake with your head level.");
  }
  const halves = [0, 0],
    counts = [0, 0];
  let edges = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      if (Math.abs(x / w - cx) > 0.155 || Math.abs(y / h - cy) > 0.165)
        continue;
      const i = y * w + x,
        side = +(x / w > cx);
      halves[side] += grey[i];
      counts[side]++;
      edges +=
        (4 * grey[i] - grey[i - 1] - grey[i + 1] - grey[i - w] - grey[i + w]) **
        2;
    }
  const [L, R] = halves.map((n, i) => n / Math.max(1, counts[i]));
  if (edges / Math.max(1, counts[0] + counts[1]) < 45)
    warn.push("Fine detail looks soft. Use a sharper, in-focus original.");
  if (L + R < 130 || L + R > 450)
    warn.push("Lighting looks very dark or bright. Retake in even light.");
  if (Math.abs(L - R) > 32)
    warn.push("One side looks darker. Check for shadows across the face.");

  let background;
  if (faces?.length === 1 && box) {
    try {
      background = await analyzeBackground(
        photo,
        small,
        box,
        spec.backgroundRule ?? backgrounds[country],
      );
    } catch (error) {
      background = { error: error.message };
    }
  } else
    background = {
      error: "Background check requires one clearly visible face.",
    };
  return { warn, background, head, faces: faces?.length };
}
