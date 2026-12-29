-- Shared cross-branch agent coordination state per base model (#2793).
-- Expand-only: older authorities ignore this table; newer authorities probe
-- to_regclass('bim.model_coordination') before serving branches:coordination.

create table if not exists bim.model_coordination (
  base_model_id text primary key references bim.models(id) on delete cascade,
  state jsonb not null,
  updated_at timestamptz not null default now()
);
