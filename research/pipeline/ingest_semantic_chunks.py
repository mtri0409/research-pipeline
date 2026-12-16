"""Embed Docling semantic chunks with Ollama and ingest them into PostgreSQL."""

import argparse
import json
import logging
import math
import os
import re
import struct
from dataclasses import dataclass
from http.client import HTTPException
from pathlib import Path
from time import monotonic, sleep
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import psycopg
from dotenv import load_dotenv
from psycopg.types.json import Jsonb

ROOT = Path(__file__).resolve().parents[2]
QWEN = "qwen3-embedding:0.6b"
DIMENSIONS = 1024
ATTEMPTS = 3
LOG = logging.getLogger(__name__)
REFERENCE_SECTION = re.compile(
    r"^(?:\W*\d+(?:\.\d+)*[.)]?\s+|\W*)"
    r"(?:references?|bibliography|literature cited|works cited|reference list|tài liệu tham khảo)\s*[:.]?$",
    re.IGNORECASE,
)
BACK_MATTER = re.compile(
    r"^(?:((?:Disclaimer/)?Publisher['’]s Note)\b|"
    r"(Acknowledg(?:e)?ments|Author Contributions|Supplementary Materials?|Supplementary Information|"
    r"Funding|Data Availability Statement|Conflicts? of Interest|Ethics Statement|"
    r"Institutional Review Board Statement|Informed Consent Statement)\s*:)",
    re.IGNORECASE,
)
# This Docling export interleaves a discussion paragraph and the bibliography across pages 12–14.
CATFISH_SOURCE = "00f7c0975f2fcb1c1aea0cbc968f7a7bdd81d505957611900dd69297efa4daee"


class IngestionError(Exception):
    pass


@dataclass
class Stats:
    chunks: int = 0
    references_removed: int = 0
    chunks_trimmed: int = 0
    embedded: int = 0
    skipped: int = 0
    failed: int = 0
    batches: int = 0
    embedding_seconds: float = 0
    write_seconds: float = 0


class Ollama:
    def __init__(self, host):
        self.host = (host if "://" in host else f"http://{host}").rstrip("/")
        self.version = self.digest()

    def request(self, path, payload=None):
        request = Request(f"{self.host}{path}")
        if payload is not None:
            request.data = json.dumps(payload).encode("utf-8")
            request.add_header("Content-Type", "application/json")
        for attempt in range(ATTEMPTS):
            try:
                with urlopen(request, timeout=120) as response:
                    return json.load(response)
            except HTTPError as exc:
                exc.close()
                if exc.code not in {408, 429, 500, 502, 503, 504} or attempt == ATTEMPTS - 1:
                    hint = " (check model context length and input)" if exc.code == 400 else ""
                    raise IngestionError(f"Ollama {path}: HTTP {exc.code}{hint}") from None
            except (OSError, HTTPException):
                if attempt == ATTEMPTS - 1:
                    raise IngestionError(f"Ollama {path}: connection failed after {ATTEMPTS} attempts") from None
            sleep(2 ** attempt)

    def digest(self):
        for tag in self.request("/api/tags")["models"]:
            if tag["name"] == QWEN:
                digest = tag["digest"].removeprefix("sha256:")
                if re.fullmatch(r"[0-9a-f]{64}", digest):
                    return digest
                raise IngestionError(f"Ollama returned an invalid digest for {QWEN}")
        raise IngestionError(f"Ollama model is missing: {QWEN}")

    def embed(self, texts):
        vectors = self.request("/api/embed", {
            "model": QWEN,
            "input": texts,
            "truncate": False,
        })["embeddings"]
        if not isinstance(vectors, list) or len(vectors) != len(texts):
            raise IngestionError("Ollama returned the wrong number of embeddings")
        return [vector_literal(vector, DIMENSIONS) for vector in vectors]


def vector_literal(vector, dimensions):
    if not isinstance(vector, list) or len(vector) != dimensions:
        raise IngestionError(f"Expected an embedding with {dimensions} dimensions")
    if any(type(value) not in (int, float) for value in vector):
        raise IngestionError("Embedding contains a non-numeric component")
    if any(type(value) is float and not math.isfinite(value) for value in vector):
        raise IngestionError("Embedding contains a non-finite component")
    try:
        packed = struct.pack(f"{dimensions}f", *vector)
    except (OverflowError, struct.error):
        raise IngestionError("Embedding exceeds the pgvector float32 range") from None
    stored = struct.unpack(f"{dimensions}f", packed)
    if not all(math.isfinite(value) for value in stored):
        raise IngestionError("Embedding exceeds the pgvector float32 range")
    if not any(stored):
        raise IngestionError("Embedding is a zero vector in pgvector precision")
    return json.dumps(vector, separators=(",", ":"))


