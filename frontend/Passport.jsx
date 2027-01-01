import PassportEyewear from "./PassportEyewear.jsx";
import { fitPortrait, headTarget, projectedHead } from "./passportFit.mjs";
import PassportBackground from "./PassportBackground.jsx";
import { cropFrame, dragPhoto, pan } from "./passportMotion.mjs";
import React, { useState, useRef, useEffect, useLayoutEffect } from "react";
import PassportCrop from "./PassportCrop";
import {
  Crop,
  Check,
  ContactRound,
  Upload,
  RotateCcw,
  RotateCw,
  Trash2,
  ImageDown,
  Printer,
  FileDown,
  ScanFace,
  ShieldCheck,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  X,
  ZoomIn,
  CheckCircle2,
  TriangleAlert,
  Maximize2,
  UserRound,
} from "lucide-react";
import {
  countries,
  papers,
  walgreens,
  dimensions,
  layout,
} from "./passportSpec.mjs";
import { crop, inspect, locatePortrait } from "./passportQuality";
import {
  drawPage,
  makePDF,
  printPages,
  save,
  sheets,
  encodePhoto,
} from "./passportOutput";
import { surface } from "./surface";
import "./passport.css";

const fresh = { angle: 0, x: 0, y: 0, zoom: 1 };

const byteLimit = 32 * 1024 * 1024;

