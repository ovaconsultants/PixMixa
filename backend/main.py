from contextlib import asynccontextmanager
from typing import Literal
import asyncio
from threading import Lock, Event
from fastapi import Request
from fastapi.middleware.cors import CORSMiddleware
import shutil
import subprocess
import tempfile
from pathlib import Path

from fastapi import FastAPI, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field, TypeAdapter, ValidationError

import accounts
import llm_service
from dependencies import inventory
from planner import router as planner_router
from voice import router as voice_router
from scene import router as scene_router
from media import InvalidMedia, replace_audio, probe, run, interval

@asynccontextmanager
async def lifespan(app):
    try:
        await asyncio.to_thread(llm_service.initialize)
    except (OSError, RuntimeError, ImportError, ValueError):
        llm_service.logger.exception(
            "Local LLM unavailable. Check assistant dependencies and model path."
        )
    yield


app = FastAPI(title="PixMixa", lifespan=lifespan)
accounts.install(app)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://pixmixa.vercel.app",
        "https://pixmixa.com",
        "https://www.pixmixa.com",
    ],
    allow_methods=["GET", "POST"],
    allow_headers=["content-type", "authorization", "x-prompt-id"],
    expose_headers=["X-Request-ID"],
)


@app.get("/")
@app.get("/api/health")
async def root():
    return {"service": "PixMixa API", "status": "online", "docs": app.docs_url}


@app.get("/api/health/dependencies")
def dependency_health(response: Response):
    response.headers["Cache-Control"] = "no-store"
    return inventory()


@app.get("/api/ai/health")
async def ai_health(response: Response):
    status = llm_service.health()
    response.headers["Cache-Control"] = "no-store"
    if status["provider"] == "openai-compatible":
        if inventory()["assistant"]["endpoint_configured"]:
            status["status"] = "remote-unverified"
        else:
            response.status_code = 503
            status["status"] = "unconfigured"
    elif status["loaded"]:
        status["status"] = "ready"
    else:
        response.status_code = 503
        status["status"] = "unavailable"
    return status


app.include_router(voice_router)
app.include_router(planner_router)
app.include_router(scene_router)
AUDIO_TYPES = (".mp3", ".wav", ".m4a", ".aac")


class Export(FileResponse):
    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            shutil.rmtree(Path(self.path).parent, ignore_errors=True)


def save(upload, folder, kind, extensions, limit):
    suffix = Path(upload.filename or "").suffix.lower()
    if suffix not in extensions:
        raise HTTPException(422, f"Choose a {kind} file ending in {' or '.join(extensions)}.")
    path = folder / (kind + suffix)
    with path.open("wb") as target:
        while chunk := upload.file.read(1024 * 1024):
            if target.tell() + len(chunk) > limit * 1024**2:
                raise HTTPException(413, f"The {kind} limit is {limit} MiB.")
            target.write(chunk)
        if not target.tell():
            raise HTTPException(422, f"The {kind} file is empty.")
    return path


class MusicClip(BaseModel):
    source: int = Field(ge=0, lt=12)
    offset: float = Field(ge=0, le=86400)
    start: float = Field(ge=0, le=86400)
    end: float = Field(gt=0, le=86400)
    volume: float = Field(ge=0, le=2)
    fadeIn: float = Field(ge=0, le=86400)
    fadeOut: float = Field(ge=0, le=86400)


@app.post("/api/audio-preview", response_class=FileResponse)
def audio_preview(audio: UploadFile):
    # ADTS has no seek index. Wrap the original AAC packets in a seekable M4A.
    folder = Path(tempfile.mkdtemp(prefix="pixmixa-preview-"))
    try:
        path = save(audio, folder, "audio", (".aac",), 1024)
        output = folder / "preview.m4a"
        run("ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file",
            "-f", "aac", "-i", path, "-map", "0:a:0", "-c:a", "copy",
            "-bsf:a", "aac_adtstoasc", output)
        return Export(output, media_type="audio/mp4")
    except Exception as exc:
        shutil.rmtree(folder, ignore_errors=True)
        if isinstance(exc, subprocess.SubprocessError):
            raise HTTPException(422, "Cannot read this AAC file.") from exc
        if isinstance(exc, OSError):
            raise HTTPException(503, "Check local FFmpeg and disk space.") from exc
        raise


