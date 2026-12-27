-- =============================================================================
-- Story thumbnails: a custom cover image for each story.
--
-- thumbnail_path is the key of a WebP image in the existing private bucket
-- scene-assets, under <user_id>/story-thumbnails/. That bucket's owner-only
-- storage policies already cover it. Null: the app shows its placeholder.
--
-- Additive only: existing stories keep working and simply have no thumbnail.
-- Apply this before deploying the app version that reads the column.
-- =============================================================================

alter table public.story_scripts
  add column if not exists thumbnail_path text
  constraint story_scripts_thumbnail_path_check
    check (char_length(thumbnail_path) <= 300 and starts_with(thumbnail_path, owner_id::text || '/'));
