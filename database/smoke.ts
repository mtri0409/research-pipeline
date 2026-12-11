import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { config } from "dotenv";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { fileURLToPath } from "node:url";
import { embeddingDigest, embeddingDimensions, embeddingModel } from "./schema.js";

config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });
const url = process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL before running the smoke test");

const client = postgres(url);
const rollback = new Error("Roll back synthetic fixtures");

try {
  const db = drizzle(client);
  assert.equal((await db.execute(sql`SELECT 1 AS connected`))[0].connected, 1);
  await client.begin(async (tx) => {
    const [{ extversion }] = await tx`SELECT extversion FROM pg_extension WHERE extname = 'vector'`;
    const [{ type }] = await tx`
      SELECT format_type(atttypid, atttypmod) AS type FROM pg_attribute
      WHERE attrelid = 'embeddings'::regclass AND attname = 'embedding'
    `;
    assert.equal(type, "vector");

    const indexes = await tx`
      SELECT i.indexrelid::regclass::text AS name, am.amname AS method,
             i.indisvalid AND i.indisready AS ready, pg_get_indexdef(i.indexrelid) AS definition
      FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
      JOIN pg_am am ON am.oid = c.relam
      WHERE i.indrelid IN ('documents'::regclass, 'chunks'::regclass, 'embeddings'::regclass)
      ORDER BY name
    `;
    for (const [name, method] of Object.entries({
      documents_pkey: "btree",
      documents_doi_unique: "btree",
      documents_file_hash_unique: "btree",
      chunks_pkey: "btree",
      chunks_document_index_unique: "btree",
      chunks_section_idx: "btree",
      chunks_search_vector_idx: "gin",
      embeddings_pkey: "btree",
      embeddings_chunk_model_version_unique: "btree",
      embeddings_model_version_idx: "btree",
      embeddings_qwen_cosine_idx: "hnsw",
    })) {
      const index = indexes.find((row) => row.name === name);
      assert.equal(index?.method, method, name);
      assert.equal(index?.ready, true, name);
      if (method === "hnsw") {
        assert.match(index!.definition, /vector_cosine_ops/);
        assert.match(index!.definition, new RegExp(`vector\\(${embeddingDimensions}\\)`));
        assert.ok(index!.definition.includes(embeddingModel));
        assert.ok(index!.definition.includes(embeddingDigest));
      }
    }
    console.log(`pgvector ${extversion}: 11 expected indexes valid and ready`);

    const marker = `smoke${randomUUID().replaceAll("-", "")}`;
    const document = {
      title: "Synthetic smoke test",
      doi: `10.0000/${marker}`,
      fileHash: marker,
      sourcePath: "synthetic.pdf",
    };
    const [{ id: documentId }] = await tx`
      INSERT INTO documents (title, doi, file_hash, source_path, updated_at)
      VALUES (${document.title}, ${document.doi}, ${document.fileHash}, ${document.sourcePath}, 'epoch')
      RETURNING id
    `;
    const [{ id: chunkId }] = await tx`
      INSERT INTO chunks (document_id, chunk_index, content, section, page_start, page_end, token_count, updated_at)
      VALUES (${documentId}, 0, ${`Testing apples ${marker}`}, 'Results', 1, 2, 3, 'epoch')
      RETURNING id
    `;
    const vector = Array.from({ length: 768 }, (_, i) => Number(i === 0));
    const queryVector = JSON.stringify(vector);
    const otherVector = JSON.stringify(vector.map((value) => -value));
    await tx`
      INSERT INTO embeddings (chunk_id, embedding, model, model_version) VALUES
      (${chunkId}, ${queryVector}::vector, ${marker}, 'synthetic-1'),
      (${chunkId}, ${otherVector}::vector, ${marker}, 'synthetic-2')
    `;

    const qwenVector = Array.from({ length: embeddingDimensions }, (_, i) => Number(i === 0));
    const [{ dimension: qwenDimension }] = await tx`
      INSERT INTO embeddings (chunk_id, embedding, model, model_version)
      VALUES (${chunkId}, ${JSON.stringify(qwenVector)}::vector, ${embeddingModel}, ${marker})
      RETURNING vector_dims(embedding) AS dimension
    `;
    assert.equal(qwenDimension, embeddingDimensions);

    // Savepoints isolate rejected statements within the fixture transaction.
    await assert.rejects(tx.savepoint((sp) => sp`
      INSERT INTO embeddings (chunk_id, embedding, model, model_version)
      VALUES (${chunkId}, ${queryVector}::vector, ${embeddingModel}, 'wrong-dimension')
    `), { code: "23514", constraint_name: "embeddings_model_dimensions" });

    await assert.rejects(tx.savepoint((sp) => sp`INSERT INTO documents (doi, title, source_path, file_hash) VALUES (${document.doi}, 'Duplicate', 'test', ${marker + "2"})`), { code: "23505" });
    await assert.rejects(tx.savepoint((sp) => sp`INSERT INTO documents (title, source_path, file_hash) VALUES ('Duplicate', 'test', ${marker})`), { code: "23505" });
    await assert.rejects(tx.savepoint((sp) => sp`INSERT INTO chunks (document_id, chunk_index, content) VALUES (${documentId}, 0, 'duplicate')`), { code: "23505" });
    await assert.rejects(tx.savepoint((sp) => sp`INSERT INTO embeddings (chunk_id, embedding, model, model_version) SELECT chunk_id, embedding, model, model_version FROM embeddings WHERE chunk_id = ${chunkId} AND model_version = 'synthetic-1'`), { code: "23505" });
    await assert.rejects(tx.savepoint((sp) => sp`INSERT INTO chunks (document_id, chunk_index, content) VALUES (${randomUUID()}, 0, 'orphan')`), { code: "23503" });
    await assert.rejects(tx.savepoint((sp) => sp`UPDATE embeddings SET chunk_id = ${randomUUID()} WHERE chunk_id = ${chunkId}`), { code: "23503" });
    for (const values of [
      tx`-1, 0, NULL, NULL`,
      tx`1, -1, NULL, NULL`,
      tx`1, 0, 0, NULL`,
      tx`1, 0, NULL, 0`,
      tx`1, 0, 3, 2`,
    ]) {
      await assert.rejects(tx.savepoint((sp) => sp`
        INSERT INTO chunks (document_id, content, chunk_index, token_count, page_start, page_end)
        VALUES (${documentId}, 'invalid', ${values})
      `), { code: "23514" });
    }

    const fullText = tx`
      SELECT id FROM chunks
      WHERE search_vector @@ plainto_tsquery('english', ${`apple ${marker}`})
    `;
    assert.deepEqual(await tx`${fullText}`.then((rows) => rows.map((row) => row.id)), [chunkId]);
    const cosine = tx`
      SELECT chunk_id, embedding <=> ${queryVector}::vector AS distance
      FROM embeddings WHERE model = ${marker} AND model_version = 'synthetic-1'
      ORDER BY embedding <=> ${queryVector}::vector LIMIT 5
    `;
    const exact = await tx`
      WITH candidates AS MATERIALIZED (
        SELECT chunk_id, embedding FROM embeddings
        WHERE model = ${marker} AND model_version = 'synthetic-1'
      )
      SELECT chunk_id, embedding <=> ${queryVector}::vector AS distance
      FROM candidates ORDER BY distance LIMIT 5
    `;
    assert.deepEqual([...await tx`${cosine}`], [{ chunk_id: chunkId, distance: 0 }]);
    assert.deepEqual([...exact], [{ chunk_id: chunkId, distance: 0 }]);

    for (const [label, query] of [["Full-text", fullText], ["Cosine", cosine]] as const) {
      const plan = await tx`EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) ${query}`;
      console.log(`${label}\n${plan.map((row) => row["QUERY PLAN"]).join("\n")}`);
    }

    const [{ changed: changedDocument }] = await tx`
      UPDATE documents SET title = 'Updated smoke test' WHERE id = ${documentId} RETURNING updated_at > 'epoch' AS changed
    `;
    assert.equal(changedDocument, true);
    const [{ changed: changedChunk }] = await tx`
      UPDATE chunks SET content = 'Revised synthetic chunk' WHERE id = ${chunkId} RETURNING updated_at > 'epoch' AS changed
    `;
    assert.equal(changedChunk, true);
    assert.equal((await tx`${fullText}`).length, 0);
    assert.equal((await tx`SELECT id FROM embeddings WHERE chunk_id = ${chunkId}`).length, 0);
    await tx`
      INSERT INTO embeddings (chunk_id, embedding, model, model_version)
      VALUES (${chunkId}, ${queryVector}::vector, ${marker}, 'synthetic-1')
    `;
    await tx`DELETE FROM documents WHERE id = ${documentId}`;
    assert.equal((await tx`SELECT id FROM chunks WHERE id = ${chunkId}`).length, 0);
    assert.equal((await tx`SELECT id FROM embeddings WHERE chunk_id = ${chunkId}`).length, 0);
    throw rollback;
  });
} catch (error) {
  if (error !== rollback) throw error;
  console.log("Schema, constraints, timestamps, cascade, invalidation and search passed. Fixtures rolled back.");
} finally {
  await client.end();
}
