"""Inventory installed packages and model files without initiating inference."""
import os
import shutil
from importlib.util import find_spec
from urllib.parse import urlsplit

import llm_service
from download_models import folder, urls
from download_voice import weights


def missing(*modules):
    return [name for name in modules if find_spec(name) is None]


def inventory():
    if llm_service.provider == "local":
        assistant = {
            "missing_modules": missing("llama_cpp"),
            "model_file": (folder / llm_service.model).is_file(),
            "loaded": llm_service.health()["loaded"],
        }
    elif llm_service.provider == "openai-compatible":
        endpoint = urlsplit(llm_service.endpoint)
        configured = endpoint.scheme in ("https", "http") and bool(endpoint.hostname)
        if os.getenv("VERCEL") and endpoint.hostname in ("localhost", "127.0.0.1", "::1"):
            configured = False
        assistant = {"missing_modules": missing("httpx"), "endpoint_configured": configured}
    else:
        assistant = {"invalid_provider": True}
    return {
        "assistant": {"provider": llm_service.provider, **assistant},
        "photo": {
            "missing_modules": missing("cv2", "numpy", "onnxruntime", "PIL", "ai_edge_litert"),
            "missing_bundled_models": [name for name in urls if not (folder / name).is_file()],
            "download_on_demand": bool(os.getenv("VERCEL")),
        },
        "voice": {
            "missing_modules": missing("av", "faster_whisper"),
            "missing_models": [
                size for size, files in weights.items()
                if not all((folder / ("whisper-" + size) / name).is_file() for name in files)
            ],
        },
        "media": {"missing_tools": [name for name in ("ffmpeg", "ffprobe") if not shutil.which(name)]},
    }


if __name__ == "__main__":
    import json
    report = inventory()
    # The CLI inspects files without starting the API's inference process.
    report["assistant"].pop("loaded", None)
    print(json.dumps(report, indent=2))
