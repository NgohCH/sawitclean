-- Long notes are read in parts (docs/superpowers/specs/2026-12-24-long-notes-in-parts-design.md). One row for each part
-- of a run that is not read whole; a run without rows is read in one request, whose request id is the run's own id.
CREATE TABLE extraction_parts (
  -- Also the request_id of this part's AI spending entries. extraction_runs.attempts counts the tries of the part being read.
  id            uuid PRIMARY KEY,
  run_id        uuid        NOT NULL REFERENCES extraction_runs (id),
  -- Places in the version's text (UTF-16 code units, end exclusive). The text from overlap_start is sent; what is from
  -- text_start on is this part's own.
  overlap_start integer     NOT NULL CHECK (overlap_start >= 0),
  text_start    integer     NOT NULL,
  text_end      integer     NOT NULL,
  -- The version's text_sha256 when it was cut: when the text is cleaned of a secret the places no longer fit, and reading starts again.
  text_sha256   text        NOT NULL,
  -- waiting: to be read. done: read. split: its answer was too long, two halves took its place.
  -- replaced: given a new row (new tries after Continue, or the text changed).
  status        text        NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'done', 'split', 'replaced')),
  -- The answer of a finished part, kept until the run's proposals are saved, so it is never paid for twice.
  answer        jsonb,
  model_id      text,
  created_at    timestamptz NOT NULL,
  finished_at   timestamptz,
  CONSTRAINT extraction_parts_range CHECK (overlap_start <= text_start AND text_start < text_end),
  CONSTRAINT extraction_parts_answer_when_done CHECK (answer IS NULL OR status = 'done')
);
CREATE INDEX extraction_parts_run_idx ON extraction_parts (run_id);
CREATE UNIQUE INDEX extraction_parts_place_idx ON extraction_parts (run_id, text_start) WHERE status IN ('waiting', 'done');
