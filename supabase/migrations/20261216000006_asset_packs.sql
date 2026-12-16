-- =============================================================================
-- Reusable asset packs: named bundles of the user's own characters,
-- backgrounds and illustrations. Items only reference assets (no copies);
-- deleting an asset removes it from every pack (ON DELETE CASCADE).
-- =============================================================================

create table public.asset_packs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  description text not null default '' check (char_length(description) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);
create index asset_packs_owner_idx on public.asset_packs (owner_id, updated_at desc);
create trigger asset_packs_updated_at before update on public.asset_packs
  for each row execute function public.set_updated_at();

create table public.asset_pack_items (
  id uuid primary key default gen_random_uuid(),
  pack_id uuid not null,
  owner_id uuid not null references auth.users (id) on delete cascade,
  position int not null default 0,
  character_id uuid,
  background_id uuid,
  illustration_id uuid,
  foreign key (pack_id, owner_id) references public.asset_packs (id, owner_id) on delete cascade,
  foreign key (character_id, owner_id) references public.characters (id, owner_id) on delete cascade,
  foreign key (background_id, owner_id) references public.backgrounds (id, owner_id) on delete cascade,
  foreign key (illustration_id, owner_id) references public.illustrations (id, owner_id) on delete cascade,
  check (num_nonnulls(character_id, background_id, illustration_id) = 1)
);
create index asset_pack_items_pack_idx on public.asset_pack_items (pack_id, position);
create unique index asset_pack_items_unique on public.asset_pack_items
  (pack_id, coalesce(character_id, background_id, illustration_id));

do $$
declare t text;
begin
  foreach t in array array['asset_packs', 'asset_pack_items'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated
         using (owner_id = (select auth.uid()))
         with check (owner_id = (select auth.uid()))',
      t || '_owner_all', t);
  end loop;
end $$;

-- Creates (p_id null) or replaces a pack and its items in one transaction.
create or replace function public.save_asset_pack(p_id uuid, p jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid := p_id;
begin
  if v_uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if v_id is null then
    if (select count(*) from asset_packs where owner_id = v_uid) >= 100 then
      raise exception 'You can have up to 100 packs.' using errcode = '54000';
    end if;
    insert into asset_packs (owner_id, name, description)
    values (v_uid, p ->> 'name', coalesce(p ->> 'description', ''))
    returning id into v_id;
  else
    update asset_packs set name = p ->> 'name', description = coalesce(p ->> 'description', '')
    where id = v_id and owner_id = v_uid;
    if not found then raise exception 'pack not found' using errcode = 'P0002'; end if;
    delete from asset_pack_items where pack_id = v_id;
  end if;

  insert into asset_pack_items (pack_id, owner_id, position, character_id, background_id, illustration_id)
  select v_id, v_uid, ord::int,
         case when i ->> 'kind' = 'character' then (i ->> 'id')::uuid end,
         case when i ->> 'kind' = 'background' then (i ->> 'id')::uuid end,
         case when i ->> 'kind' = 'illustration' then (i ->> 'id')::uuid end
  from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) with ordinality as t(i, ord)
  where i ->> 'kind' in ('character', 'background', 'illustration');
  return v_id;
end $$;

grant select, insert, update, delete on public.asset_packs, public.asset_pack_items to authenticated;
grant execute on function public.save_asset_pack(uuid, jsonb) to authenticated;
