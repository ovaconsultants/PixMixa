import React, { useState, useRef, useEffect } from "react";
import {
  ArrowUpRight,
  WandSparkles,
  ChevronRight,
  ChevronLeft,
  SlidersHorizontal,
} from "lucide-react";
import { surface } from "./render";
import { encode } from "./Smart";
import { measure, advise, adjust } from "./photoAdvice.mjs";
import { toast } from "./toast";
import { apiUrl, apiFetch } from "./api.mjs";

function sample(source, size) {
  const k = Math.min(1, size / Math.max(source.width, source.height));
  const c = surface(
    Math.max(1, Math.round(source.width * k)),
    Math.max(1, Math.round(source.height * k)),
  );
  c.getContext("2d").drawImage(source, 0, 0, c.width, c.height);
  return c;
}
export function describeChange(frame, previous) {
  const c = sample(frame, 224);
  const after = measure(
    c.getContext("2d").getImageData(0, 0, c.width, c.height),
  );
  const percent = (n) => Math.round(n / 2.55) + "%";
  const difference = (key, format = Math.round) =>
    format(previous[key]) + " to " + format(after[key]);
  return (
    "Average brightness went from " +
    difference("mean", percent) +
    ", contrast from " +
    difference("contrast") +
    " and color intensity from " +
    difference("chroma") +
    " on a 0-255 scale. These are whole-image averages. Check local details in the preview."
  );
}
export function thumbnail(c) {
  return sample(c, 300).toDataURL("image/webp", 0.82);
}
export function useAnalysis() {
  const [report, set] = useState(null);
  const current = useRef(null);
  useEffect(() => () => current.current?.abort(), []);
  function analyze(frame) {
    current.current?.abort();
    current.current = null;
    if (!frame) {
      set(null);
      return;
    }
    const task = new AbortController();
    current.current = task;
    const { signal } = task;
    let metrics, thumb;
    try {
      const c = sample(frame, 224);
      metrics = measure(
        c.getContext("2d").getImageData(0, 0, c.width, c.height),
      );
      thumb = thumbnail(frame);
    } catch {
      set({
        error:
          "I couldn't measure this preview. Try a photo with visible pixels.",
      });
      return;
    }
    const publish = (scene, status) => {
      if (!signal.aborted)
        set({ ...advise(metrics, scene), metrics, thumb, status });
    };
    publish(null, "loading");
    const delay = setTimeout(async () => {
      const limit = setTimeout(() => task.abort("timeout"), 35000);
      try {
        const body = new FormData();
        body.append("image", await encode(sample(frame, 540)), "preview.png");
        const detect = () =>
          apiFetch(apiUrl("/ai/analyze"), {
            method: "POST",
            body,
            signal,
          });
        let res = await detect();
        for (const ms of [950, 2200]) {
          if (res.status !== 429) break;
          await new Promise((resolve) => setTimeout(resolve, ms));
          signal.throwIfAborted();
          res = await detect();
        }
        if (!res.ok) throw Error();
        const scene = await res.json();
        publish(scene, "ready");
      } catch {
          if (current.current === task) {
          set({ ...advise(metrics, null), metrics, thumb, status: "limited" });
            toast.error(
              "AI photo analysis is unavailable; local photo suggestions are still available.",
            );
          }
      } finally {
        clearTimeout(limit);
      }
    }, 500);
    signal.addEventListener("abort", () => clearTimeout(delay), { once: true });
  }
  return [report, analyze];
}

export function answer(topic, a) {
  const top = a.cards[0];
  const ideas = a.natural
    .map(
      (op) => op.key.toLowerCase() + " " + (op.value > 0 ? "+" : "") + op.value,
    )
    .join(", ");
  switch (topic) {
    case "professional":
      return (
        "I’d start with " +
        ideas +
        ". " +
        a.summary +
        " Would you like a natural finish or a more dramatic studio look?"
      );
    case "composition":
      return (
        a.framing +
        " " +
        (a.feature?.why.split(". ").at(-1) ||
          "Use Crop to test a tighter frame without committing it.")
      );
    case "lighting":
      return (
        a.light +
        " " +
        (a.cards.find((c) => c.topic === "lighting")?.why ||
          "I’d leave overall brightness close to its current level and focus on " +
            top.title.toLowerCase() +
            ".")
      );
    case "effects":
      return (
        a.color +
        " " +
        a.look +
        " " +
        (a.feature?.why.split(". ").at(-1) ||
          "Try the graded preview and check the shadows.")
      );
    case "guide":
      return (
        "Start with Adjust → " +
        top.ops[0].key +
        ". Set it " +
        Math.abs(top.ops[0].value) +
        " points " +
        (top.ops[0].value > 0 ? "higher" : "lower") +
        ". " +
        top.why +
        " Compare before applying. " +
        a.framing
      );
    case "auto":
      return (
        "I’d try " +
        ideas +
        ". " +
        a.summary +
        " I’ll keep your original available for comparison."
      );
    default:
      return a.cards
        .slice(0, 3)
        .map((c, i) => i + 1 + ". " + c.title + " — " + c.why)
        .join("\n\n");
  }
}

