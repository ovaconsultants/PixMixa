import { track, fault } from "./account";
import { useAssistant } from "./Assistant";
import { MessageCircle } from "lucide-react";
import { BackgroundStudio } from "./BackgroundStudio";
import { useSmart, encode, outline } from "./Smart";
import { Sparkles } from "lucide-react";
import { Project } from "./Projects";
import React, { useState, useRef, useEffect, useCallback } from "react";
import { surface, render, bitmap, drawPath, drawCaption } from "./render";
import { Tools, Range } from "./Tools";
import { friendlyError, toast } from "./toast";
import {
  Crop,
  Sliders,
  Layers,
  Scan,
  Palette,
  Image,
  Undo2,
  Redo2,
  Plus,
  Minus,
  RotateCcw,
  RotateCw,
  Maximize,
  Settings2,
} from "lucide-react";
const empty = {
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  angle: 0,
  straight: 0,
  format: "PNG",
  quality: 92,
};
function dimensions(s, img) {
  const a = Math.max(1, Math.round((img.width * s.w) / 100)),
    b = Math.max(1, Math.round((img.height * s.h) / 100));
  return s.angle % 180 ? [b, a] : [a, b];
}
async function paint(img, s, limit, raw = false) {
  const [a, b] = dimensions(s, img),
    w = s.width || a,
    h = s.height || b;
  if (!limit && (w * h > 32000000 || Math.max(w, h) > 12000))
    throw Error("Choose an output up to 32 megapixels and 12000 px per side.");
  const scale = limit ? Math.min(1, limit / Math.max(w, h)) : 1,
    c = surface(w * scale, h * scale),
    g = c.getContext("2d", { willReadFrequently: true });
  g.translate(c.width / 2, c.height / 2);
  g.scale(s.flipX ? -1 : 1, s.flipY ? -1 : 1);
  g.rotate(((s.angle + s.straight) * Math.PI) / 180);
  const [u, v] = s.angle % 180 ? [c.height, c.width] : [c.width, c.height];
  g.imageSmoothingQuality = "high";
  g.drawImage(
    img,
    (img.width * s.x) / 100,
    (img.height * s.y) / 100,
    (img.width * s.w) / 100,
    (img.height * s.h) / 100,
    -u / 2,
    -v / 2,
    u,
    v,
  );
  g.resetTransform();
  return raw ? c : render(c, s);
}
export default function Photo({ initial }) {
  const [file, F] = useState(initial?.state.file),
    [img, A] = useState(null),
    [s, S] = useState(initial?.state.s || empty),
    [past, P] = useState([]),
    [future, N] = useState([]),
    [busy, B] = useState(false),
    [tool, T] = useState("Crop"),
    [brush, D] = useState("Rectangle"),
    [size, H] = useState(5),
    [clip, C] = useState(null);
  const zoom = 10000 / Math.max(s.w, s.h);
  const canvas = useRef(),
    stroke = useRef(),
    base = useRef(),
    uploading = useRef(false);
  const E = useCallback(
    (error) => {
      if (error) {
        const fallback =
          error?.name === "TypeError"
            ? "Could not reach the photo editing service. Check the connection."
            : "The photo operation couldn't be completed.";
        toast.error(
          friendlyError(error, fallback),
        );
      }
    },
    [],
  );
  const group = useRef({});
  const [before, compare] = useState(false),
    [pan, panMode] = useState(false);
  const cropGesture = useRef(null);
  const [refine, changeRefine] = useState("");
  const correcting = tool === "Background" && !!refine;
  const manual = correcting || tool === "Select";

  function commit(next) {
    track(next.bg!==s.bg || next.back!==s.back ? next.bg==="Transparent" ? "BACKGROUND_REMOVE":"BACKGROUND_REPLACE":"IMAGE_EDIT");
    P([...past.slice(-49), s]);
    N([]);
    group.current = {};
    S(next);
  }
  function replace(source, layers = []) {
    commit({ ...empty, format: s.format, quality: s.quality, source, layers });
  }
  function undo() {
    if (!past.length) return;
    group.current = {};
    N([...future, s]);
    S(past.at(-1));
    P(past.slice(0, -1));
    compare(false);
  }
  function redo() {
    if (!future.length) return;
    group.current = {};
    P([...past, s]);
    S(future.at(-1));
    N(future.slice(0, -1));
    compare(false);
  }
  const [chatOpen, showChat] = useState(false);
  const previousTool = useRef("Crop"),
    launcher = useRef(null);
  const chatting = tool === "Assistant";
  function toggleChat() {
    if (chatOpen) {
      showChat(false);
      if (!assistant.locked) T(previousTool.current);
      launcher.current?.focus({ preventScroll: true });
    } else {
      if (!chatting) previousTool.current = tool;
      changeRefine("");
      compare(false);
      panMode(false);
      T("Assistant");
      showChat(true);
      track("AI_ASSISTANT");
    }
  }
  React.useEffect(()=>{if(location.hash==="#assistant" && file && !chatOpen) {toggleChat();history.replaceState(null,"",location.pathname+location.search)}},[file]);
  const assistant = useAssistant({
    base,
    canvas,
    active: chatOpen,
    minimize: toggleChat,
    s,
    img,
    paint,
    empty,
    clearAssistantContext() {
      // Keep the edits, but prevent undo or project reload from reviving old prompts.
      const forget = (state) => {
        if (!state.assistantOps && !state.assistantHistory) return state;
        const { assistantOps, assistantHistory, ...photo } = state;
        return photo;
      };
      S(forget);
      P((stack) => stack.map(forget));
      N((stack) => stack.map(forget));
    },
    apply: commit,
    undo,
    redo,
    past,
    future,
    initial,
    busy,
    compare,
    before,
    panMode,
  });
  useEffect(() => {
    if (!chatOpen) return;
    function escape(e) {
      if (e.key === "Escape") toggleChat();
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [chatOpen, assistant.locked]);
  useEffect(() => {
    if (chatOpen && window.innerWidth <= 850)
      canvas.current?.scrollIntoView({ block: "start" });
  }, [chatOpen, assistant.tapping]);
  const review = assistant.result;
  const smart = useSmart({
    s,
    set,
    replace,
    full: () => paint(img, s),
    raw: () => paint(img, s, 2048, true),
    base,
    canvas,
    tool,
    T,
    busy,
    E,
    C,
    clip,
    size,
    H,
  });
  const editing = !before && !pan;
  function set(p) {
    if(Date.now()-group.current.at>350 || group.current.key!==Object.keys(p).join()) track(p.bg==="Transparent"?"BACKGROUND_REMOVE":p.bg||p.back?"BACKGROUND_REPLACE":"IMAGE_EDIT");
    const key = Object.keys(p).join();
    const now = Date.now();
    if (
      group.current.key !== key ||
      now - group.current.at > 350 ||
      typeof Object.values(p)[0] !== "number" ||
      future.length
    )
      P([...past.slice(-49), s]);
    group.current = { key, at: now };
    N([]);
    const geometry = [
      "angle",
      "flipX",
      "flipY",
      "x",
      "y",
      "straight",
      "w",
      "h",
    ];
    S({
      ...s,
      ...(Object.keys(p).some((k) => geometry.includes(k))
        ? { smart: null }
        : {}),
      ...p,
    });
  }
  function zoomTo(value, anchor = { x: 0.5, y: 0.5 }, origin = s, from = zoom) {
    const requested = Math.max(15, Math.min(300, value));
    let factor = from / requested;
    factor = Math.min(factor, 100 / origin.w, 100 / origin.h);
    const w = origin.w * factor,
      h = origin.h * factor,
      x = Math.max(0, Math.min(100 - w, origin.x + (origin.w - w) * anchor.x)),
      y = Math.max(0, Math.min(100 - h, origin.y + (origin.h - h) * anchor.y));
    set({ x, y, w, h, width: null, height: null });
  }
  function imageRect(canvasEl) {
    const rect = canvasEl.getBoundingClientRect(),
      scale = Math.min(rect.width / canvasEl.width, rect.height / canvasEl.height),
      width = canvasEl.width * scale,
      height = canvasEl.height * scale;
    return {
      left: rect.left + (rect.width - width) / 2,
      top: rect.top + (rect.height - height) / 2,
      width,
      height,
    };
  }
  function cropPointer(e) {
    const canvasEl = e.currentTarget;
    if (e.type === "pointerdown") {
      if (cropGesture.current?.points.size >= 2) return;
      canvasEl.setPointerCapture(e.pointerId);
      const points = cropGesture.current?.points || new Map();
      points.set(e.pointerId, { x: e.clientX, y: e.clientY });
      cropGesture.current = {
        points,
        last: { x: e.clientX, y: e.clientY },
        startS: { ...s },
        startZoom: zoom,
        startMid: null,
        startDistance: null,
      };
      if (points.size === 2) {
        const [a, b] = points.values();
        cropGesture.current.startMid = {
          x: (a.x + b.x) / 2,
          y: (a.y + b.y) / 2,
        };
        cropGesture.current.startDistance = Math.max(
          1,
          Math.hypot(a.x - b.x, a.y - b.y),
        );
      }
      return;
    }
    const gesture = cropGesture.current;
    if (!gesture) return;
    if (e.type === "pointerup" || e.type === "pointercancel") {
      gesture.points.delete(e.pointerId);
      if (!gesture.points.size) {
        cropGesture.current = null;
        return;
      }
      gesture.last = gesture.points.values().next().value;
      gesture.startS = { ...s };
      gesture.startZoom = zoom;
      gesture.startMid = null;
      gesture.startDistance = null;
      return;
    }
    gesture.points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const rect = imageRect(canvasEl);
    if (gesture.points.size >= 2) {
      const [a, b] = gesture.points.values(),
        midpoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        distance = Math.hypot(a.x - b.x, a.y - b.y),
        anchor = {
          x: (gesture.startMid.x - rect.left) / rect.width,
          y: (gesture.startMid.y - rect.top) / rect.height,
        },
        requested = Math.max(
          15,
          Math.min(300, gesture.startZoom * (distance / gesture.startDistance)),
        );
      const factor = Math.min(
        gesture.startZoom / requested,
        100 / gesture.startS.w,
        100 / gesture.startS.h,
      );
      const w = gesture.startS.w * factor,
        h = gesture.startS.h * factor;
      set({
        x: Math.max(
          0,
          Math.min(
            100 - w,
            gesture.startS.x +
              (gesture.startS.w - w) * anchor.x -
              ((midpoint.x - gesture.startMid.x) / rect.width) *
                gesture.startS.w,
          ),
        ),
        y: Math.max(
          0,
          Math.min(
            100 - h,
            gesture.startS.y +
              (gesture.startS.h - h) * anchor.y -
              ((midpoint.y - gesture.startMid.y) / rect.height) *
                gesture.startS.h,
          ),
        ),
        w,
        h,
        width: null,
        height: null,
      });
    } else {
      const point = gesture.points.values().next().value,
        dx = point.x - gesture.last.x,
        dy = point.y - gesture.last.y;
      gesture.last = point;
      set({
        x: Math.max(0, Math.min(100 - s.w, s.x - (dx / rect.width) * s.w)),
        y: Math.max(0, Math.min(100 - s.h, s.y - (dy / rect.height) * s.h)),
      });
    }
  }
  useEffect(() => {
    if (!file) return;
    let live = true;
    base.current = null;
    A(null);
    bitmap(s.source || file)
      .then((x) => {
        if (live) {
          A(x);
          if (uploading.current) {
            uploading.current = false;
            toast.success("Image uploaded successfully.");
          }
        }
      })
      .catch(() => {
        if (live) {
          uploading.current = false;
          E("Could not decode this image.");
        }
      });
    return () => {
      live = false;
    };
  }, [file, s.source]);
  useEffect(() => {
    if (!img) return;
    let live = true;
    B(true);
    E("");
    const id = requestAnimationFrame(async () => {
      try {
        const c =
          review && !before
            ? review.preview
            : before && !review
              ? await paint(await bitmap(file), empty, 1152)
              : await paint(
                  img,
                  correcting ? { ...s, maskPreview: true } : s,
                  1152,
                  correcting && (!s.mode || s.mode === "Off"),
                );
        if (!live) return;
        base.current = c;
        if (!review && !before && !correcting) assistant.analyze(c);
        const dest = canvas.current;
        dest.width = c.width;
        dest.height = c.height;
        dest.style.setProperty("--ratio", c.width / c.height);
        const g = dest.getContext("2d");
        g.drawImage(c, 0, 0);
      } catch (e) {
      fault("PROCESSING");
        if (live) E(e);
      } finally {
        if (live) B(false);
      }
    });
    return () => {
      live = false;
      cancelAnimationFrame(id);
    };
  }, [s, img, before, correcting, review]);
  useEffect(() => {
    if (!canvas.current || busy || !base.current) return;
    const g = canvas.current.getContext("2d");
    g.globalAlpha = 1;
    g.clearRect(0, 0, g.canvas.width, g.canvas.height);
    g.drawImage(base.current, 0, 0);
    if (!before && assistant.caption) drawCaption(g, assistant.caption);
    if (!before && tool === "Select" && s.path) {
      g.globalAlpha = 0.42;
      drawPath(g, s.path);
    }
    if (!before && tool === "AI tools" && s.smart) {
      let live = true;
      const overlay = surface(g.canvas.width, g.canvas.height);
      outline(overlay.getContext("2d"), s.smart)
        .then(() => {
          if (live) g.drawImage(overlay, 0, 0);
        })
        .catch(E);
      return () => {
        live = false;
      };
    }
  }, [tool, s.path, s.smart, busy, before, smart.job, assistant.caption]);
  useEffect(() => {
    const canvasEl = canvas.current,
      frame = canvasEl?.parentElement;
    if (!canvasEl || !frame) return;
    function fitCanvas() {
      const scale = Math.min(
        frame.clientWidth / canvasEl.width,
        frame.clientHeight / canvasEl.height,
      );
      if (!Number.isFinite(scale) || scale <= 0) return;
      canvasEl.style.width = canvasEl.width * scale + "px";
      canvasEl.style.height = canvasEl.height * scale + "px";
    }
    const observer = new ResizeObserver(fitCanvas);
    observer.observe(frame);
    fitCanvas();
    return () => observer.disconnect();
  }, [img, busy, before, correcting, review]);
  useEffect(() => {
    const canvasEl = canvas.current;
    if (!canvasEl || tool !== "Crop" || before || pan || assistant.tapping)
      return;
    function wheel(e) {
      e.preventDefault();
      const rect = imageRect(canvasEl);
      zoomTo(zoom * Math.exp(-e.deltaY * 0.002), {
        x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
      });
    }
    canvasEl.addEventListener("wheel", wheel, { passive: false });
    return () => canvasEl.removeEventListener("wheel", wheel);
  }, [tool, before, pan, assistant.tapping, zoom, s]);
  async function save() {
    B(true);
    try {
      const c = await paint(img, s),
        a = document.createElement("a");
      if (s.format === "JPG") {
        const g = c.getContext("2d");
        g.globalCompositeOperation = "destination-over";
        g.fillStyle = "white";
        g.fillRect(0, 0, c.width, c.height);
      }
      const blob = await encode(
        c,
        "image/" + (s.format === "JPG" ? "jpeg" : s.format.toLowerCase()),
        s.quality / 100,
      );
      a.href = URL.createObjectURL(blob);
      a.download = "PixMixa." + s.format.toLowerCase();
      a.click();
      track("FILE_EXPORT");
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      toast.success("Image export is ready.");
    } catch (e) {
      fault("PROCESSING");
      E(e);
    } finally {
      B(false);
    }
  }
  function pointer(e) {
    if (!base.current || busy) return;
    const c = e.currentTarget,
      r = c.getBoundingClientRect(),
      x = (e.clientX - r.left) / r.width,
      y = (e.clientY - r.top) / r.height;
    if (e.type === "pointerdown") {
      if (correcting && ["Person", "Object"].includes(refine))
        return smart.keepSubject(refine === "Person", x, y);
      if (!correcting && brush === "Magic wand") {
        let rgb = base.current
          .getContext("2d")
          .getImageData(x * c.width, y * c.height, 1, 1).data;
        set({
          mode: "Color key",
          key:
            "#" +
            Array.from(rgb.slice(0, 3), (n) =>
              n.toString(16).padStart(2, "0"),
            ).join(""),
        });
        T("Background");
        return;
      }
      c.setPointerCapture(e.pointerId);
      stroke.current = { tool: correcting ? refine : brush, size, points: [] };
    }
    const p = stroke.current;
    if (!p) return;
    if (p.points.at(-1)?.[0] !== x || p.points.at(-1)?.[1] !== y)
      p.points.push([x, y]);
    if (e.type === "pointerup") {
      stroke.current = null;
      if (["Erase", "Restore"].includes(p.tool))
        set({
          ...(correcting && (!s.mode || s.mode === "Off")
            ? { mode: "Paint" }
            : {}),
          marks: [...(s.marks || []), p],
        });
      else set({ path: p });
    } else {
      const g = c.getContext("2d");
      g.clearRect(0, 0, c.width, c.height);
      g.globalAlpha = 1;
      g.drawImage(base.current, 0, 0);
      g.globalAlpha = 0.5;
      drawPath(g, p);
    }
  }
  const removal = () => ({
    marks: [...(s.marks || []), s.path],
    path: null,
    mode: s.mode === "Selection" ? "Off" : s.mode,
  });
  async function copy(cut) {
    try {
      const c = await paint(img, s),
        g = c.getContext("2d"),
        m = surface(c.width, c.height);
      drawPath(m.getContext("2d"), s.path);
      g.globalCompositeOperation = "destination-in";
      g.drawImage(m, 0, 0);
      C(await encode(c));
      if (cut) set(removal());
    } catch (e) {
      fault("PROCESSING");
      E(e);
    }
  }
  async function enhance() {
    track("ENHANCE");
    const c = surface(96, 96),
      g = c.getContext("2d");
    g.drawImage(img, 0, 0, 96, 96);
    let d = g.getImageData(0, 0, 96, 96).data,
      sum = 0,
      cast = 0;
    for (let i = 0; i < d.length; i += 4) {
      sum += d[i] + d[i + 1] + d[i + 2];
      cast += d[i + 2] - d[i];
    }
    set({
      Exposure: Math.round((125 - sum / (96 * 96 * 3)) * 0.45),
      "White balance": Math.round(cast / (96 * 96 * 4)),
      Contrast: 10,
      Vibrance: 15,
      Sharpness: 12,
      "Noise reduction": 10,
    });
  }
  const [w, h] = img ? dimensions(s, img) : [0, 0];
  const open = (
    <label className="pick">
      Open photo
      <input
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          if (e.target.files[0]) {
            changeRefine("");
            assistant.reset();
            uploading.current = true;
            F(e.target.files[0]);
            track("IMAGE_UPLOAD");
            e.target.value = "";
            S(empty);
            P([]);
            N([]);
            compare(false);
            panMode(false);
            E("");
          }
        }}
      />
    </label>
  );
  return (
    <main className="photoStudio">
      {smart.job && (
        <div role="status" className="aiStatus">
          <progress />
          {smart.job}
          <button onClick={smart.cancel}>Cancel</button>
        </div>
      )}
      <div inert={!!smart.job}>
        <div
          className="intro wrap"
          inert={assistant.locked || assistant.recording}
        >
          <h1>Photo editor</h1>
          {open}
          {img && (
            <>
              <button title="Undo" disabled={!past.length} onClick={undo}>
                <Undo2 />
              </button>
              <button title="Redo" disabled={!future.length} onClick={redo}>
                <Redo2 />
              </button>
              <button
                type="button"
                title="Reset all edits"
                aria-label="Reset all edits"
                onClick={() => {
                  P([...past, s]);
                  N([]);
                  changeRefine("");
                  S(empty);
                  compare(false);
                  panMode(false);
                }}
              >
                <RotateCcw size={18} />
              </button>
              <button disabled={busy} onClick={save}>
                Export {s.format}
              </button>
            </>
          )}
        </div>
        {file && (
          <Project
            type="photo"
            initial={initial}
            state={{ file, s, chat: assistant.messages }}
            ready={!!img && !busy && !assistant.locked}
          />
        )}
        {!img ? (
          <div className="blank">
            <Image size={52} />
            <h2>Start with a photo</h2>Open a PNG, JPG or WebP above to begin.
          </div>
        ) : (
          <div className="desk">
            <aside className="railTools" inert={assistant.locked}>
              {[
                [Sparkles, "AI tools"],
                [Crop, "Crop"],
                [Sliders, "Adjust"],
                [Palette, "Filters"],
                [Image, "Background"],
                [Scan, "Select"],
                [Layers, "Layers"],
              ].map(([Icon, k]) => (
                <button
                  key={k}
                  aria-pressed={tool === k}
                  onClick={() => {
                    changeRefine("");
                    showChat(false);
                    T(k);
                    compare(false);
                    panMode(false);
                  }}
                >
                  <Icon size={19} />
                  {k}
                </button>
              ))}
            </aside>
            <div className="stage">
              <div>
                <canvas
                  ref={canvas}
                  style={{
                    touchAction:
                      (tool === "Crop" && !before) ||
                      manual ||
                      assistant.tapping ||
                      tool === "AI tools"
                        ? "none"
                        : "auto",
                    cursor: pan
                      ? "grab"
                      : tool === "Crop" && !before
                        ? "grab"
                        : correcting || assistant.tapping || tool === "AI tools"
                        ? "crosshair"
                        : "auto",
                  }}
                  {...(assistant.tapping
                    ? assistant.selectionEvents || {
                        onPointerDown: assistant.tap,
                      }
                    : editing && tool === "Crop"
                      ? {
                          onPointerDown: cropPointer,
                          onPointerMove: cropPointer,
                          onPointerUp: cropPointer,
                          onPointerCancel: cropPointer,
                        }
                      : editing && tool === "AI tools"
                        ? {
                            onPointerDown: smart.pointer,
                            onPointerMove: smart.pointer,
                            onPointerUp: smart.pointer,
                            onPointerCancel: smart.cancelStroke,
                          }
                        : editing && manual
                          ? {
                              onPointerDown: pointer,
                              onPointerMove: pointer,
                              onPointerUp: pointer,
                              onPointerCancel: () => {
                                stroke.current = null;
                              },
                            }
                          : {})}
                />
                <div
                  className="photoToolbar"
                  role="toolbar"
                  aria-label="Image controls"
                >
                  <button
                    type="button"
                    title="Zoom in"
                    aria-label="Zoom in"
                    onClick={() => zoomTo(zoom + 10)}
                  >
                    <Plus />
                  </button>
                  <button
                    type="button"
                    title="Zoom out"
                    aria-label="Zoom out"
                    onClick={() => zoomTo(zoom - 10)}
                  >
                    <Minus />
                  </button>
                  <button
                    type="button"
                    title="Reset image position and zoom"
                    aria-label="Reset image position and zoom"
                    onClick={() => {
                      set({
                        x: 0,
                        y: 0,
                        w: 100,
                        h: 100,
                        width: null,
                        height: null,
                      });
                    }}
                  >
                    <Undo2 />
                  </button>
                  <button
                    type="button"
                    title="Rotate left"
                    aria-label="Rotate left"
                    onClick={() =>
                      set({
                        angle: (s.angle + 270) % 360,
                        width: s.height,
                        height: s.width,
                      })
                    }
                  >
                    <RotateCcw />
                  </button>
                  <button
                    type="button"
                    title="Rotate right"
                    aria-label="Rotate right"
                    onClick={() =>
                      set({
                        angle: (s.angle + 90) % 360,
                        width: s.height,
                        height: s.width,
                      })
                    }
                  >
                    <RotateCw />
                  </button>
                  <button
                    type="button"
                    title="Fit to screen"
                    aria-label="Fit to screen"
                    onClick={() => zoomTo(100)}
                  >
                    <Maximize />
                  </button>
                  <output className="zoomPercent" aria-live="polite">
                    {Math.round(zoom)}%
                  </output>
                  <details className="zoomSettings">
                    <summary title="Zoom settings" aria-label="Zoom settings">
                      <Settings2 />
                    </summary>
                    <Range
                      label="Zoom"
                      value={Math.round(zoom)}
                      min={15}
                      max={300}
                      set={(value) => zoomTo(value)}
                    />
                  </details>
                </div>
              </div>
              <footer className="wrap">
                <button
                  disabled={assistant.locked && !review}
                  aria-pressed={before}
                  onClick={() => compare(!before)}
                >
                  {before ? "Show edits" : "Before"}
                </button>
              </footer>
              {busy && <progress aria-label="Rendering" />}
            </div>
            <button
              ref={launcher}
              type="button"
              className="chatLauncher"
              aria-label="Assistant"
              title={chatOpen ? "Minimize assistant" : "PixMixa AI Assistant"}
              aria-expanded={chatOpen}
              aria-controls={chatting ? "photoChat" : undefined}
              onClick={toggleChat}
            >
              <MessageCircle size={25} strokeWidth={2.1} />
              {assistant.locked && !chatOpen && <span />}
            </button>
            <aside
              className={chatting ? "panel floatingChat" : "panel"}
              id={chatting ? "photoChat" : undefined}
              hidden={chatting && !chatOpen}
              aria-label={chatting ? "PixMixa AI Assistant" : undefined}
              inert={!chatting && before && !review}
            >
              {!chatting && before && !review && (
                <small>Choose Show edits to resume editing.</small>
              )}
              {chatting ? (
                assistant.panel
              ) : (
                <>
                  <h2>
                    {tool === "Background" ? "AI Background Studio" : tool}
                  </h2>
                  {tool === "AI tools" && smart.panel}
                  {tool === "Background" && (
                    <BackgroundStudio
                      {...{
                        s,
                        set,
                        smart,
                        refine,
                        changeRefine,
                        size,
                        H,
                        busy,
                      }}
                    />
                  )}
                  {tool === "Crop" && (
                    <div className="tools">
                      <div className="wrap">
                        {["1:1", "4:3", "16:9", "9:16"].map((k) => (
                          <button
                            key={k}
                            onClick={() => {
                              let [a, b] = k.split(":"),
                                r = ((a / b) * img.height) / img.width,
                                u = Math.min(100, 100 * r),
                                v = Math.min(100, 100 / r);
                              set({
                                w: u,
                                h: v,
                                x: (100 - u) / 2,
                                y: (100 - v) / 2,
                                width: null,
                                height: null,
                              });
                            }}
                          >
                            {k}
                          </button>
                        ))}
                      </div>
                      <details>
                        <summary>Crop settings</summary>
                        {[
                          ["Crop width", "w"],
                          ["Crop height", "h"],
                          ["Left", "x"],
                          ["Top", "y"],
                          ["Straighten", "straight"],
                        ].map(([label, k]) => (
                          <Range
                            key={k}
                            label={label}
                            value={s[k]}
                            min={
                              k === "straight"
                                ? -45
                                : ["w", "h"].includes(k)
                                  ? 1
                                  : 0
                            }
                            max={
                              k === "x"
                                ? 100 - s.w
                                : k === "y"
                                  ? 100 - s.h
                                  : k === "straight"
                                    ? 45
                                    : 100
                            }
                            step={0.1}
                            set={(v) =>
                              set({
                                [k]: v,
                                ...(k === "w"
                                  ? { x: Math.min(s.x, 100 - v) }
                                  : k === "h"
                                    ? { y: Math.min(s.y, 100 - v) }
                                    : {}),
                              })
                            }
                          />
                        ))}
                      </details>
                      <div className="wrap">
                        {["X", "Y"].map((k) => (
                          <button
                            key={k}
                            onClick={() =>
                              set({ ["flip" + k]: !s["flip" + k] })
                            }
                          >
                            Flip {k}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {tool === "Adjust" && (
                    <div className="wrap">
                      <button onClick={enhance}>Auto-enhance</button>
                      <button onClick={() => smart.apply("AI enhance")}>
                        AI enhance
                      </button>
                      <small>
                        AI uses the PixMixa server and merges visible layers.
                        Undo restores them.
                      </small>
                      <button onClick={() => smart.apply("AI upscale 2×")}>
                        AI upscale 2×
                      </button>
                    </div>
                  )}
                  {tool === "Select" && (
                    <div className="tools">
                      <select
                        aria-label="Selection tool"
                        value={brush}
                        onChange={(e) => D(e.target.value)}
                      >
                        {[
                          "Rectangle",
                          "Freehand",
                          "Brush",
                          "Magic wand",
                          "Erase",
                          "Restore",
                        ].map((k) => (
                          <option key={k}>{k}</option>
                        ))}
                      </select>
                      <small>
                        {brush === "Magic wand"
                          ? "Tap a background color to remove matching pixels."
                          : "Draw on the photo. White indicates the selection."}
                      </small>
                      <Range label="Brush size" min={1} value={size} set={H} />
                      {s.path && (
                        <div className="wrap">
                          <button
                            onClick={() => {
                              set({ mode: "Selection" });
                              T("Background");
                            }}
                          >
                            Keep selection
                          </button>
                          <button onClick={smart.useSelection}>
                            Refine in AI tools
                          </button>
                          <button onClick={() => set(removal())}>
                            Erase selection
                          </button>
                          <button onClick={() => copy(false)}>Copy</button>
                          <button onClick={() => copy(true)}>Cut</button>
                          <button
                            onClick={() =>
                              set({
                                path: null,
                                mode: s.mode === "Selection" ? "Off" : s.mode,
                              })
                            }
                          >
                            Deselect
                          </button>
                        </div>
                      )}
                      {clip && (
                        <button
                          onClick={() => {
                            set({
                              layers: [
                                ...(s.layers || []),
                                {
                                  kind: "Cutout",
                                  file: clip,
                                  x: 50,
                                  y: 50,
                                  size: 100,
                                  angle: 0,
                                  alpha: 100,
                                },
                              ],
                            });
                            T("Layers");
                          }}
                        >
                          Paste as layer
                        </button>
                      )}
                    </div>
                  )}
                  <Tools {...{ tool, s, set }} />
                  <details className="tools" open>
                    <summary>Output</summary>
                    {[
                      ["Width", "width", w],
                      ["Height", "height", h],
                    ].map(([label, key, n]) => (
                      <label key={key}>
                        {label}
                        <input
                          type="number"
                          min="1"
                          max="12000"
                          value={s[key] ?? n}
                          onChange={(e) =>
                            set({
                              [key]: Math.max(1, Math.round(+e.target.value)),
                            })
                          }
                        />
                      </label>
                    ))}
                    <select
                      aria-label="File format"
                      value={s.format}
                      onChange={(e) => set({ format: e.target.value })}
                    >
                      <option>PNG</option>
                      <option>JPG</option>
                      <option>WebP</option>
                    </select>
                    {s.format !== "PNG" && (
                      <Range
                        label="Quality"
                        min={1}
                        value={s.quality}
                        set={(quality) => set({ quality })}
                      />
                    )}
                  </details>
                </>
              )}
            </aside>
          </div>
        )}
      </div>
    </main>
  );
}
