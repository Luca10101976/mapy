-- Mapy: přílohy (obrázky, PDF, dokumenty) k položkám map.
-- Vytváří JEN novou tabulku mm_files a funkce mm_file_put / mm_file_get / mm_file_gc.
-- Na žádné existující tabulky Šneldy nesahá (jen přidá dva sloupce do vlastní tabulky mm_workspaces).
--
-- Přístup: tabulka je pro anon/authenticated zavřená (RLS bez politik + revoke).
-- Klient volá jen funkce; ty ověří tajný klíč, typ a velikost souboru,
-- limit nahrávání za minutu a pevné stropy místa, aby přílohy nemohly zaplnit databázi webu.

create table if not exists public.mm_files (
  key_hash    text        not null references public.mm_workspaces(key_hash) on delete cascade,
  id          text        not null,
  name        text        not null,
  mime        text        not null,
  size        integer     not null,
  data        bytea       not null,
  created_at  timestamptz not null default now(),
  primary key (key_hash, id)
);
alter table public.mm_files enable row level security;
revoke all on public.mm_files from anon, authenticated, public;

alter table public.mm_workspaces add column if not exists f_win_start  timestamptz not null default now();
alter table public.mm_workspaces add column if not exists f_win_writes integer     not null default 0;

-- Povolené typy: obrázky, PDF a běžné kancelářské soubory. Žádné HTML ani SVG (mohly by spustit skript).
create or replace function public.mm_file_mime_ok(p_mime text, p_data bytea)
returns boolean
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare head bytea := substring(p_data from 1 for 8);
begin
  if p_mime = 'image/jpeg' then return substring(head from 1 for 3) = '\xffd8ff'::bytea;
  elsif p_mime = 'image/png' then return head = '\x89504e470d0a1a0a'::bytea;
  elsif p_mime = 'image/gif' then return substring(head from 1 for 4) = '\x47494638'::bytea;
  elsif p_mime = 'image/webp' then return substring(head from 1 for 4) = '\x52494646'::bytea;
  elsif p_mime = 'application/pdf' then return substring(head from 1 for 4) = '\x25504446'::bytea;
  elsif p_mime in ('application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                   'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                   'application/vnd.openxmlformats-officedocument.presentationml.presentation')
    then return substring(head from 1 for 2) = '\x504b'::bytea;
  end if;
  return false;
end;
$$;
revoke all on function public.mm_file_mime_ok(text, bytea) from public, anon, authenticated;

create or replace function public.mm_file_put(p_key text, p_id text, p_name text, p_mime text, p_b64 text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  h text := public.mm_key_hash(p_key);
  r public.mm_workspaces;
  bin bytea;
  max_file   constant integer := 5000000;     -- 5 MB na soubor
  max_space  constant bigint  := 60000000;    -- 60 MB na pracovní prostor
  max_total  constant bigint  := 150000000;   -- 150 MB celkem (databáze webu zůstane volná)
  max_count  constant integer := 400;         -- souborů na prostor
  max_per_min constant integer := 30;         -- nahrání za minutu
begin
  if p_id is null or p_id !~ '^[A-Za-z0-9_-]{8,40}$' then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  if p_name is null or length(p_name) = 0 or length(p_name) > 200 then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  if p_b64 is null or length(p_b64) > 6800000 then return jsonb_build_object('ok', false, 'reason', 'size'); end if;
  begin
    bin := decode(p_b64, 'base64');
  exception when others then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end;
  if octet_length(bin) = 0 or octet_length(bin) > max_file then return jsonb_build_object('ok', false, 'reason', 'size'); end if;
  if not public.mm_file_mime_ok(p_mime, bin) then return jsonb_build_object('ok', false, 'reason', 'type'); end if;

  select * into r from public.mm_workspaces where key_hash = h for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'nospace'); end if;

  if exists (select 1 from public.mm_files where key_hash = h and id = p_id) then
    return jsonb_build_object('ok', true, 'id', p_id);
  end if;

  if r.f_win_start < now() - interval '1 minute' then r.f_win_start := now(); r.f_win_writes := 0; end if;
  if r.f_win_writes >= max_per_min then return jsonb_build_object('ok', false, 'reason', 'rate'); end if;

  if (select count(*) from public.mm_files where key_hash = h) >= max_count
     or coalesce((select sum(size) from public.mm_files where key_hash = h), 0) + octet_length(bin) > max_space
     or coalesce((select sum(size) from public.mm_files), 0) + octet_length(bin) > max_total then
    return jsonb_build_object('ok', false, 'reason', 'full');
  end if;

  insert into public.mm_files (key_hash, id, name, mime, size, data)
  values (h, p_id, p_name, p_mime, octet_length(bin), bin);
  update public.mm_workspaces set f_win_start = r.f_win_start, f_win_writes = r.f_win_writes + 1 where key_hash = h;
  return jsonb_build_object('ok', true, 'id', p_id);
end;
$$;

create or replace function public.mm_file_get(p_key text, p_id text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare f public.mm_files;
begin
  if p_id is null or p_id !~ '^[A-Za-z0-9_-]{8,40}$' then return null; end if;
  select * into f from public.mm_files where key_hash = public.mm_key_hash(p_key) and id = p_id;
  if not found then return null; end if;
  return jsonb_build_object('name', f.name, 'mime', f.mime, 'size', f.size, 'b64', encode(f.data, 'base64'));
end;
$$;

-- Úklid: smaže přílohy, na které už žádná mapa (ani v koši) neodkazuje a jsou starší než 2 dny.
create or replace function public.mm_file_gc(p_key text, p_keep text[])
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare n integer;
begin
  if p_keep is null or array_length(p_keep, 1) > 2000 then return 0; end if;
  delete from public.mm_files
   where key_hash = public.mm_key_hash(p_key)
     and created_at < now() - interval '2 days'
     and not (id = any (p_keep));
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.mm_file_put(text, text, text, text, text) from public;
revoke all on function public.mm_file_get(text, text) from public;
revoke all on function public.mm_file_gc(text, text[]) from public;
grant execute on function public.mm_file_put(text, text, text, text, text) to anon, authenticated;
grant execute on function public.mm_file_get(text, text) to anon, authenticated;
grant execute on function public.mm_file_gc(text, text[]) to anon, authenticated;
