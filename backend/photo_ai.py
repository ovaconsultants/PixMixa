"""CPU photo operations. Called under the API's single inference slot."""
import hashlib
from threading import Thread, Event
from functools import lru_cache
from io import BytesIO

import cv2
import numpy as np
import onnxruntime as ort
from fastapi import HTTPException
from PIL import Image, UnidentifiedImageError

from download_models import model_path


def read(upload):
    if not upload or not upload.size or upload.size > 140_000_000:
        raise HTTPException(422, "Supply a PNG up to 140 MB.")
    try:
        with Image.open(upload.file, formats=["PNG"]) as im:
            if max(im.size) > 12000 or im.width * im.height > 32_000_000:
                raise HTTPException(413, "Image exceeds the editor size limit.")
            return np.array(im.convert("RGBA"))
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError):
        raise HTTPException(422, "Invalid PNG.")


@lru_cache(maxsize=5)
def model(name):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.enable_cpu_mem_arena = False
    return ort.InferenceSession(str(model_path(name + ".onnx")), options,
                                providers=["CPUExecutionProvider"])


def tensor(rgb):
    return rgb.transpose(2, 0, 1)[None].astype("f")


def normalize(rgb):
    return ((rgb / 255 - [.485, .456, .406]) / [.229, .224, .225]).astype("f")


# Retain only the last embedding for repeated taps.
embedding = None


def infer(net, inputs, cancelled):
    options = ort.RunOptions()
    finished = Event()

    def monitor():
        while not finished.wait(.1):
            if cancelled.is_set():
                options.terminate = True
                return

    Thread(target=monitor, daemon=True).start()
    try:
        return net.run(None, inputs, options)
    finally:
        finished.set()
        if cancelled.is_set():
            raise InterruptedError()


def select(rgb, x, y, person, cancelled):
    global embedding
    h, w = rgb.shape[:2]
    scale = 1024 / max(w, h)
    a, b = max(1, round(w * scale)), max(1, round(h * scale))
    key = (rgb.shape, hashlib.sha256(rgb.tobytes()).digest())
    if embedding is None or embedding[0] != key:
        padded = np.zeros((1024, 1024, 3), "f")
        padded[:b, :a] = normalize(cv2.resize(rgb, (a, b)))
        embedding = key, infer(model("vision_encoder"), {"pixel_values": tensor(padded)}, cancelled)
    scores, masks = infer(model("prompt_encoder_mask_decoder"), {
        "input_points": np.array([[[[x*a, y*b], [0, 0]]]], "f"),
        "input_labels": np.array([[[1, -1]]], "int64"),
        "image_embeddings": embedding[1][0],
        "image_positional_embeddings": embedding[1][1],
    }, cancelled)
    logits = cv2.resize(masks[0, 0, 0 if person else scores.argmax()], (1024, 1024))[:b, :a]
    return np.clip(cv2.resize(logits, (w, h)) * 128 + 128, 0, 255).astype("uint8")


def isolate(rgb, sky, cancelled):
    n = 512 if sky else 320
    net = model("sky" if sky else "u2netp")
    pixels = normalize(cv2.resize(rgb, (n, n)))
    out = infer(net, {net.get_inputs()[0].name: tensor(pixels)}, cancelled)[0][0]
    if sky:
        mask = (out.argmax(0) == 2).astype("f")
    else:
        mask = cv2.normalize(out[0], None, 0, 1, cv2.NORM_MINMAX)
    alpha = cv2.resize(mask, rgb.shape[1::-1])
    if not sky and alpha.size <= 5_000_000:
        # Align uncertain edges with the higher resolution source luminance.
        guide = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype("f") / 255
        radius = max(2, round(max(rgb.shape[:2]) / 160))
        refined = cv2.ximgproc.guidedFilter(guide, alpha, radius, .001)
        alpha = np.clip((refined - .025) / .95, 0, 1)
    return (alpha * 255).astype("uint8")


