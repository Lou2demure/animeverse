-- Phase 3: start_story() and apply_story_turn().
\set ON_ERROR_STOP on
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000c1'), ('00000000-0000-0000-0000-0000000000c2');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000c1';

create temp table ids (k text primary key, v uuid);
insert into ids values ('c1', public.save_character(null, '{"name":"Hikari"}'));
insert into ids values ('c2', public.save_character(null, '{"name":"Ren"}'));
insert into ids values ('l1', gen_random_uuid()), ('l2', gen_random_uuid());
insert into ids select 'sc', public.save_scenario(null, jsonb_build_object(
  'title', 'Seiran',
  'cast', jsonb_build_array(jsonb_build_object('characterId', (select v from ids where k='c1'))),
  'locations', jsonb_build_array(
    jsonb_build_object('id', (select v from ids where k='l1'), 'name', 'Classroom', 'isDefault', true),
    jsonb_build_object('id', (select v from ids where k='l2'), 'name', 'Rooftop'))));

insert into ids select 'st', public.start_story(jsonb_build_object(
  'title', 'Seiran',
  'locationId', (select v from ids where k='l1'),
  'snapshot', jsonb_build_object(
    'scenarioId', (select v from ids where k='sc'),
    'protagonist', jsonb_build_object('name', 'Aoi'),
    'locations', jsonb_build_array(
      jsonb_build_object('id', (select v from ids where k='l1'), 'name', 'Classroom'),
      jsonb_build_object('id', (select v from ids where k='l2'), 'name', 'Rooftop'))),
  'characters', jsonb_build_array(jsonb_build_object('characterId', (select v from ids where k='c1'), 'isPresent', true, 'mood', '')),
  'relationships', jsonb_build_array(jsonb_build_object('characterId', (select v from ids where k='c1'), 'label', 'Rivals',
    'friendship', -5, 'affection', 0, 'trust', 0, 'romance', 0, 'respect', 15, 'rivalry', 45, 'hostility', 0, 'jealousy', 0))));

do $$ declare s uuid := (select v from ids where k='st'); begin
  assert (select turn from story_sessions where id = s) = 0, 'starts at turn 0';
  assert (select count(*) from chapters where session_id = s) = 1, 'chapter 1';
  assert (select location from scenes where session_id = s) = 'Classroom', 'scene 1 at the default location';
  assert (select rivalry from relationship_states where session_id = s) = 45, 'initial relationship';
  assert (select is_present from character_states where session_id = s), 'present at start';
end $$;

-- Turn 1: opening (no player input)
select public.apply_story_turn((select v from ids where k='st'), 0, jsonb_build_object(
  'turn', 1, 'locationId', (select v from ids where k='l1'),
  'beats', jsonb_build_array(
    jsonb_build_object('kind', 'narration', 'content', 'Morning light.'),
    jsonb_build_object('kind', 'dialogue', 'speakerId', (select v from ids where k='c1'), 'speakerName', 'Hikari', 'content', 'You again.', 'expression', 'neutral')),
  'choices', jsonb_build_array('Smile', 'Ignore her'),
  'stage', jsonb_build_object('characters', jsonb_build_array(jsonb_build_object('character', (select v from ids where k='c1')))),
  'relationshipChanges', '[]'::jsonb, 'memories', jsonb_build_array(jsonb_build_object(
    'characterId', (select v from ids where k='c1'), 'type', 'experience', 'content', 'I met Aoi.', 'importance', 4,
    'epistemic', 'witnessed', 'aboutProtagonist', true, 'keywords', jsonb_build_array('met'))),
  'event', jsonb_build_object('title', 'First meeting', 'description', 'They met.', 'importance', 'moderate',
    'witnessIds', jsonb_build_array((select v from ids where k='c1'))),
  'flags', jsonb_build_array(jsonb_build_object('key', 'met_hikari', 'value', 'true')),
  'newConsequences', '[]'::jsonb, 'firedConsequenceIds', '[]'::jsonb, 'presence', '[]'::jsonb, 'moods', '[]'::jsonb));

