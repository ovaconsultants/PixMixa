"""Small hair extensions from the subject's own pixels, under the photo inference lock."""

from functools import lru_cache

import cv2
import numpy as np
from fastapi import HTTPException

from download_models import model_path


@lru_cache(maxsize=1)
def segmenter():
    from ai_edge_litert.interpreter import Interpreter

    path = model_path("hair.tflite")
    if not path.is_file():
        raise HTTPException(503, "Run download_models.py to install hair segmentation.")
    model = Interpreter(model_path=str(path), num_threads=2)
    model.allocate_tensors()
    return model


def hair_probability(rgb):
    model = segmenter()
    # The fourth input is a previous-frame mask. Still images have no prior.
    data = np.zeros((1, 512, 512, 4), np.float32)
    data[0, :, :, :3] = cv2.resize(rgb, (512, 512)) / 255
    model.set_tensor(model.get_input_details()[0]["index"], data)
    model.invoke()
    logits = model.get_tensor(model.get_output_details()[0]["index"])[0]
    return 1 / (1 + np.exp(np.clip(logits[:, :, 0] - logits[:, :, 1], -80, 80)))


def extend(image, point, cancelled):
    h, w = image.shape[:2]
    scale = min(1, 1400 / max(h, w))
    gray = cv2.cvtColor(
        cv2.resize(image, None, fx=scale, fy=scale), cv2.COLOR_RGBA2GRAY
    )
    detector = cv2.CascadeClassifier(
        cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
    )
    faces = detector.detectMultiScale(gray, 1.08, 5, minSize=(32, 32))
    if not point and len(faces) != 1:
        raise HTTPException(409, "Tap the hair you want to lengthen.")
    if point:
        px, py = point[0] * w, point[1] * h
    if len(faces):
        boxes = np.asarray(faces) / scale
        if point:
            x, y, size, _ = min(
                boxes, key=lambda b: (b[0] + b[2] / 2 - px) ** 2 + (b[1] - py) ** 2
            )
        else:
            x, y, size, _ = boxes[0]
            px, py = x + size / 2, y
    if not len(faces) or (point and np.hypot(x + size / 2 - px, y - py) > size):
        size = min(h, w) * 0.18
        x, y = px - size / 2, py
    cx, cy = x + size / 2, y + size * 0.16
    radius = min(1800, round(1.55 * size))
    left, top = max(0, round(cx) - radius), max(0, round(cy) - radius)
    patch = image[top : round(cy) + radius, left : round(cx) + radius]
    ph, pw = patch.shape[:2]
    if min(ph, pw) < 32:
        raise HTTPException(422, "Choose a larger photo with visible hair.")
    if cancelled.is_set():
        raise InterruptedError()
    prob = cv2.resize(hair_probability(patch[:, :, :3]), (pw, ph))
    _, labels, stats, _ = cv2.connectedComponentsWithStats(
        (prob > 0.55).astype("uint8")
    )
    # Prefer the component under the tap, allowing a small offset at the hairline.
    tx, ty = px - left, py - top
    search = max(3, int(size * (0.18 if point else 0.48)))
    y0, x0 = max(0, int(ty) - search), max(0, int(tx) - search)
    ys, xs = np.nonzero(labels[y0 : int(ty) + search + 1, x0 : int(tx) + search + 1])
    if not len(xs):
        raise HTTPException(
            422, "No clear hair here. Tap inside the hair near the crown."
        )
    dist = (xs + x0 - tx) ** 2 + (ys + y0 - ty) ** 2
    idx = dist.argmin()
    label = labels[ys[idx] + y0, xs[idx] + x0]
    bx, by, bw, bh, area = stats[label]
    if area < 45 or bw < 10 or bh < 6 or (point and dist[idx] > search**2):
        raise HTTPException(422, "Tap a larger area of visible hair.")
    # Anchor at the hairline. Stretch the crown outward and lower the side tips.
    # Only newly covered pixels can change. The central face stays protected.
    yy, xx = np.indices((ph, pw), dtype=np.float32)
    mid = float(bx + bw * 0.5)
    side = np.clip((np.abs(xx - mid) / bw - 0.26) * 5, 0, 1)
    anchor = float(by + bh * 0.55)
    src_x = mid + (xx - mid) / 1.11
    src_y = anchor + (yy - anchor) / np.where(
        yy < anchor, 1.24, 1 + 0.24 * side
    ).astype(np.float32)

    src_x = src_x.astype(np.float32, copy=False)
    src_y = src_y.astype(np.float32, copy=False)

    def warp(a):
        return cv2.remap(a, src_x, src_y, cv2.INTER_LINEAR)

    mask = prob * (labels == label)
    weight = warp(mask)
    # Premultiply before interpolation to avoid pulling background color into the edge.
    color = warp(patch[:, :, :3] * mask[:, :, None]) / np.maximum(
        weight[:, :, None], 0.001
    )
    strength = np.clip((weight - 0.25) * 1.5, 0, 1) * (1 - np.clip(mask * 1.7, 0, 1))
    strength *= np.where(yy < anchor, 1, side)
    strength[(labels != 0) & (labels != label)] = 0
    if strength.sum() < 3:
        raise HTTPException(
            422, "There isn't room to extend the hair. Try another selection."
        )
    blend = strength[:, :, None]
    patch[:, :, :3] = (
        np.rint(patch[:, :, :3] * (1 - blend) + color * blend)
        .clip(0, 255)
        .astype("uint8")
    )
    return image
