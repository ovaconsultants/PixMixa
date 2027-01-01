import { surface } from "./surface";
import { eyewearMask } from "./passportEyewear.mjs";
import { apiUrl, apiFetch } from "./api.mjs";
let worker,
  seq = 0;
const jobs = new Map();
function predict(task, rgba) {
  if (!worker) {
    worker = new Worker(new URL("./eyewear.worker.js", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({ data: { id, output, error } }) =>
      jobs.get(id)?.(error ? null : output);
    worker.onerror = () => {
      worker.terminate();
      worker = null;
      for (const finish of jobs.values()) finish(null);
    };
  }
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => jobs.get(id)?.(null), 45000);
    jobs.set(id, (result) => {
      clearTimeout(timer);
      jobs.delete(id);
      if (result) resolve(result);
      else
        reject(
          Error("Eyewear analysis unavailable. Check the photo manually."),
        );
    });
    worker.postMessage({ task, rgba, id });
  });
}

export async function detectEyewear({ photo, region }) {
  const { x, y, side } = region;
  const c = surface(256, 256),
    g = c.getContext("2d");
  g.drawImage(photo, x, y, side, side, 0, 0, 256, 256);
  const rgba = g.getImageData(0, 0, 256, 256).data;
  const [score] = await predict("anyglasses", rgba);
  if (score < 0) return null;
  const [shade] = await predict("sunglasses", rgba);

  // Dark frames alone can trigger the sunglasses classifier. Compare lens
  // luminance with the cheeks before masking an entire opaque lens.
  const mean = (x, y) => {
    let count = 0,
      total = 0;
    for (let j = -7; j <= 7; j++)
      for (let i = -9; i <= 9; i++) {
        const px = Math.round(x * 256) + i,
          py = Math.round(y * 256) + j;
        if (px < 0 || py < 0 || px >= 256 || py >= 256) continue;
        const k = (py * 256 + px) * 4;
        total += 0.299 * rgba[k] + 0.587 * rgba[k + 1] + 0.114 * rgba[k + 2];
        count++;
      }
    return total / Math.max(count, 1);
  };
  const dark =
    shade > 0 &&
    region.eyes.length === 2 &&
    region.eyes.every(([x, y]) => mean(x, y) < mean(x, y + 0.16) * 0.57);
  return { rgba, region, photo, dark };
}

function png(c) {
  return new Promise((ok, fail) =>
    c.toBlob((blob) =>
      blob ? ok(blob) : fail(Error("Could not encode the portrait.")),
    ),
  );
}

export async function removeEyewear({ photo, region, rgba, dark }, signal) {
  const { x, y, side, eyeLine, faceWidth } = region;
  const logits = await predict(dark ? "full" : "frames", rgba);
  const pixels = eyewearMask(logits, eyeLine, faceWidth, dark);
  signal.throwIfAborted();
  const small = surface(256, 256);
  small.getContext("2d").putImageData(new ImageData(pixels, 256, 256), 0, 0);
  const mask = surface(side, side),
    face = surface(side, side);
  mask.getContext("2d").drawImage(small, 0, 0, side, side);
  face.getContext("2d").drawImage(photo, x, y, side, side, 0, 0, side, side);
  const form = new FormData();
  form.append("image", await png(face), "face.png");
  form.append("mask", await png(mask), "mask.png");
  const response = await apiFetch(apiUrl("/photo/remove"), {
    method: "POST",
    body: form,
    signal,
  });
  if (!response.ok)
    throw Error(
      "The PixMixa inpainting service is unavailable or busy. Retry or upload a photo without glasses.",
    );
  const result = await createImageBitmap(await response.blob());
  try {
    if (result.width !== side || result.height !== side)
      throw Error("Unexpected preview dimensions.");
    const edited = surface(photo.width, photo.height),
      ctx = edited.getContext("2d");
    ctx.drawImage(photo, 0, 0);

    ctx.drawImage(result, x, y);
    if (!dark) {
      // Restore the original eye interiors with a feathered mask, even where the
      // server expands the inpainting mask around the rims.
      for (const [ex, ey] of region.eyes) {
        const patch = surface(side, side),
          p = patch.getContext("2d");
        const grad = p.createRadialGradient(0, 0, 0.6, 0, 0, 1);
        grad.addColorStop(0, "#fff");
        grad.addColorStop(1, "transparent");
        p.save();
        p.translate(ex * side, ey * side);
        p.scale(side * faceWidth * 0.127, side * faceWidth * 0.066);
        p.fillStyle = grad;
        p.fillRect(-1, -1, 2, 2);
        p.restore();
        p.globalCompositeOperation = "source-in";
        p.drawImage(face, 0, 0);
        ctx.drawImage(patch, x, y);
      }
    }
    if (
      region.eyes.some(([ex, ey]) => {
        const patch = surface(36, 20),
          g = patch.getContext("2d"),
          size = side * faceWidth * 0.2;
        g.drawImage(
          edited,
          x + ex * side - size / 2,
          y + ey * side - size * 0.28,
          size,
          size * 0.56,
          0,
          0,
          36,
          20,
        );
        const d = g.getImageData(0, 0, 36, 20).data;
        let energy = 0;
        for (let i = 0; i < 36 * 19; i++)
          energy += Math.abs(d[i * 4 + 1] - d[(i + 36) * 4 + 1]);
        return energy / (36 * 19) < 3;
      })
    )
      throw Error(
        "The AI could not reconstruct clear eyes. Your original is unchanged. Upload a photo without glasses.",
      );

    return edited;
  } finally {
    result.close();
  }
}
