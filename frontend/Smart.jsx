import React, { useRef, useState, useEffect } from "react";
import { fault } from "./account";
import { apiUrl, apiFetch } from "./api.mjs";
import { surface, bitmap, drawPath, render } from "./render";
import { Range } from "./Tools";

export const encode = (c, m = "image/png", q) =>
  new Promise((ok, no) =>
    c.toBlob((b) => (b ? ok(b) : no(Error("Image encoding failed"))), m, q),
  );

export async function request(action, c, signal, mask, x, y, params = {}) {
  signal.throwIfAborted();
  const data = new FormData();
  for (const [key, value] of Object.entries(params)) data.append(key, value);
  data.append("image", await encode(c), "image.png");
  if (mask) data.append("mask", mask, "mask.png");
  if (x != null) {
    data.append("x", x);
    data.append("y", y);
  }
  const response = await apiFetch(apiUrl("/photo/" + action), {
    method: "POST",
    body: data,
    signal,
  });
  if (!response.ok) {
    const detail = (await response.json().catch(() => null))?.detail;
    const error = new Error(
      typeof detail === "string"
        ? detail
        : "Could not complete this photo edit. Please try again.",
    );
    error.status = response.status;
    throw error;
  }
  return response.blob();
}

export async function maskCanvas(c, file, invert = false) {
  const m = surface(c.width, c.height),
    g = m.getContext("2d");
  if (invert) {
    g.fillStyle = "white";
    g.fillRect(0, 0, m.width, m.height);
    g.globalCompositeOperation = "destination-out";
  }
  if (file) g.drawImage(await bitmap(file), 0, 0, m.width, m.height);
  g.globalCompositeOperation = "source-over";
  return m;
}

export async function outline(g, file) {
  const m = await maskCanvas(g.canvas, file),
    b = m.getContext("2d");
  b.globalCompositeOperation = "source-in";
  b.fillStyle = "#804aff";
  b.fillRect(0, 0, m.width, m.height);
  const edge = surface(m.width, m.height),
    e = edge.getContext("2d");
  for (const [x, y] of [
    [2, 0],
    [-2, 0],
    [0, 2],
    [0, -2],
  ])
    e.drawImage(m, x, y);
  e.globalCompositeOperation = "destination-out";
  e.drawImage(m, 0, 0);
  e.globalCompositeOperation = "source-in";
  e.fillStyle = "white";
  e.fillRect(0, 0, m.width, m.height);
  g.save();
  g.globalAlpha = 0.38;
  g.drawImage(m, 0, 0);
  g.globalAlpha = 1;
  g.drawImage(edge, 0, 0);
  g.restore();
}

