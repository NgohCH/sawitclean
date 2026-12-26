-- Project documents and the PM guide (guided mode, docs/superpowers/specs/2026-12-25-guided-mode-design.md).
-- A project's Project Manager and Deputies write its documents (charter, scope statement and seven more) from starter
-- templates; a version is approved through the project's approval count. The guide is a checklist only they see: its
-- mode, phase, ticks and reasons are never audited, searched, exported or shown to anyone else.
-- Length limits let a cleaned value through (the form of 0061), so a quarantine sweep never fails on them.

ALTER TABLE projects
  ADD COLUMN guide_mode   text        CHECK (guide_mode IN ('simplified', 'complete')),
  ADD COLUMN guide_phase  text        CHECK (guide_phase IN ('initiating', 'planning', 'executing', 'closing')),
  ADD COLUMN guide_set_at timestamptz;

-- The charter or scope statement that was neither approved nor skipped when a guided project went Active.
ALTER TABLE project_transitions
  ADD COLUMN missing_documents text[] NOT NULL DEFAULT '{}' CHECK (missing_documents <@ ARRAY['charter', 'scope']);

CREATE TABLE project_documents (
  id           uuid        PRIMARY KEY,
  project_id   uuid        NOT NULL REFERENCES projects (id),
  key          text        NOT NULL CHECK (key IN ('charter', 'scope', 'closing_report', 'stakeholders', 'communications', 'quality', 'changes', 'procurement', 'acceptance')),
  -- The starter template as it was when the document was started; NULL while it is only skipped or restricted.
  sections     jsonb,
  restricted   boolean     NOT NULL DEFAULT false,
  created_by   uuid        NOT NULL REFERENCES users (id),
  created_at   timestamptz NOT NULL,
  skipped_at   timestamptz,
  skipped_by   uuid        REFERENCES users (id),
  skip_reason  text        CHECK (skip_reason IS NULL OR char_length(skip_reason) <= 1000 OR strpos(skip_reason, '[credential removed]') > 0),
  UNIQUE (project_id, key),
  CONSTRAINT project_documents_skipped_whole CHECK (
    (skipped_at IS NULL AND skipped_by IS NULL AND skip_reason IS NULL)
    OR (skipped_at IS NOT NULL AND skipped_by IS NOT NULL AND skip_reason IS NOT NULL)
  )
);

CREATE TABLE project_document_versions (
  id                   uuid        PRIMARY KEY,
  document_id          uuid        NOT NULL REFERENCES project_documents (id),
  version_no           integer     NOT NULL CHECK (version_no >= 1),
  body                 text        NOT NULL CHECK (char_length(body) <= 100000 OR strpos(body, '[credential removed]') > 0),
  status               text        NOT NULL CHECK (status IN ('draft', 'approved', 'superseded')),
  approval_request_id  uuid        REFERENCES change_requests (id),
  created_by           uuid        NOT NULL REFERENCES users (id),
  created_at           timestamptz NOT NULL,
  UNIQUE (document_id, version_no)
);
CREATE UNIQUE INDEX project_document_versions_one_approved ON project_document_versions (document_id) WHERE status = 'approved';

-- Immutable except status and approval_request_id; never deleted. Credential cleaning may rewrite the text (0027).
CREATE FUNCTION project_document_versions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'project_document_versions are never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF kainow_quarantine_writing() THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.document_id, NEW.version_no, NEW.body, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.document_id, OLD.version_no, OLD.body, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'only the status and approval request of a document version can change'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER project_document_versions_no_change BEFORE UPDATE OR DELETE ON project_document_versions
  FOR EACH ROW EXECUTE FUNCTION project_document_versions_guard();
CREATE TRIGGER project_document_versions_no_truncate BEFORE TRUNCATE ON project_document_versions
  FOR EACH STATEMENT EXECUTE FUNCTION project_document_versions_guard();

