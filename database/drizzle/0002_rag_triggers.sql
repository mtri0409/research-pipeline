CREATE FUNCTION public.rag_touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at := clock_timestamp();
    RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER documents_touch_updated_at
BEFORE UPDATE ON public.documents
FOR EACH ROW EXECUTE FUNCTION public.rag_touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER chunks_touch_updated_at
BEFORE UPDATE ON public.chunks
FOR EACH ROW EXECUTE FUNCTION public.rag_touch_updated_at();
--> statement-breakpoint
CREATE FUNCTION public.rag_invalidate_chunk_embeddings() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM public.embeddings WHERE chunk_id = NEW.id;
    RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER chunks_invalidate_embeddings
AFTER UPDATE ON public.chunks
FOR EACH ROW WHEN (OLD.content IS DISTINCT FROM NEW.content)
EXECUTE FUNCTION public.rag_invalidate_chunk_embeddings();