const retouch = {
  "Portrait light": { Brightness: 12, Shadows: 24, Contrast: 5 },
  "Face brightness": { Brightness: 22 },
  "Skin smoothing": { "Skin smoothing": 65, "Noise reduction": 15 },
  "Whiten teeth": { Saturation: -60, Brightness: 16 },
  "Enhance eyes": { Sharpness: 32, Clarity: 20, Vibrance: 18 },
  "Natural portrait": {
    Vibrance: 10,
    Shadows: 16,
    "Skin smoothing": 24,
    Sharpness: 5,
  },
  "Cloud detail": { Clarity: 50, Highlights: -28, Vibrance: 30 },
  "Red eye": { "Red eye": 100 },
};
export function useSmart({
  s,
  set,
  replace,
  full,
  raw,
  base,
  canvas,
  T,
  busy,
  E,
  C,
  clip,
  size,
  H,
}) {
  const [mode, M] = useState("Person"),
    [ink, K] = useState("#fa4873"),
    [amount, L] = useState(65),
    [job, J] = useState(""),
    [anchor, A] = useState(null);
  const active = useRef(),
    stroke = useRef();
  useEffect(() => () => active.current?.abort(), []);
  async function run(label, fn) {
    if (active.current || busy) return;
    const controller = new AbortController();
    active.current = controller;
    J(label);
    E("");
    try {
      const result = await fn(controller.signal);
      if (!controller.signal.aborted) result?.();
    } catch (err) {
      if (!controller.signal.aborted) {fault("PROCESSING"); E(err);}
    } finally {
      active.current = null;
      J("");
    }
  }
  async function merge(file) {
    const m = await maskCanvas(base.current, s.smart);
    m.getContext("2d").drawImage(await bitmap(file), 0, 0, m.width, m.height);
    const smart = await encode(m);
    return () => set({ smart });
  }
  function detect(action, x, y) {
    run("Finding selection", async (signal) => {
      const file = await request(action, base.current, signal, null, x, y);
      if (["person", "select"].includes(action)) return merge(file);
      return () => set({ smart: file });
    });
  }

  function background({ bg, source, name, framing, redetect = false }) {
    const sky = bg === "Sky";
    const detect = sky || redetect || !s.mode || s.mode === "Off";
    run(
      sky
        ? "Finding sky"
        : detect
          ? "Separating foreground"
          : "Updating background",
      async (signal) => {
        const patch = { bg: sky ? "Original" : bg, opacity: 100 };
        if (source) {
          let back = source;
          if (typeof source === "string") {
            const res = await fetch(source, { signal });
            if (!res.ok) throw Error("Cannot load this gallery image.");
            back = await res.blob();
          }
          if (!["image/jpeg", "image/png", "image/webp"].includes(back.type))
            throw Error("Choose a JPG, PNG or WebP background.");
          try {
            await bitmap(back);
          } catch {
            throw Error(
              "Unable to decode this background. Choose another image.",
            );
          }
          Object.assign(patch, framing, { back, gallery: name || null });
        }
        if (detect) {
          const original = await raw();
          const file = await request(
            sky ? "sky" : "foreground",
            original,
            signal,
          );
          const matte = sky
            ? await encode(await maskCanvas(original, file, true))
            : file;
          Object.assign(patch, {
            mode: "Smart",
            matte,
            marks: [],
            smart: null,
          });
        }
        return () => set(patch);
      },
    );
  }
  function keepSubject(person, x, y) {
    run("Finding subject", async (signal) => {
      const original = await raw();
      const file = await request(
        person ? "person" : "select",
        original,
        signal,
        null,
        x,
        y,
      );
      const mask = await maskCanvas(
        original,
        s.mode === "Smart" ? s.matte : null,
      );
      mask.getContext("2d").drawImage(await bitmap(file), 0, 0);
      const matte = await encode(mask);
      return () => set({ mode: "Smart", matte, smart: null });
    });
  }
  function useSelection() {
    run("Preparing mask", async () => {
      const mask = surface(base.current.width, base.current.height);
      drawPath(mask.getContext("2d"), s.path);
      const result = await merge(await encode(mask));
      return () => {
        result();
        T("AI tools");
      };
    });
  }
  function apply(action) {
    run(action, async (signal) => {
      const c = await full(),
        g = c.getContext("2d");
      if (action === "AI upscale 2×") {
        const source = await request("upscale", c, signal);
        return () => replace(source);
      }
      if (action === "AI enhance") {
        await autoEnhance(c, base.current, signal);
        const source = await encode(c);
        return () => replace(source);
      }
      const m = await maskCanvas(c, s.smart);
      if (["Remove", "Move", "Heal"].includes(action)) {
        const source = await request(
          action === "Heal" ? "heal" : "remove",
          c,
          signal,
          await encode(m),
        );
        if (action !== "Move") return () => replace(source);
        g.globalCompositeOperation = "destination-in";
        g.drawImage(m, 0, 0);
        const file = await encode(c);
        return () => {
          replace(source, [layer(file)]);
          T("Layers");
        };
      }
      if (retouch[action]) {
        const temp = surface(c.width, c.height),
          b = temp.getContext("2d");
        b.drawImage(c, 0, 0);
        await render(temp, retouch[action]);
        b.globalCompositeOperation = "destination-in";
        b.drawImage(m, 0, 0);
        g.globalAlpha = amount / 100;
        g.drawImage(temp, 0, 0);
        const source = await encode(c);
        return () => replace(source);
      }
      g.globalCompositeOperation = "destination-in";
      g.drawImage(m, 0, 0);
      const file = await encode(c);
      return () => {
        C(file);
        if (action === "Cutout PNG") {
          const a = document.createElement("a");
          a.href = URL.createObjectURL(file);
          a.download = "subject.png";
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        }
      };
    });
  }
  function layer(file) {
    return {
      kind: "Cutout",
      file,
      x: 50,
      y: 50,
      size: 100,
      angle: 0,
      alpha: 100,
    };
  }
  function pointer(e) {
    if (!base.current || busy || active.current) return;
    const c = canvas.current,
      r = c.getBoundingClientRect(),
      x = (e.clientX - r.left) / r.width,
      y = (e.clientY - r.top) / r.height;
    if (e.type === "pointerdown") {
      if (mode === "Person" || mode === "Object")
        return detect(mode === "Person" ? "person" : "select", x, y);
      if (mode === "Clone" && !anchor) return A([x, y]);
      c.setPointerCapture(e.pointerId);
      stroke.current = { tool: "Brush", size, points: [] };
    }
    const p = stroke.current;
    if (!p) return;
    if (p.points.at(-1)?.[0] !== x || p.points.at(-1)?.[1] !== y)
      p.points.push([x, y]);
    if (e.type !== "pointerup") {
      const g = c.getContext("2d");
      g.save();
      g.globalAlpha = 0.45;
      drawPath(g, { ...p, points: p.points.slice(-2) });
      g.restore();
      return;
    }
    stroke.current = null;
    run("Applying brush", async (signal) => {
      const local = ["Draw", "Clone", "Healing brush"].includes(mode);
      const src = local ? await full() : base.current;
      const m = await maskCanvas(src, local ? null : s.smart),
        b = m.getContext("2d");
      if (mode === "Subtract") b.globalCompositeOperation = "destination-out";
      drawPath(b, p);
      if (mode === "Healing brush") {
        const source = await request("heal", src, signal, await encode(m));
        return () => replace(source);
      }
      if (local) {
        b.globalCompositeOperation = "source-in";
        if (mode === "Draw") {
          b.fillStyle = ink;
          b.fillRect(0, 0, m.width, m.height);
        } else
          b.drawImage(
            src,
            (p.points[0][0] - anchor[0]) * m.width,
            (p.points[0][1] - anchor[1]) * m.height,
          );
        const file = await encode(m);
        return () =>
          set({
            layers: [...(s.layers || []), { ...layer(file), kind: mode }],
          });
      }
      const smart = await encode(m);
      return () => set({ smart });
    });
  }
  const panel = (
    <div className="tools smart">
      <small>
        Tap people or objects to add them. Refine the purple area with a brush.
      </small>
      <div className="wrap">
        {[
          "Person",
          "Object",
          "Magic eraser",
          "Subtract",
          "Healing brush",
          "Clone",
          "Draw",
        ].map((k) => (
          <button
            key={k}
            aria-pressed={mode === k}
            onClick={() => {
              M(k);
              A(null);
            }}
          >
            {k}
          </button>
        ))}
      </div>
      {mode === "Clone" &&
        (anchor ? (
          <button onClick={() => A(null)}>Pick new source</button>
        ) : (
          <small>Tap a source, then paint the destination.</small>
        ))}
      {mode === "Draw" && (
        <input
          aria-label="Ink"
          type="color"
          value={ink}
          onChange={(e) => K(e.target.value)}
        />
      )}
      {!["Person", "Object"].includes(mode) && (
        <Range
          label="Brush size"
          min={0.2}
          step={0.2}
          max={50}
          value={size}
          set={H}
        />
      )}
      {mode === "Magic eraser" && (
        <small>Paint unwanted areas, then choose Remove.</small>
      )}
      <div className="wrap">
        <button onClick={() => detect("foreground")}>Foreground</button>
        <button
          onClick={() =>
            run("Selecting background", async (signal) => {
              const file = await request("foreground", base.current, signal);
              const smart = await encode(
                await maskCanvas(base.current, file, true),
              );
              return () => set({ smart });
            })
          }
        >
          Background mask
        </button>
        <button onClick={() => detect("sky")}>Sky</button>
      </div>
      {s.smart && (
        <>
          <div className="wrap">
            <button
              onClick={() =>
                run("Inverting", async () => {
                  const smart = await encode(
                    await maskCanvas(base.current, s.smart, true),
                  );
                  return () => set({ smart });
                })
              }
            >
              Invert
            </button>
            <button onClick={() => set({ smart: null })}>Clear</button>
          </div>
          <div className="wrap">
            {["Remove", "Move", "Copy", "Cutout PNG", "Heal"].map((k) => (
              <button key={k} onClick={() => apply(k)}>
                {k}
              </button>
            ))}
            <button
              onClick={() => {
                set({
                  matte: s.smart,
                  mode: "Smart",
                  smart: null,
                  bg: "Transparent",
                });
                T("Background");
              }}
            >
              Keep subject
            </button>
          </div>
          <details>
            <summary>Retouch selection</summary>
            <Range label="Strength" value={amount} set={L} />
            <div className="wrap">
              {Object.keys(retouch).map((k) => (
                <button key={k} onClick={() => apply(k)}>
                  {k}
                </button>
              ))}
            </div>
          </details>
        </>
      )}
      {clip && (
        <button
          onClick={() => {
            set({ layers: [...(s.layers || []), layer(clip)] });
            T("Layers");
          }}
        >
          Paste as layer
        </button>
      )}
      <small>
        AI runs on your PixMixa server. Removal, healing, retouching and
        upscaling merge visible layers. Undo restores them.
      </small>
    </div>
  );
  return {
    panel,
    useSelection,
    pointer,
    cancelStroke: () => {
      stroke.current = null;
      const g = canvas.current.getContext("2d");
      g.clearRect(0, 0, g.canvas.width, g.canvas.height);
      g.drawImage(base.current, 0, 0);
      if (s.smart) outline(g, s.smart).catch(E);
    },
    job,
    cancel: () => active.current?.abort(),
    background,
    keepSubject,
    apply,
  };
}

export async function autoEnhance(c, preview, signal) {
  const file = await request("foreground", preview, signal);
  const g = c.getContext("2d");
  const mask = await maskCanvas(c, file);
  const subject = surface(c.width, c.height),
    b = subject.getContext("2d");
  b.drawImage(c, 0, 0);
  const tiny = surface(64, 64).getContext("2d");
  tiny.drawImage(c, 0, 0, 64, 64);
  const d = tiny.getImageData(0, 0, 64, 64).data;
  let light = 0,
    cast = 0;
  for (let i = 0; i < d.length; i += 4) {
    light += (d[i] + 2 * d[i + 1] + d[i + 2]) / 4;
    cast += d[i + 2] - d[i];
  }
  const tone = {
    Exposure: Math.round((125 - light / 4096) * 0.32),
    "White balance": Math.round(cast / 16384),
    Vibrance: 12,
    Contrast: 8,
  };
  await render(c, { ...tone, Clarity: 6, "Noise reduction": 18 });
  await render(subject, {
    ...tone,
    Sharpness: 11,
    Shadows: 18,
    "Noise reduction": 12,
  });
  b.globalCompositeOperation = "destination-in";
  b.drawImage(mask, 0, 0);
  g.drawImage(subject, 0, 0);
}
