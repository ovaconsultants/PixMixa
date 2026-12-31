import React, { useRef, useEffect } from "react";
import { Tools, Range } from "./Tools";
import { surface } from "./render";
import { decorate,dissolveFrames } from "./video";
import { lengthOf } from "./clips.mjs";
export function Monitor({ source,player, s, clips, position, fail }) {
  const ref = useRef(),
    clock = useRef(position);
  clock.current = position;
  useEffect(() => {
    const frames=dissolveFrames(source)
    let live = true,
      id,
      last = -1;
    async function draw() {
      const video = player.current;
      if (!live) return;
      if (
        video?.readyState >= 2 &&
        !video.seeking &&
        video.currentTime !== last
      ) {
        last = video.currentTime;
        try {
          const ratio = Math.min(1, 900 / video.videoWidth);
          const c = surface(
            video.videoWidth * ratio,
            video.videoHeight * ratio,
          );
          c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
          await decorate(c, s, clock.current, clips,frames);
          if (!live) return;
          const out = ref.current;
          out.width = c.width;
          out.height = c.height;
          out.getContext("2d").drawImage(c, 0, 0);
        } catch (e) {
          if (live) fail(e.message);
          return;
        }
      }
      if (live) id = requestAnimationFrame(draw);
    }
    draw();
    return () => {
      live = false;
      frames.close();cancelAnimationFrame(id);
    };
  }, [player, s, clips, fail,source]);
  return <canvas ref={ref} />;
}
export function Visuals({ s, set, total, tool, T, index }) {
  const [one, O] = React.useState(false);
  const scoped = one && ["Adjust", "Filters"].includes(tool);
  return (
    <details className="tools">
      <summary>Visuals & export settings</summary>
      <div className="wrap">
        {["Adjust", "Filters", "Background", "Layers", "Motion", "Output"].map(
          (k) => (
            <button key={k} aria-pressed={k === tool} onClick={() => T(k)}>
              {k}
            </button>
          ),
        )}
      </div>
      {["Adjust", "Filters"].includes(tool) && (
        <label>
          <input
            type="checkbox"
            checked={one}
            onChange={(e) => O(e.target.checked)}
          />
          Only clip {index + 1}
        </label>
      )}
      <Tools
        tool={tool}
        total={total}
        s={scoped ? { ...s, ...s.local?.[index] } : s}
        set={(patch) =>
          set(
            scoped
              ? {
                  local: {
                    ...s.local,
                    [index]: { ...s.local?.[index], ...patch },
                  },
                }
              : patch,
          )
        }
      />
      {tool === "Motion" && (
        <>
          <label>
            Transition at clip edges (Dissolve needs a split)
            <select
              value={s.transition || "None"}
              onChange={(e) => set({ transition: e.target.value })}
            >
              {["None", "Fade",...(total&&index>=0?["Dissolve"]:[]), "Wipe", "Slide", "Zoom", "Blur"].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <Range
            label="Seconds"
            min={0.1}
            step={0.1}
            max={3}
            value={s.duration || 0.5}
            set={(duration) => set({ duration })}
          />
          <label>
            Motion
            <select
              value={s.motion || "None"}
              onChange={(e) => set({ motion: e.target.value })}
            >
              {["None", "Zoom in", "Zoom out", "Pan", "Shake"].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <Range
            label="Amount"
            value={s.amount ?? 25}
            set={(amount) => set({ amount })}
          />
        </>
      )}
      {tool === "Output" &&
        [
          ["Format", "format", ["MP4", "WebM"]],
          ["Long edge (px)", "edgeSize", ["Source", "1280", "1920", "3840"]],
          ["Frame rate", "fps", ["Source", "24", "25", "30", "60"]],
          ["Quality", "quality", ["Medium", "Compact", "High"]],
        ].map(([label, key, items]) => (
          <label key={key}>
            {label}
            <select
              value={s[key] || items[0]}
              onChange={(e) =>
                set({
                  [key]: e.target.value === "Source" ? null : e.target.value,
                })
              }
            >
              {items.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
        ))}
      <button onClick={() => set(null)}>
        Clear visuals and output settings
      </button>
    </details>
  );
}
export function Sequence({
  visual,
  clips,
  seek,
  position,
  total,
  edit,
  update,
  assemble,
  index,
  rate,
  speed,
  step,
}) {
  const next = clips.slice(),
    [a, b] = next[index],
    offset = lengthOf(next.slice(0, index)),
    point = a + position - offset;
  function commit(list, order = list.map((c) => clips.indexOf(c))) {
    const local = visual.local;
    const mapped = local
      ? Object.fromEntries(order.map((k, i) => [i, local[k]]))
      : undefined;
    update(
      {
        clips: list,
        selection: null,
        past: [
          ...(edit.past || []),
          { clips, position, selection: edit.selection, local },
        ],
        future: [],
      },
      0,
      mapped,
    );
  }
  function swap(i) {
    [next[i], next[index]] = [next[index], next[i]];
    commit(next);
  }
  return (
    <div className="sequence">
      <div className="wrap">
        <button onClick={() => seek(Math.max(0, position - step))}>
          - Frame
        </button>
        <button onClick={() => seek(Math.min(total, position + step))}>
          + Frame
        </button>
        <select
          aria-label="Preview speed"
          value={rate}
          onChange={(e) => speed(+e.target.value)}
        >
          {[0.5, 1, 1.5, 2].map((n) => (
            <option key={n} value={n}>
              {n}x preview
            </option>
          ))}
        </select>
        <button
          disabled={point - a < 0.05 || b - point < 0.05 || clips.length >= 32}
          onClick={() => {
            next.splice(index, 1, [a, point], [point, b]);
            commit(
              next,
              next.map((c) => (clips.includes(c) ? clips.indexOf(c) : index)),
            );
          }}
        >
          Split
        </button>
        <button
          disabled={clips.length >= 32}
          onClick={() => {
            next.splice(index, 0, [a, b]);
            commit(
              next,
              next.map((c) => (clips.includes(c) ? clips.indexOf(c) : index)),
            );
          }}
        >
          Duplicate
        </button>
        <button
          disabled={clips.length === 1}
          onClick={() => commit(next.filter((_, i) => i !== index))}
        >
          Delete clip
        </button>
        <button disabled={!index} onClick={() => swap(index - 1)}>
          Earlier
        </button>
        <button
          disabled={index === clips.length - 1}
          onClick={() => swap(index + 1)}
        >
          Later
        </button>
      </div>
      <div className="strip">
        {clips.map(([a, b], i) => (
          <button
            key={i}
            style={{ flex: b - a }}
            aria-pressed={i === index}
            onClick={() => seek(lengthOf(clips.slice(0, i)) + 0.001)}
          >
            Clip {i + 1}
          </button>
        ))}
      </div>
      {visual.layers?.map(
        (layer, i) =>
          layer.start < total && (
            <div key={i} className="layerTrack">
              <button
                style={{
                  marginLeft: (100 * layer.start) / total + "%",
                  width:
                    (100 * (Math.min(layer.end, total) - layer.start)) / total +
                    "%",
                }}
                onClick={() => seek(layer.start)}
                title={"Seek to " + layer.start + "s"}
              >
                {layer.kind === "Text" ? layer.text : layer.kind}
              </button>
            </div>
          ),
      )}
      <details>
        <summary>Merge or retime footage</summary>
        <small>
          Creates a new source from the current cuts. This resets cut history
          and per-clip adjustments. Music stays on its own clock.
        </small>
        <div className="wrap">
          <label className="pick">
            Append video
            <input
              type="file"
              accept=".mp4,.mov,.webm"
              onChange={(e) => e.target.files[0] && assemble(e.target.files[0])}
            />
          </label>
          <button onClick={() => assemble(null, 0.5)}>Half speed</button>
          <button onClick={() => assemble(null, 2)}>Double speed</button>
          <button disabled={total > 15} onClick={() => assemble(null, 1, true)}>
            Reverse (up to 15s)
          </button>
        </div>
      </details>
    </div>
  );
}
