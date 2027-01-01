import { cropFrame, dragPhoto } from "./passportMotion.mjs";
import React, { useLayoutEffect, useRef } from "react";

const bound = (n, max) => Math.min(max, Math.max(0, n));

// Work in the rotated original's pixel coordinates. The saved pose is the
// same normalized transform used by the print renderer and the zoom controls.
export default function PassportCrop({ image, pose, setPose, ratio }) {
  const ref = useRef(),
    drag = useRef();
  const frame = cropFrame(image, pose, ratio);
  const { W, H, maxWidth, w, h } = frame;
  const x = ((W - w) * (1 - pose.x)) / 2,
    y = ((H - h) * (1 - pose.y)) / 2;
  useLayoutEffect(() => {
    const canvas = ref.current;
    const scale = Math.min(1, 1200 / Math.max(W, H));
    canvas.width = Math.max(1, Math.round(W * scale));
    canvas.height = Math.max(1, Math.round(H * scale));
    const ctx = canvas.getContext("2d");
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((pose.angle * Math.PI) / 180);
    ctx.scale(scale, scale);
    ctx.drawImage(image, -image.width / 2, -image.height / 2);
  }, [image, pose.angle, W, H]);
  function start(e) {
    if (!e.isPrimary || e.button !== 0) return;
    const rect = ref.current.getBoundingClientRect();
    const corner = e.target.dataset.corner;
    const sx = corner?.includes("e") ? 1 : -1,
      sy = corner?.includes("s") ? 1 : -1;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      id: e.pointerId,
      corner,
      sx,
      sy,
      rect,
      left: e.clientX,
      top: e.clientY,
      pose,
      frame,
      w,
      anchorX: sx > 0 ? x : x + w,
      anchorY: sy > 0 ? y : y + h,
    };
  }
  function move(e) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.corner) return setPose(dragPhoto(d, e, true));
    const dx = ((e.clientX - d.left) * W) / d.rect.width;
    const dy = ((e.clientY - d.top) * H) / d.rect.height;
    const { anchorX, anchorY, sx, sy } = d;
    const limit = Math.min(
      sx > 0 ? W - anchorX : anchorX,
      (sy > 0 ? H - anchorY : anchorY) * ratio,
    );
    const delta = (sx * dx + (sy * dy) / ratio) / (1 + 1 / (ratio * ratio));
    const width = Math.max(maxWidth / 6, Math.min(limit, d.w + delta));
    const left = sx > 0 ? anchorX : anchorX - width;
    const top = sy > 0 ? anchorY : anchorY - width / ratio;
    const normalized = (offset, room) =>
      room < 1e-6 ? 0 : 1 - (2 * bound(offset, room)) / room;
    setPose({
      angle: pose.angle,
      zoom: maxWidth / width,
      x: normalized(left, W - width),
      y: normalized(top, H - width / ratio),
    });
  }
  return (
    <div className="ppSource">
      <h3>Crop original</h3>
      <div className="ppStage">
        <div
          className="ppCropSource"
          style={{
            width: "min(100%, " + (328 * W) / H + "px)",
            aspectRatio: W + "/" + H,
          }}
        >
          <canvas ref={ref} aria-label="Original photo for cropping" />
          <div
            className="ppCropBox"
            style={{
              left: (100 * x) / W + "%",
              top: (100 * y) / H + "%",
              width: (100 * w) / W + "%",
              height: (100 * h) / H + "%",
            }}
            onPointerDown={start}
            onPointerMove={move}
            onLostPointerCapture={() => (drag.current = null)}
          >
            {["nw", "ne", "sw", "se"].map((c) => (
              <span key={c} data-corner={c} />
            ))}
          </div>
        </div>
      </div>
      <small>Drag inside to move. Pull a corner to resize.</small>
    </div>
  );
}