def repair(image, mask, heal, cancelled):
    h, w = mask.shape
    radius = max(2, round(max(w, h) / (350 if heal else 105)))
    mask = cv2.dilate((mask > 60).astype("uint8"), cv2.getStructuringElement(
        cv2.MORPH_ELLIPSE, (2*radius+1, 2*radius+1)))
    if mask.min() or not mask.max():
        raise HTTPException(422, "Select part of the photo and leave some background.")
    x, y, a, b = cv2.boundingRect(mask)
    side = min(max(w, h), max(512, int(1.6 * max(a, b))))
    left = max(0, min(w-side, x + (a-side)//2))
    top = max(0, min(h-side, y + (b-side)//2))
    region = image[top:top+side, left:left+side]
    m = mask[top:top+side, left:left+side]
    rgb = region[:, :, :3]
    if heal:
        fill = cv2.inpaint(rgb, m, 4, cv2.INPAINT_TELEA)
    else:
        small = cv2.resize(rgb, (512, 512), interpolation=cv2.INTER_AREA)
        holes = cv2.resize(m.astype("f"), (512, 512), interpolation=cv2.INTER_AREA)
        out = infer(model("lama"), {"image": tensor(small)/255,
                                       "mask": (holes > 0).astype("f")[None, None]}, cancelled)[0]
        fill = cv2.resize(out[0].transpose(1, 2, 0), m.shape[::-1])
    weight = cv2.GaussianBlur(m.astype("f"), (0, 0), radius/2)[:, :, None]
    rgb[:] = np.clip(rgb*(1-weight) + fill*weight, 0, 255)
    region[:, :, 3][m > 0] = 255
    return image


@lru_cache(maxsize=1)
def upscaler():
    net = cv2.dnn_superres.DnnSuperResImpl_create()
    net.readModel(str(model_path("scale.pb")))
    net.setModel("fsrcnn", 2)
    return net


def process(action, upload, selection, x, y, cancelled, target="", position="single"):
    image = read(upload)
    h, w = image.shape[:2]
    rgb = image[:, :, :3]
    if action == "hair":
        from hair import extend
        result = extend(image, (x,y) if position=="tap" else None, cancelled)
    elif action in ("remove", "heal"):
        mask = read(selection)
        if mask.shape != image.shape:
            raise HTTPException(422, "Mask and photo dimensions must match.")
        result = repair(image, mask[:, :, 3], action == "heal", cancelled)
    elif action == "upscale":
        if w*h > 8_000_000 or max(w, h) > 6000:
            raise HTTPException(413, "2x enlargement supports up to 8 MP and 6000 px per side.")
        result = cv2.resize(image, (2*w, 2*h))
        for j in range(0, h, 384):
            for i in range(0, w, 384):
                if cancelled.is_set():
                    raise InterruptedError()
                a, b = max(0, j-12), max(0, i-12)
                tile = upscaler().upsample(rgb[a:j+396, b:i+396, ::-1])
                dest = result[j*2:j*2+768, i*2:i*2+768, :3]
                u, v = (j-a)*2, (i-b)*2
                dest[:] = tile[u:u+dest.shape[0], v:v+dest.shape[1], ::-1]
    else:
        if action == "locate":
            if w * h > 4_500_000:
                raise HTTPException(413, "Use a smaller detection preview.")
            alpha = locate(rgb, target, position, x, y, cancelled)
        elif action in ("person", "select"):
            alpha = select(rgb, x, y, action == "person", cancelled)
        else:
            alpha = isolate(rgb, action == "sky", cancelled)
        if alpha.max() < 100:
            raise HTTPException(422, "No confident match. Try a brush selection.")
        result = np.full_like(image, 255)
        result[:, :, 3] = alpha
    output = BytesIO()
    Image.fromarray(result).save(output, "PNG", compress_level=2)
    return output.getvalue()

# Object categories use the one-based COCO ids from the DETR checkpoint.
def locate(rgb, target, position, x, y, cancelled):
    h, w = rgb.shape[:2]
    if target == "text":
        factor = min(1.5, 1280 / max(h, w))
        size = tuple(max(32, round(v * factor / 32) * 32) for v in (w, h))
        pixels = normalize(cv2.resize(rgb[:, :, ::-1], size))
        score = infer(model("text"), {"x": tensor(pixels)}, cancelled)[0][0, 0]
        text = (score > .35).astype("uint8")
        contours, _ = cv2.findContours(text, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        mask = np.zeros_like(text)
        for contour in contours:
            if cv2.contourArea(contour) < 12:
                continue
            center, (a, b), angle = cv2.minAreaRect(contour)
            pad = min(a, b) * 1.4
            corners = cv2.boxPoints((center, (a+pad, b+pad), angle))
            cv2.fillConvexPoly(mask, corners.astype("int32"), 255)
        return cv2.resize(mask, (w, h))

    if not target.isascii() or not target.isdigit() or not 1 <= int(target) <= 91:
        raise HTTPException(422, "Unknown object category.")
    if position == "keep" and target != "1":
        raise HTTPException(422, "Choose a person to keep.")
    scores, boxes, masks = instances(rgb, cancelled)
    ids = [i for i, row in enumerate(scores)
           if row.argmax() == int(target) and row.max() >= .72 and masks[0, i].max() > 0]
    ids.sort(key=lambda i: boxes[0, i, 0])
    if not ids:
        raise HTTPException(422, "I couldn't find that object confidently.")
    if position == "single" and len(ids) > 1:
        raise HTTPException(409, f"I found {len(ids)} matches. Which one should I remove?")
    if position in ("keep", "tap"):
        mw, mh = masks.shape[-1], masks.shape[-2]
        col, row = min(mw-1, int(x*mw)), min(mh-1, int(y*mh))
        hit = max(ids, key=lambda i: masks[0, i, row, col])
        if masks[0, hit, row, col] < 0:
            raise HTTPException(409, "Please tap inside the subject.")
        ids = [i for i in ids if i != hit] if position == "keep" else [hit]
        if not ids:
            raise HTTPException(422, "I only found one person. There is nobody else to remove.")
    elif position in ("left", "right", "middle"):
        if position == "middle" and len(ids) % 2 == 0:
            raise HTTPException(409, "Which of the middle subjects do you mean?")
        ids = [ids[{"left": 0, "middle": len(ids)//2, "right": -1}[position]]]
    logits = np.max(masks[0, ids], axis=0)
    return (cv2.resize(logits, (w, h)) > 0).astype("uint8") * 255

# One image can need several queries, including the answer to a clarification.
last_instances = None


def instances(rgb, cancelled):
    global last_instances
    key = (rgb.shape, hashlib.sha256(rgb.tobytes()).digest())
    cached = last_instances
    if cached is not None and key == cached[0]:
        return cached[1]
    h, w = rgb.shape[:2]
    scale = min(640 / min(h, w), 960 / max(h, w))
    width, height = (max(32, round(v * scale / 32)*32) for v in (w, h))
    pixels = tensor(normalize(cv2.resize(rgb, (width, height))))
    logits, boxes, masks = infer(model("panoptic"), {
        "pixel_values": pixels,
        # The exported graph resizes this all-valid (unpadded) mask internally.
        "pixel_mask": np.ones((1, 64, 64), "int64"),
    }, cancelled)
    scores = np.exp(logits[0] - logits[0].max(1, keepdims=True))
    scores /= scores.sum(1, keepdims=True)
    result = scores, boxes, masks
    last_instances = key, result
    return result
