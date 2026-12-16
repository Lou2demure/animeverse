-- =============================================================================
-- Animeverse foundation schema
--
-- Conventions
--   * Every user-owned row carries owner_id (= auth.users.id) so RLS policies
--     stay simple and fast ("owner_id = auth.uid()").
--   * Child tables reference their parent with a composite (id, owner_id)
--     foreign key, so a child can never be attached to a parent owned by
--     someone else, even though FK checks bypass RLS.
--   * Narrative state that the AI proposes is written by server code only
--     after validation. Tables keep history (relationship_events, superseded
--     memories) instead of overwriting facts in place.
--   * The "epistemic" columns separate what actually happened (story_events)
--     from what each character knows or believes (event_knowledge,
--     character_memories.epistemic_status).
-- =============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.content_visibility as enum ('private', 'unlisted', 'public');
create type public.reference_image_category as enum
  ('main', 'outfit', 'expression', 'pose', 'reference_sheet', 'other');
create type public.protagonist_mode as enum ('self', 'fictional');
create type public.scenario_status as enum ('draft', 'ready', 'archived');
create type public.session_status as enum ('active', 'completed', 'abandoned');
create type public.message_kind as enum ('narration', 'dialogue', 'player', 'system', 'thought');
create type public.epistemic_status as enum
  ('witnessed', 'told', 'believes', 'suspects', 'misinformed');
create type public.asset_kind as enum ('sprite', 'background', 'cinematic', 'portrait', 'cover');
create type public.asset_status as enum ('pending', 'ready', 'failed');
create type public.importance_level as enum ('minor', 'moderate', 'major', 'critical');

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Profiles (1:1 with auth.users)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default 'Traveler' check (char_length(display_name) between 1 and 60),
  avatar_path text,
  -- UI + gameplay preferences: theme, text speed, auto-advance, relationship HUD...
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(nullif(left(new.raw_user_meta_data ->> 'display_name', 60), ''), 'Traveler')
  )
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Characters
-- ---------------------------------------------------------------------------
create table public.characters (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  age text,
  gender text,
  species text,
  occupation text,
  appearance text not null default '',
  identifying_details text not null default '',
  tagline text not null default '',
  folder text,
  tags text[] not null default '{}',
  visibility public.content_visibility not null default 'private',
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);
create index characters_owner_idx on public.characters (owner_id, updated_at desc);
create trigger characters_updated_at before update on public.characters
  for each row execute function public.set_updated_at();

-- Long-form personality / background / behaviour, validated by the app (zod).
create table public.character_profiles (
  character_id uuid primary key,
  owner_id uuid not null,
  personality jsonb not null default '{}'::jsonb,  -- traits, temperament, strengths, fears, goals, secrets...
  background jsonb not null default '{}'::jsonb,   -- biography, history, life events, conflicts...
  behavior jsonb not null default '{}'::jsonb,     -- speech style, reactions, affection/anger expression...
  default_relationship jsonb not null default '{}'::jsonb, -- default relation to a protagonist
  -- Visual traits extracted from reference images. Kept separate from the
  -- user's own appearance text and always user-editable.
  extracted_visual_traits jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  foreign key (character_id, owner_id) references public.characters (id, owner_id) on delete cascade
);
create trigger character_profiles_updated_at before update on public.character_profiles
  for each row execute function public.set_updated_at();

create table public.character_images (
  id uuid primary key default gen_random_uuid(),
  character_id uuid not null,
  owner_id uuid not null,
  storage_path text not null,
  category public.reference_image_category not null default 'main',
  label text not null default '',
  description text not null default '',
  extracted_description text,
  is_primary boolean not null default false,
  sort_order int not null default 0,
  width int,
  height int,
  created_at timestamptz not null default now(),
  foreign key (character_id, owner_id) references public.characters (id, owner_id) on delete cascade
);
create index character_images_character_idx on public.character_images (character_id, sort_order);
create unique index character_images_one_primary on public.character_images (character_id) where is_primary;

