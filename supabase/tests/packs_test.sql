-- Asset packs: save/replace, cascade on asset delete, cross-user isolation.
\set ON_ERROR_STOP on
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000d1'), ('00000000-0000-0000-0000-0000000000d2');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';

create temp table ids (k text primary key, v uuid);
insert into ids values ('c1', public.save_character(null, '{"name":"Hikari"}'));
insert into backgrounds (owner_id, name, storage_path) values (auth.uid(), 'Rooftop', 'x/bg.png');
insert into ids select 'bg', id from backgrounds where name = 'Rooftop';
insert into illustrations (owner_id, name, storage_path) values (auth.uid(), 'Confession', 'x/ill.png');
insert into ids select 'ill', id from illustrations where name = 'Confession';

insert into ids select 'p', public.save_asset_pack(null, jsonb_build_object('name', 'School pack', 'items', jsonb_build_array(
  jsonb_build_object('kind', 'character', 'id', (select v from ids where k='c1')),
  jsonb_build_object('kind', 'background', 'id', (select v from ids where k='bg')),
  jsonb_build_object('kind', 'illustration', 'id', (select v from ids where k='ill')))));
do $$ declare p uuid := (select v from ids where k='p'); begin
  assert (select count(*) from asset_pack_items where pack_id = p) = 3, 'three items';
  assert (select position from asset_pack_items where pack_id = p and background_id is not null) = 2, 'order kept';
end $$;

-- Replace: rename and keep one item
select public.save_asset_pack((select v from ids where k='p'), jsonb_build_object('name', 'Rooftop pack', 'items', jsonb_build_array(
  jsonb_build_object('kind', 'background', 'id', (select v from ids where k='bg')))));
do $$ declare p uuid := (select v from ids where k='p'); begin
  assert (select name from asset_packs where id = p) = 'Rooftop pack', 'renamed';
  assert (select count(*) from asset_pack_items where pack_id = p) = 1, 'items replaced';
end $$;

-- Deleting an asset removes it from the pack, not the pack
delete from backgrounds where id = (select v from ids where k='bg');
do $$ declare p uuid := (select v from ids where k='p'); begin
  assert (select count(*) from asset_pack_items where pack_id = p) = 0, 'item cascaded';
  assert exists (select 1 from asset_packs where id = p), 'pack kept';
end $$;

-- Exactly one target per item
do $$ begin
  insert into asset_pack_items (pack_id, owner_id) values ((select v from ids where k='p'), auth.uid());
  assert false, 'empty item accepted';
exception when check_violation then null; end $$;

-- User B: can't see A's pack, can't put A's character in their own pack, can't edit A's pack
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d2';
do $$ begin
  assert (select count(*) from asset_packs) = 0, 'B sees no packs';
  begin
    perform public.save_asset_pack(null, jsonb_build_object('name', 'Steal', 'items', jsonb_build_array(
      jsonb_build_object('kind', 'character', 'id', (select v from ids where k='c1')))));
    assert false, 'B packed A character';
  exception when foreign_key_violation then null; end;
  begin
    perform public.save_asset_pack((select v from ids where k='p'), '{"name":"Mine"}');
    assert false, 'B edited A pack';
  exception when no_data_found then null; end;
end $$;

set role postgres;
do $$ begin
  assert (select name from asset_packs where id = (select v from ids where k='p')) = 'Rooftop pack', 'A pack untouched';
end $$;
\echo 'Asset pack tests passed'