-- Turn 2: a choice, a big (clamped) relationship change, move to the rooftop, schedule a consequence
select public.apply_story_turn((select v from ids where k='st'), 1, jsonb_build_object(
  'turn', 2, 'locationId', (select v from ids where k='l2'),
  'playerInput', jsonb_build_object('text', 'Ignore her', 'wasFreeText', false, 'offeredChoices', jsonb_build_array('Smile', 'Ignore her')),
  'playerKeywords', jsonb_build_array('ignore'),
  'beats', jsonb_build_array(jsonb_build_object('kind', 'dialogue', 'speakerId', (select v from ids where k='c1'), 'speakerName', 'Hikari', 'content', 'Fine.')),
  'choices', jsonb_build_array('Apologise', 'Leave'),
  'relationshipChanges', jsonb_build_array(
    jsonb_build_object('characterId', (select v from ids where k='c1'), 'dimension', 'trust', 'amount', -90, 'reason', 'ignored'),
    jsonb_build_object('characterId', (select v from ids where k='c1'), 'dimension', 'hostility', 'amount', -10, 'reason', 'floor at 0')),
  'memories', jsonb_build_array(
    jsonb_build_object('characterId', (select v from ids where k='c1'), 'type', 'argument', 'content', 'Aoi ignored me.', 'importance', 42, 'epistemic', 'witnessed', 'keywords', '[]'::jsonb),
    jsonb_build_object('characterId', null, 'type', 'plot_thread', 'content', 'Tension with Hikari.', 'importance', 5, 'keywords', '[]'::jsonb)),
  'flags', jsonb_build_array(jsonb_build_object('key', 'met_hikari', 'value', 'twice')),
  'newConsequences', jsonb_build_array(jsonb_build_object('description', 'Hikari tells the council', 'triggerCondition', 'later', 'earliestTurn', 4)),
  'firedConsequenceIds', '[]'::jsonb, 'presence', '[]'::jsonb,
  'moods', jsonb_build_array(jsonb_build_object('characterId', (select v from ids where k='c1'), 'mood', 'hurt'))));

do $$ declare s uuid := (select v from ids where k='st'); begin
  assert (select turn from story_sessions where id = s) = 2, 'turn advanced';
  assert (select pending_choices from story_sessions where id = s) = '["Apologise", "Leave"]'::jsonb, 'choices saved';
  assert (select count(*) from scenes where session_id = s) = 2, 'location change opened a new scene';
  assert (select current_location_id from story_sessions where id = s) = (select v from ids where k='l2'), 'location saved';
  assert (select trust from relationship_states where session_id = s) = -15, 'step clamped to 15';
  assert (select hostility from relationship_states where session_id = s) = 0, 'unsigned floor';
  assert (select count(*) from relationship_events where session_id = s) = 2, 'reasons recorded';
  assert (select importance from character_memories where session_id = s and memory_type = 'argument') = 10, 'importance clamped';
  assert (select count(*) from story_memories where session_id = s and kind = 'decision') = 1, 'decision remembered';
  assert (select keywords from story_memories where session_id = s and kind = 'decision') = '{ignore}', 'decision keywords';
  assert (select count(*) from story_memories where session_id = s and kind = 'plot_thread') = 1, 'story memory';
  assert (select count(*) from story_decisions where session_id = s) = 1, 'decision row';
  assert (select value from story_flags where session_id = s and key = 'met_hikari') = '"twice"'::jsonb, 'flag upserted';
  assert (select count(*) from event_knowledge ek join story_events e on e.id = ek.event_id where e.session_id = s) = 1, 'witness recorded';
  assert (select emotional_state ->> 'mood' from character_states where session_id = s) = 'hurt', 'mood saved';
  assert (select message_count from story_sessions where id = s) = 4, 'message count';
  assert (select max(seq) from dialogue_messages where session_id = s and kind = 'player') = 3, 'player line ordered before beats';
  assert (select earliest_scene_index from pending_consequences where session_id = s) = 4, 'consequence scheduled';
end $$;

-- Stale turn is rejected and nothing changes
do $$ begin
  perform public.apply_story_turn((select v from ids where k='st'), 1, '{"turn":2}');
  assert false, 'stale turn accepted';
