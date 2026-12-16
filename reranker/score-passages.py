import json
import sys
from numbers import Real
from time import perf_counter


def main():
    request = json.load(sys.stdin)
    pairs = [[request["question"], passage] for passage in request["passages"]]
    started = perf_counter()
    from FlagEmbedding import FlagReranker

    model = FlagReranker("BAAI/bge-reranker-v2-m3", devices="cpu", use_fp16=False)
    model_load_ms = (perf_counter() - started) * 1000
    started = perf_counter()
    scores = model.compute_score(pairs, normalize=True, batch_size=2)
    if isinstance(scores, Real):
        scores = [scores]
    json.dump({
        "scores": [float(score) for score in scores],
        "modelLoadMs": model_load_ms,
        "scoringMs": (perf_counter() - started) * 1000,
    }, sys.stdout, allow_nan=False)


if __name__ == "__main__":
    main()
