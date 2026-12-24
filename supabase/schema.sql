-- Daily Dial: one table holds every record as JSON, scoped to its owner.
-- Run this once in the Supabase SQL editor (project region: EU, e.g. Frankfurt).

create sequence if not exists public.records_seq;

create table if not exists public.records (
  user_id    uuid    not null default auth.uid() references auth.users (id) on delete cascade,
  kind       text    not null check (kind in ('contacts','lists','calls','plans','settings','sessions')),
  id         text    not null,
  data       jsonb   not null,
  updated_at text    not null,
  deleted    boolean not null default false,
  seq        bigint  not null default nextval('public.records_seq'),
  primary key (user_id, kind, id)
);

create index if not exists records_user_seq on public.records (user_id, seq);

-- Every change gets a new sequence number so other devices can pull "everything after N".
create or replace function public.records_bump_seq() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- An older copy (a phone that was offline) never replaces a newer one.
  if new.updated_at collate "C" < old.updated_at collate "C" then
    return null;
  end if;
  new.seq := nextval('public.records_seq');
  return new;
end $$;

drop trigger if exists records_bump_seq on public.records;
create trigger records_bump_seq before update on public.records
for each row execute function public.records_bump_seq();

-- Row-level security: each signed-in user sees and changes only their own rows.
alter table public.records enable row level security;

drop policy if exists "own rows: select" on public.records;
drop policy if exists "own rows: insert" on public.records;
drop policy if exists "own rows: update" on public.records;
drop policy if exists "own rows: delete" on public.records;

create policy "own rows: select" on public.records for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "own rows: insert" on public.records for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "own rows: update" on public.records for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows: delete" on public.records for delete to authenticated
  using ((select auth.uid()) = user_id);

grant usage on sequence public.records_seq to authenticated;
