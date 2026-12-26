-- Repeated AI proposals are grouped (docs/superpowers/specs/2026-12-25-group-repeated-proposals-design.md).
-- One row for each request that compares waiting proposals of a run.
CREATE TABLE proposal_comparisons (
  -- Also the request_id of this comparison's AI spending entries.
  id             uuid PRIMARY KEY,
  run_id         uuid        NOT NULL REFERENCES extraction_runs (id),
  requested_by   uuid        REFERENCES users (id),
  item_ids       uuid[]      NOT NULL CONSTRAINT proposal_comparisons_items CHECK (cardinality(item_ids) > 0),
  status         text        NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  -- How the proposals were compared: by the AI, or by their wording alone.
  method         text        CHECK (method IN ('ai', 'wording')),
  attempts       integer     NOT NULL DEFAULT 0,
  -- As on extraction_runs: a fixed vocabulary, and failure_detail never holds proposal text or secrets.
  failure_code   text,
  failure_detail text,
  model_id       text,
  created_at     timestamptz NOT NULL,
  finished_at    timestamptz,
  CONSTRAINT proposal_comparisons_failure_has_code CHECK (status <> 'failed' OR failure_code IS NOT NULL)
);
CREATE INDEX proposal_comparisons_run_idx ON proposal_comparisons (run_id);
-- A long list is compared in several requests, told apart by their first proposal: a double click cannot pay twice.
CREATE UNIQUE INDEX proposal_comparisons_one_active ON proposal_comparisons (run_id, (item_ids[1])) WHERE status IN ('queued', 'running');

CREATE TABLE proposal_groups (
  id             uuid PRIMARY KEY,
  run_id         uuid    NOT NULL REFERENCES extraction_runs (id),
  comparison_id  uuid    NOT NULL REFERENCES proposal_comparisons (id),
  kind           text    NOT NULL CHECK (kind IN ('decision', 'action', 'question', 'risk')),
  may_disagree   boolean NOT NULL DEFAULT false,
  -- The suggested wording made from the members; all NULL when there is none.
  combined_text  text,
  combined_owner text,
  combined_due   text,
  status         text    NOT NULL CHECK (status IN ('open', 'settled', 'ended', 'replaced')),
  kept_item_id   uuid    REFERENCES extraction_items (id),
  closed_by      uuid    REFERENCES users (id),
  closed_at      timestamptz,
  CONSTRAINT proposal_groups_combined CHECK (combined_text IS NOT NULL OR (combined_owner IS NULL AND combined_due IS NULL)),
  CONSTRAINT proposal_groups_closed_when_settled
    CHECK (num_nonnulls(kept_item_id, closed_by, closed_at) = CASE WHEN status = 'settled' THEN 3 ELSE 0 END)
);
CREATE INDEX proposal_groups_run_idx ON proposal_groups (run_id);

CREATE TABLE proposal_group_items (
  group_id     uuid    NOT NULL REFERENCES proposal_groups (id),
  item_id      uuid    NOT NULL REFERENCES extraction_items (id),
  position     integer NOT NULL CHECK (position >= 0),
  -- The correction in force when the proposal was compared; NULL when it had none.
  edit_id      uuid    REFERENCES extraction_item_edits (id),
  separated_by uuid    REFERENCES users (id),
  separated_at timestamptz,
  PRIMARY KEY (group_id, item_id),
  CONSTRAINT proposal_group_items_separated CHECK ((separated_by IS NULL) = (separated_at IS NULL))
);
CREATE INDEX proposal_group_items_item_idx ON proposal_group_items (item_id);

-- Set on the correction that saves a combined wording: from how many proposals it was made.
ALTER TABLE extraction_item_edits ADD COLUMN combined_from integer CHECK (combined_from >= 2);