exception when serialization_failure then null; end $$;

-- Turn 3 fires the consequence
select public.apply_story_turn((select v from ids where k='st'), 2, jsonb_build_object(
  'turn', 3, 'locationId', (select v from ids where k='l2'),
  'beats', jsonb_build_array(jsonb_build_object('kind', 'narration', 'content', 'Word got around.')),
  'choices', jsonb_build_array('a', 'b'),
  'firedConsequenceIds', jsonb_build_array((select id from pending_consequences where session_id = (select v from ids where k='st')))));
do $$ declare s uuid := (select v from ids where k='st'); begin
  assert (select status from pending_consequences where session_id = s) = 'fired', 'consequence fired';
  assert (select count(*) from scenes where session_id = s) = 2, 'same location, same scene';
end $$;

-- Turn 4 closes chapter 1: new chapter and scene, milestone memory
select public.apply_story_turn((select v from ids where k='st'), 3, jsonb_build_object(
  'turn', 4, 'locationId', (select v from ids where k='l2'),
  'beats', jsonb_build_array(jsonb_build_object('kind', 'narration', 'content', 'Night falls.')),
  'choices', jsonb_build_array('a', 'b'),
  'chapterEnd', jsonb_build_object('title', 'First impressions', 'summary', 'They met and clashed.'),
  'chapterKeywords', jsonb_build_array('first', 'impressions')));
do $$ declare s uuid := (select v from ids where k='st'); begin
  assert (select count(*) from chapters where session_id = s) = 2, 'second chapter';
  assert (select status from chapters where session_id = s and index = 1) = 'completed', 'chapter 1 closed';
  assert (select title from chapters where session_id = s and index = 1) = 'First impressions', 'title saved';
  assert (select started_turn from chapters where session_id = s and index = 2) = 5, 'chapter 2 starts next turn';
  assert (select c.index from story_sessions ss join chapters c on c.id = ss.current_chapter_id where ss.id = s) = 2, 'current chapter moved';
  assert (select ch.index from story_sessions ss join scenes sc on sc.id = ss.current_scene_id join chapters ch on ch.id = sc.chapter_id where ss.id = s) = 2, 'new scene in chapter 2';
  assert (select count(*) from story_memories where session_id = s and kind = 'milestone' and content like 'Chapter 1, "First impressions"%') = 1, 'milestone memory';
end $$;

-- Turn 5: how cast members feel about each other
select public.apply_story_turn((select v from ids where k='st'), 4, jsonb_build_object(
  'turn', 5, 'locationId', (select v from ids where k='l2'),
  'beats', jsonb_build_array(jsonb_build_object('kind', 'narration', 'content', 'Ren watches.')),
  'choices', jsonb_build_array('a', 'b'),
  'npcRelationshipChanges', jsonb_build_array(
    jsonb_build_object('fromId', (select v from ids where k='c2'), 'toId', (select v from ids where k='c1'), 'dimension', 'jealousy', 'amount', 40, 'reason', 'saw them together'),
    jsonb_build_object('fromId', (select v from ids where k='c2'), 'toId', (select v from ids where k='c1'), 'dimension', 'friendship', 'amount', -3, 'reason', 'cooling'),
    jsonb_build_object('fromId', (select v from ids where k='c1'), 'toId', (select v from ids where k='c1'), 'dimension', 'trust', 'amount', 5, 'reason', 'self'))));
do $$ declare s uuid := (select v from ids where k='st'); begin
  assert (select count(*) from relationship_states where session_id = s and target_character_id is not null) = 1, 'one directed pair';
  assert (select jealousy from relationship_states where session_id = s and subject_character_id = (select v from ids where k='c2')) = 15, 'clamped';
  assert (select friendship from relationship_states where session_id = s and subject_character_id = (select v from ids where k='c2')) = -3, 'second dimension';
  assert (select trust from relationship_states where session_id = s and target_character_id is null) = -15, 'protagonist relationship untouched';
  assert (select count(*) from relationship_events where session_id = s and reason = 'saw them together') = 1, 'reason saved';
