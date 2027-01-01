"""Stateless tool planner. Only validated data crosses into the editor."""

import asyncio
import json
import re
from pathlib import Path
from threading import Event
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Request
from llm_service import (
    Instruction,
    ModelBusy,
    controls,
    filters,
    generate_response,
    positions,
    scenes,
    timeout,
)
from pydantic import Field, TypeAdapter, ValidationError

router = APIRouter()
targets = json.loads(Path(__file__).with_name("targets.json").read_text(encoding="utf-8"))
subjects = targets + ["object", "text", "selection", "point", "blemish"]
Color = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]
Delta = Annotated[int, Field(ge=-100, le=100)]
Width = Annotated[int, Field(ge=1, le=12000)]
Call = (
    tuple[Literal["remove"], Literal[tuple(subjects)], Literal[tuple(positions)]]
    | tuple[Literal["background", "sky"], Literal[tuple(scenes)] | Color]
    | tuple[Literal["keep"], Literal["left", "middle", "right", "tap", "single"]]
    | tuple[Literal["adjust"], Literal[tuple(controls)], Delta]
    | tuple[Literal["filter"], Literal[tuple(filters)]]
    | tuple[Literal["enhance"], Literal["natural", "restore", "portrait", "upscale"]]
    | tuple[Literal["crop"], Width, Width]
    | tuple[Literal["resize"], Width, Annotated[int, Field(ge=0, le=12000)]]
    | tuple[
        Literal["text"],
        Annotated[str, Field(min_length=1, max_length=160)],
        Literal["top", "middle", "bottom"],
        Color,
    ]
    | tuple[Literal["tint"], Color, Delta]
    | tuple[Literal["overlay"], Literal["cutout", "image"]]
    | tuple[Literal["rotate"], Literal[-90, 90, 180]]
    | tuple[
        Literal["advice"],
        Literal[
            "recommend",
            "lighting",
            "effects",
            "composition",
            "professional",
            "guide",
            "auto",
        ],
    ]
    | tuple[Literal["extend_hair"]]
    | tuple[Literal["undo", "redo", "clarify", "unsupported", "open_text"]]
)
schema = TypeAdapter(Annotated[list[Call], Field(min_length=1, max_length=8)])
order = [
    "remove",
    "extend_hair",
    "enhance",
    "background",
    "rotate",
    "crop",
    "resize",
    "adjust",
    "filter",
    "tint",
    "text",
    "overlay",
]


class ToolConflict(ValueError):
    """Generated arguments contradict the requested edit. Ask the model to reconsider."""


def validate(raw, prompt=""):
    words = prompt.casefold()
    calls = schema.validate_json(raw, strict=True)
    ops, keep = [], None
    for name, *args in calls:
        op = {"type": name}
        if (
            name in ("undo", "redo")
            and re.search(r"\b(undo|redo)\b", words)
            and name not in words
        ):
            raise ToolConflict(
                'Undo reverses a change. Redo restores a reversed change. Example: reapply my edit => [["redo"]]'
            )
        if (
            name == "resize"
            and re.search(r"\d+\s*:\s*\d+", words)
            and not re.search(r"\b(?:pixels?|px|resize)\b", words)
        ):
            raise ToolConflict(
                'A colon separates aspect ratio terms. Example: crop to 16:9 => [["crop",16,9]]'
            )
        if name == "text" and words and args[0].casefold() not in words:
            raise ToolConflict(
                'Never invent a caption. Example: erase the lettering => [["remove","text","single"]]'
            )

        if name in ("undo", "redo", "clarify", "unsupported", "open_text"):
            if len(calls) != 1:
                raise ValueError()
            return [op]
        if name == "advice":
            if len(calls) != 1:
                raise ValueError()
            return [{"type": "advice", "topic": args[0]}]
        if name == "rotate":
            op.update(angle=args[0])
        elif name == "remove":
            target, pos = args
            if target == "object":
                return [{"type": "clarify"}]
            # Do not let the model silently choose one of several matching objects.
            if (
                words
                and pos in ("left", "right", "middle")
                and not re.search(
                    r"\b(?:(?:left|right)(?:most)?|middle|cent(?:er|re))\b|izquierd|derech|medio|\u092c\u093e\u092f|\u0926\u093e\u092f|\u092c\u0940\u091a",
                    words,
                )
            ):
                pos = "single"
            if target == "person" and re.search(
                r"\b(except|apart from|but) me\b", words
            ):
                pos = "keep"
            if target in targets:
                target = str(targets.index(target) + 1)
            ask = pos in ("tap", "behind", "keep") or target in ("point", "blemish")
            op.update(
                target=target,
                position="single" if pos in ("tap", "behind") else pos,
                ask=ask,
            )
        elif name == "keep":
            if keep:
                raise ValueError()
            keep = args[0]
            continue
        elif name in ("background", "sky"):
            scene = args[0]
            if (
                re.search(r"\b(blur|defocus|soften)\b.{0,16}\bbackground\b", words)
                and len(calls) == 1
            ):
                scene = "blur"
            kind = {"transparent": "Transparent", "blur": "Blur"}.get(
                scene, "Solid" if scene.startswith("#") else "Image"
            )
            op.update(type="background", kind=kind, sky=name == "sky", depth=20)
            if kind == "Solid":
                op.update(color=scene)
            if kind == "Image" and scene != "uploaded":
                op.update(scene=scene)
        elif name == "adjust":
            if not args[1]:
                raise ValueError()
            op.update(
                key="bgLight" if args[0] == "Background brightness" else args[0],
                value=args[1],
            )
        elif name == "filter":
            op.update(filter=args[0])
        elif name == "enhance":
            op.update(preset=args[0])
        elif name == "crop":
            ratio = args[0] / args[1]
            if not 0.05 <= ratio <= 20:
                raise ValueError()
            op.update(ratio=ratio)
        elif name == "resize":
            op.update(width=args[0], height=args[1] or None)
        elif name == "text":
            op.update(
                text=args[0],
                y={"top": 12, "middle": 50, "bottom": 88}[args[1]],
                color=args[2],
            )
        elif name == "tint":
            op.update(color=args[0], value=args[1])
        elif name == "overlay":
            op.update(cutout=args[0] == "cutout")
        ops.append(op)
    backgrounds = [o for o in ops if o["type"] == "background"]
    if len(backgrounds) == 2 and backgrounds[0]["kind"] == "Transparent":
        ops.remove(backgrounds.pop(0))
    if len(backgrounds) > 1:
        raise ValueError()
    if keep:
        if not backgrounds:
            backgrounds.append({"type": "background", "kind": "Transparent"})
            ops.extend(backgrounds)
        backgrounds[0].update(person=keep, askPerson=keep == "tap")
    # Resolve a scoped exposure adjustment without deleting its subject.
    if "background" in words and not re.search(
        r"\b(and|then|remove|erase|delete|transparent)\b", words
    ):
        for op in ops:
            if op.get("key") == "Brightness":
                op["key"] = "bgLight"
                if backgrounds and backgrounds[0]["kind"] == "Transparent":
                    ops.remove(backgrounds[0])
    return sorted(ops, key=lambda o: order.index(o["type"]))


