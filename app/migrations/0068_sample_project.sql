-- D193: the built-in sample project. Its content lives in the separate schema kainow_sample (app/src/sample/area.ts);
-- the real data only remembers when each person's 30 days began, whether they removed it, and the organisation's switch.
CREATE TABLE sample_project_views (
  user_id    uuid PRIMARY KEY REFERENCES users (id),
  first_day  date NOT NULL,
  removed_at timestamptz
);

-- C141: On by default; one row.
CREATE TABLE sample_project_settings (
  id         boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled    boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES users (id),
  updated_at timestamptz
);
INSERT INTO sample_project_settings DEFAULT VALUES;
