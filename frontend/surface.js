export function surface(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}
const images = new WeakMap();
export function bitmap(file) {
  if (!images.has(file)) images.set(file, createImageBitmap(file));
  return images.get(file);
}
