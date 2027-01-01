import React, { useState, useEffect, useRef } from "react";
import { Glasses } from "lucide-react";
import { Photo } from "./PassportBackground.jsx";
import { eyewearRules } from "./passportEyewear.mjs";
import { detectEyewear, removeEyewear } from "./eyewear";
import { friendlyError, toast } from "./toast";

export default function PassportEyewear({
  input,
  country,
  choose,
  upload,
  disabled,
  selected,
  background,
}) {
  const [state, set] = useState({ pending: true }),
    [attempt, retry] = useState(0);
  const controller = useRef();
  useEffect(() => {
    let live = true;
    set({ pending: true });
    detectEyewear(input)
      .then((result) => {
        if (live) set({ result });
      })
      .catch(() => {
        if (live) {
          set({ failure: true });
          toast.warning("Could not check for glasses. Check manually.");
        }
      });
    return () => {
      live = false;
      controller.current?.abort();
      controller.current = null;
    };
  }, [input, attempt]);
  useEffect(() => {
    if (state.error)
      toast.error(
        friendlyError(state.error, "Could not remove glasses. Try again."),
      );
  }, [state.error]);
  async function preview() {
    const task = new AbortController();
    controller.current = task;
    set({ result: state.result, working: true });
    const timeout = setTimeout(() => task.abort(), 90000);
    try {
      const edited = await removeEyewear(state.result, task.signal);
      task.signal.throwIfAborted();
      set({ result: state.result, edited });
    } catch (e) {
      if (controller.current === task)
        set({
          result: state.result,
          error: task.signal.aborted
            ? "Removal timed out. Try again."
            : e.message,
        });
    } finally {
      clearTimeout(timeout);
    }
  }
  const { result, working, edited, kept } = state;
  function keep() {
    controller.current?.abort();
    controller.current = null;
    set({ result, kept: true });
    if (selected) choose(null);
  }
  return (
    <section className="ppCard ppEyewear" aria-live="polite">
      <h2>
        <Glasses />
        Eyewear check
      </h2>
      {state.pending ? (
        <p role="status">Checking for glasses on this device...</p>
      ) : state.failure ? (
        <>
          <button onClick={() => retry(attempt + 1)}>
            Retry eyewear check
          </button>
        </>
      ) : !result ? (
        <p>No glasses detected. Check for glare and tinted lenses.</p>
      ) : (
        <>
          <div className="ppCaution">
            <strong>Glasses detected. What would you like to do?</strong>
            <p>
              {eyewearRules[country]} We recommend uploading a new photo without
              glasses.
            </p>
          </div>
          {kept ? (
            <button onClick={() => set({ result })}>
              Show glasses options
            </button>
          ) : (
            <>
              <p>
                AI removal can change your appearance and cause passport
                rejection. Use the result for reference only.{" "}
                {result.dark &&
                  "Hidden eyes cannot be recovered. AI can only estimate them."}
              </p>
              {background ? (
                <p>Restore the original background before removing glasses.</p>
              ) : (
                <>
                  {edited && (
                    <div className="ppCompare">
                      <Photo source={input.photo} label="Original crop" />
                      <Photo source={edited} label="AI glasses removal" />
                    </div>
                  )}
                  {working ? (
                    <p role="status">Reconstructing the glasses area...</p>
                  ) : (
                    !edited && (
                      <small>
                        Remove Glasses with AI sends a square face crop and
                        glasses mask to your PixMixa server. Detection stays on
                        this device.
                      </small>
                    )
                  )}
                  <div className="ppBtns">
                    {!working && !edited && (
                      <button disabled={disabled} onClick={preview}>
                        Remove Glasses with AI
                      </button>
                    )}
                    {edited && !selected && (
                      <button
                        disabled={disabled}
                        className="ppPrimary"
                        onClick={() => choose(edited)}
                      >
                        Accept AI preview
                      </button>
                    )}
                    <button disabled={disabled} onClick={upload}>
                      Upload Another Photo
                    </button>
                    <button disabled={disabled} onClick={keep}>
                      {working
                        ? "Cancel removal"
                        : selected
                          ? "Restore original photo"
                          : edited
                            ? "Reject preview"
                            : "Keep Original"}
                    </button>
                  </div>
                  {selected && (
                    <strong>
                      AI glasses removal selected for reference downloads only.
                      Restore the original photo to use background replacement.
                      Changing the crop or preset clears this edit.
                    </strong>
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
