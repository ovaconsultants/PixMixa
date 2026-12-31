"""Download only the model files matching the tested digests."""
from pathlib import Path
import hashlib
import urllib.request
import os
import shutil
import tempfile

folder = Path(__file__).with_name("models")
sam = "https://huggingface.co/Xenova/slimsam-77-uniform/resolve/main/onnx/"
urls = {
    "hair.tflite":"https://storage.googleapis.com/mediapipe-models/image_segmenter/hair_segmenter/float32/1/hair_segmenter.tflite",
    "panoptic.onnx": "https://huggingface.co/Xenova/detr-resnet-50-panoptic/resolve/main/onnx/model.onnx",
    "text.onnx": "https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv4/ch_PP-OCRv4_det_infer.onnx",
    "vision_encoder.onnx": sam + "vision_encoder.onnx",
    "prompt_encoder_mask_decoder.onnx": sam + "prompt_encoder_mask_decoder.onnx",
    "lama.onnx": "https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx",
    "sky.onnx": "https://huggingface.co/Xenova/segformer-b0-finetuned-ade-512-512/resolve/main/onnx/model.onnx",
    "scale.pb": "https://raw.githubusercontent.com/Saafke/FSRCNN_Tensorflow/master/models/FSRCNN_x2.pb",
    "u2netp.onnx": "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx",
}
digests = {
    "hair.tflite":"2628CF3CE5F695F604CBEA2841E00BEFCAA3624BF80CAF3664BEF2656D59BF84",
    "panoptic.onnx": "F41A80CD659D1AE2E4981F2423955D983D28657D747E965DDC980B7768042DE1",
    "text.onnx": "D2A7720D45A54257208B1E13E36A8479894CB74155A5EFE29462512D42F49DA9",
    'lama.onnx': '1FAEF5301D78DB7DDA502FE59966957EC4B79DD64E16F03ED96913C7A4EB68D6',
    'prompt_encoder_mask_decoder.onnx': 'F4514391764FBD56E08E119060D874ECD7D52994BFB1968AF159E12D4943B5BB',
    'scale.pb': '366B33F0084C7B3F2BF6724F0A2C77BCA94FCEC9D7B6D72389D330073B380D5C',
    'sky.onnx': '3E5C18A4BE395F16646438D54C42377DDC202EDFA33D5ECED0C9506DE75C44C2',
    'u2netp.onnx': '309C8469258DDA742793DCE0EBEA8E6DD393174F89934733ECC8B14C76F4DDD8',
    'vision_encoder.onnx': '9F8433273A6750B587779BAA0CF5508111001BF7E7ACFCF585D370139FD366D0',
}


def valid(path, name):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest().upper() == digests[name]


def model_path(name):
    url = urls[name]
    local = folder / name
    if not os.getenv("VERCEL") or local.is_file():
        return local
    cache = Path(tempfile.gettempdir()) / "framista-photo" / digests[name]
    cache.mkdir(parents=True, exist_ok=True)
    target = cache / name
    if target.is_file():
        return target
    # Publish only complete, verified files, even across concurrent workers.
    with tempfile.NamedTemporaryFile(dir=cache, delete=False) as stream:
        temp = Path(stream.name)
    try:
        with urllib.request.urlopen(url, timeout=60) as response, temp.open("wb") as out:
            shutil.copyfileobj(response, out)
        if not valid(temp, name):
            raise ValueError(f"Unexpected model digest for {name}")
        temp.replace(target)
        return target
    finally:
        temp.unlink(missing_ok=True)


if __name__ == "__main__":
    folder.mkdir(exist_ok=True)
    for name, url in urls.items():
        target = folder / name
        if target.exists() and valid(target, name):
            continue
        print("Downloading", name)
        temp = target.with_suffix(".part")
        urllib.request.urlretrieve(url, temp)
        if not valid(temp, name):
            raise ValueError(f"Unexpected model digest for {name}")
        temp.replace(target)
