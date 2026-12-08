-- Run the shared semantic interpreter in shadow mode while deterministic
-- routing remains authoritative. Super admins can stage this by cohort.
insert into feature_flags (key, description, stage, rollout_percentage)
values (
  'semantic_interpretation.shadow',
  'Interpret visitor language in shadow mode for route comparison and telemetry; never changes runtime routing.',
  'off',
  0
)
on conflict (key) do update set
  description = excluded.description,
  updated_at = now();

-- Persist semantic shadow observations without changing the authoritative
-- conversation route. Older databases need the event type added explicitly.
alter table conversation_events
  drop constraint if exists conversation_events_event_type_check,
  add constraint conversation_events_event_type_check check (event_type in (
    'AI_HANDOFF_REQUESTED', 'STAFF_NOTIFIED', 'STAFF_ASSIGNED',
    'HUMAN_JOINED', 'MESSAGE_SENT_BY_HUMAN', 'RETURNED_TO_AI',
    'CONVERSATION_RESOLVED', 'CONVERSATION_EXPIRED', 'VISITOR_REPLIED',
    'INTERNAL_NOTE_ADDED', 'AI_RESPONSE_SENT', 'CONVERSATION_DECISION_TRACE',
    'SEMANTIC_INTERPRETATION_SHADOW', 'LOOP_GUARD_TRIGGERED',
    'HANDOFF_FOLLOW_UP_PENDING'
  ));
