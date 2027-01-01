import { beginPrompt, fault } from "./account";
import { requestPlan } from "./assistantPlan.mjs";
import {
  Insight,
  describeChange,
  answer,
  recipe,
  suggestions,
  thumbnail,
  useAnalysis,
} from "./PhotoCoach";
import { adjust } from "./photoAdvice.mjs";
import { Eraser, Type, Trash2, ScanLine, ChevronRight } from "lucide-react";
import { useRemovalSelection } from "./RemovalSelection";
import { CaptionEditor } from "./CaptionEditor";
import { useVoice } from "./Voice";
import { translateClause } from "./speechLanguage.mjs";
import React, { useState, useRef, useEffect } from "react";
import { friendlyError, toast } from "./toast";
import { Paperclip, Send, Undo2, Redo2, Sparkles, X } from "lucide-react";
import { executeEdit, Clarify } from "./executeEdit";
import { bitmap } from "./render";
import "./assistant.css";

const dictationEnabled = import.meta.env.VITE_ASSISTANT_DICTATION === "true";
export function useAssistant({
  base,
  canvas,
  active,
  minimize,
  s,
  img,
  paint,
  empty,
  apply,
  clearAssistantContext,
  undo,
  redo,
  past,
  future,
  initial,
  busy,
  compare,
  before,
  panMode,
}) {
  const [analysis, analyze] = useAnalysis();
  const [retryPrompt, offerModel] = useState("");
  const [plannerMode, setPlannerMode] = useState("");
  const [topic, focusTopic] = useState(""),
    [showAnalysis, showReport] = useState(false);
  const [messages, history] = useState(initial?.state.chat || []);
  const [input, write] = useState(""),
    [attachment, attach] = useState(null);
  const [job, progress] = useState(""),
    [result, preview] = useState(null),
    [pending, wait] = useState(null);
  const controller = useRef(),
    log = useRef(),
    picker = useRef();
  const locked = !!(job || result || pending);
  const generation = useRef(0);
  const caption = pending?.caption;
  function startCaption(op = {}, prompt = "") {
    compare(false);
    panMode(false);
    wait({
      kind: "caption",
      prompt,
      caption: {
        kind: "Text",
        caption: true,
        text: op.text || "",
        color: op.color || "#ffffff",
        x: 50,
        y: op.y ?? 12,
        size: 7,
        font: "Arial",
        alpha: 100,
        angle: 0,
      },
    });
  }
  function updateCaption(patch) {
    wait((previous) => ({
      ...previous,
      caption: { ...previous.caption, ...patch },
    }));
  }
  function applyCaption() {
    const prompt = pending.prompt || "Add text " + caption.text;
    const confirmation = "Text added. You can edit it in Layers.";
    applyEdit({
      confirmation,
      draft: {
        ...s,
        layers: [...(s.layers || []), caption],
        assistantOps: [
          {
            type: "text",
            text: caption.text,
            y: caption.y,
            color: caption.color,
          },
        ],
        assistantHistory: [
          ...(s.assistantHistory || []).slice(-2),
          { user: true, text: prompt },
          { user: false, text: confirmation },
        ],
      },
    });
    wait(null);
  }
  const manual = pending?.kind === "manual";
  const selection = useRemovalSelection(base, canvas, manual, busy, (mask) =>
    submit("Remove selected areas", null, null, mask),
  );
  function selectRemoval() {
    if (!img || busy || voice.recording || controller.current) return;
    beginSelection();
  }
  function beginSelection(prompt = "Remove selected areas") {
    selection.clear();
    compare(false);
    panMode(false);
    wait({
      kind: "manual",
      prompt,
      operations: [{ type: "remove", target: "selection", position: "single" }],
    });
  }
  const voice = useVoice({
    active: dictationEnabled && active && (!before || !!result),
    busy: busy || !img,
    blocked:
      !!job ||
      !!result ||
      ["point", "keep", "attachment"].includes(pending?.kind),
    input,
    write,
  });
  function changeHistory(action) {
    const back = action === "undo";
    if (!(back ? past : future).length) {
      message(back ? "Nothing to undo yet." : "Nothing to redo yet.");
      return;
    }
    focusTopic("applied");
    if (back) undo();
    else redo();
    message(back ? "Undid the last change." : "Redid the last change.");
  }
  function applyEdit(next) {
    focusTopic("applied");
    apply(next.draft);
    preview(null);
    compare(false);
    toast.success("Photo edit applied.");
    message(next.confirmation + " You can undo this edit.");
  }
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (log.current)
      log.current.scrollTop = messages.length ? log.current.scrollHeight : 0;
  }, [messages, job, active, result, topic, showAnalysis]);
  function message(text, user = false) {
    history((prev) => [...prev.slice(-59), { user, text }]);
  }
  function clearConversation() {
    offerModel("");
    history([]);
    focusTopic("");
    showReport(false);
    write("");
    attach(null);
    clearAssistantContext();
  }
  function reset() {
    offerModel("");
    analyze(null);
    focusTopic("");
    showReport(false);
    selection.clear();
    voice.close();
    generation.current++;
    controller.current?.abort();
    write("");
    attach(null);
    wait(null);
    preview(null);
    history([]);
  }
  function cancel() {
    focusTopic("cancelled");
    selection.clear();
    voice.close();
    generation.current++;
    if (controller.current) {
      controller.current.abort();
      return;
    }
    message(result ? "Preview discarded." : "Request cancelled.");
    wait(null);
    preview(null);
    compare(false);
  }
  const report = analysis?.cards ? analysis : null;
  const canAsk = !job && !pending;
  const chips = canAsk ? suggestions(report, topic, result) : [];
  const ask = (label, key) => submit(label, null, attachment, null, key);
  async function submit(
    text,
    point,
    file = attachment,
    manualMask = null,
    requested = null,
    download = false,
  ) {
    if (voice.recording || busy || controller.current) return;
    voice.close();
    const reply = text.trim();
    if (!reply && !point) return;
    const usage=beginPrompt(reply);
    try {
    let prompt = pending?.prompt || reply,
      answers = { ...pending?.answers };
    offerModel("");
    if (!download) message(reply || "Selected a point on the photo", true);
    write("");
    showReport(false);
    let baseState = s,
      baseImage = img;
    let key = typeof requested === "string" ? requested : null;
    let direct = Array.isArray(requested) ? requested : null;
    if (!pending && !point) {
      const line = reply.toLowerCase().replace(/[.!?]+$/, "");
      const approval =
        /^(yes|apply(?: it| changes)?|looks good|go ahead)(?:$|[,!.]| and\b)/i.test(
          line,
        );
      if (!result && !requested) {
        if (
          /^(how (can|could|should|do) (i|we)|what can i do to) (improve|enhance|fix) (this |my |the )?(photo|image|portrait|picture)( better)?$/.test(
            line,
          )
        )
          key = "recommend";
        else if (
          /^(what else|why|why these edits|any other ideas|what would you suggest)$/.test(
            line,
          ) &&
          topic
        )
          key = "recommend";
        else if (
          /^(how|how do i do that|walk me through it|explain that)$/.test(
            line,
          ) &&
          topic
        )
          key = "guide";
        else if (
          /^(what about|how about|and) (the )?(lighting|light|colors?|colours?|framing|composition)$/.test(
            line,
          )
        )
          key = /light/.test(line)
            ? "lighting"
            : /fram|composition/.test(line)
              ? "composition"
              : "effects";
        else if (
          /^(can you |please )?(auto(matically)? (improve|enhance)|(improve|enhance) (my|this|the) (photo|image|picture) automatically)( (my|this|the) (photo|image|picture))?$/.test(
            line,
          )
        )
          key = "autoPreview";
        else if (
          report?.feature?.ops[0].type === "skyColor" &&
          /^(make (the )?sky (more )?(vibrant|colorful|colourful)|deepen the sky)$/.test(
            line,
          )
        )
          key = "feature";
      }
      if (result) {
        if (key === "explainPreview" || line === "what changed") {
          try {
            return message(describeChange(result.preview, report.metrics));
          } catch {
            return message(
              "I couldn't compare the image statistics. Use Compare before to inspect the change.",
            );
          }
        }
        const adjustable = result.ops.every((o) => o.type === "adjust");
        if (!key && /^(cancel|discard|no|never mind)$/.test(line))
          return cancel();
        if (
          !key &&
          /^(compare|before|after|show original|how does it compare)$/.test(
            line,
          )
        )
          key = "compare";
        if (key === "compare") {
          const original =
            /^(before|show original)$/.test(line) ||
            (line !== "after" && !before);
          compare(original);
          return message(
            !original
              ? "Showing the edited preview."
              : "Showing the photo before this edit.",
          );
        }
        if (
          !key &&
          /^(just a little|a little|subtle|less|a bit less|slightly)$/.test(
            line,
          )
        ) {
          if (!adjustable)
            return message(
              "This preview has no adjustable sliders. Discard it to try a different edit.",
            );
          direct = result.ops.map((o) => ({
            ...o,
            value:
              o.key === "Brightness" && o.value > 5
                ? 5
                : Math.sign(o.value) *
                  Math.max(1, Math.round(Math.abs(o.value) / 2)),
          }));
        }
        if (
          !key &&
          /^(stronger|brighter|more light|a lot brighter)$/.test(line)
        )
          key = "strong";
        if (key === "strong" && !adjustable)
          return message(
            "Apply this preview first to brighten the edited photo.",
          );
        if (key === "strong" && adjustable) {
          direct = result.ops.map((o) =>
            o.key === "Brightness"
              ? { ...o, value: Math.min(100, Math.max(22, o.value + 7)) }
              : o,
          );
          if (!direct.some((o) => o.key === "Brightness"))
            direct.push(adjust("Brightness", 10));
        }
        if (approval) {
          baseState = result.draft;
          applyEdit(result);
          prompt = reply
            .replace(
              /^(yes|apply changes|apply it|apply|looks good|go ahead)[,.! ]*(and )?/i,
              "",
            )
            .trim();
          if (!prompt) return;
        }
        if (
          key === "contrast" ||
          /^(?:add|increase|improve|boost|more) (?:the )?contrast(?: too)?[.!]?$/i.test(
            prompt,
          )
        ) {
          if (!approval && !adjustable)
            return message(
              "Apply this preview first to add contrast to the edited photo.",
            );
          const extra = adjust(
            "Contrast",
            report?.metrics.contrast > 65 ? 4 : 10,
          );
          direct = approval ? [extra] : [...result.ops, extra];
        }
        if (!approval && !key && !direct) {
          return message(
            "This preview is still open. Apply it before starting a new edit, or discard it to keep the previous photo.",
          );
        }
      }
      if (
        !key &&
        topic === "professional" &&
        /\b(natural|subtle|soft)\b/.test(line)
      )
        key = "natural";
      if (
        !key &&
        topic === "professional" &&
        /\b(studio|dramatic|bold)\b/.test(line)
      )
        key = "studio";
      if (
        !key &&
        !result &&
        topic &&
        /^(yes|show me|(?:can you )?show me a preview|preview|do it|go ahead)$/.test(
          line,
        )
      )
        key =
          topic === "effects"
            ? "studio"
            : topic === "lighting"
              ? "lightPreview"
              : "natural";
      if (
        !key &&
        /^(improve my photo|auto[- ]?enhance|improve automatically)$/.test(line)
      )
        key = "autoPreview";
      if (key && !report && !direct) {
        toast.warning("Please select an image before continuing.");
        return message(
          "I need a readable photo preview before I can recommend settings.",
        );
      }
      if (key === "autoPreview") {
        message(answer("auto", report));
        key = "natural";
      }
      if (key) {
        direct = direct || recipe(key, report);
        if (!direct) {
          focusTopic(key);
          return message(answer(key, report));
        }
      }
    }
    let sceneReply;
    if (pending && !manualMask) {
      let localized;
      try {
        localized = translateClause(reply);
      } catch (err) {
      usage.status=err.name==="AbortError"?"CANCELLED":err instanceof Clarify?"SUCCESS":"FAILED";
        toast.error(
          friendlyError(err, "Could not understand that response. Try again."),
        );
        return;
      }
      const { index, kind } = pending;
      if (point)
        answers[index] = {
          ...answers[index],
          ...point,
          kind,
          position: kind === "keep" ? "keep" : "tap",
        };
      else if (
        kind === "choice" &&
        /^(?:the )?(left|right|middle|all)(?: one)?[.!]?$/i.test(localized)
      ) {
        answers[index] = {
          ...answers[index],
          position: localized.toLowerCase().match(/left|right|middle|all/)[0],
        };
      } else if (kind === "scene" && !file) {
        sceneReply = reply;
      } else if (!file || !["scene", "attachment"].includes(kind)) {
        message(
          "Tap the photo to answer, or cancel this request to start another.",
        );
        return;
      }
    }
    if (!prompt) return;
    generation.current++;
    const handle = new AbortController();
    controller.current = handle;
    wait(null);
    compare(false);
    panMode(false);
    progress(direct ? "Editing image..." : "Understanding instruction...");
    let operations = direct || pending?.operations;
    const removalRequest = /\b(remove|delete|erase|get rid of)\b/i.test(prompt);
    const describesSign = /\b(banner|billboard|signboard|poster)\b/i.test(
      prompt,
    );
    function offerSelection() {
      const question =
        "Tap the object or drag a box around it. You can select more than one.";
      beginSelection(prompt);
      message(question);
    }
    try {
      if (baseState !== s && baseState.source !== s.source)
        baseImage = await bitmap(baseState.source);
      if (!operations || sceneReply) {
        const { status, data, local, device } = await requestPlan(
          {
            prompt: sceneReply
              ? ("Change the background to " + sceneReply).slice(0, 600)
              : prompt,
            version: past.length,
            selected: !!(s.smart || s.path),
            attached: !!file,
            background: s.gallery || s.bg || "Original",
            previous: baseState.assistantOps
              ? JSON.stringify(baseState.assistantOps).slice(0, 500)
              : "",
            history: baseState.assistantHistory || [],
          },
          handle.signal,
          { download, progress, submission:usage.pending },
        );
        handle.signal.throwIfAborted();
        usage.model=device?"device-qwen":local?"built-in":"server";
        if(status>=400) usage.status="FAILED";
        setPlannerMode(
          device
            ? "On-device Qwen"
            : local || status >= 500
              ? "Built-in commands"
              : "",
        );
        if (
          status === 422 &&
          !sceneReply &&
          /\b(remove|delete|erase|get rid of)\b/i.test(prompt)
        ) {
          return offerSelection();
        }
        if (status >= 500) {
          if (removalRequest && !pending) return offerSelection();
          if (!pending && !sceneReply) offerModel(reply);
          if (report) focusTopic("recommend");
          toast.error(
            "The photo assistant is unavailable. Try a built-in adjustment.",
          );
          return message(
            friendlyError(
              data.detail,
              "I couldn’t match this request to a built-in edit. Try a specific change like “increase brightness by 10”, or use Qwen on this device to interpret your message.",
            ),
          );
        }
        if (status >= 400)
          throw Error(
            typeof data.detail === "string"
              ? data.detail
              : "Cannot plan that edit.",
          );
        if (sceneReply) {
          const [choice] = data.operations;
          if (
            data.operations.length !== 1 ||
            choice.type !== "background" ||
            !choice.scene
          ) {
            wait(pending);
            return message(
              "Which gallery background would you like? Try beach, garden or New Year.",
            );
          }
          answers[pending.index] = {
            ...answers[pending.index],
            scene: choice.scene,
          };
        } else operations = data.operations;
        const action = operations[0].type;
        if (action === "advice") {
          if (!report)
            return message(
              "I couldn't read the current photo. Try reopening the image.",
            );
          const subject = operations[0].topic;
          focusTopic(subject);
          message(answer(subject, report));
          if (subject !== "auto") return;
          operations = report.natural;
        }
        if (
          action === "open_text" ||
          (operations.length === 1 && action === "text")
        ) {
          startCaption(operations[0], prompt);
          return message(
            action === "text"
              ? "Check the text on your photo and adjust its position."
              : "Type your words below, then tap the photo to position them.",
          );
        }
        if (["undo", "redo"].includes(action)) return changeHistory(action);
        // Never substitute a gallery backdrop for an unidentified sign in the photo.
        if (
          !pending &&
          (action === "clarify" ||
            (action === "unsupported" && (removalRequest || describesSign)) ||
            (describesSign &&
              action === "background" &&
              !/\b(background|backdrop|sky)\b/i.test(prompt)) ||
            (operations.length === 1 &&
              action === "remove" &&
              operations[0].target === "point" &&
              !s.smart))
        )
          return offerSelection();
        if (action === "unsupported")
          return message(
            "I can't perform that request. Try a photo adjustment, background change or object removal.",
          );
      }
      progress("Editing image...");
      const next = await executeEdit({
        operations: structuredClone(operations),
        answers,
        attachment: file,
        s: manualMask ? { ...baseState, smart: manualMask } : baseState,
        img: baseImage,
        paint,
        empty,
        signal: handle.signal,
        progress,
      });
      handle.signal.throwIfAborted();
      next.draft.assistantOps = operations.map((op, i) =>
        answers[i]?.scene ? { ...op, scene: answers[i].scene } : op,
      );
      // Keep context on the committed image version, so discards and undo restore it.
      next.draft.assistantHistory = [
        ...(baseState.assistantHistory || []).slice(-2),
        { user: true, text: prompt },
        { user: false, text: next.confirmation },
      ];
      selection.clear();
      next.ops = operations;
      next.thumb = thumbnail(next.preview);
      next.original = baseState === s ? analysis?.thumb : result?.thumb;
      preview(next);
      const changes = operations
        .filter((o) => o.type === "adjust")
        .map((o) => o.key + " " + (o.value > 0 ? "+" : "") + o.value);
      const brightness =
        operations.length === 1 &&
        operations[0].key === "Brightness" &&
        operations[0].value > 0;
      focusTopic("preview");
      message(
        (changes.length
          ? "Preview · " + changes.join(", ") + ". "
          : "Your preview is ready. ") +
          (brightness
            ? operations[0].value <= 5
              ? "Here is a subtle lift. Apply it or add contrast?"
              : operations[0].value >= 22
                ? "Check bright areas before applying."
                : "Would you like a subtle lift or a brighter look?"
            : "Compare the two versions before applying."),
      );
    } catch (err) {
      usage.status=err.name==="AbortError"?"CANCELLED":err instanceof Clarify?"SUCCESS":"FAILED";
      if (handle.signal.aborted) message("Cancelled. The photo is unchanged.");
      else {
        if (manualMask) wait(pending);
        else if (err instanceof Clarify)
          wait({
            prompt,
            operations,
            answers,
            index: err.index,
            kind: err.kind,
          });
        const offline =
          err instanceof TypeError ||
          err instanceof SyntaxError ||
          /Cannot load or reach/.test(err.message);
        if (offline && !operations && report) focusTopic("recommend");
        const userMessage = friendlyError(
          err,
          offline
            ? "Could not reach the photo editing service. Check the connection and try again."
            : "Photo editing failed. Please try again.",
        );
        if (!(err instanceof Clarify)) toast.error(userMessage);
        message(
          offline && !operations
            ? "I couldn’t reach the editing service. Try a suggested adjustment or check the connection."
            : userMessage,
        );
      }
    } finally {
      controller.current = null;
      progress("");
    }
    } catch(error) {usage.status="FAILED";throw error} finally {usage.finish()}
  }
  async function upload(e) {
    const file = e.target.files?.[0];
    const version = ++generation.current;
    e.target.value = "";
    if (!file) return;
    try {
      if (
        !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
        file.size > 50000000
      )
        throw Error();
      const im = await bitmap(file);
      if (im.width * im.height > 32000000) throw Error();
    } catch {
      fault("UPLOAD");
      toast.warning("Choose a readable JPG, PNG or WebP up to 50 MB and 32 MP.");
      return;
    }
    if (version !== generation.current) return;
    attach(file);
    toast.success("Image attached.");
    if (pending && ["attachment", "scene"].includes(pending.kind))
      submit("Attached " + file.name, null, file);
  }
  const tapping =
    !!caption ||
    manual ||
    (pending && ["choice", "point", "keep"].includes(pending.kind));
  function tap(e) {
    if (voice.recording) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (caption)
      return updateCaption({
        x: (100 * (e.clientX - r.left)) / r.width,
        y: (100 * (e.clientY - r.top)) / r.height,
      });
    submit("", {
      x: (e.clientX - r.left) / r.width,
      y: (e.clientY - r.top) / r.height,
    });
  }
  const panel = (
    <section className="assistantBox">
      <div className="chatHeading">
        <span className="coachMark">
          <Sparkles size={19} />
        </span>
        <h2>
          PixMixa AI Assistant
          <small>
            {job
              ? "Working on your photo"
              : result
                ? "Review your preview"
                : analysis?.status === "loading"
                  ? "Checking the scene"
                  : analysis?.status === "limited"
                    ? "Pixel analysis only"
                    : analysis?.error
                      ? "Analysis unavailable"
                      : plannerMode || "Photo editor"}
          </small>
        </h2>
        <button
          title="Photo analysis"
          aria-label="Photo analysis"
          aria-pressed={showAnalysis}
          disabled={locked || !messages.length}
          onClick={() => showReport(!showAnalysis)}
        >
          <ScanLine size={17} />
        </button>
        <button
          title="Clear conversation"
          aria-label="Clear conversation"
          disabled={locked || !messages.length}
          onClick={clearConversation}
        >
          <Trash2 size={16} />
        </button>
        <button
          title="Minimize assistant"
          aria-label="Minimize assistant"
          onClick={minimize}
        >
          <X size={18} />
        </button>
      </div>
      <div
        className="assistantLog"
        role="log"
        aria-label="Editing conversation"
        ref={log}
      >
        {!messages.length && !pending && !job && !result && (
          <>
            <div className="coachHello">Let's take a look at your photo.</div>
            <Insight
              key={analysis?.thumb}
              a={analysis}
              run={ask}
              disabled={busy || voice.recording}
            />
          </>
        )}
        {messages.map(({ user, text }, i) => (
          <p key={i} className={user ? "fromUser" : ""}>
            <strong>{user ? "You" : "PixMixa"}</strong>
            {!user &&
            text.startsWith("The language model is unavailable.") &&
            messages[i - 1]?.user ? (
              <>
                An earlier edit didn’t run.{" "}
                <button
                  disabled={locked || busy}
                  onClick={() => write(messages[i - 1].text)}
                >
                  Restore request
                </button>
              </>
            ) : (
              text
            )}
          </p>
        ))}
        {retryPrompt && !locked && (
          <div className="deviceChoice">
            <button
              className="assistantPrimary"
              disabled={busy}
              onClick={() =>
                submit(retryPrompt, null, attachment, null, null, true)
              }
            >
              Download Qwen &amp; retry · 429 MB
            </button>
            <small>
              Optional download from Hugging Face. Runs in this browser and uses
              local storage when available. PixMixa checks the proposed edit
              before previewing it.
            </small>
          </div>
        )}
        {showAnalysis && messages.length > 0 && !locked && (
          <Insight
            key={analysis?.thumb}
            a={analysis}
            run={ask}
            disabled={busy}
          />
        )}
        {result && !job && (
          <div className="chatCompare">
            {result.original && (
              <button aria-pressed={before} onClick={() => compare(true)}>
                <img alt="Before edit" src={result.original} />
                Before
              </button>
            )}
            <button aria-pressed={!before} onClick={() => compare(false)}>
              <img alt="After edit" src={result.thumb} />
              Preview
            </button>
          </div>
        )}
        {job && (
          <div role="status">
            <progress aria-label="Editing" />
            {job}
          </div>
        )}
      </div>
      {caption && (
        <CaptionEditor
          layer={caption}
          update={updateCaption}
          apply={applyCaption}
          cancel={cancel}
          busy={busy}
        />
      )}
      {manual && selection.controls}
      {chips.length > 0 && (
        <div className="questionChips" aria-label="Follow-up suggestions">
          {chips.map(([label, key]) => (
            <button
              key={key}
              disabled={busy || voice.recording}
              onClick={() => ask(label, key)}
            >
              {label}
              <ChevronRight size={13} />
            </button>
          ))}
        </div>
      )}
      {pending &&
        !manual &&
        !caption &&
        pending.operations?.[pending.index]?.type !== "extend_hair" && (
          <button disabled={busy || voice.recording} onClick={selectRemoval}>
            Select to remove
          </button>
        )}
      {job || (pending && !caption) ? (
        <div className="wrap">
          {pending?.kind === "choice" &&
            ["Left", "Middle", "Right", "All"].map((k) => (
              <button
                key={k}
                disabled={voice.recording}
                onClick={() => submit(k)}
              >
                {k}
              </button>
            ))}
          <button onClick={cancel}>Cancel</button>
        </div>
      ) : null}
      {result && !job && (
        <div className="assistantReview">
          {result.flattened && (
            <small>Applying merges visible layers. Undo restores them.</small>
          )}
          <div className="wrap">
            <button disabled={busy} onClick={() => compare(!before)}>
              {before ? "Show preview" : "Compare before"}
            </button>
            <button disabled={busy} onClick={cancel}>
              Discard
            </button>
            <button
              className="assistantPrimary"
              disabled={busy}
              onClick={() => applyEdit(result)}
            >
              Apply changes
            </button>
          </div>
        </div>
      )}
      {!job && !manual && !caption && (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit(input);
            }}
          >
            {attachment && (
              <button
                type="button"
                title="Remove attachment"
                onClick={() => attach(null)}
              >
                <X size={15} />
                {attachment.name}
              </button>
            )}
            <div className={dictationEnabled ? "draftInput" : "chatDraft"}>
              <textarea
                ref={voice.field}
                readOnly={voice.recording}
                aria-label="Editing instructions"
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    if (
                      input.trim() &&
                      input.length <= 600 &&
                      !dictationEnabled
                    )
                      submit(input);
                  }
                }}
                maxLength={600}
                rows={2}
                value={input}
                onChange={(e) => {
                  voice.close();
                  write(e.target.value);
                }}
                placeholder={
                  tapping
                    ? "Tap the photo to answer…"
                    : result
                      ? "Refine this preview or say yes…"
                      : "Ask about your photo or describe an edit…"
                }
              />
              {dictationEnabled && voice.mic}
            </div>
            <input
              hidden
              ref={picker}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={upload}
            />
            <div className="wrap composerActions">
              {!locked && (
                <>
                  <button
                    type="button"
                    title="Add text"
                    aria-label="Add text"
                    disabled={busy || voice.recording || !img}
                    onClick={() => startCaption()}
                  >
                    <Type size={17} />
                  </button>
                  <button
                    type="button"
                    title="Select to remove"
                    aria-label="Select to remove"
                    disabled={busy || voice.recording || !img}
                    onClick={selectRemoval}
                  >
                    <Eraser size={17} />
                  </button>
                </>
              )}
              {!result && (
                <button
                  type="button"
                  aria-label="Attach image"
                  title="Attach image"
                  disabled={!!tapping || voice.recording}
                  onClick={() => picker.current.click()}
                >
                  <Paperclip size={17} />
                </button>
              )}
              <button
                className="assistantPrimary"
                disabled={
                  voice.recording || !input.trim() || input.length > 600 || busy
                }
                type="submit"
              >
                <Send size={15} />
                Send
              </button>
            </div>
          </form>
        </>
      )}
      {dictationEnabled && voice.controls}
      {!pending && !job && !result && (
        <div className="chatHistoryActions">
          <small>Preview first · You decide what to keep</small>
          <button
            title="Undo edit"
            aria-label="Undo edit"
            disabled={!past.length || locked || busy || voice.recording}
            onClick={() => changeHistory("undo")}
          >
            <Undo2 size={15} />
          </button>
          <button
            title="Redo edit"
            aria-label="Redo edit"
            disabled={!future.length || locked || busy || voice.recording}
            onClick={() => changeHistory("redo")}
          >
            <Redo2 size={15} />
          </button>
        </div>
      )}
    </section>
  );
  return {
    panel,
    analyze,
    caption,
    locked,
    job,
    reset,
    messages,
    result,
    tapping,
    selectionEvents: manual ? selection.events : null,
    tap,
    recording: voice.recording,
  };
}
