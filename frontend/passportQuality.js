import { eyeRange, headRange } from "./passportFit.mjs";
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
    const fraction = meta.head?.fraction ?? (box.height * 1.28) / h;
    head = spec.mm
      ? Math.round(fraction * spec.mm[1]) + " mm"
      : Math.round(fraction * 100) + "%";
    if (
      Math.abs((meta.head?.center ?? cx) - 0.5) > 0.065 ||
      cy < 0.34 ||
      cy > 0.62
    )
      warn.push(
        "Center the face horizontally and align the eyes with the guide.",
      );
    if (
      meta.head?.clipped ||
      (!meta.head && box.originY - box.height * 0.28 < 0) ||
      box.originY + box.height >= h ||
      box.originX < 1 ||
      box.originX + box.width >= w - 1
    )
      warn.push(
        "Part of the head may be outside the photo. Zoom out or retake.",
      );
    const eyes = eyeRange(spec);
    if (
      eyes &&
      meta.head &&
      (meta.head.eyes < eyes[0] || meta.head.eyes > eyes[1])
    )
      warn.push(
        "Adjust the eye line to 28-35 mm from the bottom of the photo.",
      );
    const range = headRange(spec);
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

  let eyewear;
  if (faces?.length === 1 && box) {
    const scale = photo.width / w;
    const side = Math.min(
      photo.width,
      photo.height,
      Math.round(Math.max(box.width, box.height) * scale * 1.65),
    );
    const [a, b] = faces[0].keypoints || [];
    const eyes = (a && b ? (a.y + b.y) / 2 : cy - 0.09) * photo.height;
    const x = Math.max(
      0,
      Math.min(photo.width - side, Math.round(cx * photo.width - side / 2)),
    );
    const y = Math.max(
      0,
      Math.min(photo.height - side, Math.round(eyes - side * 0.48)),
    );
    eyewear = {
      photo,
      region: {
        x,
        y,
        side,
        eyes:
          a && b
            ? [a, b].map((p) => [
                (p.x * photo.width - x) / side,
                (p.y * photo.height - y) / side,
              ])
            : [],
        eyeLine: (eyes - y) / side,
        faceWidth: (box.width * scale) / side,
      },
    };
  }
  return { warn, background, head, faces: faces?.length, eyewear };
}
let landmarker;
async function landmarkEngine() {
  const { FaceLandmarker } = await import("@mediapipe/tasks-vision");
  return FaceLandmarker.createFromOptions(await visionFiles(), {
    baseOptions: { modelAssetPath: "/passport-landmarks.task" },
    runningMode: "IMAGE",
    numFaces: 3,
    minFaceDetectionConfidence: 0.45,
  });
}

export async function locatePortrait(image, angle) {
  const turned = angle % 180 !== 0,
    W = turned ? image.height : image.width,
    H = turned ? image.width : image.height;
  const scale = Math.min(1, 1280 / Math.max(W, H));
  const source = surface(W * scale, H * scale);
  const g = source.getContext("2d");
  g.translate(source.width / 2, source.height / 2);
  g.rotate((angle * Math.PI) / 180);
  g.drawImage(image, (-W * scale) / 2, (-H * scale) / 2, W * scale, H * scale);
  let faces;
  try {
    landmarker ??= landmarkEngine();
    const engine = await landmarker;
    faces = engine.detect(source).faceLandmarks;
    // A distant face can be too small for the full-frame detector.
    if (!faces.length) {
      const tile = surface(512, 512),
        ctx = tile.getContext("2d");
      const size = Math.min(source.width, source.height) * 0.58;
      const cols = Math.ceil((source.width - size) / (0.65 * size)),
        rows = Math.ceil((source.height - size) / (0.65 * size));
      if (cols * rows <= 12)
        for (let row = 0; row <= rows; row++)
          for (let col = 0; col <= cols; col++) {
            if (!col) await new Promise((resolve) => setTimeout(resolve, 0));
            const x = ((source.width - size) * col) / cols,
              y = ((source.height - size) * row) / rows;
            ctx.drawImage(source, x, y, size, size, 0, 0, 512, 512);
            for (const mesh of engine.detect(tile).faceLandmarks) {
              const points = mesh.map((p) => ({
                x: (x + p.x * size) / source.width,
                y: (y + p.y * size) / source.height,
              }));
              if (
                !faces.some(
                  (f) =>
                    Math.hypot(
                      (f[1].x - points[1].x) * W,
                      (f[1].y - points[1].y) * H,
                    ) <
                    Math.abs(points[454].x - points[234].x) * W * 0.6,
                )
              )
                faces.push(points);
            }
          }
    }
  } catch {
    landmarker = null;
    throw Error("Face landmarks unavailable. Adjust manually or try again.");
  }
  if (faces.length !== 1)
    throw Error(
      faces.length
        ? "Multiple faces detected. Upload a solo portrait."
        : "No clear face detected. Upload a front-facing portrait with space around the head.",
    );
  const mesh = faces[0],
    px = (i) => mesh[i].x * W,
    py = (i) => mesh[i].y * H;
  const eyeY = (py(33) + py(263)) / 2,
    center = (px(33) + px(263) + px(1)) / 3;
  const chin = py(152),
    forehead = py(10),
    span = chin - forehead;
  if (!(span > 0 && eyeY > forehead && eyeY < chin))
    throw Error("Check the orientation and upload an upright portrait.");
  // The mesh ends at the forehead. Follow the person mask above it to
  // estimate the visible hair boundary, including on distant portraits.
  let hair = Math.max(0, forehead - span * 0.24);
  try {
    segmenter ??= personEngine();
    const roi = surface(320, 320),
      side = span * 2,
      origin = eyeY - side / 2;
    roi
      .getContext("2d")
      .drawImage(
        source,
        (center - side / 2) * scale,
        origin * scale,
        side * scale,
        side * scale,
        0,
        0,
        320,
        320,
      );
    const result = (await segmenter).segment(roi);
    try {
      const m = result.confidenceMasks[0],
        mask = m.getAsFloat32Array();
      for (let y = Math.floor(m.height * 0.5); y >= 0; y--) {
        let count = 0;
        for (let x = Math.floor(m.width * 0.32); x < m.width * 0.68; x++)
          if (mask[y * m.width + x] > 0.45) count++;
        if (count < m.width * 0.035) {
          const edge = origin + (side * (y + 1)) / m.height;
          if (edge < forehead && edge > forehead - span * 0.6)
            hair = Math.max(0, edge);
          break;
        }
        if (y === 0 || origin + (side * y) / m.height <= 0) {
          hair = 0;
          break;
        }
      }
    } finally {
      result.close();
    }
  } catch {
    segmenter = null;
  }
  return {
    W,
    H,
    angle,
    center,
    eyeY,
    chin,
    hair,
    forehead,
    left: px(234),
    right: px(454),
  };
}