-- ---------------------------------------------------------------------------
-- Protagonists
-- ---------------------------------------------------------------------------
create table public.protagonists (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  mode public.protagonist_mode not null default 'fictional',
  name text not null check (char_length(name) between 1 and 80),
  age text,
  pronouns text,
  appearance text not null default '',
  personality text not null default '',
  backstory text not null default '',
  skills text[] not null default '{}',
  abilities text[] not null default '{}',
  details jsonb not null default '{}'::jsonb,
  reference_image_paths text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);
create index protagonists_owner_idx on public.protagonists (owner_id);
create trigger protagonists_updated_at before update on public.protagonists
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Scenarios
-- ---------------------------------------------------------------------------
create table public.scenarios (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  description text not null default '',
  setting text not null default '',
  world_building text not null default '',
  premise text not null default '',
  opening_situation text not null default '',
  initial_conflict text not null default '',
  tone text not null default '',
  pacing text not null default 'balanced',
  genres text[] not null default '{}',
  custom_genres text[] not null default '{}',
  content_settings jsonb not null default '{}'::jsonb,
  builder_mode text not null default 'guided' check (builder_mode in ('guided', 'advanced')),
  protagonist_id uuid,
  status public.scenario_status not null default 'draft',
  visibility public.content_visibility not null default 'private',
  cover_asset_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  foreign key (protagonist_id, owner_id) references public.protagonists (id, owner_id)
    on delete set null (protagonist_id)
);
create index scenarios_owner_idx on public.scenarios (owner_id, updated_at desc);
create index scenarios_public_idx on public.scenarios (updated_at desc) where visibility = 'public' and status = 'ready';
create trigger scenarios_updated_at before update on public.scenarios
  for each row execute function public.set_updated_at();

create table public.scenario_characters (
  id uuid primary key default gen_random_uuid(),
  scenario_id uuid not null,
  character_id uuid not null,
  owner_id uuid not null,
  role text not null default 'supporting',
  -- strangers | friends | childhood_friends | rivals | enemies | romantic_partners | family | custom
  relationship_to_protagonist text not null default 'strangers',
  relationship_notes text not null default '',
  initial_relationship jsonb not null default '{}'::jsonb, -- optional starting dimension values
  present_at_start boolean not null default true,
  sort_order int not null default 0,
  unique (scenario_id, character_id),
  foreign key (scenario_id, owner_id) references public.scenarios (id, owner_id) on delete cascade,
  foreign key (character_id, owner_id) references public.characters (id, owner_id) on delete cascade
);
create index scenario_characters_scenario_idx on public.scenario_characters (scenario_id, sort_order);

-- Initial relationships between non-player characters.
create table public.scenario_character_relationships (
  id uuid primary key default gen_random_uuid(),
  scenario_id uuid not null,
  owner_id uuid not null,
  from_character_id uuid not null,
  to_character_id uuid not null,
  label text not null default '',
  description text not null default '',
  initial_values jsonb not null default '{}'::jsonb,
  check (from_character_id <> to_character_id),
  unique (scenario_id, from_character_id, to_character_id),
  foreign key (scenario_id, owner_id) references public.scenarios (id, owner_id) on delete cascade,
  foreign key (from_character_id, owner_id) references public.characters (id, owner_id) on delete cascade,
  foreign key (to_character_id, owner_id) references public.characters (id, owner_id) on delete cascade
);

-- World facts that belong to a scenario (shared by all its playthroughs) or
-- that were established during one story session.
create table public.world_facts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  scenario_id uuid,
  session_id uuid,
  category text not null default 'lore'
    check (category in ('location', 'rule', 'organization', 'history', 'lore', 'item', 'other')),
  title text not null,
  content text not null,
  is_active boolean not null default true,
  superseded_by uuid references public.world_facts (id) on delete set null,
  created_at timestamptz not null default now(),
  check (num_nonnulls(scenario_id, session_id) = 1),
  foreign key (scenario_id, owner_id) references public.scenarios (id, owner_id) on delete cascade
);
create index world_facts_scenario_idx on public.world_facts (scenario_id) where scenario_id is not null;

