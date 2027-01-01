// Conservative visual estimates, not thresholds published by passport authorities.
export const backgrounds = {
  US: { fill: "#ffffff", min: 223, spread: 20, policy: "original" },
  IN: { fill: "#ffffff", min: 239, spread: 14, policy: "original" },
  GB: { fill: "#dedede", min: 175, max: 244, spread: 28, policy: "original" },
  CA: { fill: "#ffffff", min: 177, spread: 42, policy: "original" },
  AU: { fill: "#ffffff", min: 180, spread: 14, policy: "original" },
  DE: { fill: "#dedede", min: 175, max: 246, spread: 14, policy: "unverified" },
  FR: { fill: "#dedede", min: 175, max: 241, spread: 35, policy: "provider" },
};

export function assess(data, mask, width, rule) {
  const sum = [0, 0, 0];
  let count = 0,
    squares = 0,
    alpha = false,
    edges = 0,
    dark = 0;
  const light = (i) =>
    data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] > 0.08) continue;
    const j = i * 4,
      l = light(j);
    count++;
    for (let c = 0; c < 3; c++) sum[c] += data[j + c];
    squares += l * l;
    if (data[j + 3] < 250) alpha = true;
    if (l < rule.min - 32) dark++;
    if (
      (i % width && mask[i - 1] <= 0.08 && Math.abs(l - light(j - 4)) > 24) ||
      (i >= width &&
        mask[i - width] <= 0.08 &&
        Math.abs(l - light(j - width * 4)) > 24)
    )
      edges++;
  }
  if (count < mask.length * 0.035)
    throw Error(
      "Too little background is visible. Zoom out or retake the photo.",
    );
  const rgb = sum.map((v) => Math.round(v / count));
  const avg = (sum[0] * 0.299 + sum[1] * 0.587 + sum[2] * 0.114) / count;
  const issues = [];
  if (alpha) issues.push("Transparent areas");
  if (
    avg < rule.min ||
    avg > (rule.max ?? 255) ||
    Math.max(...rgb) - Math.min(...rgb) > rule.spread ||
    (rule === backgrounds.FR && rgb[0] > rgb[2] + 6) ||
    (rule === backgrounds.GB && rgb[2] > rgb[0] + 10)
  )
    issues.push("Color outside the expected range");
  if (squares / count - avg * avg > 144 || dark / count > 0.012)
    issues.push("Uneven lighting or shadows");
  if (edges / count > 0.003) issues.push("Possible patterns or objects");
  return { issues, rgb };
}
