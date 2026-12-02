-- "AI reads every chat": one row per batch sent to Claude. Holds no chat text,
-- only the batch id, its owner, counts and token use (for the founder's costs).
CREATE TABLE IF NOT EXISTS scans (
  batch_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  items INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress',
  done INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  -- 1 once the results were collected and the batch deleted at Anthropic.
  forgotten INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS scans_user ON scans (user_id, created_at);