def read_metadata(path, semantic):
    if semantic["semantic_schema"] != 1 or semantic["metadata_ref"] != "metadata.json":
        raise IngestionError("Unsupported semantic schema or metadata reference")
    metadata = json.loads(path.with_name(semantic["metadata_ref"]).read_text(encoding="utf-8"))
    if semantic["document_id"] != metadata["document_id"]:
        raise IngestionError("Semantic and metadata document IDs differ")
    for field in ("title", "source_pdf", "pdf_sha256"):
        if not isinstance(metadata.get(field), str) or not metadata[field].strip():
            raise IngestionError(f"Missing document field required by PostgreSQL: {field}")
    if not re.fullmatch(r"[0-9a-f]{64}", metadata["pdf_sha256"]):
        raise IngestionError("Invalid pdf_sha256")
    if metadata.get("doi") is not None and (
        not isinstance(metadata["doi"], str) or not metadata["doi"].strip()
    ):
        raise IngestionError("Invalid DOI")
    return metadata


def reference_section(sections):
    return any(REFERENCE_SECTION.fullmatch(heading.strip()) for heading in sections)


def filter_references(path, semantic, chunks, stats):
    reviewed_layout = semantic.get("structural_chunks_sha256") == CATFISH_SOURCE
    candidates = [index for index, chunk in enumerate(chunks)
                  if reference_section(chunk["section_path"]) or reviewed_layout]
    remaining = dict(enumerate(chunks))
    if not candidates:
        return remaining
    if semantic.get("structural_chunks_ref") != "structural_chunks.json":
        raise IngestionError("Expected structural_chunks.json to filter reference sections")
    structural = json.loads(path.with_name("structural_chunks.json").read_text(encoding="utf-8"))
    sources = {source["chunk_id"]: source for source in structural}

    for index in candidates:
        chunk = chunks[index]
        original, kept, spans, pages = [], [], [], set()
        original_id = kept_id = None
        section = None
        for span in chunk["source_spans"]:
            source_id = span["source_chunk_id"]
            source = sources[source_id]
            start, end = span["start"], span["end"]
            raw = source["text"]
            if not 0 <= start <= end <= len(raw):
                raise IngestionError(f"Chunk {index} has an invalid structural span")
            if original and source_id != original_id:
                original.append("\n\n")
            original.append(raw[start:end])
            original_id = source_id

            headings = source["section_path"]
            heading, separator, body = raw.partition("\n\n")
            is_reference = reference_section(headings)
            sequence = int(source_id.rsplit(":", 1)[-1]) if reviewed_layout else None
            if reviewed_layout and 90 <= sequence <= 138:
                continue
            ancillary = BACK_MATTER.match(body) if separator and (is_reference or sequence == 139) else None
            if sequence == 81:
                headings = ["4. Discussion"]
                start = max(start, len(heading) + len(separator))
            elif ancillary:
                headings = [ancillary.group(1) or ancillary.group(2)]
                start = max(start, len(heading) + len(separator))
            elif is_reference:
                continue

            if start >= end:
                continue
            if kept and kept_id != source_id:
                kept.append("\n\n")
            kept.append(raw[start:end])
            kept_id = source_id
            spans.append({**span, "start": start})
            pages.update(source["source_pages"])
            if section is None:
                section = headings

        if "".join(original) != chunk["text"]:
            raise IngestionError(f"Chunk {index} does not match its structural spans")
        if not spans:
            del remaining[index]
            stats.references_removed += 1
        elif spans != chunk["source_spans"]:
            content = "".join(kept)
            remaining[index] = {
                **chunk, "text": content, "section_path": section, "page_numbers": sorted(pages),
                "token_count": None, "source_spans": spans,
                "source_chunk_ids": list(dict.fromkeys(span["source_chunk_id"] for span in spans)),
            }
            stats.chunks_trimmed += 1

    retained_ids = {chunk["chunk_id"] for chunk in remaining.values()}
    return {
        index: {**chunk, **{field: [ref for ref in chunk[field] if ref in retained_ids]
                           for field in ("related_chunk_ids", "table_refs", "figure_refs") if field in chunk}}
        for index, chunk in remaining.items()
    }


