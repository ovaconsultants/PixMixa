// All statistics describe the current rendered pixels, excluding transparent padding.
export function measure({ data, width, height }) {
  const hist = new Uint32Array(256),
    lum = new Float32Array(width * height);
  let n = 0,
    sum = 0,
    squared = 0,
    chroma = 0,
    balance = 0,
    gradient = 0,
    edges = 0,
    edgeX = 0,
    dark = 0,
    bright = 0;
  for (let i = 0; i < lum.length; i++) {
    const j = i * 4;
    if (data[j + 3] < 128) continue;
    const r = data[j],
      g = data[j + 1],
      b = data[j + 2],
      v = 0.299 * r + 0.587 * g + 0.114 * b;
    lum[i] = v;
    hist[Math.round(v)]++;
    sum += v;
    squared += v * v;
    n++;
    chroma += Math.max(r, g, b) - Math.min(r, g, b);
    balance += r - b;
    if (v < 48) dark++;
    if (v > 232) bright++;
    const x = i % width;
    if (
      x &&
      i >= width &&
      data[j - 1] >= 128 &&
      data[j - width * 4 + 3] >= 128
    ) {
      const edge = Math.abs(v - lum[i - 1]) + Math.abs(v - lum[i - width]);
      gradient += edge;
      edgeX += (edge * x) / width;
      edges++;
    }
  }
  if (!n) throw Error("There are no opaque pixels to assess.");
  function percentile(q) {
    let c = 0;
    for (let i = 0; i < 256; i++) {
      c += hist[i];
      if (c >= q * n) return i;
    }
  }
  return {
    width,
    height,
    mean: sum / n,
    contrast: Math.sqrt(Math.max(0, squared / n - (sum / n) ** 2)),
    chroma: chroma / n,
    balance: balance / n,
    detail: gradient / Math.max(1, edges),
    focus: gradient ? edgeX / gradient : 0.5,
    dark: dark / n,
    bright: bright / n,
    lo: percentile(0.05),
    hi: percentile(0.95),
  };
}
export const adjust = (key, value) => ({ type: "adjust", key, value });
const percent = (n) => Math.round(n * 100) + "%";
const number = (n) => Math.round(n);
export function advise(m, scene) {
  const objects = scene?.objects || [],
    person = objects.find((o) => o.name === "person"),
    main = person || objects[0];
  const portrait = person?.area > 0.15,
    sky = scene?.sky > 0.12;
  const product =
    !person &&
    main?.area > 0.12 &&
    objects.length < 4 &&
    /^(bottle|cup|vase|laptop|cell phone|handbag|clock|book|chair|shoe|backpack|cake|watch|keyboard|mouse|tv|bowl)$/.test(
      main.name,
    );
  const subject = person
    ? objects.filter((o) => o.name === "person").length > 1
      ? "People"
      : "Person"
    : main?.name;
  const side =
    (main?.x ?? m.focus) < 0.4
      ? "left"
      : (main?.x ?? m.focus) > 0.6
        ? "right"
        : "center";
  const framing = main
    ? "The " +
      (person ? "main detected person" : main.name) +
      " sits near the " +
      side +
      " of the frame. " +
      (side === "center"
        ? "Keep the centered framing for emphasis."
        : "Leave space on the opposite side for a caption.")
    : m.detail < 1
      ? "There are too few distinct edges to judge framing."
      : "The strongest edges are weighted toward the " +
        side +
        ". " +
        (side === "center"
          ? "A centered composition could work well."
          : "Check the opposite edge for empty space before cropping.");
  const tone = m.mean < 100 ? "dark" : m.mean > 165 ? "bright" : "mid-tone";
  const light =
    "Average brightness is " +
    number(m.mean / 2.55) +
    "%. " +
    percent(m.dark) +
    " of the frame is in deep shadow and " +
    percent(m.bright) +
    " is very bright.";
  const cards = [];
  const add = (title, why, ops, topic) =>
    cards.push({ title, why, ops, topic });
  if (m.mean < 105 || m.dark > 0.25) {
    const mixed = m.hi > 218;
    add(
      mixed ? "Open the shadows" : "Lift the light",
      (m.dark > 0.2
        ? percent(m.dark) + " of the frame is in deep shadow. "
        : "The average brightness is just " + number(m.mean / 2.55) + "%. ") +
        (mixed
          ? "Lift darker areas without washing out the highlights."
          : "A gentle lift will make darker tones easier to see."),
      [
        adjust(
          mixed ? "Shadows" : "Brightness",
          Math.min(24, Math.max(7, number((130 - m.mean) * 0.36))),
        ),
      ],
      "lighting",
    );
  }
  if (m.mean > 165 || m.bright > 0.12)
    add(
      "Soften bright areas",
      percent(m.bright) +
        " of the photo is very bright. Lower highlights to ease glare without darkening the shadows.",
      [adjust("Highlights", -Math.min(23, 8 + number(m.bright * 32)))],
      "lighting",
    );
  if (m.contrast < 46 && m.contrast > 1)
    add(
      "Separate the tones",
      "Most tones fall between " +
        number(m.lo / 2.55) +
        "% and " +
        number(m.hi / 2.55) +
        "% brightness. A contrast boost will separate nearby shades.",
      [
        adjust(
          "Contrast",
          Math.min(18, Math.max(5, number((50 - m.contrast) * 0.5))),
        ),
      ],
      "contrast",
    );
  if (m.contrast > 78)
    add(
      "Balance the extremes",
      "The frame has strong light and dark areas. A softer contrast curve keeps both in view.",
      [adjust("Contrast", -8)],
      "contrast",
    );
  if (m.chroma > 4 && m.chroma < 43)
    add(
      "Bring out subtle color",
      "The colors are muted. A touch of vibrance emphasizes quieter shades.",
      [adjust("Vibrance", Math.max(6, number(18 - m.chroma * 0.25)))],
      "color",
    );
  if (m.chroma > 95)
    add(
      "Calm intense colors",
      "Strong color dominates the frame. Lower saturation to bring attention back to texture.",
      [adjust("Saturation", -9)],
      "color",
    );
  if (m.detail > 1 && m.detail < 17)
    add(
      "Define fine edges",
      "Edges look soft at preview size. Light sharpening can add definition without heavy outlines.",
      [adjust("Sharpness", 8)],
      "detail",
    );
  if (Math.abs(m.balance) > 28 && m.chroma > 10)
    add(
      m.balance > 0 ? "Cool the palette" : "Warm the palette",
      "The photo leans " +
        (m.balance > 0 ? "warm" : "cool") +
        ". Try a small temperature shift if you want a more neutral look.",
      [adjust("Temperature", m.balance > 0 ? -7 : 7)],
      "color",
    );
  if (!cards.length && m.contrast > 1)
    add(
      "Refine the midtones",
      "The " +
        tone +
        " tones already span a broad range. Try a small clarity boost for texture.",
      [adjust("Clarity", 4)],
      "detail",
    );
  if (!cards.length)
    add(
      "Shift the tone",
      "The frame has almost no tonal variation. A small brightness shift can change the base tone but cannot restore missing detail.",
      [adjust("Brightness", m.mean > 128 ? -6 : 6)],
      "lighting",
    );
  const natural = cards.slice(0, 3).flatMap((c) => c.ops);
  let feature;
  if (person)
    feature = {
      title: portrait ? "Separate the portrait" : "Emphasize the people",
      why:
        framing.split(". ")[0] +
        ". A soft background blur can draw attention to the foreground.",
      ops: [{ type: "background", kind: "Blur", depth: 18 }],
      topic: "subject",
    };
  else if (product)
    feature = {
      title: "Try a catalog backdrop",
      why:
        "A " +
        main.name +
        " stands out in the frame. Preview it against white for a cleaner listing.",
      ops: [{ type: "background", kind: "Solid", color: "#ffffff" }],
      topic: "subject",
    };
  else if (sky && m.chroma > 4)
    feature = {
      title: "Deepen the sky",
      why:
        "Sky covers about " +
        percent(scene.sky) +
        " of the frame. Boost its color while leaving the ground alone.",
      ops: [{ type: "skyColor" }],
      topic: "subject",
    };
  if (feature) cards.splice(1, 0, feature);
  const label =
    [subject, sky ? "Open sky" : null].filter(Boolean).join(" · ") ||
    (m.width > m.height
      ? "Horizontal frame"
      : m.width < m.height
        ? "Vertical frame"
        : "Square frame");
  const grade =
    m.contrast > 68
      ? [adjust("Shadows", 9), adjust("Saturation", -7)]
      : [adjust("Contrast", 12), adjust("Vibrance", 6)];
  const look =
    m.contrast > 68
      ? "A softer, less saturated grade would temper the high contrast."
      : "A richer grade would deepen contrast and give color more presence.";
  return {
    label,
    light,
    framing,
    cards,
    natural,
    grade,
    look,
    feature,
    portrait,
    product,
    sky,
    detail: m.detail,
    summary: cards[0].why,
    color:
      m.chroma < 4
        ? "This image is nearly monochrome. Contrast matters more than saturation here."
        : (m.chroma < 43
            ? "Color is muted. "
            : m.chroma > 95
              ? "The colors are intense. "
              : "The palette has moderate color intensity. ") +
          (m.balance > 12
            ? "Warm tones lead."
            : m.balance < -12
              ? "Cool tones lead."
              : "Red and blue levels are close."),
    tone,
  };
}
