"""Describe the visible preview with the editor's existing local vision models."""

import asyncio
import logging
from threading import Event, Lock

from fastapi import APIRouter, HTTPException, Request, UploadFile

from planner import targets

router = APIRouter()
logger = logging.getLogger(__name__)
slot = Lock()


def describe(image, cancelled):
    import cv2
    import numpy as np
    from photo_ai import instances, isolate, read

    rgb = read(image)[:, :, :3]
    if max(rgb.shape[:2]) > 640:
        raise HTTPException(413, "Use a preview up to 640 pixels per side.")
    scores, boxes, masks = instances(rgb, cancelled)
    objects = []
    for i, row in enumerate(scores):
        label = int(row.argmax())
        if not 1 <= label <= len(targets) or row[label] < 0.8 or masks[0, i].max() <= 0:
            continue
        x, y, w, h = boxes[0, i]
        if w * h < 0.015:
            continue
        objects.append(
            {
                "name": targets[label - 1],
                "x": round(float(x), 2),
                "area": round(float(w * h), 3),
            }
        )
    objects.sort(key=lambda item: item["area"], reverse=True)
    if cancelled.is_set():
        raise InterruptedError()
    sky = None
    if not any(o["name"] == "person" and o["area"] > 0.2 for o in objects):
        try:
            sky = round(float(np.mean(isolate(rgb, True, cancelled) > 127)), 2)
        except (OSError, RuntimeError, cv2.error):
            pass
    return {"objects": objects[:8], "sky": sky}


@router.post("/api/ai/analyze")
async def analyze(request: Request, image: UploadFile):
    if image.content_type != "image/png" or not image.size or image.size > 2_000_000:
        raise HTTPException(422, "Expected a PNG preview under 2 MB.")
    if not slot.acquire(False):
        raise HTTPException(429, "Scene detection is busy.")
    cancelled = Event()
    try:
        task = asyncio.create_task(asyncio.to_thread(describe, image, cancelled))
        while not task.done():
            await asyncio.wait([task], timeout=0.25)
            if await request.is_disconnected():
                cancelled.set()
        return task.result()
    except InterruptedError:
        raise HTTPException(499, "Cancelled.")
    except HTTPException:
        raise
    except Exception:
        logger.exception("Scene analysis failed")
        raise HTTPException(503, "Scene detection unavailable. Check the photo models.")
    finally:
        slot.release()