end $$;

-- Turn 6: Ren hears a slanted version of the first meeting; Hikari's witnessing can't be downgraded
select public.apply_story_turn((select v from ids where k='st'), 5, jsonb_build_object(
  'turn', 6, 'locationId', (select v from ids where k='l2'),
  'beats', jsonb_build_array(jsonb_build_object('kind', 'narration', 'content', 'Whispers.')),
  'choices', jsonb_build_array('a', 'b'),
  'knowledgeUpdates', jsonb_build_array(
    jsonb_build_object('eventId', (select id from story_events where session_id = (select v from ids where k='st') and title = 'First meeting'),
      'characterId', (select v from ids where k='c2'), 'how', 'rumor', 'believedVersion', 'Aoi insulted Hikari'),
    jsonb_build_object('eventId', (select id from story_events where session_id = (select v from ids where k='st') and title = 'First meeting'),
      'characterId', (select v from ids where k='c1'), 'how', 'told', 'believedVersion', 'nope'),
    jsonb_build_object('eventId', gen_random_uuid(), 'characterId', (select v from ids where k='c2'), 'how', 'told'))));
do $$ declare s uuid := (select v from ids where k='st'); begin
  assert (select believed_version from event_knowledge k join story_events e on e.id = k.event_id
          where e.session_id = s and k.character_id = (select v from ids where k='c2')) = 'Aoi insulted Hikari', 'rumor stored';
  assert (select how from event_knowledge k join story_events e on e.id = k.event_id
          where e.session_id = s and k.character_id = (select v from ids where k='c1')) = 'witnessed', 'witness kept';
  assert (select count(*) from event_knowledge k join story_events e on e.id = k.event_id where e.session_id = s) = 2, 'unknown event ignored';
end $$;

-- Branch: an exact copy that then evolves independently
insert into ids select 'br', public.branch_story((select v from ids where k='st'), 'Seiran (branch)');
do $$ declare a uuid := (select v from ids where k='st'); b uuid := (select v from ids where k='br'); begin
  assert (select parent_session_id from story_sessions where id = b) = a, 'parent recorded';
  assert (select turn from story_sessions where id = b) = 6, 'same turn';
  assert (select pending_choices from story_sessions where id = b) = (select pending_choices from story_sessions where id = a), 'same choices';
  assert (select count(*) from dialogue_messages where session_id = b) = (select count(*) from dialogue_messages where session_id = a), 'messages copied';
  assert (select count(*) from chapters where session_id = b) = 2, 'chapters copied';
  assert (select c.index from story_sessions ss join chapters c on c.id = ss.current_chapter_id where ss.id = b) = 2, 'current chapter mapped';
  assert (select sc.session_id from story_sessions ss join scenes sc on sc.id = ss.current_scene_id where ss.id = b) = b, 'current scene belongs to branch';
  assert not exists (select 1 from dialogue_messages m join scenes sc on sc.id = m.scene_id where m.session_id = b and sc.session_id <> b), 'messages point at branch scenes';
  assert (select trust from relationship_states where session_id = b and target_character_id is null) = -15, 'relationship copied';
  assert (select jealousy from relationship_states where session_id = b and target_character_id is not null) = 15, 'pair copied';
  assert (select count(*) from relationship_events re join relationship_states rs on rs.id = re.relationship_id where re.session_id = b and rs.session_id = b) = 4, 'reasons copied and remapped';
  assert (select count(*) from event_knowledge k join story_events e on e.id = k.event_id where e.session_id = b) = 2, 'knowledge copied';
  assert (select count(*) from character_memories where session_id = b) = (select count(*) from character_memories where session_id = a), 'character memories copied';
  assert (select count(*) from story_memories where session_id = b) = (select count(*) from story_memories where session_id = a), 'story memories copied';
  assert (select count(*) from story_flags where session_id = b) = 1, 'flags copied';
  assert (select status from pending_consequences where session_id = b) = 'fired', 'consequences copied';
