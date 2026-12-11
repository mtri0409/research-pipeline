import argparse
import asyncio
import hashlib
import json
import os
import sys
from tempfile import gettempdir
from pathlib import Path

repo = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(repo / "AtlasKV" / name) for name in ("src", "dataset_generation")]
os.environ.setdefault("NUMBA_CACHE_DIR", str(Path(gettempdir()) / "atlaskv-docling-numba"))
for variable in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "NUMBA_NUM_THREADS"):
    os.environ.setdefault(variable, "4")

import generate_kb_embeddings_gmm as upstream
from sentence_transformers import SentenceTransformer

parser = argparse.ArgumentParser(description="Encode existing Docling QKV as AtlasKV memory.")
parser.add_argument("--input-dir", type=Path, default=repo / "research/output/docling")
parser.add_argument("--output-dir", type=Path, default=repo / "outputs/atlaskv-docling")
args = parser.parse_args()

out = args.output_dir.resolve()
sources = sorted(args.input_dir.glob("*/atlaskv_qkv.json"))
out.mkdir(parents=True, exist_ok=True)
assert sources, "No Docling QKV files found"
rows = []
provenance = []
hashes = {}
for source in sources:
    raw = source.read_bytes()
    hashes[str(source)] = hashlib.sha256(raw).hexdigest()
    for index, row in enumerate(json.loads(raw)):
        upstream.DataPoint(**row)
        assert all(isinstance(row[f], str) and row[f].strip()
                   for f in ("name", "description_type", "key_string", "description"))
        rows.append(row)
        provenance.append([source.parent.name, index])

data = out / "docling_qkv.json"
data.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
(out / "sources.json").write_text(json.dumps(provenance), encoding="utf-8")
(out / "input_sha256.json").write_text(json.dumps(hashes, indent=2), encoding="utf-8")


def cached_cpu_model(name, **_):
    return SentenceTransformer(f"sentence-transformers/{name}", device="cpu", local_files_only=True)


# Upstream currently hardcodes CUDA and its cache location.
upstream.SentenceTransformer = cached_cpu_model
config = upstream.EmbeddingConfig(
    model_name="all-MiniLM-L6-v2", dataset_name=data.stem,
    dataset_path=str(data), output_path=str(out), batch_size=128,
    generating_embeddings=True, cluster=True, umap_dim=16,
)
print(f"{len(rows)} rows from {len(sources)} input files", flush=True)
asyncio.run(upstream.EmbeddingGenerator(config).generate_embeddings())
