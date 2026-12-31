import { request, encode, maskCanvas, autoEnhance } from "./Smart";
import { surface, bitmap, drawPath, render } from "./render";

export class Clarify extends Error {
  constructor(message, index, kind) {
    super(message);
    this.index = index;
    this.kind = kind;
  }
}

function sample(img) {
  const scale = Math.min(1, 1536 / Math.max(img.width, img.height));
  const c = surface(img.width * scale, img.height * scale);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c;
}
async function sceneFile(scene, signal) {
  const response = await fetch("/backdrops/" + scene + ".jpg", { signal });
  if (!response.ok) throw Error("The gallery image could not be opened.");
  return response.blob();
}

async function removeRegions(ops, answers, original, s, signal, progress) {
  const small = sample(original),
    mask = surface(original.width, original.height),
    g = mask.getContext("2d");
  for (const [index, op] of ops.entries()) {
    if (op.type !== "remove") continue;
    signal.throwIfAborted();
    const answer = answers[index] || {};
    const { x, y } = answer;
    if (
      (op.target === "selection" && x == null) ||
      ((op.target === "point" || op.target === "blemish") && s.smart)
    ) {
      if (s.smart)
        g.drawImage(await bitmap(s.smart), 0, 0, mask.width, mask.height);
      else if (s.path) drawPath(g, s.path);
      else throw new Clarify("Tap the object to remove.", index, "point");
      continue;
    }
    if (op.target === "blemish") {
      drawPath(g, { tool: "Brush", size: 1.8, points: [[x, y]] });
      continue;
    }
    progress(
      op.target === "text"
        ? "Detecting text…"
        : "Finding the requested subject…",
    );
    const tap = answer.kind === "point" || op.target === "point";
    const position =
      op.position === "keep" ? "keep" : answer.position || op.position;
    let file;
    try {
      file = tap
        ? await request(
            op.target === "1" ? "person" : "select",
            small,
            signal,
            null,
            x,
            y,
          )
        : await request("locate", small, signal, null, x, y, {
            target: op.target,
            position,
          });
    } catch (err) {
      if (err.status === 409)
        throw new Clarify(
          err.message +
            (position === "keep"
              ? " Tap the person to keep."
              : " Tap a subject or reply left, middle, right or all."),
          index,
          position === "keep" ? "keep" : "choice",
        );
      if (
        err.status === 422 &&
        position !== "keep" &&
        op.target !== "text" &&
        !tap
      )
        throw new Clarify(
          "I couldn't isolate that subject. Tap it on the photo.",
          index,
          "point",
        );
      throw err;
    }
    g.drawImage(await bitmap(file), 0, 0, mask.width, mask.height);
  }
  const heal = ops
    .filter((o) => o.type === "remove")
    .every((o) => o.target === "blemish");
  progress(
    heal ? "Healing the selected spot…" : "Reconstructing the background…",
  );
  return request(
    heal ? "heal" : "remove",
    original,
    signal,
    await encode(mask),
  );
}