end $$;
select public.apply_story_turn((select v from ids where k='br'), 6, jsonb_build_object(
  'turn', 7, 'locationId', (select v from ids where k='l1'),
  'beats', jsonb_build_array(jsonb_build_object('kind', 'narration', 'content', 'A different path.')),
  'choices', jsonb_build_array('x', 'y'),
  'relationshipChanges', jsonb_build_array(jsonb_build_object('characterId', (select v from ids where k='c1'), 'dimension', 'trust', 'amount', 10, 'reason', 'branch'))));
do $$ begin
  assert (select turn from story_sessions where id = (select v from ids where k='st')) = 6, 'original untouched by branch turn';
  assert (select trust from relationship_states where session_id = (select v from ids where k='st') and target_character_id is null) = -15, 'original relationship untouched';
  assert (select trust from relationship_states where session_id = (select v from ids where k='br') and target_character_id is null) = -5, 'branch moved on';
end $$;

-- Branching from the turn that closed a chapter keeps the chapter it opened
insert into ids select 'bc', public.branch_story((select v from ids where k='st'), 'After chapter 1', 4);
do $$ declare b uuid := (select v from ids where k='bc'); begin
  assert (select count(*) from chapters where session_id = b) = 2, 'new chapter copied';
  assert (select c.index from story_sessions ss join chapters c on c.id = ss.current_chapter_id where ss.id = b) = 2, 'current chapter is the new one';
  assert (select ch.index from story_sessions ss join scenes sc on sc.id = ss.current_scene_id join chapters ch on ch.id = sc.chapter_id where ss.id = b) = 2, 'current scene in the new chapter';
end $$;
select public.apply_story_turn((select v from ids where k='bc'), 4, jsonb_build_object(
  'turn', 5, 'locationId', (select v from ids where k='l2'),
  'beats', jsonb_build_array(jsonb_build_object('kind', 'narration', 'content', 'Chapter 2 is short.')),
  'choices', jsonb_build_array('a', 'b'),
  'chapterEnd', jsonb_build_object('title', 'Second', 'summary', 'Quick.')));
do $$ begin
  assert (select count(*) from chapters where session_id = (select v from ids where k='bc')) = 3, 'branch closes its chapter 2';
end $$;

-- Endings: the branch ends at turn 8; no more turns; branches keep or reopen it
select public.apply_story_turn((select v from ids where k='br'), 7, jsonb_build_object(
  'turn', 8, 'locationId', (select v from ids where k='l1'),
  'beats', jsonb_build_array(jsonb_build_object('kind', 'narration', 'content', 'And so it ends.')),
  'choices', jsonb_build_array('x', 'y'),
  'ending', jsonb_build_object('title', 'Hikari: Together', 'kind', 'happy', 'epilogue', 'Years later, still friends.')));
do $$ declare b uuid := (select v from ids where k='br'); begin
  assert (select status from story_sessions where id = b) = 'completed', 'story completed';
  assert (select ending_key from story_sessions where id = b) = 'happy', 'ending key';
  assert (select ending ->> 'title' from story_sessions where id = b) = 'Hikari: Together', 'ending title';
  assert (select (ending ->> 'turn')::int from story_sessions where id = b) = 8, 'ending turn';
  assert (select pending_choices from story_sessions where id = b) = '[]'::jsonb, 'no choices after the end';
  assert (select c.status from chapters c join story_sessions s on s.current_chapter_id = c.id where s.id = b) = 'completed', 'last chapter closed';
  assert (select count(*) from story_memories where session_id = b and kind = 'milestone' and importance = 10) = 1, 'ending memory';
  assert (select state -> 'session' ->> 'status' from story_turn_states where session_id = b and turn = 8) = 'completed', 'snapshot knows it ended';
  assert (select status from story_sessions where id = (select v from ids where k='st')) = 'active', 'original still active';
end $$;
do $$ begin
  perform public.apply_story_turn((select v from ids where k='br'), 8, '{"turn":9}');
  assert false, 'played past the ending';
exception when raise_exception then null; end $$;
do $$ begin
  perform public.apply_story_turn((select v from ids where k='st'), 6, jsonb_build_object('turn', 7,
    'ending', jsonb_build_object('title', 'x', 'kind', 'weird', 'epilogue', '')));
  assert false, 'bad ending kind accepted';
