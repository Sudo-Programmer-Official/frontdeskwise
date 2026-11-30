-- A configured action is not evidence that an owner reviewed the action
-- registry. Keep the review event explicit and durable.
alter table business_actions
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by_user_id uuid references app_users(id) on delete set null;

create index if not exists business_actions_owner_review_idx
  on business_actions (business_id, reviewed_at desc);
