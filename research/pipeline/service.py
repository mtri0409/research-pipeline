"""FastAPI service that ingests PDFs through Docling, semantic chunking and PostgreSQL."""

import copy
import hashlib
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener

import psycopg
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

PIPELINE_DIR = Path(__file__).resolve().parent
WORKSPACE = PIPELINE_DIR.parent
REPO_ROOT = WORKSPACE.parent
load_dotenv(REPO_ROOT / ".env")

OUTPUT_DIR = Path(os.getenv("PIPELINE_OUTPUT_DIR", str(REPO_ROOT / "outputs" / "docling"))).resolve()
UPLOAD_ROOT = Path(os.getenv("PIPELINE_UPLOAD_DIR", str(WORKSPACE / "runtime" / "uploads"))).resolve()
PYTHON = os.getenv("PIPELINE_PYTHON") or sys.executable
OLLAMA_HOST = os.getenv("OLLAMA_HOST", "http://127.0.0.1:11434").rstrip("/")
DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
MAX_FILES = int(os.getenv("PIPELINE_MAX_FILES", "20"))
MAX_FILE_BYTES = int(os.getenv("PIPELINE_MAX_FILE_MB", "250")) * 1024 * 1024
MAX_WORKERS = int(os.getenv("PIPELINE_MAX_WORKERS", "8"))
DEFAULT_WORKERS = int(os.getenv("PIPELINE_DEFAULT_WORKERS", "2"))
STAGE_TIMEOUTS = {
    "docling": float(os.getenv("PIPELINE_DOCLING_TIMEOUT", "3600")),
    "semantic": float(os.getenv("PIPELINE_SEMANTIC_TIMEOUT", "3600")),
    "ingest": float(os.getenv("PIPELINE_INGEST_TIMEOUT", "3600")),
}

EMBED_MODEL = "qwen3-embedding:0.6b"
EMBED_DIMENSIONS = 1024
REQUIRED_MODELS = (EMBED_MODEL, "nomic-embed-text", "qwen3:4b")
REQUIRED_MODULES = ("docling", "pymupdf", "openpyxl", "torch", "tiktoken", "psycopg", "dotenv")
STAGE_NAMES = ("docling", "semantic", "ingest")
INGEST_REPORT = re.compile(
    r"chunks=(\d+)\s+references_removed=(\d+)\s+chunks_trimmed=(\d+)\s+"
    r"embedded=(\d+)\s+skipped=(\d+)\s+failed=(\d+)"
)
SAFE_NAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
HEX64 = re.compile(r"[0-9a-f]{64}")
MAX_JOBS = 50

LOG = logging.getLogger("knowledge-service")
STATE_LOCK = threading.RLock()
JOBS: dict[str, dict[str, Any]] = {}
JOB_ORDER: list[str] = []
PENDING_HASHES: set[str] = set()
JOB_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="knowledge-job")

