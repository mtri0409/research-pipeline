"""Measure the installed Ollama model's output and report its full digest."""

import argparse
import json
import os
import sys
from urllib.request import Request, urlopen

MODEL = "qwen3-embedding:0.6b"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--expect", type=int)
    args = parser.parse_args()
    host = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434").rstrip("/")
    if "://" not in host:
        host = f"http://{host}"

    def request(path: str, payload: dict | None = None) -> dict:
        if payload is None:
            req = Request(f"{host}{path}")
        else:
            req = Request(
                f"{host}{path}",
                data=json.dumps(payload).encode(),
                headers={"Content-Type": "application/json"},
            )
        with urlopen(req, timeout=60) as response:
            return json.load(response)

    def digest() -> str:
        for model in request("/api/tags")["models"]:
            if model["name"] == MODEL and model["digest"]:
                return model["digest"]
        raise ValueError(f"Model {MODEL} is missing from /api/tags")

    try:
        version = digest()
        result = request("/api/embed", {"model": MODEL, "input": "Synthetic embedding probe"})
        dimension = len(result["embeddings"][0])
        if digest() != version:
            raise ValueError("The model digest changed during measurement")
        print(json.dumps({"model": MODEL, "digest": version, "dimension": dimension}))
        if args.expect is not None and dimension != args.expect:
            raise ValueError(f"Expected dimension {args.expect}, got {dimension}")
    except (OSError, ValueError, KeyError, IndexError) as exc:
        sys.exit(f"Ollama model check failed: {exc}")


if __name__ == "__main__":
    main()
