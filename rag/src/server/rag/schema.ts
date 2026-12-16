import { sql } from "drizzle-orm";
import {
  check, customType, index, integer, jsonb, pgTable, text, timestamp, unique, uuid,
} from "drizzle-orm/pg-core";

// The ANN index must contain vectors from one compatible embedding space.
export const embeddingModel = "qwen3-embedding:0.6b";
export const embeddingDimensions = 1024;
export const embeddingDigest = "ac6da0dfba84a81fdbfbaf330198c33cd77c4cdfc53e8bc50eb581914a15621d";

const modelLiteral = sql.raw(`'${embeddingModel}'`);
const digestLiteral = sql.raw(`'${embeddingDigest}'`);
const dimensionsLiteral = sql.raw(String(embeddingDimensions));

// Keep existing 768-dimensional vectors alongside the new Qwen vectors.
const vector = customType<{ data: number[]; driverData: string }>({
  dataType: () => "vector",
  toDriver: (value) => JSON.stringify(value),
  fromDriver: (value) => JSON.parse(value) as number[],
});

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

export const documents = pgTable("documents", {
  id: uuid("id").defaultRandom().primaryKey(),
  doi: text("doi").unique("documents_doi_unique"),
  title: text("title").notNull(),
  sourcePath: text("source_path").notNull(),
  fileHash: text("file_hash").notNull().unique("documents_file_hash_unique"),
  metadata: jsonb("metadata").default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
});

export const chunks = pgTable("chunks", {
  id: uuid("id").defaultRandom().primaryKey(),
  documentId: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
  chunkIndex: integer("chunk_index").notNull(),
  content: text("content").notNull(),
  section: text("section"),
  pageStart: integer("page_start"),
  pageEnd: integer("page_end"),
  tokenCount: integer("token_count"),
  metadata: jsonb("metadata").default({}),
  searchVector: tsvector("search_vector")
    .generatedAlwaysAs(() => sql`to_tsvector('english'::regconfig, "content")`),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (table) => [
  unique("chunks_document_index_unique").on(table.documentId, table.chunkIndex),
  check("chunks_index_nonnegative", sql`${table.chunkIndex} >= 0`),
  check("chunks_token_count_nonnegative", sql`${table.tokenCount} >= 0`),
  check("chunks_page_start_positive", sql`${table.pageStart} >= 1`),
  check("chunks_page_end_positive", sql`${table.pageEnd} >= 1`),
  check("chunks_page_range_ordered", sql`${table.pageStart} <= ${table.pageEnd}`),
  index("chunks_section_idx").on(table.section),
  index("chunks_search_vector_idx").using("gin", table.searchVector),
]);

export const embeddings = pgTable("embeddings", {
  id: uuid("id").defaultRandom().primaryKey(),
  chunkId: uuid("chunk_id").notNull().references(() => chunks.id, { onDelete: "cascade" }),
  embedding: vector("embedding").notNull(),
  model: text("model").notNull(),
  modelVersion: text("model_version").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => [
  unique("embeddings_chunk_model_version_unique").on(table.chunkId, table.model, table.modelVersion),
  check("embeddings_model_dimensions", sql`
    vector_dims(${table.embedding}) =
      CASE WHEN ${table.model} = ${modelLiteral} THEN ${dimensionsLiteral} ELSE 768 END
  `),
  index("embeddings_model_version_idx").on(table.model, table.modelVersion),
  index("embeddings_qwen_cosine_idx")
    .using("hnsw", sql`("embedding"::vector(${dimensionsLiteral})) vector_cosine_ops`)
    .where(sql`"model" = ${modelLiteral} AND "model_version" = ${digestLiteral}`),
]);