CREATE TABLE project_document_events (
  id           uuid        PRIMARY KEY,
  -- Insertion order: several lines may share one moment.
  seq          bigint      GENERATED ALWAYS AS IDENTITY,
  document_id  uuid        NOT NULL REFERENCES project_documents (id),
  version_id   uuid        REFERENCES project_document_versions (id),
  kind         text        NOT NULL CHECK (kind IN ('started', 'saved', 'approval_requested', 'approved', 'superseded', 'skipped', 'brought_back', 'restricted', 'unrestricted')),
  actor_id     uuid        NOT NULL REFERENCES users (id),
  at           timestamptz NOT NULL,
  reason       text        CHECK (reason IS NULL OR char_length(reason) <= 1000 OR strpos(reason, '[credential removed]') > 0),
  detail       jsonb       NOT NULL DEFAULT '{}'
);
CREATE INDEX project_document_events_document ON project_document_events (document_id, at, seq);
CREATE TRIGGER project_document_events_no_change BEFORE UPDATE OR DELETE ON project_document_events
  FOR EACH ROW EXECUTE FUNCTION kainow_append_only();
CREATE TRIGGER project_document_events_no_truncate BEFORE TRUNCATE ON project_document_events
  FOR EACH STATEMENT EXECUTE FUNCTION kainow_append_only();

-- What the Project Manager ticked or marked Not needed. An open item has no row.
CREATE TABLE guide_items (
  project_id  uuid        NOT NULL REFERENCES projects (id),
  key         text        NOT NULL,
  state       text        NOT NULL CHECK (state IN ('ticked', 'not_needed')),
  -- The month (UTC+8) a monthly item was ticked for.
  month       text        CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  reason      text        CHECK (reason IS NULL OR char_length(reason) <= 1000 OR strpos(reason, '[credential removed]') > 0),
  by_id       uuid        NOT NULL REFERENCES users (id),
  at          timestamptz NOT NULL,
  PRIMARY KEY (project_id, key)
);

-- The organisation's own starter templates. A row exists only where the Administrator changed Kainow's version.
CREATE TABLE document_templates (
  key         text        PRIMARY KEY CHECK (key IN ('charter', 'scope', 'closing_report', 'stakeholders', 'communications', 'quality', 'changes', 'procurement', 'acceptance')),
  sections    jsonb       NOT NULL,
  updated_by  uuid        NOT NULL REFERENCES users (id),
  updated_at  timestamptz NOT NULL
);

-- change_requests: kind approve_document and target document_version. Rebuilt as the union of the values the database
-- holds now and the new ones (as 0059 did).
DO $$
DECLARE
  col    text;
  extra  text[];
  con    record;
  vals   text[];
BEGIN
  FOREACH col IN ARRAY ARRAY['kind', 'target_kind'] LOOP
    extra := CASE col WHEN 'kind' THEN ARRAY['approve_document'] ELSE ARRAY['document_version'] END;
    vals := ARRAY[]::text[];
    FOR con IN
      SELECT c.conname, pg_get_constraintdef(c.oid) AS def
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
       WHERE c.conrelid = 'change_requests'::regclass AND c.contype = 'c' AND cardinality(c.conkey) = 1 AND a.attname = col
    LOOP
      vals := vals || ARRAY(SELECT m[1] FROM regexp_matches(con.def, '''([^'']+)''', 'g') AS m);
      EXECUTE format('ALTER TABLE change_requests DROP CONSTRAINT %I', con.conname);
    END LOOP;
    IF cardinality(vals) = 0 THEN
      RAISE EXCEPTION 'change_requests has no CHECK on %', col;
    END IF;
    vals := ARRAY(SELECT DISTINCT v FROM unnest(vals || extra) AS v ORDER BY v);
    EXECUTE format('ALTER TABLE change_requests ADD CONSTRAINT %I CHECK (%I IN (%s))',
                   'change_requests_' || col || '_check', col,
                   (SELECT string_agg(quote_literal(v), ', ') FROM unnest(vals) AS v));
  END LOOP;
END;
$$;
