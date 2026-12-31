"""Fetch and verify the default local ChatML model."""

from hashlib import file_digest
from urllib.request import urlretrieve

from download_models import folder

url = (
    "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/"
    "qwen2.5-1.5b-instruct-q4_k_m.gguf"
)
digest = "6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e"


def valid(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest() == digest


if __name__ == "__main__":
    folder.mkdir(exist_ok=True)
    dest = folder / "qwen.gguf"
    if not dest.exists() or not valid(dest):
        part = dest.with_suffix(".part")
        urlretrieve(url, part)
        if not valid(part):
            raise ValueError("Unexpected Qwen model digest")
        part.replace(dest)
    print("Verified", dest)