app = FastAPI(title="Research Pipeline", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:3000", "http://localhost:3000"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


class PreflightError(Exception):
    pass


class StageError(Exception):
    pass


def _opener():
    return build_opener(ProxyHandler({}))


def _ollama_tags():
    request = Request(f"{OLLAMA_HOST}/api/tags")
    with _opener().open(request, timeout=8) as response:
        payload = json.load(response)
    models = payload.get("models")
    if not isinstance(models, list):
        raise ValueError("Ollama returned an invalid model list")
    return models


def _find_model(tags, required):
    for tag in tags:
        name = tag.get("name", "")
        if name == required or (":" not in required and name.split(":", 1)[0] == required):
            return tag
    return None


def _embedding_digest(tags):
    tag = _find_model(tags, EMBED_MODEL)
    if not tag:
        return None
    digest = str(tag.get("digest", "")).removeprefix("sha256:")
    return digest if HEX64.fullmatch(digest) else None


def _run_quick(command, timeout=15):
    return subprocess.run(
        command, cwd=REPO_ROOT, capture_output=True, text=True, encoding="utf-8",
        errors="replace", timeout=timeout,
    )


def _check_modules():
    code = (
        "import importlib.util as u, sys; "
        f"missing=[m for m in {list(REQUIRED_MODULES)!r} if not u.find_spec(m)]; "
        "print(','.join(missing)); sys.exit(1 if missing else 0)"
    )
    try:
        result = _run_quick([PYTHON, "-c", code])
    except (OSError, subprocess.TimeoutExpired) as error:
        return {"ok": False, "missing": [], "error": str(error)}
    missing = [name for name in result.stdout.strip().split(",") if name]
    return {"ok": result.returncode == 0 and not missing, "missing": missing}


def _check_database():
    if not DATABASE_URL:
        return {"ok": False, "error": "DATABASE_URL is not set"}
    try:
        with psycopg.connect(DATABASE_URL, connect_timeout=5) as conn:
            conn.execute("SELECT 1").fetchone()
    except psycopg.Error as error:
        return {"ok": False, "error": f"{type(error).__name__}: {error}"[:300]}
    return {"ok": True}


def _check_ollama():
    try:
        tags = _ollama_tags()
    except (OSError, ValueError, HTTPError, URLError) as error:
        return {"ok": False, "url": OLLAMA_HOST, "models": {}, "embeddingDigest": None,
                "error": str(error)[:300]}
    found = {name: bool(_find_model(tags, name)) for name in REQUIRED_MODELS}
    digest = _embedding_digest(tags)
    return {
        "ok": all(found.values()) and digest is not None,
        "url": OLLAMA_HOST,
        "models": found,
        "embeddingDigest": digest,
        "error": None if all(found.values()) and digest else "Required Ollama models or digest missing",
    }


def preflight():
    scripts = [PIPELINE_DIR / name for name in (
        "format-docling.py", "semantic_chunking.py", "ingest_semantic_chunks.py",
    )]
    missing_scripts = [path.name for path in scripts if not path.is_file()]
    checks = {
        "python": {"ok": Path(PYTHON).is_file(), "path": PYTHON},
        "modules": _check_modules(),
        "scripts": {"ok": not missing_scripts, "missing": missing_scripts},
        "database": _check_database(),
        "ollama": _check_ollama(),
    }
    ready = all(item["ok"] for item in checks.values())
    digest = checks["ollama"]["embeddingDigest"]
    return checks, digest if ready else None


def python_env():
    env = os.environ.copy()
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUNBUFFERED"] = "1"
    return env


def document_id_for(filename):
    stem = re.sub(r"[^a-z0-9]+", "_", Path(filename).stem.casefold()).strip("_")[:64]
    suffix = hashlib.sha256(Path(filename).name.encode()).hexdigest()[:12]
    return f"document_{stem}_{suffix}" if stem else f"document_{suffix}"


def output_hash(doc_id):
    path = OUTPUT_DIR / doc_id / "metadata.json"
    try:
        metadata = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    value = metadata.get("pdf_sha256")
    return value if isinstance(value, str) else None


def safe_upload_name(raw):
    name = re.split(r"[\\/]", raw or "")[-1].strip()
    name = SAFE_NAME.sub("_", name).strip(" .")
    if not name:
        name = "document.pdf"
    if not name.casefold().endswith(".pdf"):
        raise ValueError("Chỉ chấp nhận tệp PDF")
    return name


def reserve_staging_name(filename, sha256, reserved_ids):
    path = Path(filename)
    stem = path.stem
    candidates = [path.name, f"{stem}__{sha256[:10]}.pdf", f"{stem}__{sha256[:16]}.pdf"]
    for candidate in candidates:
        doc_id = document_id_for(candidate)
        if doc_id in reserved_ids:
            continue
        existing = output_hash(doc_id)
        if existing not in (None, sha256):
            continue
        reserved_ids.add(doc_id)
        return candidate, doc_id
    counter = 1
    while True:
        candidate = f"{stem}__{sha256[:10]}_{counter}.pdf"
        doc_id = document_id_for(candidate)
        if doc_id not in reserved_ids and output_hash(doc_id) in (None, sha256):
            reserved_ids.add(doc_id)
            return candidate, doc_id
        counter += 1


def existing_embeddings(file_hash, digest):
    query = """
        SELECT d.id::text, d.title, d.doi,
               (SELECT count(*) FROM public.chunks c WHERE c.document_id = d.id),
               (SELECT count(*) FROM public.chunks c WHERE c.document_id = d.id AND EXISTS (
                    SELECT 1 FROM public.embeddings e
                    WHERE e.chunk_id = c.id AND e.model = %s AND e.model_version = %s
                      AND vector_dims(e.embedding) = %s AND vector_norm(e.embedding) > 0))
        FROM public.documents d WHERE d.file_hash = %s
    """
    with psycopg.connect(DATABASE_URL, connect_timeout=5) as conn:
        row = conn.execute(query, (EMBED_MODEL, digest, EMBED_DIMENSIONS, file_hash)).fetchone()
    if not row:
        return None
    document_id, title, doi, chunks, embedded = row
    return {
        "document_id": document_id,
        "title": title,
        "doi": doi,
        "chunks": int(chunks),
        "embedded": int(embedded),
        "complete": int(chunks) > 0 and int(chunks) == int(embedded),
    }


def new_entry(filename, sha256, size, status, message=None):
    entry = {
        "filename": filename,
        "sha256": sha256,
        "size": size,
        "status": status,
        "stage": "dedup" if status == "duplicate" else "queued",
        "documentId": None,
        "chunks": None,
        "embedded": None,
        "skipped": None,
        "message": message,
        "error": None,
        "seconds": None,
        "startedAt": None,
        "finishedAt": None,
        "stages": [
            {"name": name, "status": "pending", "seconds": None} for name in STAGE_NAMES
        ],
    }
    if status == "duplicate":
        for stage in entry["stages"]:
            stage["status"] = "skipped"
    return entry


def update_entry(job_id, index, **fields):
    with STATE_LOCK:
        JOBS[job_id]["entries"][index].update(fields)


def set_stage(job_id, index, name, status, seconds=None):
    with STATE_LOCK:
        entry = JOBS[job_id]["entries"][index]
        entry["stage"] = name if status == "running" else entry["stage"]
        for stage in entry["stages"]:
            if stage["name"] == name:
                stage["status"] = status
                if seconds is not None:
                    stage["seconds"] = round(seconds, 2)
                break


def snapshot_job(job_id):
    with STATE_LOCK:
        job = JOBS.get(job_id)
        if not job:
            return None
        entries = [
            {key: copy.deepcopy(value) for key, value in entry.items() if not key.startswith("_")}
            for entry in job["entries"]
        ]
        counts = Counter(entry["status"] for entry in entries)
        return {
            "id": job["id"],
            "status": job["status"],
            "mode": job["mode"],
            "workers": job["workers"],
            "force": job["force"],
            "createdAt": job["created_at"],
            "startedAt": job["started_at"],
            "finishedAt": job["finished_at"],
            "total": len(entries),
            "completed": counts.get("completed", 0),
            "duplicates": counts.get("duplicate", 0),
            "failed": counts.get("failed", 0),
            "pending": counts.get("queued", 0) + counts.get("running", 0),
            "error": job["error"],
            "entries": entries,
        }


def recent_jobs():
    with STATE_LOCK:
        return [snapshot_job(job_id) for job_id in reversed(JOB_ORDER[-10:])]


def run_stage(name, command):
    timeout = STAGE_TIMEOUTS[name]
    started = time.monotonic()
    try:
        result = subprocess.run(
            command, cwd=REPO_ROOT, env=python_env(), capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=timeout,
        )
    except subprocess.TimeoutExpired:
        raise StageError(f"{name} quá thời gian chờ ({timeout:.0f}s)") from None
    except OSError as error:
        raise StageError(f"Không chạy được bước {name}: {error}") from None
    elapsed = time.monotonic() - started
    if result.returncode != 0:
        combined = "\n".join(part for part in (result.stdout, result.stderr) if part)
        tail = "\n".join(combined.strip().splitlines()[-20:])
        raise StageError(f"{name} thất bại (mã thoát {result.returncode}):\n{tail}"[-3000:])
    return result.stdout, result.stderr, elapsed


def parse_ingest_report(output):
    matches = INGEST_REPORT.findall(output)
    if not matches:
        return None
    chunks, removed, trimmed, embedded, skipped, failed = (int(value) for value in matches[-1])
    return {"chunks": chunks, "references_removed": removed, "chunks_trimmed": trimmed,
            "embedded": embedded, "skipped": skipped, "failed": failed}


def process_entry(job_id, index, digest, force):
    with STATE_LOCK:
        entry = JOBS[job_id]["entries"][index]
        staged_dir = Path(entry["_stagedDir"])
        doc_id = entry["documentId"]
        sha256 = entry["sha256"]
    started = time.monotonic()
    update_entry(job_id, index, status="running", stage="docling", startedAt=time.time())

    try:
        docling_command = [
            PYTHON, str(PIPELINE_DIR / "format-docling.py"),
            "--input", str(staged_dir), "--output", str(OUTPUT_DIR),
        ]
        if force:
            docling_command.append("--force")
        set_stage(job_id, index, "docling", "running")
        _, _, seconds = run_stage("docling", docling_command)
        set_stage(job_id, index, "docling", "done", seconds)

        doc_dir = OUTPUT_DIR / doc_id
        metadata_path = doc_dir / "metadata.json"
        if not metadata_path.is_file() or not (doc_dir / "structural_chunks.json").is_file():
            raise StageError(f"Docling không tạo đầu ra cho {doc_id}")
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
        if metadata.get("pdf_sha256") != sha256:
            raise StageError(f"metadata.pdf_sha256 không khớp tệp tải lên cho {doc_id}")

        update_entry(job_id, index, stage="semantic")
        set_stage(job_id, index, "semantic", "running")
        _, _, seconds = run_stage("semantic", [
            PYTHON, str(PIPELINE_DIR / "semantic_chunking.py"), "--input", str(doc_dir),
        ])
        set_stage(job_id, index, "semantic", "done", seconds)

        semantic_path = doc_dir / "semantic_chunks.json"
        semantic = json.loads(semantic_path.read_text(encoding="utf-8"))
        chunks = semantic.get("chunks")
        if not isinstance(chunks, list) or not chunks:
            raise StageError(f"Không tạo được semantic chunks cho {doc_id}")

        update_entry(job_id, index, stage="ingest", chunks=len(chunks))
        set_stage(job_id, index, "ingest", "running")
        stdout, stderr, seconds = run_stage("ingest", [
            PYTHON, str(PIPELINE_DIR / "ingest_semantic_chunks.py"), "--input", str(doc_dir),
        ])
        set_stage(job_id, index, "ingest", "done", seconds)
        report = parse_ingest_report("\n".join((stdout, stderr)))
        if not report:
            raise StageError(f"Không đọc được báo cáo nạp dữ liệu cho {doc_id}")
        if report["failed"]:
            raise StageError(f"Nạp dữ liệu thất bại cho {doc_id}: {report['failed']} chunk lỗi")

        update_entry(
            job_id, index, status="completed", stage="done", chunks=report["chunks"],
            embedded=report["embedded"], skipped=report["skipped"], seconds=round(time.monotonic() - started, 2),
            finishedAt=time.time(), message=(
                f"Đã nạp {report['chunks']} chunk, tạo {report['embedded']} embedding mới"
                + (f", dùng lại {report['skipped']}" if report["skipped"] else "")
            ),
        )
        LOG.info("%s: completed (%d chunks, %d embedded, %.1fs)",
                 entry["filename"], report["chunks"], report["embedded"], seconds)
    except (StageError, OSError, ValueError, KeyError, json.JSONDecodeError) as error:
        message = str(error)[-3000:]
        update_entry(
            job_id, index, status="failed", error=message,
            seconds=round(time.monotonic() - started, 2), finishedAt=time.time(),
        )
        LOG.error("%s: failed: %s", entry["filename"], message)


def finalize_job(job_id, hashes):
    with STATE_LOCK:
        job = JOBS.get(job_id)
        if job:
            counts = Counter(entry["status"] for entry in job["entries"])
            if counts.get("failed", 0) == 0:
                job["status"] = "completed"
            elif counts.get("completed", 0) or counts.get("duplicate", 0) or counts.get("running", 0):
                job["status"] = "partial"
            else:
                job["status"] = "failed"
            job["finished_at"] = time.time()
        PENDING_HASHES.difference_update(hashes)


def run_job(job_id, digest):
    try:
        with STATE_LOCK:
            job = JOBS[job_id]
            job["status"] = "running"
            job["started_at"] = time.time()
            indexes = [index for index, entry in enumerate(job["entries"]) if entry["status"] == "queued"]
            mode = job["mode"]
            workers = job["workers"]
            force = job["force"]
            hashes = [job["entries"][index]["sha256"] for index in indexes]
    except KeyError:
        return

    try:
        if mode == "parallel" and workers > 1 and len(indexes) > 1:
            LOG.info("Job %s: parallel with %d workers (%d files)", job_id, workers, len(indexes))
            with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="knowledge-file") as pool:
                futures = [pool.submit(process_entry, job_id, index, digest, force) for index in indexes]
                for future in futures:
                    future.result()
        else:
            LOG.info("Job %s: sequential (%d files)", job_id, len(indexes))
            for index in indexes:
                process_entry(job_id, index, digest, force)
    except Exception as error:
        LOG.exception("Job %s: unexpected failure", job_id)
        with STATE_LOCK:
            job = JOBS.get(job_id)
            if job:
                job["error"] = f"{type(error).__name__}: {error}"[:1000]
                for entry in job["entries"]:
                    if entry["status"] == "queued":
                        entry["status"] = "failed"
                        entry["error"] = "Job dừng trước khi xử lý tệp này"
    finally:
        finalize_job(job_id, hashes)