exception when invalid_parameter_value then null; end $$;
insert into ids select 'be', public.branch_story((select v from ids where k='br'), 'Ended copy');
insert into ids select 'b7', public.branch_story((select v from ids where k='br'), 'Before the end', 7);
do $$ begin
  assert (select status from story_sessions where id = (select v from ids where k='be')) = 'completed', 'full copy stays ended';
  assert (select ending ->> 'kind' from story_sessions where id = (select v from ids where k='be')) = 'happy', 'full copy keeps the ending';
  assert (select status from story_sessions where id = (select v from ids where k='b7')) = 'active', 'earlier branch reopens';
  assert (select ending from story_sessions where id = (select v from ids where k='b7')) is null, 'earlier branch has no ending';
  assert (select ending_key from story_sessions where id = (select v from ids where k='b7')) is null, 'earlier branch has no ending key';
end $$;

-- Branch from an earlier turn: the story as it was right after turn 2
insert into ids select 'b2', public.branch_story((select v from ids where k='st'), 'Seiran (turn 2)', 2);
do $$ declare a uuid := (select v from ids where k='st'); b uuid := (select v from ids where k='b2'); begin
  assert (select turn from story_sessions where id = b) = 2, 'rewound to turn 2';
  assert (select pending_choices from story_sessions where id = b) = '["Apologise", "Leave"]'::jsonb, 'turn 2 choices';
  assert (select current_location_id from story_sessions where id = b) = (select v from ids where k='l2'), 'turn 2 location';
  assert (select max(turn) from dialogue_messages where session_id = b) = 2, 'later lines dropped';
  assert (select message_count from story_sessions where id = b) = 4, 'message count as of turn 2';
  assert (select count(*) from chapters where session_id = b) = 1, 'chapter 2 did not exist yet';
  assert (select status from chapters where session_id = b) = 'active', 'chapter 1 reopened';
  assert (select title from chapters where session_id = b) = 'Chapter 1', 'chapter title as of turn 2';
  assert (select c.index from story_sessions ss join chapters c on c.id = ss.current_chapter_id where ss.id = b) = 1, 'current chapter 1';
  assert (select sc.session_id from story_sessions ss join scenes sc on sc.id = ss.current_scene_id where ss.id = b) = b, 'current scene in branch';
  assert (select count(*) from scenes where session_id = b) = 2, 'scenes as of turn 2';
  assert (select status from pending_consequences where session_id = b) = 'pending', 'consequence not fired yet';
  assert (select count(*) from relationship_states where session_id = b and target_character_id is not null) = 0, 'no character pair yet';
  assert (select trust from relationship_states where session_id = b) = -15, 'turn 2 relationship';
  assert (select count(*) from relationship_events where session_id = b) = 2, 'turn 2 reasons only';
  assert (select count(*) from story_memories where session_id = b and kind = 'milestone') = 0, 'no chapter memory yet';
  assert (select count(*) from story_memories where session_id = b and kind = 'decision') = 1, 'decision kept';
  assert (select value from story_flags where session_id = b and key = 'met_hikari') = '"twice"'::jsonb, 'turn 2 flags';
  assert (select max(turn) from story_turn_states where session_id = b) = 2, 'snapshots up to turn 2';
  assert (select turn from story_sessions where id = a) = 6, 'original untouched';
  assert (select count(*) from event_knowledge k join story_events e on e.id = k.event_id where e.session_id = b) = 1, 'later rumor not in the turn-2 branch';
end $$;
-- and it plays on from there
select public.apply_story_turn((select v from ids where k='b2'), 2, jsonb_build_object(
  'turn', 3, 'locationId', (select v from ids where k='l1'),
  'beats', jsonb_build_array(jsonb_build_object('kind', 'narration', 'content', 'This time, you apologise.')),
  'choices', jsonb_build_array('a', 'b')));
do $$ begin
  assert (select turn from story_sessions where id = (select v from ids where k='b2')) = 3, 'branch plays on';
  assert (select count(*) from scenes where session_id = (select v from ids where k='b2')) = 3, 'new scene for the move';
