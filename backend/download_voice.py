"""Install the optional multilingual CPU speech model. No runtime downloads."""
import urllib.request
from download_models import folder

base = {
    "config.json": "56A6D8110D311F19C8F0471E562832C7527F146B567275BFCA59FCF7C184DA9A",
    "model.bin": "D01C3014881C9C6F3133C182F3D2887EB6CA1C789A7538C5C007196857A0A6A9",
    "tokenizer.json": "FB7B63191E9BB045082C79FD742A3106A12C99513AB30DF4A0D47FA6CB6FD0AB",
    "vocabulary.txt": "34CE3FE1C5041027B3F8D42912270993F986DBC4BB34CF27F951E34A1E453913",
}


weights = {
    "base": base,
    "small": {
        **base,
        "config.json": "B55496AC7940A7AE47D2C01EAB40EDFD8701FEEC1229D9CCE3B40014383FB828",
        "model.bin": "3E305921506D8872816023E4C273E75D2419FB89B24DA97B4FE7BCE14170D671",
    },
}


def valid(path, digest):
    import hashlib
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest().upper() == digest


def download(size):
    directory = folder / ("whisper-" + size)
    directory.mkdir(exist_ok=True, parents=True)
    for name, digest in weights[size].items():
        target = directory / name
        if target.is_file() and valid(target, digest):
            continue
        temp = target.with_suffix(".part")
        print("Downloading", size, name)
        urllib.request.urlretrieve(
            f"https://huggingface.co/Systran/faster-whisper-{size}/resolve/main/" + name, temp)
        if not valid(temp, digest):
            raise ValueError(f"Unexpected model digest for {name}")
        temp.replace(target)


if __name__ == "__main__":
    for size in weights:
        download(size)
