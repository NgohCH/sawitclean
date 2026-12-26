-- The Project Manager may accept and reject AI proposals. The Owner or a Sponsor can turn that off for a project.
ALTER TABLE projects ADD COLUMN pm_reviews_ai boolean NOT NULL DEFAULT true;

-- The role a person acted in, kept after they leave it. Older rows have none.
ALTER TABLE approvals ADD COLUMN approver_role text CHECK (approver_role IN ('pm', 'owner', 'sponsor'));
-- Part of the review decision, so extraction_items_guard (which freezes the model's fields only) lets it be set. Null
-- unless the Project Manager decided.
ALTER TABLE extraction_items ADD COLUMN reviewed_as text CHECK (reviewed_as IN ('pm'));

-- The switch's changes are kept with the approval policy's history (0017).
ALTER TABLE approval_policy_changes DROP CONSTRAINT approval_policy_changes_field_check;
ALTER TABLE approval_policy_changes ADD CONSTRAINT approval_policy_changes_field_check
  CHECK (field IN ('required', 'projects_may_override', 'pm_reviews_ai'));