end $$;
-- turns that don't exist are refused
do $$ begin
  perform public.branch_story((select v from ids where k='st'), 'x', 9);
  assert false, 'branched from the future';
exception when raise_exception then null; end $$;

-- Memory consolidation on the turn-2 branch (now at turn 3): three old minor memories merge into one
-- (as if saved during turn 1: same transaction time as that turn)
insert into character_memories (session_id, character_id, owner_id, content, importance, scene_index, created_at)
select (select v from ids where k='b2'), (select v from ids where k='c1'), '00000000-0000-0000-0000-0000000000c1', 'small moment ' || i, 2, 1,
       (select max(created_at) from dialogue_messages where session_id = (select v from ids where k='b2') and turn = 1)
from generate_series(1, 3) i;
select public.apply_story_turn((select v from ids where k='b2'), 3, jsonb_build_object(
  'turn', 4, 'locationId', (select v from ids where k='l1'),
  'beats', jsonb_build_array(jsonb_build_object('kind', 'narration', 'content', 'Time passes.')),
  'choices', jsonb_build_array('a', 'b'),
  'consolidation', jsonb_build_object('characterId', (select v from ids where k='c1'), 'content', 'Hikari remembers three small moments.',
    'importance', 3, 'aboutProtagonist', true, 'keywords', jsonb_build_array('moments'),
    'memoryIds', (select jsonb_agg(id) from character_memories where session_id = (select v from ids where k='b2') and content like 'small moment %'))));
do $$ declare b uuid := (select v from ids where k='b2'); v_sum uuid; begin
  select id into v_sum from character_memories where session_id = b and content = 'Hikari remembers three small moments.';
  assert v_sum is not null, 'summary memory saved';
  assert (select scene_index from character_memories where id = v_sum) = 4, 'summary stamped with the turn';
  assert (select count(*) from character_memories where session_id = b and content like 'small moment %' and not is_active and superseded_by = v_sum and superseded_turn = 4) = 3, 'originals kept, inactive';
end $$;
-- a consolidation naming another character's or an inactive memory is ignored
select public.apply_story_turn((select v from ids where k='b2'), 4, jsonb_build_object(
  'turn', 5, 'locationId', (select v from ids where k='l1'),
  'beats', jsonb_build_array(jsonb_build_object('kind', 'narration', 'content', 'More time.')),
  'choices', jsonb_build_array('a', 'b'),
  'consolidation', jsonb_build_object('characterId', (select v from ids where k='c1'), 'content', 'bogus',
    'memoryIds', (select jsonb_agg(id) from character_memories where session_id = (select v from ids where k='b2') and content like 'small moment %'))));
do $$ begin
  assert not exists (select 1 from character_memories where content = 'bogus'), 'invalid consolidation ignored';
end $$;
insert into ids select 'm3', public.branch_story((select v from ids where k='b2'), 'before the merge', 3);
insert into ids select 'm5', public.branch_story((select v from ids where k='b2'), 'after the merge');
do $$ begin
  assert (select count(*) from character_memories where session_id = (select v from ids where k='m3') and content like 'small moment %' and is_active) = 3, 'branch before the merge: originals active';
  assert not exists (select 1 from character_memories where session_id = (select v from ids where k='m3') and content like 'Hikari remembers three%'), 'branch before the merge: no summary';
  assert (select count(*) from character_memories where session_id = (select v from ids where k='m5') and content like 'small moment %' and not is_active and superseded_turn = 4) = 3, 'full copy keeps the merge';
  assert (select count(*) from character_memories where session_id = (select v from ids where k='m5') and content like 'Hikari remembers three%' and is_active) = 1, 'full copy has the summary';
end $$;

