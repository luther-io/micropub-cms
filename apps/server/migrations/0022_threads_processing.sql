-- Existing container_id values may already have been submitted to threads_publish.
-- Keep never-submitted parents separate until the guarded publish attempt.
ALTER TABLE threads_writes ADD COLUMN processing_id TEXT;
