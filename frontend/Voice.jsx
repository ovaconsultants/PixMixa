import React, { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { record, transcribe, canRecord } from "./dictation";
import "./voice.css";

export function useVoice({ active, busy, blocked, input, write }) {
  const session = useRef(null),
    field = useRef(null);
  const [seconds, tick] = useState(0);
  const [status, setStatus] = useState(""),
    [error, warn] = useState("");
  const [language, choose] = useState(() => {
    try {
      return (
        JSON.parse(
          localStorage.getItem("pixmixa.voice.v1") ??
            localStorage.getItem("framista.voice.v1"),
        )?.language?.slice(0, 2) || "en"
      );
    } catch {
      return "en";
    }
  });
  function close() {
    session.current?.abort();
    session.current = null;
    setStatus("");
    warn("");
  }
  useEffect(() => {
    const hide = () => {
      if (document.hidden) close();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      close();
      document.removeEventListener("visibilitychange", hide);
    };
  }, [active]);
  async function start() {
    if (session.current || busy || blocked || !active) return;
    const current = new AbortController();
    session.current = current;
    const { signal } = current;
    warn("");
    setStatus("Starting microphone");
    let interval;
    try {
      const audio = await record(signal, (stop) => {
        current.stop = stop;
        tick(0);
        setStatus("Recording");
        const start = performance.now();
        interval = setInterval(
          () => tick(Math.floor((performance.now() - start) / 1000)),
          250,
        );
      });
      clearInterval(interval);
      signal.throwIfAborted();
      setStatus("Transcribing...");
      const text = await transcribe(audio, language, signal);
      signal.throwIfAborted();
      const draft = input + (input && !/\s$/.test(input) ? " " : "") + text;
      write(draft);
      if (draft.length > 600)
        warn("Shorten the draft to 600 characters before sending.");
      requestAnimationFrame(() => {
        if (!field.current || session.current) return;
        field.current.focus();
        field.current.setSelectionRange(draft.length, draft.length);
      });
    } catch (e) {
      if (!signal.aborted)
        warn(
          e.name === "NotAllowedError"
            ? "Allow microphone access in site settings."
            : e.name === "NotFoundError"
              ? "No microphone found. Connect one and try again."
              : e.name === "NotReadableError"
                ? "Microphone unavailable. Check whether another app is using it."
                : e.message,
        );
    } finally {
      clearInterval(interval);
      if (session.current === current) {
        session.current = null;
        setStatus("");
      }
    }
  }
  return {
    field,
    recording: !!status,
    close,
    mic: (
      <button
        className="draftMic"
        type="button"
        aria-label={status === "Recording" ? "Stop" : "Dictate instruction"}
        title={status ? "Finish dictation" : "Dictate with PixMixa Whisper"}
        aria-pressed={!!status}
        disabled={
          !canRecord || busy || blocked || (!!status && status !== "Recording")
        }
        onClick={status ? () => session.current?.stop() : start}
      >
        {status === "Recording" ? (
          <Square size={16} fill="currentColor" />
        ) : (
          <Mic size={17} />
        )}
      </button>
    ),
    controls: (
      <div className="voiceControls">
        {status ? (
          <>
            <span role="status">
              {status}
              {status === "Recording" &&
                " 0:" + String(seconds).padStart(2, "0")}
            </span>
            <button type="button" onClick={close}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <select
              aria-label="Dictation language"
              value={language}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="en">English</option>
              <option value="hi">हिन्दी</option>
              <option value="es">Español</option>
            </select>
            <small>
              {canRecord
                ? "Whisper transcribes speech on your PixMixa server."
                : "Use HTTPS or localhost and a browser with microphone recording support."}
            </small>
          </>
        )}
        {error && <small role="alert">{error}</small>}
      </div>
    ),
  };
}
