-- Mapy: úložiště myšlenkových map (samostatné, v projektu Snelda).
-- Vytváří JEN novou tabulku mm_workspaces a funkce mm_load / mm_save.
-- Na žádné existující tabulky, funkce ani nastavení nesahá.
--
-- Přístup: tabulka je pro anon/authenticated úplně zavřená (RLS bez politik + revoke).
-- Klient smí volat jen dvě funkce. Ty ověřují tajný klíč (z odkazu), velikost dat,
-- limit zápisů za minutu a celkový počet pracovních prostorů.
-- V databázi je uložen jen SHA-256 hash klíče, ne klíč samotný.

create table if not exists public.mm_workspaces (
  key_hash    text primary key,
  data        jsonb       not null default '{}'::jsonb,
  rev         bigint      not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  win_start   timestamptz not null default now(),
  win_writes  integer     not null default 0
);

alter table public.mm_workspaces enable row level security;
revoke all on public.mm_workspaces from anon, authenticated, public;

create or replace function public.mm_key_hash(p_key text)
returns text
language plpgsql
immutable
set search_path = pg_catalog
as $$
begin
  if p_key is null or p_key !~ '^[A-Za-z0-9_-]{32,64}$' then
    raise exception 'invalid key' using errcode = '22023';
  end if;
  return encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
end;
$$;
revoke all on function public.mm_key_hash(text) from public, anon, authenticated;

-- Načtení: vrací {rev, data, updated_at} nebo null, když prostor ještě neexistuje.
create or replace function public.mm_load(p_key text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  r public.mm_workspaces;
begin
  select * into r from public.mm_workspaces where key_hash = public.mm_key_hash(p_key);
  if not found then
    return null;
  end if;
  return jsonb_build_object('rev', r.rev, 'data', r.data, 'updated_at', r.updated_at);
end;
$$;

-- Uložení s kontrolou verze (optimistic concurrency).
-- Vrací {ok:true, rev} nebo {ok:false, reason:'conflict', rev, data} / {ok:false, reason:'rate'|'size'|'full'}.
create or replace function public.mm_save(p_key text, p_data jsonb, p_base_rev bigint)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  h text := public.mm_key_hash(p_key);
  r public.mm_workspaces;
  max_bytes constant integer := 4000000;   -- ~4 MB na pracovní prostor
  max_per_min constant integer := 60;      -- zápisů za minutu
  max_spaces constant integer := 25;       -- celkem pracovních prostorů
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if octet_length(p_data::text) > max_bytes then
    return jsonb_build_object('ok', false, 'reason', 'size');
  end if;

  select * into r from public.mm_workspaces where key_hash = h for update;

  if not found then
    if (select count(*) from public.mm_workspaces) >= max_spaces then
      return jsonb_build_object('ok', false, 'reason', 'full');
    end if;
    insert into public.mm_workspaces (key_hash, data, rev, win_start, win_writes)
    values (h, p_data, 1, now(), 1);
    return jsonb_build_object('ok', true, 'rev', 1);
  end if;

  if r.win_start < now() - interval '1 minute' then
    r.win_start := now();
    r.win_writes := 0;
  end if;
  if r.win_writes >= max_per_min then
    return jsonb_build_object('ok', false, 'reason', 'rate');
  end if;

  if coalesce(p_base_rev, -1) <> r.rev then
    return jsonb_build_object('ok', false, 'reason', 'conflict', 'rev', r.rev, 'data', r.data);
  end if;

  update public.mm_workspaces
     set data = p_data,
         rev = r.rev + 1,
         updated_at = now(),
         win_start = r.win_start,
         win_writes = r.win_writes + 1
   where key_hash = h;

  return jsonb_build_object('ok', true, 'rev', r.rev + 1);
end;
$$;

revoke all on function public.mm_load(text) from public;
revoke all on function public.mm_save(text, jsonb, bigint) from public;
grant execute on function public.mm_load(text) to anon;
grant execute on function public.mm_save(text, jsonb, bigint) to anon;
