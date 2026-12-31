import { translateClause } from "./speechLanguage.mjs";
import targets from "./targets.json" with { type: "json" };

const aliases = {
  people: "person",
  everyone: "person",
  man: "person",
  woman: "person",
  guy: "person",
  lady: "person",
  someone: "person",
  boy: "person",
  girl: "person",
  kid: "person",
  child: "person",
  human: "person",
  table: "dining table",
  sofa: "couch",
  phone: "cell phone",
  bike: "bicycle",
  plant: "potted plant",
  ball: "sports ball",
  television: "tv",
  automobile: "car",
  vehicle: "car",
  plane: "airplane",
};
const scenes = {
  "new-year": /\b(?:new[\s-]*year(?:['\u2019]?s)?|nye|fireworks?)\b/,
  beaches: /\b(beach(es)?|ocean|seaside|sea|shore)\b/,
  gardens: /\b(gardens?|flowers?|park)\b/,
  mountains: /\b(mountains?|alps|peaks?)\b/,
  nature: /\b(nature|forest|woods?|trees?)\b/,
  cities: /\b(city|cities|urban|skyline)\b/,
  studios: /\bstudios?\b/,
  offices: /\b(offices?|workplace)\b/,
  abstract: /\babstract\b/,
};
const colors = {
  white: "#ffffff",
  black: "#000000",
  green: "#22884b",
  blue: "#377bea",
  red: "#d13d47",
  yellow: "#ffe174",
  purple: "#7347c9",
  pink: "#f799b7",
  gray: "#808080",
  grey: "#808080",
  orange: "#ff8833",
};
const looks = {
  vintage: "Vintage",
  cinematic: "Cinematic",
  sepia: "Sepia",
  monochrome: "Black and white",
  "black and white": "Black and white",
  grayscale: "Grayscale",
  greyscale: "Grayscale",
  hdr: "HDR",
};
const stages = [
  "remove",
  "enhance",
  "background",
  "crop",
  "resize",
  "adjust",
  "filter",
  "tint",
  "text",
  "overlay",
];
const has = (s, word) => new RegExp("\\b" + word + "(?:s|es)?\\b").test(s);
const amount = (s, d = 15) => {
  const raw = s.match(/[-+]?\d+(?:\.\d+)?/)?.[0];
  const v =
    raw == null
      ? /slight|little|bit/.test(s)
        ? Math.round(d / 2)
        : /very|strong|lot/.test(s)
          ? 2 * d
          : d
      : Number(raw);
  if (Math.abs(v) > 100)
    throw Error("Choose an adjustment between -100 and 100.");
  return /decrease|reduce|less|lower|darken|darker|cooler|dim|desaturate|softer/.test(
    s,
  )
    ? -Math.abs(v)
    : v;
};

function removal(s) {
  const keep = /except|but me|keep me/.test(s);
  const side = s.match(/\b(left|right|middle|center)(?:most)?\b/)?.[1];
  const position = keep
    ? "keep"
    : side === "center"
      ? "middle"
      : side || (/\b(all|everyone|people|both)\b/.test(s) ? "all" : "single");
  let target;
  if (/\b(text|words?|writing|letters?|captions?)\b/.test(s)) target = "text";
  else if (/\b(blemish(es)?|pimples?|spots?|acne)\b/.test(s))
    target = "blemish";
  else if (/select(ed|ion)|masked|brushed/.test(s)) target = "selection";
  else {
    const alias = Object.keys(aliases).find((k) => has(s, k));
    const label = keep
      ? "person"
      : targets.find((k) => has(s, k)) || aliases[alias];
    target = label ? String(targets.indexOf(label) + 1) : "point";
  }
  const ambiguous =
    /behind me|next to me|beside me|wearing|in (?:the )?(?:red|blue|green|white|black)\b/.test(
      s,
    );
  return {
    type: "remove",
    target,
    position,
    ask: ambiguous || keep || ["point", "blemish"].includes(target),
  };
}
function command(raw, quotes) {
  raw = raw.replace(
    /^(?:(?:please|can you|could you|would you|i want you to|i'd like you to)\s+)+/i,
    "",
  );
  const s = raw.toLowerCase().trim();
  if (
    /^(?:keep|preserve|isolate|retain)\b/.test(s) &&
    /\b(?:person|people|everyone|man|woman|guy|lady|boy|girl|child|me)\b/.test(
      s,
    )
  ) {
    const side = s.match(/\b(left|right|middle|cent(?:er|re))(?:most)?\b/)?.[1];
    const position = side?.startsWith("cent")
      ? "middle"
      : side || (/\b(?:people|everyone)\b/.test(s) ? "all" : "single");
    return {
      type: "keepPerson",
      position,
      ask: /\b(?:me|wearing|behind|beside)\b/.test(s),
    };
  }
  const add =
    /^(?:please )?(?:add|insert|write|put|place|overlay|type|include)\b/.test(
      s,
    );
  const remove =
    /\b(remove|delete|erase|eliminate|clear|clean up|take out|get rid of|cut out)\b/.test(
      s,
    );
  const scene = Object.keys(scenes).find((k) => scenes[k].test(s));
  const sky = /\bsky\b/.test(s);
  const bg = /\b(background|backdrop|bg)\b/.test(s);
  const color = Object.keys(colors).find((k) => has(s, k));
  if (/\b(don't|do not|never|without)\b/.test(s))
    throw Error("Please describe only the changes you want me to make.");
  if (
    add &&
    (/\b(text|caption|title|write|type|words?)\b/.test(s) || s.includes("§"))
  ) {
    const text =
      quotes[Number(s.match(/§(\d+)/)?.[1])] ??
      raw
        .replace(
          /^(?:please )?(?:add|insert|write|put|place|overlay|type|include)\s+(?:(?:a |the )?(?:text|title|caption|words?)\b\s*(?:saying|that says|:)?\s*)?/i,
          "",
        )
        .trim();
    if (!text || text.length > 180)
      throw Error(
        'What should the caption say? Try Add text "Summer" at the top.',
      );
    return {
      type: "text",
      text,
      color: colors[color] || "#ffffff",
      y: /top/.test(s) ? 12 : /center|middle/.test(s) ? 50 : 87,
    };
  }
  if (remove && /\b(noise|grain)\b/.test(s))
    return { type: "adjust", key: "Noise reduction", value: 35 };
  if (remove && /\bshadows?\b/.test(s))
    return { type: "adjust", key: "Shadows", value: 65 };
  if (
    remove &&
    !/(?:remove|delete|erase|eliminate|clear|take out|get rid of|cut out)\s+(?:(?:the|this|my|original|existing|image|photo|current|entire)\s+)*(background|backdrop|bg|sky)\b/.test(
      s,
    )
  )
    return removal(s);
  if (bg || sky || /in front of|put me in|place me in/.test(s)) {
    const uploaded =
      /upload|attach|my (photo|image|picture)|custom|this (photo|image|picture)/.test(
        s,
      );
    const kind =
      remove || /transparent/.test(s)
        ? "Transparent"
        : /blur|bokeh|defocus/.test(s)
          ? "Blur"
          : uploaded || scene
            ? "Image"
            : color
              ? "Solid"
              : "Image";
    return {
      type: "background",
      sky,
      kind,
      scene: uploaded ? undefined : scene,
      color: colors[color],
      depth:
        kind === "Blur"
          ? Math.max(1, Math.min(70, Math.abs(amount(s, 35))))
          : undefined,
    };
  }
  if (
    add &&
    /\b(object|upload\w*|attach\w*|image|photo|picture|logo|sticker|cutout)\b/.test(
      s,
    )
  )
    return { type: "overlay", cutout: /object|cutout|subject/.test(s) };
  if (/\bcrop\b/.test(s)) {
    const m = s.match(/(\d+)\s*[:x/]\s*(\d+)/);
    const ratio = m
      ? +m[1] / +m[2]
      : /square/.test(s)
        ? 1
        : /portrait/.test(s)
          ? 4 / 5
          : /landscape|wide/.test(s)
            ? 16 / 9
            : 0;
    if (!(ratio >= 0.05 && ratio <= 20))
      throw Error(
        "What shape would you like? Try crop to 4:5 or crop to square.",
      );
    return { type: "crop", ratio };
  }
  if (/resize|scale to|make .*pixels/.test(s)) {
    const m =
      s.match(/(\d+)\s*(?:px|pixels?)?\s*(?:x|×|by)\s*(\d+)/) ||
      s.match(/(\d+)\s*(?:px|pixels?|wide)/);
    if (
      !m ||
      +m[1] < 1 ||
      +m[1] > 12000 ||
      (m[2] && (+m[2] < 1 || +m[2] > 12000 || m[1] * m[2] > 32000000))
    )
      throw Error(
        "Specify a size up to 32 MP and 12000 px per side, like resize to 1200 x 800.",
      );
    return { type: "resize", width: +m[1], height: m[2] ? +m[2] : null };
  }
  if (
    color &&
    /tint|cast|tone|colou?r|make (?:it|the image|the photo)/.test(s)
  ) {
    return {
      type: "tint",
      color: colors[color],
      value: Math.abs(amount(s, 35)),
    };
  }
  const look = Object.keys(looks).find((k) => s.includes(k));
  if (look) return { type: "filter", filter: looks[look] };
  if (/restore|old (photo|picture)|faded/.test(s))
    return { type: "enhance", preset: "restore" };
  if (/portrait|smooth (my |the )?skin/.test(s))
    return { type: "enhance", preset: "portrait" };
  if (/upscale|double (the )?resolution/.test(s))
    return { type: "enhance", preset: "upscale" };
  const controls = [
    [/bright|darken|darker|lighting|lighten|dim|more light/, "Brightness"],
    [/contrast/, "Contrast"],
    [/saturat|colorful|colou?rs? pop/, "Saturation"],
    [/warm|cool|temperature/, "Temperature"],
    [/vibran|enhance colou?r|change .*colou?rs?/, "Vibrance"],
    [/sharpen|sharpness|crisper/, "Sharpness"],
    [/exposure/, "Exposure"],
    [/shadows?/, "Shadows"],
    [/highlights?/, "Highlights"],
    [/noise|grain/, "Noise reduction"],
    [/hue/, "Hue"],
    [/blur/, "Blur"],
  ];
  const key = controls.find(([re]) => re.test(s))?.[1];
  if (key)
    return {
      type: "adjust",
      key,
      value: key === "Noise reduction" ? Math.abs(amount(s, 25)) : amount(s),
    };
  if (/enhance|improve|better|fix (the )?(photo|picture)|auto.correct/.test(s))
    return { type: "enhance", preset: "natural" };
  if (add) return { type: "overlay", cutout: true };
  throw Error(
    "I couldn't identify an edit in “" +
      raw.slice(0, 90) +
      "”. Try naming a subject, background, crop ratio, filter or brightness change.",
  );
}

export function interpret(input) {
  if (!input.trim() || input.length > 600 || input.includes("§"))
    throw Error("Enter an editing request up to 600 characters.");
  const quotes = [];
  const plain = input.replace(
    /"([^"]*)"|“([^”]*)”|'([^']*)'/g,
    (_, a, b, c) => "§" + (quotes.push(a ?? b ?? c) - 1),
  );
  const clauses = plain
    .replace(/(बैक्?\s*ग्राउ(?:ंड|न्ड|न)),\s*(?=ह[तट]ा)/g, "$1 ")
    .replace(/black and white|blanco y negro/gi, "monochrome")
    .replace(/\s+(?:y luego|y|luego|और फिर|और|फिर)\s+/gi, " and ")
    .replace(
      /remove (?:the )?(?:original )?background and (?:replace|change) it (with|to)/gi,
      "replace the background with",
    )
    .replace(
      /(remove|erase|delete) (?:the )?([^,.;]+?) and (?:the )?(?=(?:chair|table|car|bus|person|dog|cat|text)\b)/gi,
      "$1 $2, remove ",
    )
    .split(/\s*(?:[,;\n]+|\.\s+|\b(?:and then|then|and|also)\b)\s*/i)
    .filter((x) => x.trim());
  if (!clauses.length || clauses.length > 8)
    throw Error("Please specify one to eight edits.");
  const operations = clauses.map((x) =>
    command(translateClause(x.trim()), quotes),
  );
  // Replacement already isolates the foreground. Collapse an earlier removal
  // only when the same region gets a single concrete replacement.
  const backgrounds = operations.filter((op) => op.type === "background");
  if (backgrounds.length === 2) {
    const [first, last] = backgrounds;
    if (
      first.kind === "Transparent" &&
      first.sky === last.sky &&
      ["Image", "Solid"].includes(last.kind)
    )
      operations.splice(operations.indexOf(first), 1);
  }
  // A requested subject supplies the matte for the replacement itself.
  const keep = operations.find((op) => op.type === "keepPerson");
  if (keep) {
    operations.splice(operations.indexOf(keep), 1);
    if (operations.some((op) => op.type === "keepPerson"))
      throw Error("Choose one person to keep, or say keep everyone.");
    let background = operations.find((op) => op.type === "background");
    if (background?.sky)
      throw Error(
        "Choose a background for the person, or replace just the sky.",
      );
    if (!background) {
      background = { type: "background", kind: "Transparent", sky: false };
      operations.push(background);
    }
    background.person = keep.position;
    background.askPerson = keep.ask;
  }
  for (const op of operations)
    if (!stages.includes(op.type)) throw Error("Unsupported edit.");
  for (const type of ["background", "resize", "crop", "filter"])
    if (operations.filter((op) => op.type === type).length > 1)
      throw Error("Please choose one " + type + " per message.");
  return {
    operations: operations.sort(
      (a, b) => stages.indexOf(a.type) - stages.indexOf(b.type),
    ),
  };
}