async function smallerCopy(original) {
  const { naturalWidth: w, naturalHeight: h } = original;
  // Bound the working canvas even for noisy, poorly compressible RGBA photos.
  const scale = Math.min(
    1,
    4096 / Math.max(w, h),
    Math.sqrt(6000000 / (w * h)),
  );
  const canvas = surface(w * scale, h * scale);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(original, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob || blob.size > byteLimit)
    throw Error(
      "This device couldn't reduce the photo. Try a smaller original.",
    );
  return { canvas, blob };
}
function Sheet({ photo, page, guides, version, large = false }) {
  const ref = useRef();
  useEffect(() => {
    if (photo.current) drawPage(ref.current, photo.current, page, guides);
  }, [photo, page, guides, version]);
  return (
    <canvas
      className="ppSheet"
      ref={ref}
      width={large ? 1200 : 450}
      height={Math.round(((large ? 1200 : 450) * page.H) / page.W)}
      aria-label="Print sheet preview"
    />
  );
}
export default function Passport() {
  const [country, setCountry] = useState("US"),
    [doc, setDoc] = useState(0),
    [quantity, setQuantity] = useState("4"),
    [custom, setCustom] = useState("10"),
    [paper, setPaper] = useState(walgreens),
    [format, setFormat] = useState("JPEG");
  const [image, setImage] = useState(null),
    [pose, updatePose] = useState(fresh),
    [check, setCheck] = useState(null),
    [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [guides, setGuides] = useState(true),
    [align, setAlign] = useState(true),
    [over, setOver] = useState(false);
  const [measured, setMeasured] = useState("");
  const [samples, showSamples] = useState(false);
  const [beforeCrop, setBeforeCrop] = useState(null);
  const [uploadError, setUploadError] = useState("");
  const [pageIndex, setPageIndex] = useState(0),
    [modal, setModal] = useState(false),
    [instructions, setInstructions] = useState(false);
  const canvas = useRef(),
    touchStart = useRef(),
    lastTouch = useRef(),
    picker = useRef(),
    geometry = useRef(),
    drag = useRef(),
    seq = useRef(0),
    dialog = useRef(),
    guide = useRef();
  const formats = countries[country].formats,
    spec = formats[doc],
    digital = !!spec.pixels;
  const [width, height] = dimensions(spec),
    size = digital
      ? "630 × 810 px"
      : country === "US"
        ? "2 × 2 in"
        : spec.mm.join(" × ") + " mm";
  const copies = Number(quantity === "custom" ? custom : quantity);
  const valid = Number.isInteger(copies) && copies >= 1 && copies <= 100;
  const pages = digital ? [] : layout(spec, paper, valid ? copies : 1);
  const storeCount =
    !digital && valid ? layout(spec, walgreens, copies).length : 0;
  const index = Math.min(pageIndex, pages.length - 1),
    page = pages[index];
  const [attempt, retry] = useState(0);
  const selected = !!(check?.selected || check?.glasses);
  function chooseGlasses(edited) {
    const ctx = canvas.current.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(edited || check.eyewear.photo, 0, 0);
    setCheck({ ...check, selected: false, glasses: !!edited });
  }
  function choose(value) {
    const ctx = canvas.current.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(
      value ? check.background.preview : check.background.original,
      0,
      0,
    );
    setCheck({ ...check, selected: value });
  }
  const version = [
    selected,
    pose.angle,
    pose.zoom,
    pose.x,
    pose.y,
    image?.url,
    width,
    height,
  ].join();

  const [framing, setFraming] = useState({}),
    [run, reapply] = useState(0);
  const request = useRef(0);
  const disabled = !!busy || !image || !!framing.pending;
  function setPose(next) {
    request.current++;
    setFraming((prev) => ({ face: prev.face, manual: true }));
    updatePose(next);
  }
  useLayoutEffect(() => {
    const id = ++request.current;
    drag.current = null;
    if (!image) {
      setFraming({});
      return;
    }
    const angle = pose.angle;
    setFraming({ pending: true });
    const timer = setTimeout(async () => {
      try {
        const found = await locatePortrait(image.bitmap, angle);
        if (id !== request.current) return;
        const face = {
          ...found,
          top:
            country === "US"
              ? found.hair
              : Math.max(
                  found.hair,
                  found.forehead - 0.28 * (found.chin - found.forehead),
                ),
        };
        const fit = fitPortrait(face, spec);
        setFraming({ face, limited: fit.limited });
        updatePose(fit.pose);
      } catch (err) {
        if (id === request.current) setFraming({ error: err.message });
      }
    }, 30);
    return () => {
      clearTimeout(timer);
      request.current++;
    };
  }, [image, spec, run]);

  function remove() {
    setBeforeCrop(null);
    setUploadError("");
    showSamples(false);
    seq.current++;
    setImage(null);
    setCheck(null);
    setPose(fresh);
    setBusy("");
    setError("");
    setInstructions(false);
    setPageIndex(0);
  }
  useEffect(
    () => () => {
      image?.bitmap.close?.();
      if (image) URL.revokeObjectURL(image.url);
    },
    [image],
  );
  useEffect(
    () => () => {
      seq.current++;
    },
    [],
  );
  async function open(file) {
    if (!file || busy) return;
    setUploadError("");
    const ticket = ++seq.current;
    setError("");
    setBusy("Opening photo…");
    let url, bitmap;
    try {
      if (!/\.(png|jpe?g|heic|heif)$/i.test(file.name))
        throw Error("Use a JPG, PNG or supported HEIC image.");
      url = URL.createObjectURL(file);
      const original = new Image();
      original.src = url;
      await new Promise((resolve, reject) => {
        original.onload = resolve;
        original.onerror = () =>
          reject(
            Error(
              "This browser cannot read that image. For HEIC, export a JPEG on your device first.",
            ),
          );
      });
      const { naturalWidth: w, naturalHeight: h } = original;
      if (!w || !h) throw Error("This device couldn't decode the photo.");
      bitmap = original;
      let reduction;
      if (file.size > byteLimit || w * h > 50000000 || Math.max(w, h) > 16000) {
        setBusy("Opening photo · Reducing size on this device…");
        const { canvas, blob } = await smallerCopy(original);
        URL.revokeObjectURL(url);
        url = URL.createObjectURL(blob);
        bitmap = canvas;
        reduction =
          canvas.width +
          " × " +
          canvas.height +
          " px · " +
          Math.ceil(blob.size / 104857.6) / 10 +
          " MB";
      } else if (typeof createImageBitmap === "function") {
        try {
          bitmap = await createImageBitmap(file, {
            imageOrientation: "from-image",
          });
        } catch {}
      }
      if (ticket !== seq.current) {
        bitmap.close?.();
        URL.revokeObjectURL(url);
        return;
      }
      setBeforeCrop(null);
      setImage({ bitmap, url, name: file.name, reduction });
      setPose(fresh);
      setCheck(null);
      setPageIndex(0);
      setInstructions(false);
    } catch (err) {
      if (url) URL.revokeObjectURL(url);
      if (ticket === seq.current) setUploadError(err.message);
    } finally {
      if (ticket === seq.current) setBusy("");
    }
  }
  useLayoutEffect(() => {
    if (!image) return;
    geometry.current = crop(canvas.current, image.bitmap, pose);
    geometry.current.head = projectedHead(
      framing.face,
      image.bitmap,
      pose,
      width / height,
    );
    setCheck(null);
    if (framing.pending) return;
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const original = surface(width, height);
        original.getContext("2d").drawImage(canvas.current, 0, 0);
        const result = await inspect(original, spec, geometry.current, country);
        if (live) setCheck(result);
      } catch {
        if (live)
          setCheck({
            background: { error: "Could not check the background." },
            warn: ["Could not measure this image. Check it manually."],
          });
      }
    }, 360);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [image, pose, spec, attempt, framing.pending, framing.face]);
  useEffect(() => {
    if (modal) dialog.current.showModal();
  }, [modal]);
  function move(e) {
    if (!drag.current || drag.current.id !== e.pointerId) return;
    setPose(dragPhoto(drag.current, e));
  }
  async function output(kind) {
    if (disabled) return;
    setError("");
    setBusy("Preparing download…");
    try {
      const photo = surface(width, height);
      photo.getContext("2d").drawImage(canvas.current, 0, 0);
      const name =
        (selected ? "Framista-AI-reference-" : "Framista-") +
        country +
        "-" +
        width +
        "x" +
        height;
      if (kind === "photo")
        save(
          await encodePhoto(photo, format === "PNG"),
          name + (format === "PNG" ? ".png" : ".jpg"),
        );
      if (kind === "store") {
        save(
          ...(await sheets(
            photo,
            layout(spec, walgreens, copies),
            guides,
            name + "-4x6",
            setBusy,
          )),
        );
        setInstructions(true);
        requestAnimationFrame(() =>
          guide.current?.scrollIntoView({ block: "nearest" }),
        );
      }
      if (kind === "pdf")
        save(
          await makePDF(photo, pages, guides),
          name + "-" + copies + "-copies.pdf",
        );
      if (kind === "print") printPages(photo, pages, guides);
    } catch (err) {
      setError(err.message || "Export failed. Try a smaller quantity.");
    } finally {
      setBusy("");
    }
  }
  const button = (kind, Icon, label, primary = false) => (
    <button
      className={primary ? "ppPrimary" : ""}
      disabled={disabled || (kind !== "photo" && !valid)}
      onPointerDown={(event) => {
        if (event.pointerType === "touch" && event.isPrimary)
          touchStart.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
          };
      }}
      onPointerCancel={() => {
        touchStart.current = null;
      }}
      onPointerUp={(event) => {
        // A tap immediately after dragging the crop may have no synthesized click.
        const start = touchStart.current;
        touchStart.current = null;
        if (
          event.pointerType !== "touch" ||
          start?.id !== event.pointerId ||
          Math.hypot(event.clientX - start.x, event.clientY - start.y) > 9 ||
          !event.currentTarget.contains(
            document.elementFromPoint(event.clientX, event.clientY),
          )
        )
          return;
        lastTouch.current = { kind, time: performance.now() };
        output(kind);
      }}
      onClick={(event) => {
        const tap = lastTouch.current;
        if (
          event.detail &&
          tap?.kind === kind &&
          performance.now() - tap.time < 700
        )
          return;
        output(kind);
      }}
    >
      <Icon size={17} />
      {label}
    </button>
  );
  const pager = pages.length > 1 && (
    <div className="ppPager">
      <button
        aria-label="Previous sheet"
        disabled={!index}
        onClick={() => setPageIndex(index - 1)}
      >
        <ChevronLeft size={16} />
      </button>
      Sheet {index + 1} of {pages.length}
      <button
        aria-label="Next sheet"
        disabled={index === pages.length - 1}
        onClick={() => setPageIndex(index + 1)}
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
  const tip =
    "Print at actual size (100%). Turn off Fit to Page, cropping, auto enhancements and resizing. The line above the first photo should measure 1 inch (25.4 mm). Verify it and each photo with a ruler.";
  const rule = spec.head
    ? "Head height " + spec.head.join("–") + " mm"
    : spec.face
      ? "Face fills 80–85% of the frame"
      : "Check head size with your mission";
  const measuredHead =
    image && projectedHead(framing.face, image.bitmap, pose, width / height);
  const guideHead =
    measuredHead && !framing.manual && !measuredHead.clipped
      ? measuredHead
      : null;
  const target = guideHead?.fraction ?? headTarget(spec);
  return (
    <main className="pp">
      <div className="ppTitle">
        <div>
          <small>PHOTO TOOLS</small>
          <h1>Passport Photo Maker</h1>
        </div>
        <span>
          <ShieldCheck size={18} />
          Local checks / Optional server editing
        </span>
      </div>
      <div className="ppGrid">
        <aside className="ppCard">
          <h2>
            <ContactRound />
            Photo setup
          </h2>
          <input
            hidden
            type="file"
            accept=".jpg,.jpeg,.png,.heic,.heif"
            ref={picker}
            onChange={(e) => {
              open(e.target.files[0]);
              e.target.value = "";
            }}
          />
          <div
            className={"ppDrop" + (over ? " over" : "")}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              open(e.dataTransfer.files[0]);
            }}
          >
            {image && <img src={image.url} alt="Original uploaded photo" />}
            <button disabled={!!busy} onClick={() => picker.current.click()}>
              <Upload size={19} />
              {image ? "Replace photo" : "Upload photo"}
            </button>
            {image ? (
              <button
                disabled={!!busy}
                aria-label="Remove photo"
                onClick={remove}
              >
                <Trash2 size={18} />
              </button>
            ) : (
              <small>
                Drop a JPG, PNG or supported HEIC. Large photos resize
                automatically.
              </small>
            )}
          </div>
          {uploadError && <p role="alert">{uploadError}</p>}
          {!busy && image?.reduction && (
            <small role="status">
              Automatically reduced to {image.reduction}. Your original is
              unchanged.
            </small>
          )}
          {busy.startsWith("Opening") && <p role="status">{busy}</p>}
          <label>
            Select Country
            <select
              value={country}
              onChange={(e) => {
                setCountry(e.target.value);
                setBeforeCrop(null);
                setDoc(0);
                setPageIndex(0);
                setPose(fresh);
                setInstructions(false);
              }}
            >
              {Object.entries(countries).map(([code, v]) => (
                <option key={code} value={code}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Select Document Type
            <select
              value={doc}
              onChange={(e) => {
                setDoc(+e.target.value);
                setBeforeCrop(null);
                setPageIndex(0);
                setPose(fresh);
                setFormat("JPEG");
                setInstructions(false);
              }}
            >
              {formats.map((f, i) => (
                <option key={i} value={i}>
                  {f.title}
                </option>
              ))}
            </select>
          </label>
          {!digital && (
            <>
              <label>
                Number of Passport Photos
                <select
                  value={quantity}
                  onChange={(e) => {
                    setQuantity(e.target.value);
                    setPageIndex(0);
                  }}
                >
                  {[1, 2, 4, 6, 8, 12].map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? "copy" : "copies"}
                    </option>
                  ))}
                  <option value="custom">Custom quantity</option>
                </select>
              </label>
              {quantity === "custom" && (
                <label>
                  Custom copies (1–100)
                  <input
                    type="number"
                    value={custom}
                    min="1"
                    max="100"
                    onChange={(e) => {
                      setCustom(e.target.value);
                      setPageIndex(0);
                    }}
                  />
                </label>
              )}
              {!valid && (
                <small role="alert">Choose a whole number from 1 to 100.</small>
              )}
              <label>
                Print paper size
                <select
                  value={paper}
                  onChange={(e) => {
                    setPaper(e.target.value);
                    setPageIndex(0);
                  }}
                >
                  {Object.keys(papers).map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
              <label className="ppTick">
                <input
                  type="checkbox"
                  checked={guides}
                  onChange={(e) => setGuides(e.target.checked)}
                />
                Cutting guides
              </label>
            </>
          )}
          <label>
            Single photo format
            <select value={format} onChange={(e) => setFormat(e.target.value)}>
              <option>JPEG</option>
              <option>PNG</option>
            </select>
          </label>
          <div className="ppRules">
            <strong>
              {size} · {countries[country].name}
            </strong>
            <p>Background · {spec.background}</p>
            <p>{rule}</p>
            <p>{spec.note}</p>
            <a href={spec.source} target="_blank" rel="noreferrer">
              Official requirements <ExternalLink size={13} />
            </a>
          </div>
        </aside>
        <div className="ppRight">
          <section className="ppCard">
            <div className="ppRow">
              <h2>
                <ScanFace />
                Live preview
              </h2>
              <div className="wrap">
                <button
                  disabled={disabled}
                  onClick={() => reapply((n) => n + 1)}
                  title="Reapply Auto Adjust from the original photo"
                >
                  <ScanFace size={16} />
                  Auto Adjust Photo
                </button>
                {beforeCrop ? (
                  <>
                    <button
                      onClick={() => {
                        setPose(beforeCrop);
                        setBeforeCrop(null);
                      }}
                    >
                      <X size={15} />
                      Cancel crop
                    </button>
                    <button
                      className="ppPrimary"
                      onClick={() => setBeforeCrop(null)}
                    >
                      <Check size={16} />
                      Use crop
                    </button>
                  </>
                ) : (
                  <button
                    className="ppPrimary"
                    disabled={disabled}
                    onClick={() => setBeforeCrop(pose)}
                  >
                    <Crop size={16} />
                    Crop
                  </button>
                )}
                <button
                  disabled={!image || !!busy}
                  onClick={() => setPose({ ...fresh })}
                >
                  <RotateCcw size={15} />
                  Reset
                </button>
              </div>
            </div>
            {image && (
              <div
                className={
                  framing.error || framing.limited ? "ppFit ppCaution" : "ppFit"
                }
                role="status"
              >
                {framing.pending
                  ? "Finding eyes, nose, chin and head outline..."
                  : framing.error ||
                    (framing.manual
                      ? "Manual framing. Choose Auto Adjust Photo to reapply."
                      : framing.limited
                        ? "Limited framing. Upload another photo with more space around the head and shoulders, or a closer view if the face is too small."
                        : "Auto adjusted. Check the hair, chin and shoulders before printing.")}
                {framing.face &&
                  !spec.head &&
                  !spec.face &&
                  " Head size is an estimate for this format."}
              </div>
            )}
            <div
              className={
                "ppViews" +
                (image && !beforeCrop ? " comparing" : "") +
                (digital ? " digital" : "") +
                (beforeCrop ? " cropping" : "")
              }
            >
              {image && !beforeCrop && (
                <div className="ppOriginal">
                  <h3>Original</h3>
                  <div className="ppStage">
                    <img src={image.url} alt="Uncropped original" />
                  </div>
                  <small>Full photo</small>
                </div>
              )}
              {beforeCrop && (
                <PassportCrop
                  image={image.bitmap}
                  pose={pose}
                  setPose={setPose}
                  ratio={width / height}
                />
              )}
              <div>
                <h3>
                  {selected
                    ? "AI reference"
                    : image &&
                        !framing.pending &&
                        !framing.manual &&
                        framing.face
                      ? "Auto adjusted"
                      : "Passport photo"}
                </h3>
                <div className="ppStage">
                  <div
                    className="ppFrame"
                    style={{
                      aspectRatio: width + "/" + height,
                      "--ratio": width / height,
                    }}
                  >
                    {image ? (
                      <canvas
                        width={width}
                        height={height}
                        ref={canvas}
                        aria-label="Cropped passport photo"
                        onPointerDown={(e) => {
                          if (disabled) return;
                          e.currentTarget.setPointerCapture(e.pointerId);
                          drag.current = {
                            id: e.pointerId,
                            left: e.clientX,
                            top: e.clientY,
                            pose,
                            rect: e.currentTarget.getBoundingClientRect(),
                            frame: cropFrame(
                              image.bitmap,
                              pose,
                              width / height,
                            ),
                          };
                        }}
                        onPointerMove={move}
                        onLostPointerCapture={() => (drag.current = null)}
                      />
                    ) : (
                      <button onClick={() => picker.current.click()}>
                        <UserRound strokeWidth={1} />
                        <span>Choose a portrait</span>
                      </button>
                    )}
                    {image && samples && (
                      <div
                        className="ppSamples"
                        aria-hidden="true"
                        style={{
                          backgroundImage: check?.background?.overlay
                            ? "url(" + check.background.overlay + ")"
                            : undefined,
                        }}
                      />
                    )}
                    {align && (
                      <div
                        className="ppMask"
                        style={{
                          top: guideHead
                            ? (guideHead.top + target / 2) * 100 + "%"
                            : undefined,
                          "--eye": guideHead
                            ? ((guideHead.eyes - guideHead.top) / target) *
                                100 +
                              "%"
                            : undefined,
                          height: target * 100 + "%",
                          width:
                            Math.min(
                              84,
                              ((target * height) / width) * 0.76 * 100,
                            ) + "%",
                        }}
                      />
                    )}
                  </div>
                </div>
                <small>
                  {selected && "AI reference / "}
                  {size}
                  {!digital && " · " + width + " × " + height + " px"}
                </small>
              </div>
              {!digital && (
                <div>
                  <h3>Print sheet · {paper}</h3>
                  <div className="ppStage">
                    {image && valid ? (
                      <Sheet
                        photo={canvas}
                        page={page}
                        guides={guides}
                        version={version}
                      />
                    ) : (
                      <div
                        className="ppBlank"
                        style={{ aspectRatio: page.W + "/" + page.H }}
                      >
                        {valid &&
                          page.photos.map(([x, y, w, h], i) => (
                            <div
                              key={i}
                              style={{
                                left: (x / page.W) * 100 + "%",
                                top: (y / page.H) * 100 + "%",
                                width: (w / page.W) * 100 + "%",
                                height: (h / page.H) * 100 + "%",
                              }}
                            >
                              <UserRound />
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                  {valid &&
                    (pager || (
                      <small>
                        {copies} {copies === 1 ? "photo" : "photos"} · 1 sheet
                      </small>
                    ))}
                </div>
              )}
            </div>
            <div className="ppRow">
              <label className="ppTick">
                <input
                  type="checkbox"
                  checked={align}
                  onChange={(e) => setAlign(e.target.checked)}
                />
                Face guide
              </label>
              {image && (
                <label className="ppTick">
                  <input
                    type="checkbox"
                    checked={samples}
                    onChange={(e) => showSamples(e.target.checked)}
                  />
                  Show background samples
                </label>
              )}
              <button
                disabled={disabled || (!digital && !valid)}
                onClick={() => setModal(true)}
              >
                <Maximize2 size={15} />
                Preview
              </button>
            </div>
            <div className="ppAdjust">
              <button
                aria-label="Rotate left"
                disabled={disabled}
                onClick={() =>
                  setPose({ ...fresh, angle: (pose.angle + 270) % 360 })
                }
              >
                <RotateCcw size={18} />
              </button>
              <button
                aria-label="Rotate right"
                disabled={disabled}
                onClick={() =>
                  setPose({ ...fresh, angle: (pose.angle + 90) % 360 })
                }
              >
                <RotateCw size={18} />
              </button>
              <label>
                <ZoomIn size={17} />
                Zoom
                <input
                  disabled={disabled}
                  type="range"
                  min="1"
                  max="6"
                  step=".01"
                  value={pose.zoom}
                  onChange={(e) => {
                    const next = { ...pose, zoom: +e.target.value };
                    setPose(
                      pan(
                        next,
                        cropFrame(image.bitmap, next, width / height),
                        0,
                        0,
                      ),
                    );
                  }}
                />
                {Math.round(pose.zoom * 100)}%
              </label>
            </div>
            {image && (
              <div className="ppPan">
                {["x", "y"].map((k) => (
                  <label key={k}>
                    {k === "x" ? "Horizontal" : "Vertical"}
                    <input
                      type="range"
                      min="-1"
                      max="1"
                      step=".005"
                      disabled={disabled}
                      value={pose[k]}
                      onChange={(e) =>
                        setPose(
                          pan(
                            pose,
                            cropFrame(image.bitmap, pose, width / height),
                            k === "x" ? +e.target.value : 0,
                            k === "y" ? +e.target.value : 0,
                            k,
                          ),
                        )
                      }
                    />
                  </label>
                ))}
              </div>
            )}
            <p>
              Drag the photo to position it. The photo zooms in automatically
              when needed to keep the frame filled. Face forward with a neutral
              expression. Guides stay out of your photo.
            </p>
          </section>
          {check?.eyewear && (
            <PassportEyewear
              input={check.eyewear}
              country={country}
              selected={check.glasses}
              background={check.selected}
              choose={chooseGlasses}
              disabled={disabled}
              upload={() => picker.current.click()}
            />
          )}
          {image && !check?.glasses && (
            <PassportBackground
              report={check?.background}
              spec={spec}
              country={country}
              selected={!!check?.selected}
              choose={choose}
              disabled={disabled}
              retry={() => retry(attempt + 1)}
            />
          )}
          <section
            className={"ppCard ppChecks" + (image ? " hasPhoto" : "")}
            aria-live="polite"
          >
            <h2>
              <ShieldCheck />
              Photo checks
            </h2>
            {!image ? (
              <p>
                Upload a portrait to check framing, focus, lighting and
                background.
              </p>
            ) : !check ? (
              <p role="status">Checking the crop on your device…</p>
            ) : (
              <>
                <div className="ppRow">
                  <span>
                    {check.faces != null &&
                      check.faces +
                        " face" +
                        (check.faces === 1 ? "" : "s") +
                        " detected"}
                    {check.head && " · Head ≈ " + check.head}
                  </span>
                  {check.background?.rgb && (
                    <span title={"RGB " + check.background?.rgb.join(", ")}>
                      <i
                        style={{
                          background:
                            "rgb(" + check.background?.rgb.join(",") + ")",
                        }}
                      />
                      Sampled background
                    </span>
                  )}
                </div>
                {check.warn.map((w) => (
                  <p key={w}>
                    <TriangleAlert size={16} />
                    {w}
                  </p>
                ))}
                {!check.warn.length &&
                  !check.background?.error &&
                  !check.background?.preview && (
                    <p>
                      <CheckCircle2 size={16} />
                      No obvious framing or lighting issues detected.
                    </p>
                  )}
              </>
            )}
            <small>
              Estimates only. Check the actual head size and official rules.
              Passport acceptance is not guaranteed.
            </small>
          </section>
        </div>
      </div>
      <section className="ppCard ppActions">
        {selected && (
          <div className="ppCaution">
            AI-modified reference only. All downloads and prints use this
            version. Do not submit it.
          </div>
        )}
        <div className="ppBtns">
          {!digital && (
            <>
              {button(
                "store",
                ImageDown,
                "Download for Walgreens (4 × 6 Photo Print)",
                true,
              )}
              {button("pdf", FileDown, "Download Printable PDF")}
            </>
          )}
          {button("photo", ImageDown, "Download Passport Photo", digital)}
          {!digital && button("print", Printer, "Print Photos")}
        </div>
        {busy && !busy.startsWith("Opening") && <p role="status">{busy}</p>}
        {error && <p role="alert">{error}</p>}
        {!digital && (
          <>
            {valid && (
              <div className="ppRow">
                <strong>
                  {copies} {copies === 1 ? "copy" : "copies"} · {pages.length}{" "}
                  {paper} {pages.length === 1 ? "page" : "pages"} · {storeCount}{" "}
                  Walgreens {storeCount === 1 ? "print" : "prints"}
                </strong>
                {paper !== walgreens && (
                  <button
                    disabled={disabled}
                    onClick={() => {
                      setPaper(walgreens);
                      setPageIndex(0);
                      setModal(true);
                    }}
                  >
                    Preview 4 × 6 sheet
                  </button>
                )}
              </div>
            )}
            <p>
              {storeCount > 1
                ? "Extract the JPEG sheets from the ZIP before uploading. "
                : ""}
              {tip}{" "}
              {country === "US" &&
                "US pairs share a center cut and reach both edges on 4 × 6 paper. Borderless printing may crop them."}
            </p>
          </>
        )}
      </section>
      {!digital && (
        <details
          ref={guide}
          className="ppCard ppInfo"
          open={instructions}
          onToggle={(e) => setInstructions(e.currentTarget.open)}
        >
          <summary>How to Print at Walgreens</summary>
          <ol>
            <li>
              Download the 4 × 6 JPEG. For a ZIP, extract all sheets first.
            </li>
            <li>
              Open Walgreens Photo and upload each sheet as a standard 4 × 6
              print.
            </li>
            <li>
              Check that the entire sheet is visible. Avoid cropping, automatic
              resizing and enhancements. Select your finish and place the order.
            </li>
            <li>
              Print sizes can vary. Measure the calibration line and photos
              before cutting. Cut to {size} and verify again before submission.
            </li>
          </ol>
          <div className="ppMeasure">
            <label>
              Measured line length (mm)
              <input
                type="number"
                inputMode="decimal"
                min="0.1"
                step="0.1"
                placeholder="25.4"
                value={measured}
                onChange={(e) => setMeasured(e.target.value)}
              />
            </label>
            <p role="status">
              {!measured
                ? "Measure between the two ticks with a ruler."
                : +measured <= 0
                  ? "Enter a positive measurement."
                  : +measured === 25.4
                    ? "The line matches 1 inch. Check both photo dimensions too."
                    : "The line is " +
                      ((100 * Number(measured)) / 25.4).toFixed(1) +
                      "% of its intended size. Check the print scale and reprint at actual size."}
            </p>
          </div>
          <a
            href="https://photo.walgreens.com/"
            target="_blank"
            rel="noreferrer"
          >
            Open Walgreens Photo <ExternalLink size={15} />
          </a>
        </details>
      )}
      {modal && (
        <dialog ref={dialog} onClose={() => setModal(false)}>
          <div className="ppRow">
            <h2>
              {selected && "AI reference / "}
              {digital ? size : paper + " preview"}
            </h2>
            <button
              aria-label="Close preview"
              onClick={() => dialog.current.close()}
            >
              <X />
            </button>
          </div>
          {digital ? (
            <img
              alt="Digital passport preview"
              src={canvas.current.toDataURL()}
            />
          ) : (
            <>
              <Sheet photo={canvas} page={page} guides={guides} large />
              {pager}
              <p>{tip} Download the PDF if direct printing clips the sheet.</p>
              {button("print", Printer, "Print Photos", true)}
            </>
          )}
        </dialog>
      )}
    </main>
  );
}