def chunk_values(semantic, chunks):
    provenance = {key: value for key, value in semantic.items() if key != "chunks"}
    rows = []
    for index, chunk in chunks.items():
        content, sections, pages = chunk["text"], chunk["section_path"], chunk["page_numbers"]
        tokens = chunk["token_count"]
        if not isinstance(content, str) or not content.strip():
            raise IngestionError(f"Chunk {index} has invalid text")
        if not isinstance(sections, list) or any(not isinstance(section, str) for section in sections):
            raise IngestionError(f"Chunk {index} has an invalid section path")
        if not isinstance(pages, list) or any(type(page) is not int or page < 1 for page in pages):
            raise IngestionError(f"Chunk {index} has invalid page numbers")
        if tokens is not None and (type(tokens) is not int or tokens < 0):
            raise IngestionError(f"Chunk {index} has an invalid token count")
        metadata = {key: value for key, value in chunk.items() if key != "text"}
        metadata["semantic_source"] = provenance
        rows.append((index, content, " > ".join(sections) or None,
                     min(pages, default=None), max(pages, default=None), tokens, Jsonb(metadata)))
    return rows


def db_transaction(dsn, action):
    for attempt in range(ATTEMPTS):
        try:
            with psycopg.connect(dsn, connect_timeout=5, options="-c lock_timeout=5000") as conn:
                return action(conn)
        except psycopg.Error as exc:
            transient = exc.sqlstate in {"40001", "40P01", "55P03", "57P01", "57P03"} or (
                isinstance(exc, psycopg.OperationalError)
                and (exc.sqlstate is None or exc.sqlstate.startswith("08"))
            )
            if not transient or attempt == ATTEMPTS - 1:
                raise
        sleep(2 ** attempt)


def verify_schema(conn, ollama):
    constraint = conn.execute("""
        SELECT pg_get_expr(conbin, conrelid) FROM pg_constraint
        WHERE conrelid = 'public.embeddings'::regclass
          AND conname = 'embeddings_model_dimensions' AND convalidated
    """).fetchone()
    def compact(sql):
        return re.sub(r'[\s()"]|::text', "", sql)

    expected = f"vector_dimsembedding=CASEWHENmodel='{QWEN}'THEN{DIMENSIONS}ELSE768END"
    if not constraint or compact(constraint[0]) != expected:
        raise IngestionError("Live embeddings dimension constraint differs from the Drizzle schema")
    index = conn.execute("""
        SELECT am.amname, pg_get_indexdef(i.indexrelid, 1, false),
               pg_get_expr(i.indpred, i.indrelid), op.opcname
        FROM pg_index i
        JOIN pg_class c ON c.oid = i.indexrelid
        JOIN pg_am am ON am.oid = c.relam
        JOIN pg_opclass op ON op.oid = i.indclass[0]
        WHERE i.indrelid = 'public.embeddings'::regclass
          AND c.relname = 'embeddings_qwen_cosine_idx' AND i.indisvalid AND i.indisready
          AND i.indnkeyatts = 1
    """).fetchone()
    expected_predicate = f"model='{QWEN}'ANDmodel_version='{ollama.version}'"
    if (not index or index[0] != "hnsw" or compact(index[1]) != f"embedding::vector{DIMENSIONS}"
            or not index[2] or compact(index[2]) != expected_predicate or index[3] != "vector_cosine_ops"):
        raise IngestionError("Installed Qwen digest/dimensions are incompatible with the live Qwen cosine HNSW index")


def find_document(conn, metadata, lock=False):
    doi, file_hash = metadata.get("doi"), metadata["pdf_sha256"]
    if lock:
        # Serialize competing inserts even when the document row does not exist yet.
        keys = [f"semantic-ingest:hash:{file_hash}"]
        if doi:
            keys.append(f"semantic-ingest:doi:{doi}")
        for key in sorted(keys):
            conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (key,))
    query = "SELECT id, doi FROM public.documents WHERE doi = %s OR file_hash = %s"
    matches = conn.execute(query + (" FOR UPDATE" if lock else ""), (doi, file_hash)).fetchall()
    if len(matches) > 1 or (matches and doi and matches[0][1] not in (None, doi)):
        raise IngestionError("DOI and PDF hash identify conflicting documents")
    return matches[0] if matches else (None, None)


