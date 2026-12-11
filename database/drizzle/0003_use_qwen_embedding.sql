DROP INDEX "embeddings_cosine_idx";--> statement-breakpoint
ALTER TABLE "embeddings" ALTER COLUMN "embedding" SET DATA TYPE vector;--> statement-breakpoint
CREATE INDEX "embeddings_qwen_cosine_idx" ON "embeddings" USING hnsw (("embedding"::vector(1024)) vector_cosine_ops) WHERE "model" = 'qwen3-embedding:0.6b' AND "model_version" = 'ac6da0dfba84a81fdbfbaf330198c33cd77c4cdfc53e8bc50eb581914a15621d';--> statement-breakpoint
ALTER TABLE "embeddings" ADD CONSTRAINT "embeddings_model_dimensions" CHECK (
    vector_dims("embeddings"."embedding") =
      CASE WHEN "embeddings"."model" = 'qwen3-embedding:0.6b' THEN 1024 ELSE 768 END
  );