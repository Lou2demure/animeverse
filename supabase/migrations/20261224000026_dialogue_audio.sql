-- =============================================================================
-- Dialogue audio: recordings and short voice clips attached to text blocks.
--
-- The files are stored like every other sound: a row in audio_assets (new
-- category 'dialogue', no character, no emotion) and a file in the private
-- audio-assets bucket, under the same owner-only RLS and storage policies.
-- Which block uses which file is part of the script itself
-- (story_scripts.content, block.audio = { assetId, kind }), saved with the
-- story like any other change, so no new table is needed.
--
-- dialogue_audio_in_use() lists the files the caller's stories still point
-- at, so the app can clear files no block uses any more (after a day, which
-- leaves room for undo). It runs as the caller (security invoker), so RLS
-- limits it to their own stories.
--
-- Additive only: existing rows, files and policies are unchanged.
-- =============================================================================

alter table public.audio_assets drop constraint if exists audio_assets_category_check;
alter table public.audio_assets
  add constraint audio_assets_category_check check (category in ('music', 'ui', 'ambience', 'voice', 'dialogue'));

create or replace function public.dialogue_audio_in_use()
returns setof uuid
language sql
stable
security invoker
set search_path = ''
as $$
  select distinct (blk -> 'audio' ->> 'assetId')::uuid
  from public.story_scripts s
  cross join lateral jsonb_array_elements(case when jsonb_typeof(s.content -> 'scenes') = 'array' then s.content -> 'scenes' else '[]'::jsonb end) sc
  cross join lateral jsonb_array_elements(case when jsonb_typeof(sc -> 'blocks') = 'array' then sc -> 'blocks' else '[]'::jsonb end) blk
  where s.owner_id = (select auth.uid())
    and (blk -> 'audio' ->> 'assetId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
$$;

revoke all on function public.dialogue_audio_in_use() from public, anon;
grant execute on function public.dialogue_audio_in_use() to authenticated;