export async function executeEdit({
  operations,
  answers,
  attachment,
  s,
  img,
  paint,
  empty,
  signal,
  progress,
}) {
  const has = (type) => operations.some((op) => op.type === type);
  const flattened =
    has("skyColor") ||
    has("extend_hair") ||
    has("remove") ||
    has("enhance") ||
    has("crop");
  // Resolve missing inputs before starting expensive inference.
  for (const [i, op] of operations.entries()) {
    const answer = answers[i];
    if (answer?.scene) op.scene = answer.scene;
    if (op.person) {
      if (answer?.position) op.person = answer.position;
      if (answer?.x != null) op.point = answer;
      if (op.askPerson && !op.point)
        throw new Clarify("Tap the person to keep.", i, "point");
    }
    if (
      (op.type === "overlay" || (op.kind === "Image" && !op.scene)) &&
      !attachment
    ) {
      throw new Clarify(
        op.type === "overlay"
          ? "Attach the object photo to add it as a layer."
          : "Attach a background image, or reply with a gallery scene such as garden, beach or office.",
        i,
        op.type === "overlay" ? "attachment" : "scene",
      );
    }
    if (
      op.ask &&
      !answers[i] &&
      !(s.smart && ["point", "blemish"].includes(op.target))
    ) {
      const keep = op.position === "keep";
      throw new Clarify(
        keep
          ? "Tap the person to keep. I'll remove the other detected people."
          : op.target === "blemish"
            ? "Tap the blemish to heal."
            : "Tap the subject to remove.",
        i,
        keep ? "keep" : "point",
      );
    }
  }
  signal.throwIfAborted();
  let draft = { ...s },
    source = img;
  const reset = async (blob) => {
    signal.throwIfAborted();
    source = await bitmap(blob);
    draft = { ...empty, source: blob, format: s.format, quality: s.quality };
  };
  if (flattened) {
    const original = await paint(img, s);
    await reset(
      has("remove")
        ? await removeRegions(
            operations,
            answers,
            original,
            s,
            signal,
            progress,
          )
        : await encode(original),
    );
  }
  for (const [index, op] of operations.entries()) {
    signal.throwIfAborted();
    switch (op.type) {
      case "remove":
        break;
      case "extend_hair": {
        progress("Extending the existing hair...");
        const point = answers[index];
        try {
          const result = await request(
            "hair",
            await paint(source, draft),
            signal,
            null,
            point?.x,
            point?.y,
            { position: point ? "tap" : "single" },
          );
          await reset(result);
        } catch (err) {
          if ([409, 422].includes(err.status))
            throw new Clarify(err.message, index, "point");
          throw err;
        }
        break;
      }
      case "enhance": {
        progress("Enhancing photo detail…");
        const c = await paint(source, draft);
        if (op.preset === "upscale")
          await reset(await request("upscale", c, signal));
        else {
          await autoEnhance(c, sample(c), signal);
          if (op.preset === "portrait")
            await render(c, { "Skin smoothing": 18, Shadows: 12, Vibrance: 5 });
          if (op.preset === "restore")
            await render(c, {
              "Noise reduction": 32,
              Contrast: 10,
              Sharpness: 8,
              Shadows: 17,
            });
          await reset(await encode(c));
        }
        break;
      }
      case "background": {
        progress(op.sky ? "Finding the sky…" : "Separating the foreground…");
        const raw = await paint(source, draft, 2048, true);
        let matte;
        if (op.person) {
          progress("Isolating the person to keep…");
          try {
            matte = op.point
              ? await request(
                  "person",
                  raw,
                  signal,
                  null,
                  op.point.x,
                  op.point.y,
                )
              : await request("locate", raw, signal, null, null, null, {
                  target: "1",
                  position: op.person,
                });
          } catch (err) {
            if (err.status === 409)
              throw new Clarify(
                "Which person should I keep? Tap them or choose a position.",
                index,
                "choice",
              );
            if (err.status === 422)
              throw new Clarify(
                "I couldn't isolate that person. Tap the person to keep.",
                index,
                "point",
              );
            throw err;
          }
          draft.marks = [];
        } else if (
          !op.sky &&
          draft.mode === "Smart" &&
          draft.matte &&
          draft.bg !== "Original"
        )
          matte = draft.matte;
        else {
          const mask = await request(
            op.sky ? "sky" : "foreground",
            raw,
            signal,
          );
          matte = op.sky
            ? await encode(await maskCanvas(raw, mask, true))
            : mask;
          draft.marks = [];
        }
        const back =
          op.kind === "Image"
            ? op.scene
              ? await sceneFile(op.scene, signal)
              : attachment
            : null;
        if (back) await bitmap(back);
        Object.assign(draft, {
          matte,
          mode: "Smart",
          bg: op.kind,
          back,
          gallery: op.scene
            ?.split("-")
            .map((word) => word[0].toUpperCase() + word.slice(1))
            .join(" "),
          color: op.color,
          opacity: 100,
          depth: op.depth,
          bgX: 0,
          bgY: 0,
          bgZoom: 100,
          bgAngle: 0,
          cropW: 100,
          cropH: 100,
          bgBlur: 0,
          smart: null,
        });
        break;
      }
      case "rotate": {
        const swap = Math.abs(op.angle) === 90;
        Object.assign(draft, {
          angle: (draft.angle + op.angle + 360) % 360,
          width: swap ? draft.height : draft.width,
          height: swap ? draft.width : draft.height,
          smart: null,
        });
        break;
      }
      case "skyColor": {
        progress("Isolating the sky...");
        const c = await paint(source, draft);
        const mask = await request("sky", sample(c), signal);
        const sky = surface(c.width, c.height),
          g = sky.getContext("2d");
        g.filter = "saturate(1.3) contrast(1.04)";
        g.drawImage(c, 0, 0);
        g.filter = "none";
        g.globalCompositeOperation = "destination-in";
        g.drawImage(await bitmap(mask), 0, 0, c.width, c.height);
        c.getContext("2d").drawImage(sky, 0, 0);
        await reset(await encode(c));
        break;
      }
      case "crop": {
        if (draft.mode) await reset(await encode(await paint(source, draft)));
        const ratio = (op.ratio * source.height) / source.width;
        const w = Math.min(100, 100 * ratio),
          h = Math.min(100, 100 / ratio);
        Object.assign(draft, { x: (100 - w) / 2, y: (100 - h) / 2, w, h });
        break;
      }
      case "resize": {
        const swap = draft.angle % 180 !== 0;
        const ratio = (source.height * draft.h) / (source.width * draft.w);
        const height =
          op.height ||
          Math.max(1, Math.round(op.width * (swap ? 1 / ratio : ratio)));
        if (height > 12000 || op.width * height > 32000000)
          throw Error("Choose an output under 32 MP and 12000 px per side.");
        Object.assign(draft, { width: op.width, height });
        break;
      }
      case "adjust": {
        if (op.key === "bgLight" && !(draft.mode === "Smart" && draft.matte)) {
          const raw = await paint(source, draft, 2048, true);
          draft.matte = await request("foreground", raw, signal);
          draft.mode = "Smart";
          draft.bg = "Original";
          draft.marks = [];
        }
        const min = ["Blur", "Noise reduction", "Sharpness"].includes(op.key)
          ? 0
          : -100;
        draft[op.key] = Math.max(
          min,
          Math.min(100, (draft[op.key] || 0) + op.value),
        );
        break;
      }
      case "tint": {
        const color = op.color
          .slice(1)
          .match(/../g)
          .map((v) => parseInt(v, 16));
        const mean = (color[0] + color[1] + color[2]) / 3;
        if (color.every((v) => v === mean)) {
          draft.Monochrome = op.value;
          draft.Lightness = Math.round(((mean - 128) * op.value) / 255);
        }
        ["Red balance", "Green balance", "Blue balance"].forEach((key, i) => {
          draft[key] = Math.round(((color[i] - mean) * op.value) / 255);
        });
        break;
      }
      case "filter":
        Object.assign(draft, { filter: op.filter, intensity: 100 });
        break;
      case "overlay":
      case "text": {
        const text = op.type === "text";
        let file;
        if (!text) {
          file = attachment;
          if (op.cutout) {
            progress("Extracting the attached object…");
            const c = sample(await bitmap(file)),
              g = c.getContext("2d");
            const mask = await request("foreground", c, signal);
            g.globalCompositeOperation = "destination-in";
            g.drawImage(await bitmap(mask), 0, 0);
            file = await encode(c);
          }
        }
        const layer = {
          kind: text ? "Text" : "Image",
          x: 50,
          y: op.y ?? 50,
          size: text ? Math.min(7, 135 / Math.max(op.text.length, 1)) : 36,
          font: "Arial",
          color: op.color,
          angle: 0,
          alpha: 100,
          text: op.text,
          file,
        };
        draft.layers = [...(draft.layers || []), layer];
        break;
      }
      default:
        throw Error("Unsupported edit.");
    }
  }
  progress("Applying changes...");
  const preview = await paint(source, draft, 1152);
  signal.throwIfAborted();
  const [first] = operations;
  let confirmation = "Applied to the photo.";
  if (operations.length === 1) {
    if (first.type === "background") {
      confirmation = first.sky
        ? "The sky has been edited."
        : first.kind === "Transparent"
          ? "The background has been removed."
          : first.kind === "Blur"
            ? "The background has been blurred."
            : "The background has been replaced.";
    } else if (first.type === "extend_hair")
      confirmation = "The selected hair has been extended slightly.";
    else if (first.type === "adjust" && first.key === "Brightness")
      confirmation = "Brightness adjusted.";
    else if (first.type === "text")
      confirmation = "The caption has been added.";
    else if (first.type === "remove")
      confirmation = "The selected area has been repaired.";
  }
  return { draft, preview, flattened, count: operations.length, confirmation };
}
