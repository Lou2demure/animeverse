-- =============================================================================
-- Removes saved replays (added in 0022). DESTRUCTIVE: every saved replay is
-- deleted for good, with its scenes and its saved reading place.
--
-- Apply only after the code that no longer reads these tables is live, and
-- after backing them up.
--
-- Nothing else is touched: no other table, function or view refers to these
-- two. Stories (story_scripts), the old AI stories with all their lines
-- (story_sessions and its tables), scenarios, characters, art and audio stay.
-- Deliberately without CASCADE, so it stops if something does depend on them.
-- =============================================================================

drop table if exists public.story_recording_frames;
drop table if exists public.story_recordings;
