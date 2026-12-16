CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE "chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"chunk_index" integer NOT NULL,
	"content" text NOT NULL,
	"section" text,
	"page_start" integer,
	"page_end" integer,
	"token_count" integer,
	"metadata" jsonb DEFAULT '{}'::jsonb,
	"search_vector" "tsvector" GENERATED ALWAYS AS (to_tsvector('english'::regconfig, "content")) STORED,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "chunks_document_index_unique" UNIQUE("document_id","chunk_index"),
	CONSTRAINT "chunks_index_nonnegative" CHECK ("chunks"."chunk_index" >= 0),
	CONSTRAINT "chunks_token_count_nonnegative" CHECK ("chunks"."token_count" >= 0),
	CONSTRAINT "chunks_page_start_positive" CHECK ("chunks"."page_start" >= 1),
	CONSTRAINT "chunks_page_end_positive" CHECK ("chunks"."page_end" >= 1),
	CONSTRAINT "chunks_page_range_ordered" CHECK ("chunks"."page_start" <= "chunks"."page_end")
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"doi" text,
	"title" text NOT NULL,
	"source_path" text NOT NULL,
	"file_hash" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "documents_doi_unique" UNIQUE("doi"),
	CONSTRAINT "documents_file_hash_unique" UNIQUE("file_hash")
);
--> statement-breakpoint
CREATE TABLE "embeddings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chunk_id" uuid NOT NULL,
	"embedding" vector NOT NULL,
	"model" text NOT NULL,
	"model_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "embeddings_chunk_model_version_unique" UNIQUE("chunk_id","model","model_version"),
	CONSTRAINT "embeddings_model_dimensions" CHECK (
    vector_dims("embeddings"."embedding") =
      CASE WHEN "embeddings"."model" = 'qwen3-embedding:0.6b' THEN 1024 ELSE 768 END
  )
);
--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "embeddings" ADD CONSTRAINT "embeddings_chunk_id_chunks_id_fk" FOREIGN KEY ("chunk_id") REFERENCES "public"."chunks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chunks_section_idx" ON "chunks" USING btree ("section");--> statement-breakpoint
CREATE INDEX "chunks_search_vector_idx" ON "chunks" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "embeddings_model_version_idx" ON "embeddings" USING btree ("model","model_version");--> statement-breakpoint
CREATE INDEX "embeddings_qwen_cosine_idx" ON "embeddings" USING hnsw (("embedding"::vector(1024)) vector_cosine_ops) WHERE "model" = 'qwen3-embedding:0.6b' AND "model_version" = 'ac6da0dfba84a81fdbfbaf330198c33cd77c4cdfc53e8bc50eb581914a15621d';