def record_job(job):
    with STATE_LOCK:
        JOBS[job["id"]] = job
        JOB_ORDER.append(job["id"])
        while len(JOB_ORDER) > MAX_JOBS:
            oldest = JOB_ORDER[0]
            candidate = JOBS.get(oldest)
            if candidate and candidate["status"] in {"queued", "running"}:
                break
            JOB_ORDER.pop(0)
            JOBS.pop(oldest, None)


def remove_file_quietly(path):
    try:
        path.unlink(missing_ok=True)
    except OSError:
        pass


def ingest_request(files, mode, workers, force):
    started = time.time()
    checks, digest = preflight()
    if not digest:
        raise HTTPException(status_code=503, detail={"error": "Pipeline chưa sẵn sàng", "checks": checks})

    if mode not in {"sequential", "parallel"}:
        raise HTTPException(status_code=422, detail="mode phải là sequential hoặc parallel")
    if mode == "sequential":
        resolved_workers = 1
    else:
        resolved_workers = DEFAULT_WORKERS if workers is None else int(workers)
        if not 2 <= resolved_workers <= MAX_WORKERS:
            raise HTTPException(
                status_code=422,
                detail=f"workers trong chế độ song song phải từ 2 đến {MAX_WORKERS}",
            )
    if not files:
        raise HTTPException(status_code=400, detail="Cần ít nhất một tệp PDF")
    if len(files) > MAX_FILES:
        raise HTTPException(status_code=400, detail=f"Tối đa {MAX_FILES} tệp mỗi yêu cầu")

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    incoming = UPLOAD_ROOT / ".incoming"
    incoming.mkdir(parents=True, exist_ok=True)

    uploads = []
    try:
        for upload in files:
            try:
                name = safe_upload_name(upload.filename or "")
            except ValueError:
                raise HTTPException(status_code=400, detail=f"{upload.filename or 'Tệp'}: chỉ chấp nhận PDF")
            temp = incoming / f"{uuid.uuid4().hex}.part"
            uploads.append({"name": name, "temp": temp})
            digest_hasher = hashlib.sha256()
            size = 0
            upload.file.seek(0)
            with temp.open("wb") as sink:
                first = True
                while True:
                    block = upload.file.read(1 << 20)
                    if not block:
                        break
                    if first:
                        first = False
                        if not block.startswith(b"%PDF"):
                            raise HTTPException(status_code=400, detail=f"{name}: tệp không phải PDF hợp lệ")
                    size += len(block)
                    if size > MAX_FILE_BYTES:
                        raise HTTPException(
                            status_code=413,
                            detail=f"{name}: vượt quá {MAX_FILE_BYTES // (1024 * 1024)} MB",
                        )
                    digest_hasher.update(block)
                    sink.write(block)
            if size == 0:
                raise HTTPException(status_code=400, detail=f"{name}: tệp rỗng")
            uploads[-1].update({"sha256": digest_hasher.hexdigest(), "size": size})

        job = {
            "id": uuid.uuid4().hex,
            "status": "queued",
            "mode": mode,
            "workers": resolved_workers,
            "force": bool(force),
            "created_at": started,
            "started_at": None,
            "finished_at": None,
            "error": None,
            "entries": [],
        }
        reserved_ids = set()
        seen_hashes = {}
        queued_hashes = []

        for item in uploads:
            name, temp, sha256, size = item["name"], item["temp"], item["sha256"], item["size"]
            if sha256 in seen_hashes:
                job["entries"].append(new_entry(
                    name, sha256, size, "duplicate",
                    f"Trùng nội dung với {seen_hashes[sha256]} trong cùng yêu cầu",
                ))
                remove_file_quietly(temp)
                continue

            if not force:
                try:
                    existing = existing_embeddings(sha256, digest)
                except psycopg.Error as error:
                    raise HTTPException(
                        status_code=503,
                        detail=f"Không kiểm tra được dữ liệu trùng: {type(error).__name__}",
                    ) from None
                with STATE_LOCK:
                    pending = sha256 in PENDING_HASHES
                if existing and existing["complete"]:
                    job["entries"].append(new_entry(
                        name, sha256, size, "duplicate",
                        f"Đã có trong kho: {existing['title']} ({existing['chunks']} chunk)",
                    ))
                    remove_file_quietly(temp)
                    seen_hashes[sha256] = name
                    continue
                if pending:
                    job["entries"].append(new_entry(
                        name, sha256, size, "duplicate",
                        "Tệp này đang được xử lý trong một yêu cầu khác",
                    ))
                    remove_file_quietly(temp)
                    seen_hashes[sha256] = name
                    continue

            staged_name, doc_id = reserve_staging_name(name, sha256, reserved_ids)
            stage_dir = UPLOAD_ROOT / sha256
            if stage_dir.exists():
                shutil.rmtree(stage_dir, ignore_errors=True)
            stage_dir.mkdir(parents=True, exist_ok=True)
            target = stage_dir / staged_name
            temp.replace(target)
            entry = new_entry(name, sha256, size, "queued", f"Lưu tại {staged_name}" if staged_name != name else None)
            entry.update({"_stagedDir": str(stage_dir), "_pdfPath": str(target), "documentId": doc_id})
            job["entries"].append(entry)
            seen_hashes[sha256] = name
            queued_hashes.append(sha256)
        if not job["entries"]:
            raise HTTPException(status_code=400, detail="Không có tệp nào để xử lý")

        with STATE_LOCK:
            PENDING_HASHES.update(queued_hashes)
        record_job(job)
        JOB_EXECUTOR.submit(run_job, job["id"], digest)
        return snapshot_job(job["id"])
    except HTTPException:
        for item in uploads:
            remove_file_quietly(item["temp"])
        raise
    except OSError as error:
        for item in uploads:
            remove_file_quietly(item["temp"])
        raise HTTPException(status_code=500, detail=f"Lỗi lưu tệp: {error}") from None