async def infer(data, cancelled, retry=False):
    return await generate_response(
        data.prompt,
        data.history,
        cancelled=cancelled,
        retry=retry,
        **data.model_dump(exclude={"history", "prompt"}),
    )


async def generate(data, cancelled):
    raw = await infer(data, cancelled)
    try:
        ops = validate(raw, data.prompt)
    except ToolConflict as conflict:
        if cancelled.is_set():
            raise
        revised = await infer(data, cancelled, retry=str(conflict))
        return validate(revised, data.prompt)
    except ValueError:
        ops = None
    if not ops or ops[0]["type"] == "clarify":
        # Retry an invalid compound response as smaller independent model calls.
        clauses = re.split(
            r"\s+(?:and then|and|then)\s+", data.prompt, flags=re.IGNORECASE
        )
        if (
            not 2 <= len(clauses) <= 3
            or any('"' in c for c in clauses)
            or cancelled.is_set()
        ):
            if ops:
                return ops
            if cancelled.is_set() or len(clauses) != 1:
                raise ValueError()
            retry = await infer(data, cancelled, retry=True)
            return validate(retry, data.prompt)
        combined = []
        for clause in clauses:
            part = await infer(data.model_copy(update={"prompt": clause}), cancelled)
            combined.extend(schema.validate_json(part, strict=True))
        return validate(json.dumps(combined), data.prompt)
    return ops


@router.post("/api/ai/interpret")
@router.post("/api/assistant/plan")
async def plan(data: Instruction, request: Request):
    import accounts
    if request.state.guest:
        return await run_plan(data, request)
    loop = asyncio.get_running_loop()
    started = loop.time()
    direct = await asyncio.to_thread(accounts.start_plan, request, data.prompt)
    status = "FAILED"
    try:
        result = await run_plan(data, request)
        status = "SUCCESS"
        return result
    except HTTPException as exc:
        if exc.status_code == 499:
            status = "CANCELLED"
        raise
    finally:
        if direct:
            result = accounts.Outcome(id=direct, status=status, model="server",
                                      ms=round((loop.time()-started)*1000))
            try:
                await asyncio.to_thread(accounts.outcome, request, result)
            except (HTTPException, accounts.psycopg.Error):
                # History may have been removed while the model was running.
                pass


async def run_plan(data: Instruction, request: Request):
    cancelled = Event()
    task = asyncio.create_task(generate(data, cancelled))
    try:
        async with asyncio.timeout(timeout):
            while not task.done():
                await asyncio.wait([task], timeout=0.25)
                if await request.is_disconnected():
                    raise HTTPException(499, "Cancelled.")
            return {"operations": task.result()}
    except (ValidationError, ValueError, TypeError):
        raise HTTPException(
            422,
            "I couldn't safely plan that edit. Can you specify the object or change?",
        )
    except ModelBusy as exc:
        raise HTTPException(429, str(exc)) from exc
    except HTTPException:
        raise
    except TimeoutError:
        raise HTTPException(504, "Understanding timed out. Try a shorter instruction.")
    except (ImportError, OSError, RuntimeError, LookupError):
        raise HTTPException(
            503,
            "Cannot load or reach the language model. Check the PixMixa server configuration.",
        )
    finally:
        cancelled.set()
        task.cancel()