@app.post("/api/waveform")
def waveform(audio: UploadFile):
    with tempfile.TemporaryDirectory(prefix="pixmixa-wave-") as folder:
        try:
            path = save(audio, Path(folder), "audio", AUDIO_TYPES, 1024)
            _, duration = probe(path, "audio")
            if duration > 86400:
                raise InvalidMedia("Track exceeds 24 hours.")
            image = run("ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file",
                        "-i", path, "-filter_complex",
                        "[0:a:0]aresample=4000,showwavespic=s=1600x80:colors=0x6351d9",
                        "-frames:v", "1", "-c:v", "png", "-f", "image2pipe", "-")
            return Response(image.stdout, media_type="image/png")
        except (InvalidMedia, subprocess.SubprocessError, OSError) as exc:
            raise HTTPException(422, "Cannot generate this waveform.") from exc


@app.post("/api/replace", response_class=FileResponse)
def replace(video: UploadFile, audio: UploadFile | None = None,
            volume: float = Form(1, ge=0, le=2), start: float = Form(0),
            end: float | None = Form(None), cuts: str = Form("[]"),
            audio_start: float = Form(0), audio_end: float | None = Form(None),
            music: list[UploadFile] | None = None, mix: str = Form("[]", max_length=16384),
            original: float = Form(1, ge=0, le=1),
            compression: Literal["off", "balanced", "small"] = Form("off")):
    folder = Path(tempfile.mkdtemp(prefix="pixmixa-"))
    try:
        try:
            clips = TypeAdapter(list[MusicClip]).validate_json(mix)
        except ValidationError as exc:
            raise HTTPException(422, "Invalid music settings.") from exc
        music = music or []
        if (len(clips) > 24 or len(music) > 12 or (audio and music)
                or {clip.source for clip in clips} != set(range(len(music)))):
            raise HTTPException(422, "Invalid music sources or too many clips.")
        sources = [save(file, folder, f"music{i}", AUDIO_TYPES, 1024)
                   for i, file in enumerate(music)]
        source = save(video, folder, "video", (".mp4", ".mov", ".webm"), 5120)
        track = save(audio, folder, "audio", AUDIO_TYPES, 1024) if audio else None
        output = folder / "PixMixa.mp4"
        mode = replace_audio(source, track, volume, output, start, end, cuts, audio_start, audio_end,
                             compression=compression, music=sources, clips=clips, original=original)
        return Export(output, media_type="video/mp4", filename=output.name,
                      headers={"X-Video-Mode": mode})
    except Exception as exc:
        shutil.rmtree(folder, ignore_errors=True)
        if isinstance(exc, InvalidMedia):
            raise HTTPException(422, str(exc)) from exc
        if isinstance(exc, FileNotFoundError):
            raise HTTPException(503, "Install FFmpeg and ffprobe on the server.") from exc
        if isinstance(exc, subprocess.TimeoutExpired):
            raise HTTPException(504, "Processing timed out. Try a shorter clip.") from exc
        if isinstance(exc, subprocess.CalledProcessError):
            raise HTTPException(422, "Export failed. Try another video or audio file.") from exc
        if isinstance(exc, OSError):
            raise HTTPException(500, "Could not save the export. Check available disk space.") from exc
        raise


