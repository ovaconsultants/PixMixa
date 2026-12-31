import "./background.css";
import React, { useRef, useState } from "react";
import { Upload, Images, ChevronDown, ScanLine, Blend } from "lucide-react";
import { Range } from "./Tools";

const gallery = [
  "Nature",
  "Beaches",
  "Mountains",
  "Cities",
  "Offices",
  "Studios",
  "Gardens",
  "Abstract",
  "New Year",
];
const url = (name) =>
  "/backdrops/" + name.toLowerCase().replaceAll(" ", "-") + ".jpg";
const choices = {
  Solid: "Solid Color Background",
  Gradient: "Gradient Background",
  Transparent: "Transparent Background",
  Blur: "Blur Original Background",
};
const framing = {
  bgX: 0,
  bgY: 0,
  bgZoom: 100,
  bgAngle: 0,
  cropW: 100,
  cropH: 100,
  cropX: 50,
  cropY: 50,
};
const subject = {
  subjectX: 0,
  subjectY: 0,
  subjectZoom: 100,
  subjectAngle: 0,
  mirror: false,
  subjectLight: 0,
  subjectContrast: 0,
  subjectTemp: 0,
  match: 0,
  contact: 0,
};
export function BackgroundStudio({
  s,
  set,
  smart,
  refine,
  changeRefine,
  size,
  H,
  busy,
}) {
  const [open, show] = useState(false),
    [browse, galleryOpen] = useState(false);
  const input = useRef();
  const isolated = s.mode && s.mode !== "Off";
  function choose(bg, source, name) {
    changeRefine("");
    smart.background({ bg, source, name, framing });
    show(false);
    galleryOpen(false);
  }
  function range(label, key, min = 0, max = 100, start = 0, step = 1) {
    return (
      <Range
        {...{ label, min, max, step }}
        value={s[key] ?? start}
        set={(n) => set({ [key]: n })}
      />
    );
  }
  function color(label, key, fallback) {
    return (
      <label>
        {label}
        <input
          type="color"
          value={s[key] || fallback}
          onChange={(e) => set({ [key]: e.target.value })}
        />
      </label>
    );
  }
  const photo = ["Image", "Blur", "Original"].includes(s.bg);
  return (
    <div className="tools bgStudio">
      <button
        className="changeBg"
        aria-expanded={open}
        onClick={() => show(!open)}
      >
        {isolated ? "Replace Background" : "Change Background"}
        <ChevronDown size={16} />
      </button>
      <input
        hidden
        ref={input}
        aria-label="Upload Background Image"
        type="file"
        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
        onChange={(e) => {
          const file = e.target.files[0];
          e.target.value = "";
          if (file) choose("Image", file);
        }}
      />
      {open && (
        <div className="bgChoices">
          <button onClick={() => input.current.click()}>
            <Upload size={15} />
            Upload Background Image
          </button>
          <button aria-expanded={browse} onClick={() => galleryOpen(!browse)}>
            <Images size={15} />
            Background Gallery
          </button>
          {browse && (
            <div className="bgGallery">
              {gallery.map((name) => (
                <button
                  key={name}
                  aria-pressed={s.gallery === name && s.bg === "Image"}
                  disabled={busy}
                  onClick={() => choose("Image", url(name), name)}
                >
                  <img
                    loading="lazy"
                    alt=""
                    src={url(name).replace(".jpg", "-thumb.jpg")}
                  />
                  {name}
                </button>
              ))}
            </div>
          )}
          {Object.entries(choices).map(([bg, label]) => (
            <button key={bg} disabled={busy} onClick={() => choose(bg)}>
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="wrap">
        <button disabled={busy} onClick={() => choose("Transparent")}>
          Remove background
        </button>
        <button disabled={busy} onClick={() => choose("Sky")}>
          Edit sky
        </button>
      </div>
      {isolated && (
        <>
          <label>
            Backdrop
            <select
              value={s.bg || "Transparent"}
              onChange={(e) => {
                const next = e.target.value;
                if (next === "Image" && !s.back) input.current.click();
                else choose(next);
              }}
            >
              {[
                "Transparent",
                "Solid",
                "Gradient",
                "Image",
                "Blur",
                "Original",
              ].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          {s.bg === "Image" && (
            <div className="currentBg">
              {s.gallery || s.back?.name || "Custom photo"}
              <button onClick={() => input.current.click()}>
                Upload Background
              </button>
            </div>
          )}
          {["Solid", "Gradient"].includes(s.bg) &&
            color("Fill", "color", "#6843db")}
          {s.bg === "Gradient" && color("End color", "endColor", "#f6bd91")}
        </>
      )}
      <details
        open={!!refine || undefined}
        onToggle={(e) => {
          if (!e.currentTarget.open && refine) changeRefine("");
        }}
      >
        <summary>
          <ScanLine size={16} /> Choose subjects
        </summary>
        <small>
          Tap a person or object to keep it. Purple marks what stays. Use Start
          over to select only specific subjects.
        </small>
        <div className="wrap">
          {["Person", "Object", "Restore", "Erase"].map((k) => (
            <button
              key={k}
              aria-pressed={refine === k}
              disabled={k === "Erase" && !isolated}
              onClick={() => changeRefine(k)}
            >
              {k}
            </button>
          ))}
        </div>
        {["Erase", "Restore"].includes(refine) && (
          <Range
            label="Brush size"
            min={0.2}
            step={0.2}
            max={40}
            value={size}
            set={H}
          />
        )}
        <div className="wrap">
          <button
            onClick={() => {
              changeRefine("Person");
              set({ mode: "Off", marks: [], matte: null });
            }}
          >
            Start over
          </button>
          <button
            disabled={busy}
            onClick={() => {
              changeRefine("");
              smart.background({ bg: s.bg || "Transparent", redetect: true });
            }}
          >
            Auto detect
          </button>
          {refine && <button onClick={() => changeRefine("")}>Done</button>}
        </div>
      </details>
      {isolated && s.bg && s.bg !== "Transparent" && (
        <details open>
          <summary>Adjust Background</summary>
          {photo && (
            <>
              {range("Background horizontal", "bgX", -60, 60)}
              {range("Background vertical", "bgY", -60, 60)}
              {range("Background zoom", "bgZoom", 25, 400, 100)}
              {s.bgZoom < 100 && (
                <small>Below 100% the edges may be transparent.</small>
              )}
              {range("Background rotation", "bgAngle", -180, 180)}
              <details>
                <summary>Crop background</summary>
                {range("Crop width", "cropW", 5, 100, 100)}
                {range("Crop height", "cropH", 5, 100, 100)}
                {range("Crop left", "cropX", 0, 100, 50)}
                {range("Crop top", "cropY", 0, 100, 50)}
              </details>
              <button onClick={() => set(framing)}>Reset framing</button>
            </>
          )}
          {range("Backdrop brightness", "bgLight", -100, 100)}
          {range("Background contrast", "bgContrast", -100, 150)}
          {range("Background saturation", "bgSat", -100, 150)}
          {photo &&
            (s.bg === "Blur"
              ? range("Depth blur", "depth", 1, 70, 25)
              : range("Background blur", "bgBlur", 0, 70))}
          {range("Backdrop opacity", "opacity", 0, 100, 100)}
          <button
            aria-pressed={!!s.cinema}
            onClick={() => set({ cinema: !s.cinema })}
          >
            Cinematic backdrop {s.cinema ? "on" : "off"}
          </button>
        </details>
      )}
      {isolated && (
        <details>
          <summary>Adjust Subject</summary>
          {range("Subject horizontal", "subjectX", -100, 100)}
          {range("Subject vertical", "subjectY", -100, 100)}
          {range("Subject size", "subjectZoom", 5, 300, 100)}
          {range("Subject rotation", "subjectAngle", -180, 180)}
          <button
            aria-pressed={!!s.mirror}
            onClick={() => set({ mirror: !s.mirror })}
          >
            Flip subject
          </button>
          {range("Subject brightness", "subjectLight", -100, 100)}
          {range("Subject contrast", "subjectContrast", -100, 100)}
          {range("Subject temperature", "subjectTemp", -100, 100)}
          <button onClick={() => set(subject)}>Reset subject</button>
        </details>
      )}
      {isolated && (
        <details>
          <summary>
            <Blend size={16} /> Blend edges and light
          </summary>
          {range("Feather", "feather", 0, 12, 0, 0.1)}
          {s.bg && s.bg !== "Transparent" && (
            <>
              <button onClick={() => set({ match: s.match ? 0 : 65 })}>
                {s.match ? "Disable lighting match" : "Match lighting"}
              </button>
              {range("Lighting match", "match")}
            </>
          )}
          {range("Contact shadow", "contact")}
        </details>
      )}
      <details>
        <summary>Isolation method</summary>
        <label>
          Isolate
          <select
            value={s.mode || "Off"}
            onChange={(e) => {
              changeRefine("");
              set({
                mode: e.target.value,
                ...(e.target.value === "Off" ? { marks: [] } : {}),
              });
            }}
          >
            {[
              "Off",
              "Person",
              "Color key",
              ...(s.mode === "Paint" ? ["Paint"] : []),
              ...(s.path ? ["Selection"] : []),
              ...(s.matte ? ["Smart"] : []),
            ].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        {s.mode === "Color key" && (
          <>
            {color("Key color", "key", "#00ff00")}
            {range("Tolerance", "tolerance", 0, 440, 70)}
            {range("Edge softness", "edge", 0, 120)}
          </>
        )}
        <small>
          Person uses MediaPipe in this browser. Automatic detection and tap
          selection use your Framista server.
        </small>
      </details>
    </div>
  );
}