export function suggestions(a, topic, result) {
  if (result) {
    const op =
      result.ops?.length === 1 &&
      result.ops[0].key === "Brightness" &&
      result.ops[0].value > 0;
    if (op && result.ops[0].value <= 5)
      return [
        ["Add contrast too", "contrast"],
        ["How does it compare?", "compare"],
        ["Make it brighter", "strong"],
      ];
    if (op)
      return [
        ["Just a little", "subtle"],
        ["Make it brighter", "strong"],
        ["Add contrast too", "contrast"],
      ];
    return [
      ["How does it compare?", "compare"],
      ["What changed?", "explainPreview"],
    ];
  }
  if (!a?.cards) return [];
  if (topic === "professional")
    return [
      ["Keep it natural", "natural"],
      ["Dramatic studio look", "studio"],
      ["Why these edits?", "recommend"],
    ];
  if (topic === "effects")
    return [
      ["Preview the grade", "studio"],
      ["Try cinematic", "cinematic"],
      ["How is the framing?", "composition"],
    ];
  if (topic === "lighting")
    return [
      ["Preview lighting", "lightPreview"],
      ["What about color?", "effects"],
      ["Show the full plan", "recommend"],
    ];
  if (topic === "composition")
    return [
      [
        a.feature?.title || "Show natural edits",
        a.feature ? "feature" : "natural",
      ],
      ["Which look fits?", "effects"],
    ];
  if (topic === "recommend" || topic === "guide" || topic === "auto")
    return [
      [
        topic === "recommend" && a.feature
          ? a.feature.title
          : "Preview adjustments",
        topic === "recommend" && a.feature ? "feature" : "natural",
      ],
      [
        topic === "recommend" && a.feature
          ? "Preview adjustments"
          : "Which look fits?",
        topic === "recommend" && a.feature ? "natural" : "effects",
      ],
      ["How is the framing?", "composition"],
    ];
  if (topic === "applied")
    return [
      ["What else could help?", "recommend"],
      ["Check the lighting", "lighting"],
      ["Try another look", "effects"],
    ];
  if (topic === "cancelled")
    return [
      ["Try a lighter touch", "gentle"],
      ["Explain the edits", "guide"],
      ["Other looks?", "effects"],
    ];
  return [
    [
      a.label.startsWith("People")
        ? "How can I emphasize the people?"
        : a.portrait
          ? "How can I improve this portrait?"
          : a.product
            ? "How can I show the product better?"
            : a.sky
              ? "What would improve the sky?"
              : "What would you change?",
      a.sky &&
      !a.label.startsWith("Person") &&
      !a.label.startsWith("People") &&
      !a.product
        ? "composition"
        : "recommend",
    ],
    [
      a.tone === "dark"
        ? "Why is it dark?"
        : a.tone === "bright"
          ? "Are highlights too bright?"
          : "How’s the lighting?",
      "lighting",
    ],
    ["Make it professional", "professional"],
  ];
}

export function recipe(key, a) {
  switch (key) {
    case "natural":
      return a.natural;
    case "gentle":
      return a.natural.map((o) => ({
        ...o,
        value:
          Math.sign(o.value) * Math.max(1, Math.round(Math.abs(o.value) / 2)),
      }));
    case "studio":
      return a.grade;
    case "feature":
      return a.feature?.ops;
    case "lightPreview":
      return (
        a.cards.find((c) => c.topic === "lighting")?.ops || [
          adjust("Shadows", 6),
          adjust("Highlights", -5),
        ]
      );
    case "cinematic":
      return [{ type: "filter", filter: "Cinematic" }];
    case "subtle":
      return [adjust("Brightness", 5)];
  }
}

export function Insight({ a, run, disabled }) {
  const [index, pick] = useState(0);
  useEffect(() => {
    if (a?.error) toast.error(a.error);
  }, [a?.error]);
  if (!a) return <small role="status">Reading the photo…</small>;
  if (a.error) return null;
  const i = index % a.cards.length,
    c = a.cards[i];
  return (
    <div className="photoInsight">
      <div className="sceneSummary">
        <img src={a.thumb} alt="Current photo" />
        <div>
          <strong>{a.label}</strong>
          <small>
            {a.status === "loading"
              ? "Checking subjects…"
              : a.status === "limited"
                ? "Subject detection unavailable · Pixel analysis only"
                : a.tone +
                  " light · " +
                  Math.round(a.metrics.mean / 2.55) +
                  "% brightness"}
          </small>
        </div>
      </div>
      <div className="insightCard">
        <div className="insightNav">
          <SlidersHorizontal size={15} />
          <strong>{c.title}</strong>
          {a.cards.length > 1 && (
            <>
              <button
                aria-label="Previous suggestion"
                onClick={() => pick((i + a.cards.length - 1) % a.cards.length)}
              >
                <ChevronLeft size={15} />
              </button>
              <small>
                {i + 1}/{a.cards.length}
              </small>
              <button
                aria-label="Next suggestion"
                onClick={() => pick((i + 1) % a.cards.length)}
              >
                <ChevronRight size={15} />
              </button>
            </>
          )}
        </div>
        <div>{c.why}</div>
        <button
          disabled={disabled}
          className="previewOne"
          onClick={() => run(c.title, c.ops)}
        >
          Preview this edit <ArrowUpRight size={14} />
        </button>
      </div>
      <button
        disabled={disabled}
        className="assistantPrimary improve"
        onClick={() => run("Improve My Photo", "autoPreview")}
      >
        <WandSparkles size={16} />
        Improve My Photo
      </button>
    </div>
  );
}