@app.post("/api/sequence", response_class=FileResponse)
def sequence(video: UploadFile, ranges: str = Form(max_length=4096),
             extra: UploadFile | None = None, speed: float = Form(1, ge=.5, le=2),
             reverse: bool = Form(False)):
    folder = Path(tempfile.mkdtemp(prefix="pixmixa-"))
    try:
        try:
            parts = TypeAdapter(list[tuple[float, float]]).validate_json(ranges)
        except ValidationError as exc:
            raise InvalidMedia("Invalid sequence.") from exc
        if not 1 <= len(parts) <= 32:
            raise InvalidMedia("Use 1 to 32 clips.")
        inputs = ["ffmpeg", "-nostdin", "-v", "error"]
        graph, labels = [], []
        streams = []
        for i, upload in enumerate([video, extra] if extra else [video]):
            path = save(upload, folder, f"clip{i}", (".mp4", ".mov", ".webm"), 5120)
            streams.append(probe(path, "video"))
            inputs += ["-protocol_whitelist", "file", "-i", path]
        first, duration = streams[0]
        spans = [(0, *interval(a, b, duration)) for a, b in parts]
        if extra:
            spans.append((1, 0, streams[1][1]))
        length = sum(b-a for _, a, b in spans)
        if length > 86400 or (reverse and length > 15):
            raise InvalidMedia("Reverse supports up to 15 seconds. Other sequences support 24 hours.")
        w, h = (2 * ((first[k]+1)//2) for k in ("width", "height"))
        for j, (i, a, b) in enumerate(spans):
            graph.append(f"[{i}:v]trim=start={a}:end={b},setpts=PTS-STARTPTS,"
                         f"scale={w}:{h}:force_original_aspect_ratio=decrease,"
                         f"pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[v{j}]")
            sound = (f"[{i}:a]atrim=start={a}:end={b},asetpts=PTS-STARTPTS,apad"
                     if streams[i][0]["has_audio"] else "anullsrc=r=48000:cl=stereo")
            graph.append(f"{sound},atrim=duration={b-a},aformat=sample_rates=48000:channel_layouts=stereo[a{j}]")
            labels.append(f"[v{j}][a{j}]")
        graph.append("".join(labels) + f"concat=n={len(spans)}:v=1:a=1[video][audio]")
        graph.append("[video]" + ("reverse," if reverse else "") + f"setpts=PTS/{speed}[out]")
        graph.append("[audio]" + ("areverse," if reverse else "") + f"atempo={speed}[sound]")
        output = folder / "sequence.mp4"
        run(*inputs, "-filter_complex", ";".join(graph), "-map", "[out]", "-map", "[sound]",
            "-vsync", "vfr", "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-c:a", "aac", output)
        return Export(output, media_type="video/mp4", filename=output.name)
    except Exception as exc:
        shutil.rmtree(folder, ignore_errors=True)
        if isinstance(exc, (InvalidMedia, subprocess.SubprocessError)):
            raise HTTPException(422, str(exc) if isinstance(exc, InvalidMedia) else "Sequence processing failed.") from exc
        raise


photo_slot = Lock()


@app.post("/api/photo/{action}")
async def edit_photo(request: Request, action: Literal["hair", "locate", "select", "person", "foreground", "sky", "remove", "heal", "upscale"],
               target: str = Form("", max_length=40),
               position: Literal["single","left","right","middle","all","keep","tap"] = Form("single"),
               image: UploadFile = ..., mask: UploadFile | None = None,
               x: float = Form(0.5, ge=0, le=1), y: float = Form(0.5, ge=0, le=1)):
    if not photo_slot.acquire(blocking=False):
        raise HTTPException(429, "The photo engine is busy. Try again shortly.")
    try:
        from photo_ai import process
        cancelled = Event()
        task = asyncio.create_task(asyncio.to_thread(process, action, image, mask, x, y, cancelled, target, position))
        while not task.done():
            await asyncio.wait([task], timeout=0.2)
            if await request.is_disconnected():
                cancelled.set()
        return Response(await task, media_type="image/png")
    except InterruptedError:
        return Response(status_code=499)
    except HTTPException:
        raise
    except ImportError:
        import logging
        logging.exception("Photo AI dependency failed to load")
        raise HTTPException(503, "Photo AI is unavailable on the server.")
    except Exception:
        import logging
        logging.exception("Photo processing failed")
        raise HTTPException(503, "Photo processing failed. Check backend/download_models.py and server logs.")
    finally:
        photo_slot.release()
