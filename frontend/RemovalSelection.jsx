import React, { useEffect, useRef, useState } from "react";
import { bitmap, surface } from "./render";
import { request, encode } from "./Smart";

function paintRegions(regions, source, highlight) {
  const mask = surface(source.width, source.height),
    g = mask.getContext("2d");
  g.fillStyle = "white";
  for (const region of regions) {
    if (region.image) g.drawImage(region.image, 0, 0, mask.width, mask.height);
    else
      g.fillRect(
        region.x * mask.width,
        region.y * mask.height,
        region.w * mask.width,
        region.h * mask.height,
      );
  }
  if (highlight) {
    g.globalCompositeOperation = "source-in";
    g.fillStyle = "#8954ff";
    g.fillRect(0, 0, mask.width, mask.height);
  }
  return mask;
}

export function useRemovalSelection(base, canvas, enabled, busy, onPreview) {
  const [regions, setRegions] = useState([]),
    [working, setWorking] = useState(""),
    [error, setError] = useState("");
  const task = useRef(null),
    anchor = useRef(null);
  function clear() {
    task.current?.abort();
    task.current = null;
    anchor.current = null;
    setWorking("");
    setError("");
    setRegions([]);
  }
  function draw(items) {
    const src = base.current,
      dest = canvas.current;
    if (!src || !dest) return;
    const g = dest.getContext("2d");
    g.save();
    g.clearRect(0, 0, dest.width, dest.height);
    g.drawImage(src, 0, 0);
    if (items.length) {
      g.globalAlpha = 0.54;
      g.drawImage(paintRegions(items, src, true), 0, 0);
    }
    g.restore();
  }
  useEffect(() => {
    if (!enabled) return;
    if (!busy) draw(regions);
    return () => draw([]);
  }, [enabled, busy, regions]);
  useEffect(() => () => task.current?.abort(), []);
  async function run(label, action) {
    if (busy || task.current) return;
    const job = new AbortController();
    task.current = job;
    setWorking(label);
    setError("");
    try {
      await action(job.signal);
    } catch (e) {
      if (!job.signal.aborted)
        setError(e.message + " Try dragging a box around the area.");
    } finally {
      if (task.current === job) {
        task.current = null;
        setWorking("");
      }
    }
  }
  function pointer(e) {
    if (busy || task.current || !e.isPrimary) return;
    const r = e.currentTarget.getBoundingClientRect();
    const clamp = (n) => Math.max(0, Math.min(1, n));
    const x = clamp((e.clientX - r.left) / r.width),
      y = clamp((e.clientY - r.top) / r.height);
    if (e.type === "pointerdown") {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      anchor.current = { x, y };
      setError("");
      return;
    }
    const start = anchor.current;
    if (!start) return;
    const box = {
      x: Math.min(start.x, x),
      y: Math.min(start.y, y),
      w: Math.abs(x - start.x),
      h: Math.abs(y - start.y),
    };
    const dragged = box.w * r.width >= 4 && box.h * r.height >= 4;
    if (e.type === "pointermove") {
      if (dragged) draw([...regions, box]);
      return;
    }
    anchor.current = null;
    draw(regions);
    if (e.type !== "pointerup") return;
    if (dragged) {
      setRegions((prev) => [...prev, box]);
      return;
    }
    run("Finding object...", async (signal) => {
      const image = await bitmap(
        await request("select", base.current, signal, null, x, y),
      );
      signal.throwIfAborted();
      setRegions((prev) => [...prev, { image }]);
    });
  }
  function preview() {
    run("Preparing selection...", async (signal) => {
      const mask = await encode(paintRegions(regions, base.current, false));
      signal.throwIfAborted();
      onPreview(mask);
    });
  }
  const disabled = busy || !!working || !regions.length;
  return {
    clear,
    events: {
      onPointerDown: pointer,
      onPointerMove: pointer,
      onPointerUp: pointer,
      onPointerCancel: pointer,
    },
    controls: (
      <div className="assistantReview">
        <strong>Select objects to remove</strong>
        <small>
          Tap an object or drag a box around it. Add more areas as needed.
          Purple shows what will be removed.
        </small>
        <span role="status">
          {working ||
            (regions.length
              ? regions.length + " selected"
              : "Select on the photo")}
        </span>
        {error && <small role="alert">{error}</small>}
        <div className="wrap">
          <button
            disabled={disabled}
            onClick={() => setRegions(regions.slice(0, -1))}
          >
            Undo selection
          </button>
          <button disabled={disabled} onClick={clear}>
            Clear
          </button>
        </div>
        <button
          className="assistantPrimary"
          disabled={disabled}
          onClick={preview}
        >
          Preview removal
        </button>
      </div>
    ),
  };
}
