-- Prose-only underline needle for Ask-AI selections (kept separate from AI payload).
ALTER TABLE content_text_selections
  ADD COLUMN IF NOT EXISTS mark_text text;