def existing_chunks(conn, document_id, ollama, lock=False):
    query = """
        SELECT c.chunk_index, c.content, EXISTS (
            SELECT 1 FROM public.embeddings e
            WHERE e.chunk_id = c.id AND e.model = %s AND e.model_version = %s
              AND vector_dims(e.embedding) = %s AND vector_norm(e.embedding) > 0
        )
        FROM public.chunks c WHERE c.document_id = %s ORDER BY c.chunk_index
    """
    return {index: (content, valid) for index, content, valid in conn.execute(
        query + (" FOR UPDATE OF c" if lock else ""),
        (QWEN, ollama.version, DIMENSIONS, document_id),
    )}


def write_document(conn, metadata, rows, ollama, vectors):
    document_id, previous_doi = find_document(conn, metadata, lock=True)
    current = existing_chunks(conn, document_id, ollama, lock=True)
    missing = [index for index, content, *_ in rows if current.get(index) != (content, True)]
    uncomputed = [index for index in missing if index not in vectors]
    if uncomputed:
        return uncomputed

    values = (metadata.get("doi") or previous_doi, metadata["title"], metadata["source_pdf"],
              metadata["pdf_sha256"], Jsonb(metadata))
    if document_id is None:
        document_id = conn.execute("""
            INSERT INTO public.documents (doi, title, source_path, file_hash, metadata)
            VALUES (%s, %s, %s, %s, %s) RETURNING id
        """, values).fetchone()[0]
    else:
        conn.execute("""
            UPDATE public.documents SET (doi, title, source_path, file_hash, metadata, updated_at)
                = (%s, %s, %s, %s, %s, now())
            WHERE id = %s AND (doi, title, source_path, file_hash, metadata)
                IS DISTINCT FROM (%s, %s, %s, %s, %s)
        """, (*values, document_id, *values))

    changed = [index for index, content, *_ in rows if index in current and current[index][0] != content]
    with conn.cursor() as cursor:
        if changed:
            cursor.execute("""
                DELETE FROM public.embeddings e USING public.chunks c
                WHERE e.chunk_id = c.id AND c.document_id = %s AND c.chunk_index = ANY(%s)
            """, (document_id, changed))
        obsolete = sorted(current.keys() - {row[0] for row in rows})
        if obsolete:
            cursor.execute("DELETE FROM public.chunks WHERE document_id = %s AND chunk_index = ANY(%s)",
                           (document_id, obsolete))
        cursor.executemany("""
            INSERT INTO public.chunks AS c
                (document_id, chunk_index, content, section, page_start, page_end, token_count, metadata)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (document_id, chunk_index) DO UPDATE SET
                (content, section, page_start, page_end, token_count, metadata, updated_at) =
                (excluded.content, excluded.section, excluded.page_start, excluded.page_end,
                 excluded.token_count, excluded.metadata, now())
            WHERE (c.content, c.section, c.page_start, c.page_end, c.token_count, c.metadata)
                IS DISTINCT FROM (excluded.content, excluded.section, excluded.page_start,
                                  excluded.page_end, excluded.token_count, excluded.metadata)
        """, [(document_id, *row) for row in rows])
        if missing:
            cursor.executemany("""
                INSERT INTO public.embeddings (chunk_id, embedding, model, model_version)
                SELECT id, %s::vector, %s, %s FROM public.chunks
                WHERE document_id = %s AND chunk_index = %s
                ON CONFLICT (chunk_id, model, model_version) DO UPDATE
                    SET embedding = excluded.embedding, created_at = now()
            """, [(vectors[index], QWEN, ollama.version, document_id, index)
                  for index in missing])
    return None


