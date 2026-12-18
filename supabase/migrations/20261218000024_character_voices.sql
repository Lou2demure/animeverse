-- =============================================================================
-- Character voice barks: each character's own voice library.
--
-- Voice clips are stored like every other sound (Phase 1): a row in
-- audio_assets and a file in the private audio-assets bucket. They get the
-- category 'voice', the character they belong to and an emotion. Deleting a
-- character deletes its clips (the app removes the files).
--
-- Manual voice choices for single lines need no schema change: a story line
-- keeps it in dialogue_messages.meta (jsonb, copied by branches), a replay in
-- its recorded frame (jsonb).
--
-- Additive only: existing sounds keep character_id and voice_emotion null.
-- =============================================================================

alter table public.audio_assets drop constraint if exists audio_assets_category_check;
alter table public.audio_assets
  add constraint audio_assets_category_check check (category in ('music', 'ui', 'ambience', 'voice'));

alter table public.audio_assets
  add column if not exists character_id uuid,
  add column if not exists voice_emotion text
    check (voice_emotion in ('normal', 'happy', 'sad', 'angry', 'embarrassed', 'surprised', 'confused', 'excited',
                             'laughing', 'crying', 'questioning', 'greeting', 'disappointed', 'shy', 'special'));

-- Only your own character, and the clip goes with it.
alter table public.audio_assets drop constraint if exists audio_assets_character_fk;
alter table public.audio_assets
  add constraint audio_assets_character_fk foreign key (character_id, owner_id)
    references public.characters (id, owner_id) on delete cascade;

-- A voice clip always has a character and an emotion; other sounds never do.
alter table public.audio_assets drop constraint if exists audio_assets_voice_shape;
alter table public.audio_assets
  add constraint audio_assets_voice_shape check (
    (category = 'voice') = (character_id is not null)
    and (category = 'voice') = (voice_emotion is not null)
  );

-- Voice barks are short: 5 MB per clip at most (other sounds keep 15 MB).
alter table public.audio_assets drop constraint if exists audio_assets_voice_size;
alter table public.audio_assets
  add constraint audio_assets_voice_size check (category <> 'voice' or byte_size <= 5242880);

create index if not exists audio_assets_character_idx on public.audio_assets (owner_id, character_id, voice_emotion)
  where character_id is not null;
