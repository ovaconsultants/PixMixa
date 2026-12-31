"""Verify or download all local model files using the existing pinned digests."""
import runpy


if __name__ == "__main__":
    for module in ("download_models", "download_assistant", "download_voice"):
        print("Checking", module, flush=True)
        runpy.run_module(module, run_name="__main__")