def ingest(path, dsn, ollama, batch_size, stats):
    semantic = json.loads(path.read_text(encoding="utf-8"))
    chunks = semantic["chunks"]
    if not isinstance(chunks, list) or not chunks:
        raise IngestionError("Document has no semantic chunks")
    stats.chunks = len(chunks)
    metadata = read_metadata(path, semantic)
    rows = chunk_values(semantic, filter_references(path, semantic, chunks, stats))
    content_by_index = {index: content for index, content, *_ in rows}

    def snapshot(conn):
        document_id, _ = find_document(conn, metadata)
        return existing_chunks(conn, document_id, ollama)

    existing = db_transaction(dsn, snapshot)
    pending = [index for index, content, *_ in rows if existing.get(index) != (content, True)]
    vectors = {}
    for _ in range(ATTEMPTS):
        if pending:
            started = monotonic()
            try:
                if ollama.digest() != ollama.version:
                    raise IngestionError("Ollama model digest changed; restart ingestion")
                for start in range(0, len(pending), batch_size):
                    indexes = pending[start:start + batch_size]
                    stats.batches += 1
                    try:
                        batch = ollama.embed([content_by_index[index] for index in indexes])
                    except IngestionError as exc:
                        raise IngestionError(f"Chunks {indexes[0]}–{indexes[-1]}: {exc}") from None
                    vectors.update(zip(indexes, batch))
                if ollama.digest() != ollama.version:
                    raise IngestionError("Ollama model digest changed; restart ingestion")
            finally:
                stats.embedding_seconds += monotonic() - started

        started = monotonic()
        try:
            pending = db_transaction(dsn, lambda conn: write_document(conn, metadata, rows, ollama, vectors))
        finally:
            stats.write_seconds += monotonic() - started
        if pending is None:
            stats.embedded = len(vectors)
            stats.skipped = len(rows) - stats.embedded
            return
        LOG.info("Concurrent changes detected; refreshing missing embeddings")
    raise IngestionError("Document kept changing during ingestion; retry this document")


def report(label, stats):
    LOG.info("%s chunks=%d references_removed=%d chunks_trimmed=%d embedded=%d skipped=%d "
             "failed=%d embed_batches=%d embed=%.2fs db_write=%.2fs",
             label, stats.chunks, stats.references_removed, stats.chunks_trimmed, stats.embedded, stats.skipped,
             stats.failed, stats.batches,
             stats.embedding_seconds, stats.write_seconds)


def main():
    load_dotenv(ROOT / ".env")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=ROOT / "outputs/docling",
                        help="Corpus directory, document directory, or semantic_chunks.json")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    started = monotonic()
    dsn = os.getenv("DATABASE_URL")
    try:
        batch_size = int(os.getenv("OLLAMA_EMBED_BATCH_SIZE", "8"))
        if batch_size < 1 or not dsn:
            raise IngestionError("Set DATABASE_URL and a positive OLLAMA_EMBED_BATCH_SIZE")
        path = args.input
        if path.is_file() and path.name == "semantic_chunks.json":
            paths = [path]
        elif (path / "semantic_chunks.json").is_file():
            paths = [path / "semantic_chunks.json"]
        else:
            paths = sorted(path.glob("*/semantic_chunks.json"))
        if not paths:
            raise IngestionError(f"No semantic_chunks.json found at {path}")
        ollama = Ollama(os.getenv("OLLAMA_HOST", "http://127.0.0.1:11434"))
        db_transaction(dsn, lambda conn: verify_schema(conn, ollama))
    except psycopg.Error as exc:
        LOG.error("Database preflight failed: %s (%s)", type(exc).__name__, exc.sqlstate or "connection error")
        return 1
    except (IngestionError, KeyError, TypeError, ValueError) as exc:
        LOG.error("Preflight failed: %s", exc)
        return 1

    LOG.info("Documents=%d model=%s digest=%s dimensions=%d batch_size=%d",
             len(paths), QWEN, ollama.version, DIMENSIONS, batch_size)
    totals = Stats()
    failures = 0
    for number, path in enumerate(paths, 1):
        label = f"[{number}/{len(paths)}] {path.parent.name}"
        LOG.info("%s processing", label)
        stats = Stats()
        try:
            ingest(path, dsn, ollama, batch_size, stats)
        except (IngestionError, OSError, ValueError, KeyError, TypeError, psycopg.Error) as exc:
            failures += 1
            stats.failed = stats.chunks
            if isinstance(exc, IngestionError):
                reason = str(exc)
            elif isinstance(exc, psycopg.Error):
                reason = f"{type(exc).__name__} ({exc.sqlstate or 'connection error'})"
            else:
                reason = f"invalid or unreadable artifact/API response ({type(exc).__name__})"
            LOG.error("%s failed: %s", label, reason)
        report(label, stats)
        for field in vars(totals):
            setattr(totals, field, getattr(totals, field) + getattr(stats, field))
    report("Total", totals)
    LOG.info("Documents ok=%d failed=%d elapsed=%.2fs", len(paths) - failures, failures, monotonic() - started)
    return int(bool(failures))


if __name__ == "__main__":
    raise SystemExit(main())