-- ---------------------------------------------------------------------------
-- Story sessions (one playthrough of a scenario)
-- ---------------------------------------------------------------------------
create table public.story_sessions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  scenario_id uuid,
  title text not null,
  status public.session_status not null default 'active',
  -- Frozen copies so a playthrough stays coherent even if the scenario or
  -- characters are edited later.
  scenario_snapshot jsonb not null default '{}'::jsonb,
  protagonist_snapshot jsonb not null default '{}'::jsonb,
  current_chapter_id uuid,
  current_scene_id uuid,
  message_count int not null default 0,
  ending_key text,
  -- Rolling summary of the story so far (memory layer 3 digest)
  running_summary text not null default '',
  parent_session_id uuid references public.story_sessions (id) on delete set null, -- branches / replays
  branched_from_checkpoint_id uuid,
  last_played_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  foreign key (scenario_id, owner_id) references public.scenarios (id, owner_id)
    on delete set null (scenario_id)
);
create index story_sessions_owner_idx on public.story_sessions (owner_id, last_played_at desc);
create trigger story_sessions_updated_at before update on public.story_sessions
  for each row execute function public.set_updated_at();

alter table public.world_facts
  add foreign key (session_id) references public.story_sessions (id) on delete cascade;
create index world_facts_session_idx on public.world_facts (session_id) where session_id is not null;

create table public.chapters (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  owner_id uuid not null,
  index int not null check (index >= 1),
  title text not null default '',
  summary text not null default '',
  status text not null default 'active' check (status in ('active', 'completed')),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (session_id, index),
  unique (id, owner_id),
  foreign key (session_id, owner_id) references public.story_sessions (id, owner_id) on delete cascade
);

create table public.scenes (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  chapter_id uuid,
  owner_id uuid not null,
  index int not null check (index >= 1),
  location text not null default '',
  time_of_day text,
  background_asset_id uuid,
  present_character_ids uuid[] not null default '{}',
  summary text not null default '',
  status text not null default 'active' check (status in ('active', 'completed')),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (session_id, index),
  unique (id, owner_id),
  foreign key (session_id, owner_id) references public.story_sessions (id, owner_id) on delete cascade,
  foreign key (chapter_id) references public.chapters (id) on delete set null
);
create index scenes_session_idx on public.scenes (session_id, index desc);

alter table public.story_sessions
  add foreign key (current_chapter_id) references public.chapters (id) on delete set null,
  add foreign key (current_scene_id) references public.scenes (id) on delete set null;

create table public.dialogue_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  scene_id uuid,
  owner_id uuid not null,
  seq bigint not null,
  kind public.message_kind not null,
  speaker_character_id uuid references public.characters (id) on delete set null,
  speaker_name text,
  content text not null,
  expression text,
  meta jsonb not null default '{}'::jsonb, -- choices offered, illustration refs, etc.
  created_at timestamptz not null default now(),
  unique (session_id, seq),
  foreign key (session_id, owner_id) references public.story_sessions (id, owner_id) on delete cascade,
  foreign key (scene_id) references public.scenes (id) on delete set null
);

create table public.story_decisions (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  scene_id uuid,
  message_id uuid references public.dialogue_messages (id) on delete set null,
  owner_id uuid not null,
  offered_choices jsonb not null default '[]'::jsonb,
  chosen_text text not null,
  was_free_text boolean not null default false,
  importance public.importance_level not null default 'minor',
  interpretation text, -- validated AI reading of the player's intent
  created_at timestamptz not null default now(),
  unique (id, owner_id),
  foreign key (session_id, owner_id) references public.story_sessions (id, owner_id) on delete cascade,
  foreign key (scene_id) references public.scenes (id) on delete set null
);
create index story_decisions_session_idx on public.story_decisions (session_id, created_at);

