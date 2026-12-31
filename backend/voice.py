"""Local dictation for browser recordings and legacy mono 16 kHz PCM16."""

from io import BytesIO
import asyncio
from functools import lru_cache
from threading import Lock
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from download_models import folder
from download_voice import weights

router = APIRouter()
slot = Lock()
limit = 16000 * 2 * 30


@lru_cache(maxsize=1)
def engine(size):
    from faster_whisper import WhisperModel

    directory = folder / ("whisper-" + size)
    if not all((directory / name).is_file() for name in weights[size]):
        raise FileNotFoundError()
    return WhisperModel(
        str(directory),
        device="cpu",
        compute_type="int8",
        cpu_threads=4,
        local_files_only=True,
    )


formats = {
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/mp4": "mov",
    "audio/wav": "wav",
}
upload_limit = 8 * 1024 * 1024


def decode(data, fmt):
    import av

    pcm = bytearray()
    try:
        with av.open(
            BytesIO(data), format=fmt, options={"protocol_whitelist": "none"}
        ) as container:
            if len(container.streams.audio) != 1 or container.streams.video:
                raise ValueError()
            converter = av.AudioResampler(format="s16", layout="mono", rate=16000)

            def append(frame):
                for chunk in converter.resample(frame):
                    pcm.extend(chunk.to_ndarray().tobytes())
                    if len(pcm) > 16000 * 2 * 60:
                        raise HTTPException(413, "Keep recordings under one minute.")

            for frame in container.decode(audio=0):
                append(frame)
            append(None)
    except (ValueError, OSError, av.error.FFmpegError) as exc:
        raise HTTPException(
            422, "Cannot decode this recording. Try recording again."
        ) from exc
    if len(pcm) < 3200:
        raise HTTPException(422, "Recording too short. Please try again.")
    return pcm


def transcribe(data, language, fmt=None):
    try:
        import numpy as np

        if fmt:
            data = decode(data, fmt)
        audio = np.frombuffer(data, dtype="<i2").astype("float32") / 32768
        audio -= audio.mean()
        peak = float(np.max(np.abs(audio)))
        if peak < 0.0002:
            return ""
        if peak < 0.3:
            audio *= min(80, 0.3 / peak)
        size = "base" if language == "en" else "small"
        segments, _ = engine(size).transcribe(
            audio,
            language=language,
            beam_size=3,
            condition_on_previous_text=False,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 500},
        )
        return " ".join(
            s.text.strip() for s in segments if s.no_speech_prob < 0.75
        ).strip()
    except (ImportError, FileNotFoundError, OSError, RuntimeError):
        raise HTTPException(
            503,
            "Install voice-requirements.txt and run download_voice.py on the Framista server.",
        )
    finally:
        slot.release()


@router.post("/api/voice/transcribe")
async def recognize(request: Request, language: Literal["en", "hi", "es"]):
    mime = request.headers.get("content-type", "").split(";")[0].strip().lower()
    fmt = formats.get(mime)
    if not fmt and mime != "application/octet-stream":
        raise HTTPException(415, "Expected WebM, Ogg, MP4, WAV or PCM16 audio.")
    maximum = upload_limit if fmt else limit
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > maximum:
            raise HTTPException(413, "Recording too large. Try a shorter phrase.")
        data.extend(chunk)
    if not data or (not fmt and (len(data) < 3200 or len(data) % 2)):
        raise HTTPException(422, "Empty or incomplete recording. Please try again.")
    if not slot.acquire(blocking=False):
        raise HTTPException(429, "Voice transcription is busy. Try again shortly.")
    # The worker owns the lock until inference finishes, even on client timeout.
    try:
        worker = asyncio.get_running_loop().run_in_executor(
            None, transcribe, data, language, fmt
        )
        text = await asyncio.wait_for(asyncio.shield(worker), timeout=60)
    except TimeoutError:
        raise HTTPException(504, "Transcription timed out. Try a shorter phrase.")
    return {"text": text}
