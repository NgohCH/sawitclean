-- D199: a saved AI connection can be renamed. Its event keeps the label before and after, with the reason.
ALTER TABLE ai_connection_events DROP CONSTRAINT ai_connection_events_action_check;
ALTER TABLE ai_connection_events ADD CONSTRAINT ai_connection_events_action_check CHECK (
  action IN ('added', 'key_saved', 'key_replaced', 'checked', 'reordered', 'disabled', 'enabled', 'key_rejected', 'renamed')
);
