-- =============================================================================
-- Save slots: a named point in a story (its turn). Loading a save branches
-- the story from that turn, so loading never overwrites anything.
-- =============================================================================

create table public.story_saves (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  owner_id uuid not null references auth.users (id) on delete cascade,
  turn int not null check (turn >= 1),
  name text not null check (char_length(name) between 1 and 80),
  preview text not null default '' check (char_length(preview) <= 300),
  created_at timestamptz not null default now(),
  foreign key (session_id, owner_id) references public.story_sessions (id, owner_id) on delete cascade
);
create index story_saves_session_idx on public.story_saves (session_id, created_at desc);
alter table public.story_saves enable row level security;
create policy story_saves_owner_all on public.story_saves for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
grant select, insert, update, delete on public.story_saves to authenticated;

-- Saves the story's current point under a name. The turn and preview come
-- from the database, never from the client.
create or replace function public.save_story_point(p_session uuid, p_name text)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_sess story_sessions%rowtype;
  v_id uuid;
  v_name text := left(trim(coalesce(p_name, '')), 80);
begin
  select * into v_sess from story_sessions where id = p_session and owner_id = v_uid;
  if not found then raise exception 'story not found' using errcode = 'P0002'; end if;
  if v_sess.status <> 'active' then raise exception 'This story has ended, so there is nothing to save.' using errcode = 'P0001'; end if;
  if v_sess.turn < 1 then raise exception 'Begin the story before saving.' using errcode = 'P0001'; end if;
  if (select count(*) from story_saves where session_id = p_session) >= 30 then
    raise exception 'A story can have up to 30 saves. Delete one first.' using errcode = '54000';
  end if;
  if v_name = '' then v_name := format('Turn %s', v_sess.turn); end if;
  insert into story_saves (session_id, owner_id, turn, name, preview)
  values (p_session, v_uid, v_sess.turn, v_name,
          left(coalesce((select coalesce(speaker_name || ': ', '') || content from dialogue_messages
                         where session_id = p_session and kind in ('dialogue', 'narration')
                         order by seq desc limit 1), ''), 300))
  returning id into v_id;
  return v_id;
end $$;
grant execute on function public.save_story_point(uuid, text) to authenticated;
