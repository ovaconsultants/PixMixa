import React, { useEffect, useLayoutEffect, useRef } from "react";
import { backgrounds } from "./passportBackground.mjs";
import { friendlyError, toast } from "./toast";

export function Photo({ source, label }) {
  const ref = useRef();
  useLayoutEffect(() => {
    ref.current.getContext("2d").drawImage(source, 0, 0);
  }, [source]);
  return (
    <figure>
      <canvas
        ref={ref}
        width={source.width}
        height={source.height}
        aria-label={label}
      />
      <figcaption>{label}</figcaption>
    </figure>
  );
}
export default function PassportBackground({
  report,
  spec,
  country,
  selected,
  choose,
  retry,
  disabled,
}) {
  const policy = (spec.backgroundRule ?? backgrounds[country]).policy;
  const lastNotice = useRef("");
  useEffect(() => {
    if (!report) return;
    const key = report.error
      ? "error:" + report.error
      : report.preview
        ? "warning:" + (report.issues || []).join(" · ")
        : "success";
    if (lastNotice.current === key) return;
    lastNotice.current = key;
    if (report.error)
      toast.error(
        friendlyError(report.error, "Could not check the photo background."),
      );
    else if (report.preview && report.issues?.length)
      toast.warning(report.issues.join(" · "));
  }, [report]);
  return (
    <section className="ppCard ppBackground" aria-live="polite">
      <div className="ppRow">
        <h2>Background check</h2>
        <strong>{spec.background}</strong>
      </div>
      {!report ? (
        <p role="status">Analyzing the original on your device...</p>
      ) : report.error ? (
        <div>
          <button disabled={disabled} onClick={retry}>
            Retry check
          </button>
        </div>
      ) : !report.preview ? (
        null
      ) : (
        <>
          <p>
            Retake against a plain {spec.background.toLowerCase()} background
            in even light.
          </p>
          <div className="ppCompare">
            <Photo source={report.original} label="Original crop" />
            <Photo source={report.preview} label="AI-modified background" />
          </div>
          <div className="ppCaution">
            {policy === "original"
              ? "Use an unaltered photo for this application."
              : policy === "provider"
                ? "Use an authorized photographer or booth."
                : "Permission for digital replacement is unverified."}{" "}
            The AI preview is for reference only. Do not submit it. Check hair
            and clothing edges.
          </div>
          <div className="ppBtns">
            <button
              disabled={disabled}
              aria-pressed={!selected}
              className={!selected ? "ppPrimary" : ""}
              onClick={() => choose(false)}
            >
              {selected ? "Restore original" : "Original selected"}
            </button>
            <button
              disabled={disabled}
              aria-pressed={selected}
              className={selected ? "ppPrimary" : ""}
              onClick={() => choose(true)}
            >
              {selected ? "AI reference selected" : "Use AI reference"}
            </button>
          </div>
          <small>
            Changing the crop or document resets the selection to the original.
          </small>
        </>
      )}
    </section>
  );
}