-- Consequences that are scheduled to surface later.
create table public.pending_consequences (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  owner_id uuid not null,
  decision_id uuid,
  description text not null,
  trigger_condition text not null default '',
  earliest_scene_index int,
  status text not null default 'pending' check (status in ('pending', 'fired', 'expired')),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (session_id, owner_id) references public.story_sessions (id, owner_id) on delete cascade,
  foreign key (decision_id, owner_id) references public.story_decisions (id, owner_id) on delete cascade
);
create index pending_consequences_open_idx on public.pending_consequences (session_id) where status = 'pending';

create table public.story_flags (
  session_id uuid not null,
  owner_id uuid not null,
  key text not null check (key ~ '^[a-z0-9_.:-]{1,80}$'),
  value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (session_id, key),
  foreign key (session_id, owner_id) references public.story_sessions (id, owner_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Per-session character state, relationships, events and memory
-- ---------------------------------------------------------------------------
create table public.character_states (
  session_id uuid not null,
  character_id uuid not null,
  owner_id uuid not null,
  character_snapshot jsonb not null default '{}'::jsonb,
  is_present boolean not null default false,
  emotional_state jsonb not null default '{}'::jsonb,  -- {mood, intensity, cause}
  current_goals jsonb not null default '[]'::jsonb,
  private_agenda text not null default '',
  current_outfit text,
  current_expression text,
  updated_at timestamptz not null default now(),
  primary key (session_id, character_id),
  foreign key (session_id, owner_id) references public.story_sessions (id, owner_id) on delete cascade,
  foreign key (character_id) references public.characters (id) on delete cascade
);

-- Directed relationship: subject feels X toward target.
-- subject_character_id / target_character_id NULL means the protagonist.
create table public.relationship_states (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  owner_id uuid not null,
  subject_character_id uuid references public.characters (id) on delete cascade,
  target_character_id uuid references public.characters (id) on delete cascade,
  friendship smallint not null default 0 check (friendship between -100 and 100),
  affection smallint not null default 0 check (affection between -100 and 100),
  trust smallint not null default 0 check (trust between -100 and 100),
  romance smallint not null default 0 check (romance between -100 and 100),
  respect smallint not null default 0 check (respect between -100 and 100),
  rivalry smallint not null default 0 check (rivalry between 0 and 100),
  hostility smallint not null default 0 check (hostility between 0 and 100),
  jealousy smallint not null default 0 check (jealousy between 0 and 100),
  label text not null default '',
  milestones text[] not null default '{}',
  updated_at timestamptz not null default now(),
  check (num_nonnulls(subject_character_id, target_character_id) >= 1),
  check (subject_character_id is distinct from target_character_id),
  unique nulls not distinct (session_id, subject_character_id, target_character_id),
  unique (id, owner_id),
  foreign key (session_id, owner_id) references public.story_sessions (id, owner_id) on delete cascade
);

-- Memory layer 5: why relationships changed.
create table public.relationship_events (
  id uuid primary key default gen_random_uuid(),
  relationship_id uuid not null,
  owner_id uuid not null,
  session_id uuid not null,
  deltas jsonb not null,             -- {"trust": -15}
  reason text not null,              -- "Broke the promise to meet at the library"
  source_message_id uuid references public.dialogue_messages (id) on delete set null,
  scene_index int,
  created_at timestamptz not null default now(),
  foreign key (relationship_id, owner_id) references public.relationship_states (id, owner_id) on delete cascade
);
create index relationship_events_rel_idx on public.relationship_events (relationship_id, created_at desc);

-- Ground truth: what actually happened.
create table public.story_events (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  owner_id uuid not null,
  chapter_id uuid references public.chapters (id) on delete set null,
  scene_id uuid references public.scenes (id) on delete set null,
  event_type text not null default 'minor'
    check (event_type in ('minor', 'major', 'twist', 'introduction', 'conflict', 'discovery', 'milestone', 'ending')),
  title text not null,
  description text not null,
  importance public.importance_level not null default 'minor',
  is_secret boolean not null default false,
  protagonist_knows boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, owner_id),
  foreign key (session_id, owner_id) references public.story_sessions (id, owner_id) on delete cascade
);
create index story_events_session_idx on public.story_events (session_id, created_at desc);

-- Who knows about which event, and what version they believe.
create table public.event_knowledge (
  event_id uuid not null,
  character_id uuid not null references public.characters (id) on delete cascade,
  owner_id uuid not null,
  how text not null default 'witnessed' check (how in ('witnessed', 'told', 'rumor', 'deduced')),
  believed_version text, -- null = believes the true description
  learned_from_character_id uuid references public.characters (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (event_id, character_id),
  foreign key (event_id, owner_id) references public.story_events (id, owner_id) on delete cascade
);

-- Memory layer 2: per-character memories.
create table public.character_memories (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  character_id uuid not null references public.characters (id) on delete cascade,
  owner_id uuid not null,
  memory_type text not null default 'experience'
    check (memory_type in ('experience', 'conversation', 'promise', 'argument', 'revelation', 'secret', 'opinion', 'relationship')),
  content text not null,
  epistemic_status public.epistemic_status not null default 'witnessed',
  about_character_id uuid references public.characters (id) on delete set null, -- null + about_protagonist
  about_protagonist boolean not null default false,
  source_event_id uuid references public.story_events (id) on delete set null,
  importance smallint not null default 3 check (importance between 1 and 10),
  emotional_weight smallint not null default 0 check (emotional_weight between -10 and 10),
  keywords text[] not null default '{}',
  is_active boolean not null default true,
  superseded_by uuid references public.character_memories (id) on delete set null,
  scene_index int,
  last_recalled_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (session_id, owner_id) references public.story_sessions (id, owner_id) on delete cascade
);
create index character_memories_lookup_idx
  on public.character_memories (session_id, character_id, importance desc) where is_active;
create index character_memories_keywords_idx on public.character_memories using gin (keywords);

-- Memory layer 3: story-level memory (summaries, milestones, open threads).
create table public.story_memories (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  owner_id uuid not null,
  kind text not null default 'summary'
    check (kind in ('summary', 'chapter_summary', 'milestone', 'plot_thread', 'discovery', 'decision')),
  content text not null,
  importance smallint not null default 3 check (importance between 1 and 10),
  status text not null default 'open' check (status in ('open', 'resolved', 'n/a')),
  keywords text[] not null default '{}',
  covers_from_seq bigint,
  covers_to_seq bigint,
  is_active boolean not null default true,
  superseded_by uuid references public.story_memories (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (session_id, owner_id) references public.story_sessions (id, owner_id) on delete cascade
);
create index story_memories_lookup_idx on public.story_memories (session_id, kind, importance desc) where is_active;

-- ---------------------------------------------------------------------------
-- Visual assets (sprites, backgrounds, cinematic illustrations)
-- ---------------------------------------------------------------------------
create table public.visual_assets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  kind public.asset_kind not null,
  status public.asset_status not null default 'pending',
  character_id uuid references public.characters (id) on delete cascade,
  scenario_id uuid references public.scenarios (id) on delete cascade,
  session_id uuid references public.story_sessions (id) on delete cascade,
  scene_id uuid references public.scenes (id) on delete set null,
  storage_path text,
  -- reuse keys: e.g. expression "smile", outfit "school_uniform", location "rooftop_dusk"
  expression text,
  outfit text,
  location_key text,
  prompt text not null default '',
  provider text not null default '',
  model text,
  reference_image_ids uuid[] not null default '{}',
  error text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index visual_assets_character_idx on public.visual_assets (character_id, kind) where character_id is not null;
create index visual_assets_location_idx on public.visual_assets (owner_id, location_key) where kind = 'background';
create index visual_assets_session_idx on public.visual_assets (session_id) where session_id is not null;
create trigger visual_assets_updated_at before update on public.visual_assets
  for each row execute function public.set_updated_at();

alter table public.scenes
  add foreign key (background_asset_id) references public.visual_assets (id) on delete set null;
alter table public.scenarios
  add foreign key (cover_asset_id) references public.visual_assets (id) on delete set null;

-- ---------------------------------------------------------------------------
-- Saves
-- ---------------------------------------------------------------------------
create table public.save_checkpoints (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  owner_id uuid not null,
  slot int check (slot between 0 and 99), -- null = automatic checkpoint
  label text not null default '',
  is_auto boolean not null default false,
  message_seq bigint not null default 0,
  chapter_index int,
  scene_index int,
  -- Compact snapshot of mutable state (relationships, flags, character
  -- states, open consequences) so a load / branch restores consistently.
  snapshot jsonb not null default '{}'::jsonb,
  thumbnail_asset_id uuid references public.visual_assets (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (session_id, owner_id) references public.story_sessions (id, owner_id) on delete cascade
);
create unique index save_checkpoints_slot_idx on public.save_checkpoints (session_id, slot) where slot is not null;
create index save_checkpoints_session_idx on public.save_checkpoints (session_id, created_at desc);

alter table public.story_sessions
  add foreign key (branched_from_checkpoint_id) references public.save_checkpoints (id) on delete set null;

-- ---------------------------------------------------------------------------
-- AI usage log (request logging + usage tracking + rate-limit source of truth)
-- ---------------------------------------------------------------------------
create table public.ai_requests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users (id) on delete cascade,
  session_id uuid references public.story_sessions (id) on delete set null,
  task text not null,
  provider text not null,
  model text,
  status text not null check (status in ('ok', 'error', 'invalid_output', 'refused', 'rate_limited')),
  attempts smallint not null default 1,
  input_tokens int,
  output_tokens int,
  cache_read_tokens int,
  latency_ms int,
  error text,
  created_at timestamptz not null default now()
);
create index ai_requests_owner_idx on public.ai_requests (owner_id, created_at desc);

-- =============================================================================
-- Row-level security
-- =============================================================================
do $$
declare t text;
begin
  foreach t in array array[
    'characters', 'character_profiles', 'character_images', 'protagonists',
    'scenarios', 'scenario_characters', 'scenario_character_relationships', 'world_facts',
    'story_sessions', 'chapters', 'scenes', 'dialogue_messages', 'story_decisions',
    'pending_consequences', 'story_flags', 'character_states', 'relationship_states',
    'relationship_events', 'story_events', 'event_knowledge', 'character_memories',
    'story_memories', 'visual_assets', 'save_checkpoints'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated
         using (owner_id = (select auth.uid()))
         with check (owner_id = (select auth.uid()))',
      t || '_owner_all', t);
  end loop;
end $$;

-- Profiles: owner can read/update own row (insert happens via trigger).
alter table public.profiles enable row level security;
create policy profiles_select_own on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Future community content: public scenarios/characters are readable by any
-- signed-in user. Writes remain owner-only through the policies above.
create policy scenarios_public_read on public.scenarios for select to authenticated
  using (visibility = 'public' and status = 'ready');
create policy characters_public_read on public.characters for select to authenticated
  using (visibility = 'public' and not is_archived);

-- AI request log: users can read and append their own rows only.
alter table public.ai_requests enable row level security;
create policy ai_requests_select_own on public.ai_requests for select to authenticated
  using (owner_id = (select auth.uid()));
create policy ai_requests_insert_own on public.ai_requests for insert to authenticated
  with check (owner_id = (select auth.uid()));

-- Count of recent AI calls for rate limiting, scoped to the caller.
create or replace function public.recent_ai_request_count(window_seconds int)
returns int language sql stable security invoker set search_path = public as $$
  select count(*)::int from public.ai_requests
  where owner_id = auth.uid() and created_at > now() - make_interval(secs => window_seconds);
$$;
