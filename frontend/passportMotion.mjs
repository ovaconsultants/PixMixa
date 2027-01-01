export function cropFrame(image, pose, ratio) {
  const turned = pose.angle % 180 !== 0;
  const W = turned ? image.height : image.width,
    H = turned ? image.width : image.height;
  const maxWidth = Math.min(W, H * ratio);
  const w = maxWidth / pose.zoom,
    h = w / ratio;
  return { W, H, maxWidth, w, h };
}

const normalize = (offset, room) =>
  room < 1e-6 ? 0 : Math.max(-1, Math.min(1, offset / room));

// Pan from the gesture's initial frame, keeping the source center stable
// on the other axis when a full-width or full-height crop needs more room.
export function pan(pose, frame, dx, dy, slider) {
  const { W, H, w, h } = frame;
  const rx = (W - w) / 2,
    ry = (H - h) / 2;
  const expand = (rx < 1e-6 && dx !== 0) || (ry < 1e-6 && dy !== 0);
  const zoom = expand ? Math.max(1.25, pose.zoom) : pose.zoom;
  const scale = pose.zoom / zoom;
  return {
    ...pose,
    zoom,
    x: slider === "x" ? dx : normalize(pose.x * rx + dx, (W - w * scale) / 2),
    y: slider === "y" ? dy : normalize(pose.y * ry + dy, (H - h * scale) / 2),
  };
}

export function dragPhoto(start, e, source = false) {
  const { pose, frame, rect, left, top } = start;
  const dx = e.clientX - left,
    dy = e.clientY - top;
  // Ignore small cross-axis jitter that could otherwise trigger a zoom.
  return pan(
    pose,
    frame,
    Math.abs(dx) < 3 ? 0 : (dx * (source ? -frame.W : frame.w)) / rect.width,
    Math.abs(dy) < 3 ? 0 : (dy * (source ? -frame.H : frame.h)) / rect.height,
  );
}
