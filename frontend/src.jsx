import { track, fault } from "./account";
import { Project } from "./Projects";
import { Monitor, Visuals, Sequence } from "./VideoTools";
import { finish } from "./video";
import SoundPicker from "./SoundPicker";
import {
  MusicTimeline,
  usePlayers,
  newId,
  readDuration,
} from "./MusicTimeline";
import { syncPlayers, appendMix } from "./music.mjs";
import { lengthOf, sourceAt, exportRanges } from "./clips.mjs";
import Timeline from "./Timeline";
import React, { useRef, useState, useEffect, useCallback } from "react";
import { friendlyError, toast } from "./toast";
import { apiUrl, apiFetch } from "./api.mjs";

import {
  Film,
  Type,
  Palette,
  Blend,
  Image,
  Sliders,
  Music2,
  RotateCcw,
  CircleHelp,
  X,
  Download,
  ArrowRight,
  MonitorPlay,
  Plus,
  Info,
  LoaderCircle,
  AudioLines,
  Play,
} from "lucide-react";

function useUrl(file) {
  const [url, set] = useState("");
  useEffect(() => {
    const next = file ? URL.createObjectURL(file) : "";
    set(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}

function Upload({ kind, file, change, warn }) {
  const video = kind === "video";
  const types = video
    ? [".mp4", ".mov", ".webm"]
    : [".mp3", ".wav", ".m4a", ".aac"];
  const limit = video ? 5120 : 1024;
  const Icon = video ? Film : Music2;
  function choose(f) {
    if (!f) return;
    if (
      !types.some((t) => f.name.toLowerCase().endsWith(t)) ||
      !f.size ||
      f.size > limit * 1024 ** 2
    )
      return warn(
        "Choose a nonempty " +
          types.join(" or ") +
          " file up to " +
          limit +
          " MiB.",
      );
    if (video) toast.success("Video uploaded successfully.");
    change(f);
  }
  return (
    <div
      className={"drop " + kind}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (!document.getElementById(kind).disabled)
          choose(e.dataTransfer.files[0]);
      }}
    >
      <label>
        <input
          type="file"
          id={kind}
          accept={types.join(",")}
          onChange={(e) => {
            choose(e.target.files[0]);
            e.target.value = "";
          }}
        />
        <span className="tile">
          <Icon size={22} />
        </span>
        <span className="name">
          <strong>{file?.name || "Upload " + kind}</strong>
          <small>
            {file
              ? (file.size / 1024 ** 2).toFixed(2) + " MiB · Click to change"
              : (video ? "MP4, MOV, WebM" : "MP3, WAV, M4A, AAC") +
                " · Up to " +
                limit +
                " MiB"}
          </small>
        </span>
        {!file && <Plus size={19} />}
      </label>
      {file && (
        <button aria-label={"Remove " + kind} onClick={() => change(null)}>
          <X size={18} />
        </button>
      )}
    </div>
  );
}

export default function App({ initial }) {
  const saved = initial?.state;
  const [video, V] = useState(saved?.video || null);
  const [tracks, setTracks] = useState(saved?.tracks || []);
  const [original, setOriginal] = useState(saved?.original ?? 1);
  const [replace, setReplace] = useState(null);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState(null);
  const withSong = (clip) =>
    replace
      ? tracks.map((c) => (c.id === replace ? clip : c))
      : [...tracks, clip];
  const audible = draft ? withSong(draft.clip) : tracks;
  const originalLevel = draft?.original ?? original;
  const { players, activate, pause } = usePlayers(audible);
  function editSong(next) {
    seek(next.clip.offset);
    setDraft(next);
  }
  function playSong() {
    if (playing) return stop();
    const { offset, start, end } = draft.clip;
    const until = offset + (end - start);
    const resume = position >= offset && position < until - 0.01;
    previewEdits([resume ? position : offset, until]);
  }
  function finishSong(save) {
    seek(save ? draft.clip.offset : draft.previous);
    if (save) {
      setTracks(audible);
      setOriginal(draft.original);
      toast.success("Audio track added.");
    }
    setReplace(null);
    setDraft(null);
  }
  async function addMusic(file) {
    if (!file) return;
    stop();
    setLoading(true);
    toast.info("Your audio is being prepared.");
    E("");
    try {
      const title = file.name;
      if (/\.aac$/i.test(title)) {
        const data = new FormData();
        data.append("audio", file);
        const response = await apiFetch(apiUrl("/audio-preview"), {
          method: "POST",
          body: data,
        });
        if (!response.ok)
          throw Error(
            "Could not prepare this AAC file. Try another audio format.",
          );
        file = new File([await response.blob()], title.slice(0, -4) + ".m4a", {
          type: "audio/mp4",
        });
      }
      const duration = await readDuration(file);
      const old = tracks.find((c) => c.id === replace);
      const clip = {
        id: newId(),
        file,
        title,
        duration,
        start: 0,
        end: duration,
        offset: old?.offset || 0,
        volume: old?.volume ?? 0.35,
        fadeIn: 0,
        fadeOut: 0,
      };
      const next = old
        ? tracks.map((c) => (c === old ? clip : c))
        : [...tracks, clip];
      if (next.length > 24 || new Set(next.map((c) => c.file)).size > 12)
        throw Error("Use up to 12 audio sources and 24 clips.");
      track("AUDIO_ADD");
      if (total > 0 && !result) {
        if (clip.offset >= total) clip.offset = 0;
        clip.end = Math.min(duration, total - clip.offset);
        editSong({
          clip,
          previous: position,
          original,
        });
        return;
      }
      change(setTracks, next);
      setReplace(null);
      toast.success("Audio added to the timeline.");
    } catch (e) {
      fault("PROCESSING");
      E(e);
    } finally {
      setLoading(false);
    }
  }
  function editTracks(next) {
    if (!next.some((c) => c.id === replace)) setReplace(null);
    change(setTracks, next);
  }
  const [compression, setCompression] = useState(saved?.compression || "off");
  const [result, R] = useState(null),
    [busy, B] = useState(false);
  const E = useCallback(
    (error) => {
      if (error)
        toast.error(
          friendlyError(error, "The video operation could not be completed."),
        );
    },
    [],
  );
  const sourceUrl = useUrl(result ? null : video);
  const preview = result?.url || sourceUrl;
  const downloadLink = useRef(null);
  useEffect(() => {
    if (!result) return;
    downloadLink.current?.click();
    return () => URL.revokeObjectURL(result.url);
  }, [result]);
  const [edit, setEdit] = useState(saved?.edit || {});
  const [playing, setPlaying] = useState(false);
  const player = useRef(null),
    frame = useRef(null);

  const [tool, T] = useState("Adjust");
  const [position, setPosition] = useState(0);
  const clips = React.useMemo(
    () => edit.clips || (edit.video ? [edit.video] : []),
    [edit.clips, edit.video],
  );
  const total = lengthOf(clips);
  const [visual, W] = useState(saved?.visual || {}),
    [progress, G] = useState(null),
    [rate, speed] = useState(1),
    [step, Step] = useState(1 / 30);
  const active = Object.keys(visual).length > 0;
  const index = Math.max(
    0,
    clips.findLastIndex((_, i) => position >= lengthOf(clips.slice(0, i))),
  );
  useEffect(() => {
    if (!video || result) return;
    let live = true,
      input;
    import("mediabunny")
      .then(async (m) => {
        if (!live) return;
        input = new m.Input({
          source: new m.BlobSource(video),
          formats: m.ALL_FORMATS,
        });
        const track = await input.getPrimaryVideoTrack();
        const stats = await track.computePacketStats(90);
        if (live && stats.averagePacketRate > 0)
          Step(1 / stats.averagePacketRate);
      })
      .catch(() => {})
      .finally(() => input?.dispose());
    return () => {
      live = false;
    };
  }, [video, result]);
  async function sequence(extra, speed = 1, reverse = false) {
    const body = new FormData();
    body.append("video", video);
    body.append("ranges", JSON.stringify(clips.map(([a, b]) => [a, b])));
    if (extra) body.append("extra", extra);
    body.append("speed", speed);
    body.append("reverse", reverse);
    const r = await apiFetch(apiUrl("/sequence"), { method: "POST", body });
    if (!r.ok) {
      const detail = (await r.json().catch(() => null))?.detail;
      throw Error(
        typeof detail === "string" ? detail : "Could not join the selected clips.",
      );
    }
    return new File([await r.blob()], "sequence.mp4", { type: "video/mp4" });
  }
  async function assemble(...args) {
    stop();
    B(true);
    try {
      change(V, await sequence(...args));
      W({ ...visual, local: undefined });
      toast.success("Clips joined successfully.");
    } catch (e) {
      fault("PROCESSING");
      E(e);
    } finally {
      B(false);
    }
  }
  function seek(time, next = clips) {
    stop();
    setPosition(time);
    syncPlayers(players.current, audible, time, lengthOf(next), false);
    if (player.current && next.length)
      player.current.currentTime = sourceAt(next, time);
  }
  function stop() {
    cancelAnimationFrame(frame.current?.id);
    frame.current = null;
    player.current?.pause();
    pause();
    if (player.current) {
      player.current.muted = false;
      player.current.volume = 1;
    }
    setPlaying(false);
  }
  function metadata(kind, duration) {
    if (!Number.isFinite(duration) || duration <= 0) return;
    const key = kind === "video" ? "vd" : "ad";
    setEdit((old) =>
      old[key] ? old : { ...old, [key]: duration, [kind]: [0, duration] },
    );
  }
  function update(patch, time, local) {
    if(patch.clips) track("VIDEO_EDIT");
    if (patch.clips && (visual.local || local))
      W({ ...visual, local: local || {} });
    stop();
    setEdit((old) => ({ ...old, ...patch }));
    if (time != null) seek(time, patch.clips || clips);
  }
  function previewEdits(range) {
    if (playing && !range) return stop();
    if (!clips.length || busy || loading) return;
    stop();
    E("");
    const v = player.current;
    activate();
    v.volume = originalLevel;
    v.playbackRate = rate;
    players.current.forEach((p) => (p.audio.playbackRate = rate));
    const [start, end] = range || [
      position >= total - 0.001 ? 0 : position,
      total,
    ];

    const spans = clips.map(([left, right], i) => ({
      left,
      right,
      offset: lengthOf(clips.slice(0, i)),
    }));
    let index = spans.findLastIndex((span) => span.offset <= start);
    v.currentTime = sourceAt(clips, start);
    v.muted = originalLevel === 0;
    setPosition(start);
    setPlaying(true);
    const session = () => frame.current?.tick === tick;
    function failed(e) {
      if (session() && e.name !== "AbortError") {
        stop();
        E("Preview unavailable. Check the source files or try exporting.");
      }
    }
    function schedule() {
      frame.current = { tick, id: requestAnimationFrame(tick) };
    }
    function tick() {
      if (!session()) return;
      const { left, right, offset } = spans[index];
      const time = offset + Math.max(0, v.currentTime - left);
      if (v.seeking) {
        pause();
        schedule();
        return;
      }
      if (
        time >= end ||
        v.ended ||
        (v.currentTime >= right && index === spans.length - 1)
      ) {
        seek(end);
        return;
      }
      if (v.currentTime >= right) {
        pause();
        v.currentTime = spans[++index].left;
        schedule();
        return;
      }
      setPosition(time);
      syncPlayers(
        players.current,
        audible,
        time,
        total,
        v.readyState >= 3,
        failed,
      );
      schedule();
    }
    schedule();
    v.play().catch(failed);
    syncPlayers(players.current, audible, start, total, true, failed);
  }
  function change(set, value) {
    stop();
    if (set === V || set === R) setPosition(0);
    if (set === V && value) track("VIDEO_UPLOAD");
    if (set === V) W({});
    if (set === V)
      setEdit((old) => ({
        ...old,
        vd: null,
        video: null,
        clips: null,
        selection: null,
        past: [],
        future: [],
      }));

    set(value);
    R(null);
    E("");
  }
  async function processVideo() {
    stop();
    B(true);
    toast.info("Your video is being processed.");
    E("");
    const body = new FormData();
    try {
      const reorder = clips.some(([a], i) => i > 0 && a < clips[i - 1][1]);
      body.append("video", reorder ? await sequence() : video);
      appendMix(body, tracks, original);
      if (clips.length && !reorder) {
        const { start, end, cuts } = exportRanges(clips);
        body.append("start", start);
        if (end !== edit.vd) body.append("end", end);
        body.append("cuts", JSON.stringify(cuts.filter(([a, b]) => b > a)));
      }
      body.append("compression", compression);

      const response = await apiFetch(apiUrl("/replace"), { method: "POST", body });
      if (
        !response.ok ||
        !response.headers.get("content-type")?.includes("video/mp4")
      ) {
        const detail = (await response.json().catch(() => ({}))).detail;
        throw Error(
          typeof detail === "string"
            ? detail
            : "Export failed. Check your video and try again.",
        );
      }
      let mp4 = await response.blob();
      if (active) {
        G(0);
        mp4 = await finish(mp4, visual, clips, G,video);
      }
      if (!mp4.size) throw Error("The export was empty. Please try again.");
      track("VIDEO_EXPORT");
      R({ url: URL.createObjectURL(mp4), size: mp4.size });
      toast.success("Video export is ready to download.");
    } catch (e) {
      fault("PROCESSING");
      E(
        e instanceof TypeError
          ? "Cannot reach the editor server. Check that it is available."
          : e,
      );
    } finally {
      B(false);
      G(null);
    }
  }
  return (
    <>
      <main className="videoDesk">
        <div className="intro">
          <div>
            <h1>Video editor</h1>
            <p>Edit footage, style clips and mix sound.</p>
          </div>
          <button
            style={{ marginLeft: "auto", marginRight: 8 }}
            onClick={() => document.querySelector("dialog").showModal()}
          >
            <CircleHelp />
            Guide
          </button>
          <button
            disabled={busy || loading}
            onClick={() => {
              setPosition(0);
              setEdit({});
              V(null);
              W({});
              setDraft(null);
              setTracks([]);
              setOriginal(1);
              setReplace(null);
              setCompression("off");
              change(R, null);
            }}
          >
            <RotateCcw size={16} />
            Reset
          </button>
        </div>
        {(video || tracks.length > 0) && (
          <Project
            type="video"
            initial={initial}
            state={{ video, tracks, original, compression, edit, visual }}
          />
        )}
        <div
          className={
            "grid" + (edit.video && !draft && !result ? " editing" : "")
          }
        >
          {edit.video && !draft && !result && (
            <aside className="railTools">
              {[
                [Film, "Media"],
                [Music2, "Audio"],
                [Type, "Layers"],
                [Sliders, "Adjust"],
                [Palette, "Filters"],
                [Blend, "Motion"],
                [Image, "Background"],
              ].map(([Icon, k]) => (
                <button
                  key={k}
                  disabled={busy || loading}
                  onClick={() => {
                    if (k === "Media" || k === "Audio") {
                      document
                        .getElementById(k === "Media" ? "video" : "audio")
                        .click();
                      return;
                    }
                    T(k);
                    const d = document.querySelector(".grid details.tools");
                    d.open = true;
                    d.scrollIntoView({ block: "nearest" });
                  }}
                >
                  <Icon size={19} />
                  {k}
                </button>
              ))}
            </aside>
          )}
          <section>
            <h2>
              <MonitorPlay />
              Video preview{" "}
              <small className="badge">
                {result
                  ? "Exported"
                  : edit.clips
                    ? "Edited"
                    : video
                      ? "Original"
                      : "No video"}
              </small>
            </h2>
            <div className="screen">
              {!result && active && edit.video && (
                <Monitor source={video}
                  player={player}
                  clips={clips}
                  s={visual}
                  position={position}
                  fail={E}
                />
              )}
              {preview ? (
                <video
                  key={preview}
                  ref={player}
                  onLoadedMetadata={(e) =>
                    !result && metadata("video", e.target.duration)
                  }
                  controls={!!result || !edit.video}
                  onClick={() =>
                    !result &&
                    edit.video &&
                    (draft ? playSong() : previewEdits())
                  }
                  playsInline
                  src={preview}
                  onError={() =>
                    E(
                      "Preview unavailable in this browser. " +
                        (result
                          ? "Download the file to play locally."
                          : "You can still try exporting."),
                    )
                  }
                />
              ) : (
                <button
                  className="empty"
                  aria-label="Choose a video to preview"
                  onClick={() => document.getElementById("video").click()}
                >
                  <span>
                    <Play fill="white" size={27} />
                  </span>
                </button>
              )}
            </div>
            {!draft && !result && edit.video && !busy && (
              <Sequence
                visual={visual}
                {...{
                  clips,
                  position,
                  total,
                  edit,
                  update,
                  seek,
                  index,
                  rate,
                  step,
                }}
                speed={(n) => {
                  stop();
                  speed(n);
                }}
                assemble={assemble}
              />
            )}
            {draft ? (
              <SoundPicker
                draft={draft}
                total={total}
                position={position}
                playing={playing}
                play={playSong}
                update={editSong}
                finish={finishSong}
              />
            ) : (
              <>
                <div className="note">
                  <Info size={17} />
                  {result
                    ? "Your file downloads automatically. You can preview it here."
                    : video
                      ? "Drag the handles, then apply Trim or Cut before exporting."
                      : "Upload a video to preview it here."}
                </div>
                {result ? (
                  <button onClick={() => change(R, null)}>
                    Back to editing
                  </button>
                ) : (
                  edit.video && (
                    <Timeline
                      local={visual.local}
                      edit={edit}
                      busy={busy}
                      update={update}
                      playing={playing}
                      toggle={previewEdits}
                      clips={clips}
                      position={position}
                      seek={seek}
                      src={preview}
                      canPreview={!loading}
                    />
                  )
                )}
                {!result && (video || tracks.length > 0) && (
                  <MusicTimeline
                    tracks={tracks}
                    set={editTracks}
                    position={position}
                    total={total}
                    busy={busy || loading}
                    original={original}
                    setOriginal={(v) => change(setOriginal, v)}
                    replace={(id) => {
                      stop();
                      setReplace(id);
                      document.getElementById("audio").click();
                    }}
                  />
                )}
              </>
            )}
          </section>
          <fieldset disabled={busy || loading || !!draft}>
            <h2>
              <AudioLines />
              Media & music
            </h2>
            <Upload
              kind="video"
              file={video}
              change={(v) => change(V, v)}
              warn={toast.warning}
            />
            {!result && edit.video && (
              <Visuals
                tool={tool}
                T={T}
                {...{ total, index }}
                s={visual}
                set={(patch) => {
                  stop();
                  E("");
                  W(patch ? { ...visual, ...patch } : {});
                }}
              />
            )}
            <h3 className="backgroundLabel">Background music</h3>
            {replace && (
              <div className="replaceNotice">
                Replacing {tracks.find((c) => c.id === replace)?.title}
                <button onClick={() => setReplace(null)}>Cancel</button>
              </div>
            )}
            <Upload kind="audio" file={null} change={addMusic} warn={toast.warning} />
            {tracks.length > 0 && (
              <ul className="localFiles">
                {tracks.map((c) => (
                  <li key={c.id}>{c.title}</li>
                ))}
              </ul>
            )}
            {tracks.length > 0 && (
              <p className="warning">
                {tracks.length} music {tracks.length === 1 ? "clip" : "clips"} |
                Original audio{" "}
                {original ? Math.round(original * 100) + "%" : "muted"}
              </p>
            )}
            <div className="compression">
              <label htmlFor="compression">Video compression</label>
              <select
                id="compression"
                value={compression}
                onChange={(e) => change(setCompression, e.target.value)}
              >
                <option value="off">Off (original resolution)</option>
                <option value="balanced">Balanced (up to 1080p)</option>
                <option value="small">Small file (up to 720p)</option>
              </select>
              {result ? (
                <p role="status">
                  {(video.size / 1024 ** 2).toFixed(2)} MiB uploaded /{" "}
                  {(result.size / 1024 ** 2).toFixed(2)} MiB exported
                  <br />
                  {result.size === video.size
                    ? "Same file size"
                    : Math.abs(100 * (1 - result.size / video.size)).toFixed(
                        1,
                      ) +
                      "% " +
                      (result.size < video.size ? "smaller" : "larger") +
                      " than the uploaded video"}
                </p>
              ) : (
                <p>
                  {compression === "off"
                    ? "Choose Balanced or Small file to reduce export size."
                    : "Re-encodes video and audio. Some detail may be lost. Savings depend on the source."}
                </p>
              )}
            </div>
            {result ? (
              <a
                ref={downloadLink} onClick={()=>track("FILE_EXPORT")}
                className="primary"
                href={preview}
                download={
                  visual.format === "WebM" ? "PixMixa.webm" : "PixMixa.mp4"
                }
              >
                <Download size={18} />
                Download again
              </a>
            ) : (
              <button
                className="primary"
                disabled={!video || busy}
                onClick={processVideo}
              >
                {busy ? (
                  <>
                    <LoaderCircle className="spin" />
                    Processing {progress != null ? progress + "%" : "..."}
                  </>
                ) : (
                  <>
                    Export {visual.format || "MP4"} <ArrowRight size={18} />
                  </>
                )}
              </button>
            )}
          </fieldset>
        </div>
      </main>
      <dialog>
        <form method="dialog">
          <button aria-label="Close">
            <X />
          </button>
        </form>
        <h2>How it works</h2>
        <ol>
          <li>
            Upload a video and choose a local audio file. Slide the waveform to
            select the part you want, preview it, then choose Done. Use the
            mixer to adjust or mute the original audio.
          </li>
          <li>
            Click the filmstrip to seek. Drag the handles or enter seconds and
            preview the selection. Trim keeps the selection. Cut removes it.
            Undo and Redo restore previous edits.
          </li>
          <li>
            Set the volume. 100% keeps the track’s level. Boosting can cause
            distortion.
          </li>
          <li>
            Choose Export. Music plays across video cuts and stops at the end of
            the edited video.
          </li>
          <li>
            Your file downloads automatically. Preview it here or choose
            Download again.
          </li>
        </ol>
      </dialog>
    </>
  );
}
