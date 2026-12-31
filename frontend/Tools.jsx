import React, { useState } from "react";
import { controls, filters } from "./render";
export function Range({ label, value, min = 0, max = 100, step = 1, set }) {
  return (
    <label className="slider">
      {label}
      <output>{value}</output>
      <input
        aria-label={label}
        type="range"
        {...{ min, max, step, value }}
        onChange={(e) => set(+e.target.value)}
      />
    </label>
  );
}
export function Tools({ s, set, tool, total = 0 }) {
  const [index, I] = useState(0),
    layers = s.layers || [],
    i = Math.max(0, Math.min(index, layers.length - 1)),
    l = layers[i];
  function range(label, key, min, max, value, step) {
    return (
      <Range
        key={key}
        {...{ label, min, max, step }}
        value={s[key] ?? value}
        set={(n) => set({ [key]: n })}
      />
    );
  }
  function select(label, key, items) {
    return (
      <label>
        {label}
        <select
          value={s[key] ?? items[0]}
          onChange={(e) => set({ [key]: e.target.value })}
        >
          {items.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
    );
  }
  function color(label, key, value) {
    return (
      <label>
        {label}
        <input
          type="color"
          value={s[key] || value}
          onChange={(e) => set({ [key]: e.target.value })}
        />
      </label>
    );
  }
  function upload(label, action) {
    return (
      <label className="pick">
        {label}
        <input
          type="file"
          accept="image/*"
          onChange={(e) => e.target.files[0] && action(e.target.files[0])}
        />
      </label>
    );
  }
  function add(kind, file) {
    I(layers.length);
    set({
      layers: [
        ...layers,
        {
          kind,
          file,
          start: 0,
          end: total || undefined,
          x: 50,
          y: 50,
          size: kind === "Text" ? 6 : kind === "Border" ? 2 : 30,
          color: "#ffffff",
          alpha: 100,
          font: "Arial",
          angle: 0,
          text: kind === "Sticker" ? "⭐" : "Your title",
        },
      ],
    });
  }
  function update(p) {
    set({ layers: layers.map((x, j) => (i === j ? { ...x, ...p } : x)) });
  }
  function move(j) {
    const a = layers.slice();
    a.splice(i, 1);
    a.splice(j, 0, l);
    I(j);
    set({ layers: a });
  }
  return (
    <div className="tools">
      {tool === "Adjust" && (
        <>
          <button
            onClick={() => set(Object.fromEntries(controls.map((k) => [k, 0])))}
          >
            Reset adjustments
          </button>
          {controls.map((k) =>
            range(
              k,
              k,
              k === "Hue"
                ? -180
                : [
                      "Sharpness",
                      "Noise reduction",
                      "Skin smoothing",
                      "Red eye",
                      "Low light",
                      "Blur",
                      "Vignette",
                      "Monochrome",
                      "Sepia",
                    ].includes(k)
                  ? 0
                  : -100,
              k === "Hue" ? 180 : 100,
              0,
            ),
          )}
        </>
      )}
      {tool === "Filters" && (
        <>
          {select("Look", "filter", filters)}
          {range("Intensity", "intensity", 0, 100, 80)}
        </>
      )}
      {tool === "Background" && !!total && (
        <>
          {select("Isolate", "mode", ["Off", "Person", "Color key"])}
          {s.mode === "Color key" && (
            <>
              {color("Key color", "key", "#00ff00")}
              {range("Tolerance", "tolerance", 0, 440, 70)}
              {range("Edge softness", "edge", 0, 120, 0)}
            </>
          )}
          {range("Feather", "feather", 0, 30, 0)}
          {select("Backdrop", "bg", ["Solid", "Image", "Blur"])}
          {s.bg === "Solid" && color("Fill", "color", "#6843db")}
          {s.bg === "Image" &&
            upload("Choose backdrop", (back) => set({ back }))}
          {range("Backdrop opacity", "opacity", 0, 100, 100)}
          <small>
            Person uses local MediaPipe segmentation. For green screens choose
            Color key. Transparent regions render black in MP4.
          </small>
        </>
      )}
      {tool === "Layers" && (
        <>
          <div className="wrap">
            {[
              "Text",
              "Square",
              "Circle",
              "Border",
              ...(!total ? ["Sticker"] : []),
            ].map((k) => (
              <button key={k} onClick={() => add(k)}>
                + {k}
              </button>
            ))}
            {upload("+ Image", (file) => add("Image", file))}
          </div>
          {l && (
            <>
              <select
                aria-label="Layer"
                value={i}
                onChange={(e) => I(+e.target.value)}
              >
                {layers.map((a, j) => (
                  <option key={j} value={j}>
                    {j + 1}. {a.kind}
                  </option>
                ))}
              </select>
              <div className="wrap">
                <button disabled={!i} onClick={() => move(i - 1)}>
                  Lower
                </button>
                <button
                  disabled={i === layers.length - 1}
                  onClick={() => move(i + 1)}
                >
                  Raise
                </button>
                <button
                  onClick={() =>
                    set({ layers: layers.filter((_, j) => i !== j) })
                  }
                >
                  Remove
                </button>
              </div>
              {l.kind === "Sticker" && (
                <select
                  aria-label="Sticker"
                  value={l.text}
                  onChange={(e) => update({ text: e.target.value })}
                >
                  {["⭐", "❤️", "🌿", "✨", "🔥", "🌸", "🙂"].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              )}
              {l.kind === "Text" && (
                <>
                  <input
                    aria-label="Text"
                    value={l.text}
                    onChange={(e) => update({ text: e.target.value })}
                  />
                  <select
                    aria-label="Font"
                    value={l.font}
                    onChange={(e) => update({ font: e.target.value })}
                  >
                    {[
                      "Arial",
                      "Georgia",
                      "Verdana",
                      "Courier New",
                      "Impact",
                    ].map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </>
              )}
              {!l.file && l.kind !== "Sticker" && (
                <input
                  type="color"
                  aria-label="Layer color"
                  value={l.color}
                  onChange={(e) => update({ color: e.target.value })}
                />
              )}
              {[
                ["Horizontal", "x"],
                ["Vertical", "y"],
                ["Size", "size", 1, 200],
                ["Opacity", "alpha"],
                ["Rotation", "angle", -180, 180],
                ...(total
                  ? [
                      ["Start", "start", 0, l.end, 0.01],
                      ["End", "end", l.start, total, 0.01],
                    ]
                  : []),
              ].map(([label, key, min, max, step]) => (
                <Range
                  key={key}
                  {...{ label, min, max, step }}
                  value={l[key]}
                  set={(v) => update({ [key]: v })}
                />
              ))}
              {!!total && (
                <label>
                  Animation
                  <select
                    value={l.animation || "None"}
                    onChange={(e) => update({ animation: e.target.value })}
                  >
                    {["None", "Fade", "Slide"].map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
