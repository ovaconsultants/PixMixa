export function adjust(d, soft, s) {
  const v = (k) => (s[k] || 0) / 100;
  const exp = 2 ** (v("Exposure") * 2),
    gamma = 2 ** -v("Gamma"),
    balance = v("Temperature") + v("White balance"),
    t = v("Tint"),
    color = [balance * 48 + t * 12, -t * 35, -balance * 48 + t * 12];
  ["Red", "Green", "Blue"].forEach(
    (name, j) => (color[j] += v(name + " balance") * 64),
  );
  const light = v("Lightness");
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i],
      a = d[i + 1],
      b = d[i + 2],
      y = (r * 0.299 + a * 0.587 + b * 0.114) / 255;
    if (s["Red eye"] && r > 1.65 * Math.max(a, b) && r > 75)
      d[i] = r + ((a + b) / 2 - r) * v("Red eye");
    const lift =
      100 *
      (v("Brightness") +
        v("Shadows") * (1 - y) ** 2 +
        v("Highlights") * y * y +
        v("Low light") * Math.sqrt(y) * (1 - y) * 2);
    const sat =
      1 +
      v("Saturation") +
      v("Vibrance") * (1 - (Math.max(r, a, b) - Math.min(r, a, b)) / 255);
    const detail =
      v("Sharpness") * 2 +
      v("Clarity") * 4 * y * (1 - y) -
      v("Noise reduction") -
      (r > a && a > b && r - b > 20 ? v("Skin smoothing") : 0);
    for (let j = 0; j < 3; j++) {
      let x = d[i + j];
      if (soft) x += (x - soft[i + j]) * detail;
      x = ((x - y * 255) * sat + y * 255 - 128) * (1 + v("Contrast")) + 128;
      x = light > 0 ? x + (255 - x) * light : x * (1 + light);
      d[i + j] =
        255 * Math.pow(Math.max(0, (x * exp + lift + color[j]) / 255), gamma);
    }
  }

  return d;
}