@app.get("/status")
def status():
    checks, digest = preflight()
    ready = bool(digest)
    return {
        "service": "ok" if ready else "degraded",
        "ready": ready,
        "checks": checks,
        "config": {
            "embeddingModel": EMBED_MODEL,
            "embeddingDigest": digest,
            "embeddingDimensions": EMBED_DIMENSIONS,
            "outputDir": str(OUTPUT_DIR),
            "uploadDir": str(UPLOAD_ROOT),
            "python": PYTHON,
            "maxFiles": MAX_FILES,
            "maxFileMb": MAX_FILE_BYTES // (1024 * 1024),
            "maxWorkers": MAX_WORKERS,
            "defaultWorkers": DEFAULT_WORKERS,
        },
        "jobs": recent_jobs(),
    }


@app.post("/ingest", status_code=202)
def ingest(
    files: list[UploadFile] = File(...),
    mode: str = Form("sequential"),
    workers: int | None = Form(None),
    force: bool = Form(False),
):
    return ingest_request(files, mode, workers, force)


@app.get("/jobs/{job_id}")
def job_status(job_id: str):
    job = snapshot_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Không tìm thấy job")
    return job


def main():
    import argparse

    import uvicorn

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default=os.getenv("PIPELINE_API_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.getenv("PIPELINE_API_PORT", "8000")))
    parser.add_argument("--reload", action="store_true")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s",
                        datefmt="%H:%M:%S")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    uvicorn.run(app, host=args.host, port=args.port, reload=args.reload, log_level="info")


if __name__ == "__main__":
    main()
