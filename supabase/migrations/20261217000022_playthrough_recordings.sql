-- =============================================================================
-- Playthrough recordings: every AI playthrough is recorded scene by scene
-- (one frame per turn, saved right after the turn) so it can be replayed
-- later exactly as it happened, with no AI calls.
--
--   story_recordings        one row per recording. kind 'live' grows with
--                           its story (one per story) and is completed when
--                           the story reaches an ending; kind 'snapshot' is a
--                           saved copy of a story up to a point ("Convert
--                           current playthrough to script").
--   story_recording_frames  the scenes, one per turn, as structured JSON
--                           (lines, stage, art references, decisions).
--
-- A recording outlives its story and scenario (the links are set to null on
-- delete), and never reads them again: everything a replay shows is in the
-- frames. Additive only.
-- =============================================================================

create table public.story_recordings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  session_id uuid,
  scenario_id uuid,
  kind text not null check (kind in ('live', 'snapshot')),
  status text not null default 'recording' check (status in ('recording', 'completed')),
  format_version int not null check (format_version >= 1),
  title text not null check (char_length(title) <= 300),
  header jsonb not null check (jsonb_typeof(header) = 'object'),
  ending jsonb,
  turn_count int not null default 0 check (turn_count >= 0),
  duration_seconds int check (duration_seconds >= 0),
  replay_position jsonb,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  foreign key (session_id, owner_id) references public.story_sessions (id, owner_id) on delete set null (session_id),
  foreign key (scenario_id, owner_id) references public.scenarios (id, owner_id) on delete set null (scenario_id)
);
-- One live recording per story.
create unique index story_recordings_live_session on public.story_recordings (session_id) where kind = 'live';
create index story_recordings_owner on public.story_recordings (owner_id, completed_at desc);

create table public.story_recording_frames (
  recording_id uuid not null,
  owner_id uuid not null,
  turn int not null check (turn >= 1),
  frame jsonb not null check (jsonb_typeof(frame) = 'object'),
  created_at timestamptz not null default now(),
  primary key (recording_id, turn),
  foreign key (recording_id, owner_id) references public.story_recordings (id, owner_id) on delete cascade
);

alter table public.story_recordings enable row level security;
alter table public.story_recording_frames enable row level security;
create policy story_recordings_owner_all on public.story_recordings for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy story_recording_frames_owner_all on public.story_recording_frames for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
grant select, insert, update, delete on public.story_recordings to authenticated;
grant select, insert, update, delete on public.story_recording_frames to authenticated;
