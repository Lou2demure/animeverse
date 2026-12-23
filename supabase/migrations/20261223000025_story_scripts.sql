-- =============================================================================
-- Story scripts: visual novels written by hand in the script editor.
--
-- One row per story. `content` holds the ordered scenes and their ordered
-- blocks (dialogue, narration, player lines) as JSON, because the editor
-- always loads and saves a story as a whole and nothing queries inside it.
-- Blocks refer to the owner's characters, images and backgrounds by id; art
-- deleted later simply falls back when the story is played.
--
--   revision   goes up by one with each save. A save names the revision it
--              started from, so two open editors can't overwrite each other.
--   position   where the reader stopped (block id), saved without touching
--              the revision.
--
-- Additive only: no existing table, column, row or function is changed.
-- Stories played with the old AI storyteller (story_sessions and its
-- recordings) stay where they are.
-- =============================================================================

create table public.story_scripts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  scenario_id uuid,
  title text not null check (char_length(title) between 1 and 120),
  description text not null default '' check (char_length(description) <= 1000),
  player_name text not null default 'You' check (char_length(player_name) between 1 and 40),
  format_version int not null check (format_version >= 1),
  content jsonb not null check (coalesce(jsonb_typeof(content -> 'scenes') = 'array', false)),
  scene_count int not null default 0 check (scene_count >= 0),
  block_count int not null default 0 check (block_count >= 0),
  revision int not null default 1 check (revision >= 1),
  editor_id text check (char_length(editor_id) <= 80),
  position jsonb,
  last_played_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  -- Deleting a scenario keeps the stories written in it.
  foreign key (scenario_id, owner_id) references public.scenarios (id, owner_id) on delete set null (scenario_id)
);
create index story_scripts_owner on public.story_scripts (owner_id, updated_at desc);
create index story_scripts_scenario on public.story_scripts (scenario_id, owner_id);

alter table public.story_scripts enable row level security;
create policy story_scripts_owner_all on public.story_scripts for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
grant select, insert, update, delete on public.story_scripts to authenticated;