-- Character autonomy: goals, whereabouts and arrival lines (turn 6 of the turn-2 branch)
select public.apply_story_turn((select v from ids where k='b2'), 5, jsonb_build_object(
  'turn', 6, 'locationId', (select v from ids where k='l1'),
  'beats', jsonb_build_array(
    jsonb_build_object('kind', 'system', 'speakerId', (select v from ids where k='c2'), 'speakerName', 'Ren', 'content', 'Ren arrives: looking for Hikari'),
    jsonb_build_object('kind', 'narration', 'content', 'Ren waves.')),
  'choices', jsonb_build_array('a', 'b'),
  'presence', jsonb_build_array(jsonb_build_object('characterId', (select v from ids where k='c2'), 'isPresent', true)),
  'agendas', jsonb_build_array(
    jsonb_build_object('characterId', (select v from ids where k='c1'), 'goal', 'finish the budget', 'whereabouts', 'council room'),
    jsonb_build_object('characterId', (select v from ids where k='c2'), 'goal', '', 'whereabouts', ''))));
do $$ declare b uuid := (select v from ids where k='b2'); begin
  assert (select current_goals ->> 0 from character_states where session_id = b and character_id = (select v from ids where k='c1')) = 'finish the budget', 'goal saved';
  assert (select whereabouts from character_states where session_id = b and character_id = (select v from ids where k='c1')) = 'council room', 'whereabouts saved';
  assert (select count(*) from dialogue_messages where session_id = b and kind = 'system' and content like 'Ren arrives%') = 1, 'arrival line saved';
  assert (select state -> 'characters' @> jsonb_build_array(jsonb_build_object('whereabouts', 'council room')) from story_turn_states where session_id = b and turn = 6), 'snapshot has the goals';
end $$;
insert into ids select 'g5', public.branch_story((select v from ids where k='b2'), 'before the goals', 5);
do $$ begin
  assert (select whereabouts from character_states where session_id = (select v from ids where k='g5') and character_id = (select v from ids where k='c1')) = '', 'branch from before: no whereabouts';
end $$;

-- Save slots: the current point under a name; the turn comes from the database
insert into ids select 'sv', public.save_story_point((select v from ids where k='st'), '  ');
insert into ids select 'sv2', public.save_story_point((select v from ids where k='st'), 'Before the rumor spreads');
do $$ declare s uuid := (select v from ids where k='st'); begin
  assert (select name from story_saves where id = (select v from ids where k='sv')) = 'Turn 6', 'blank name becomes the turn';
  assert (select turn from story_saves where id = (select v from ids where k='sv2')) = 6, 'turn from the story';
  assert (select preview from story_saves where id = (select v from ids where k='sv2')) <> '', 'preview of the last line';
  assert (select count(*) from story_saves where session_id = s) = 2, 'two saves';
end $$;
do $$ begin
  perform public.save_story_point((select v from ids where k='br'), 'after the end');
  assert false, 'saved an ended story';
exception when raise_exception then null; end $$;
do $$ declare i int; begin
  for i in 1..28 loop perform public.save_story_point((select v from ids where k='st'), 'slot ' || i); end loop;
  begin
    perform public.save_story_point((select v from ids where k='st'), 'one too many');
    assert false, 'more than 30 saves';
  exception when program_limit_exceeded then null; end;
  delete from story_saves where session_id = (select v from ids where k='st') and name like 'slot %';
end $$;

-- Another user can't read or write this story
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000c2';
do $$ begin
  assert (select count(*) from story_sessions) = 0, 'B sees no sessions';
  assert (select count(*) from dialogue_messages) = 0, 'B sees no messages';
  assert (select count(*) from story_saves) = 0, 'B sees no saves';
  begin
    perform public.save_story_point((select v from ids where k='st'), 'mine');
    assert false, 'B saved A story';
  exception when no_data_found then null; end;
  begin
    perform public.apply_story_turn((select v from ids where k='st'), 6, '{"turn":7}');
    assert false, 'B wrote to A story';
  exception when no_data_found then null; end;
  begin
    perform public.branch_story((select v from ids where k='st'), 'mine');
    assert false, 'B branched A story';
  exception when no_data_found then null; end;
end $$;

set role postgres;
do $$ begin
  assert (select turn from story_sessions where id = (select v from ids where k='st')) = 6, 'A story untouched';
end $$;

\echo 'Story tests passed'
