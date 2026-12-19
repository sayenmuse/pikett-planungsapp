-- ============================================================================
-- Pikett-Planungsapp – Supabase-Schema (Team-Datenbank)
-- ============================================================================
-- Ausführen: Supabase Dashboard → SQL Editor → New query → dieses Skript
-- vollständig einfügen → Run. Das Skript ist idempotent, d. h. es kann
-- gefahrlos mehrfach ausgeführt werden (z. B. nach einem Update).
--
-- Datenmodell passend zur bestehenden App (app.js):
--   people      { id, name, role, weight, active, color }
--   assignments { id, date, personId, slot, locked }
--   blocks      { id, personId, start, end, reason, note }
--   swaps       { id, fromId, toId, status, created, note }
--   settings    { preset, peoplePerDay, weekends, minRestDays, maxPerPerson,
--                 fairness, weekendBalance, avoidConsecutive, blockDays,
--                 onlyWeekends, weekdaysOnly, theme }
-- In der Datenbank werden snake_case-Namen verwendet (person_id, start_date …).
--
-- Sicherheit: Row Level Security (RLS) ist auf allen Tabellen aktiv.
-- Nur Teammitglieder sehen Teamdaten. Admins dürfen alles im Team ändern.
-- Mitglieder dürfen nur ihre eigenen Sperrtage und Tauschanfragen pflegen.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- Tabellen
-- ----------------------------------------------------------------------------

-- Profil pro angemeldetem Benutzer (wird per Trigger automatisch angelegt)
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  email        text not null default '',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Ein Team (z. B. "Pikett-Team Technik"). invite_code zum Beitreten per Code.
create table if not exists public.teams (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(trim(name)) between 1 and 120),
  invite_code text not null unique
              default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Personen im Plan (können auch ohne Login existieren, z. B. vom Admin angelegt)
create table if not exists public.people (
  id         uuid primary key default gen_random_uuid(),
  team_id    uuid not null references public.teams (id) on delete cascade,
  name       text not null check (char_length(trim(name)) between 1 and 120),
  role       text not null default '',
  weight     integer not null default 100 check (weight between 1 and 200), -- Pensum in %
  active     boolean not null default true,
  color      text not null default '#6366f1' check (color ~ '^#[0-9a-fA-F]{6}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, team_id) -- für zusammengesetzte FKs (Person gehört zum selben Team)
);

-- Mitgliedschaft: welcher Login gehört zu welchem Team, mit welcher Rolle.
-- person_id verknüpft den Login optional mit einer Person im Plan
-- (darüber erkennen die Policies "eigene" Sperrtage/Tauschanfragen).
create table if not exists public.team_members (
  id         uuid primary key default gen_random_uuid(),
  team_id    uuid not null references public.teams (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       text not null default 'member' check (role in ('admin', 'member')),
  person_id  uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (team_id, user_id),
  foreign key (person_id, team_id) references public.people (id, team_id)
    on delete set null
);

-- Dienste (Pikett-Einteilungen)
create table if not exists public.assignments (
  id         uuid primary key default gen_random_uuid(),
  team_id    uuid not null references public.teams (id) on delete cascade,
  person_id  uuid not null,
  date       date not null,
  slot       integer not null default 0 check (slot >= 0), -- 0 = Haupt, 1 = Backup …
  locked     boolean not null default false,              -- fixiert (Auto-Planung respektiert)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, team_id),
  unique (team_id, date, person_id), -- eine Person max. 1 Dienst pro Tag
  unique (team_id, date, slot),      -- ein Slot pro Tag nur einmal vergeben
  foreign key (person_id, team_id) references public.people (id, team_id)
    on delete cascade
);

-- Sperrtage / Abwesenheiten pro Person
create table if not exists public.blocks (
  id         uuid primary key default gen_random_uuid(),
  team_id    uuid not null references public.teams (id) on delete cascade,
  person_id  uuid not null,
  start_date date not null,
  end_date   date not null,
  reason     text not null default 'Sonstiges'
             check (reason in ('Ferien', 'Krank', 'Wunschfrei', 'Sonstiges')),
  note       text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date),
  foreign key (person_id, team_id) references public.people (id, team_id)
    on delete cascade
);

-- Tauschanfragen zwischen zwei Diensten
create table if not exists public.swap_requests (
  id                 uuid primary key default gen_random_uuid(),
  team_id            uuid not null references public.teams (id) on delete cascade,
  from_assignment_id uuid not null,
  to_assignment_id   uuid not null,
  status             text not null default 'pending'
                     check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  note               text not null default '',
  requested_by       uuid references auth.users (id) on delete set null,
  decided_by         uuid references auth.users (id) on delete set null,
  decided_at         timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (from_assignment_id <> to_assignment_id),
  foreign key (from_assignment_id, team_id)
    references public.assignments (id, team_id) on delete cascade,
  foreign key (to_assignment_id, team_id)
    references public.assignments (id, team_id) on delete cascade
);

-- Einstellungen pro Team (genau eine Zeile pro Team; Spalten = settings der App)
create table if not exists public.team_settings (
  team_id          uuid primary key references public.teams (id) on delete cascade,
  preset           text not null default 'wochenpikett',
  people_per_day   integer not null default 1 check (people_per_day between 1 and 10),
  weekends         boolean not null default true,
  min_rest_days    integer not null default 0 check (min_rest_days between 0 and 60),
  max_per_person   integer not null default 0 check (max_per_person >= 0), -- 0 = kein Limit
  fairness         boolean not null default true,
  weekend_balance  boolean not null default true,
  avoid_consecutive boolean not null default true,
  block_days       integer not null default 7 check (block_days between 1 and 60),
  only_weekends    boolean not null default false,
  weekdays_only    boolean not null default false,
  theme            text not null default 'auto' check (theme in ('auto', 'light', 'dark')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- Aktivitätsprotokoll (wer hat was geändert) – nur Anhängen, kein Ändern/Löschen
create table if not exists public.activity_log (
  id         uuid primary key default gen_random_uuid(),
  team_id    uuid not null references public.teams (id) on delete cascade,
  actor_id   uuid references auth.users (id) on delete set null,
  action     text not null check (char_length(action) between 1 and 80),
  details    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Migration für ältere Schema-Versionen: fehlende Spalten nachrüsten
-- (create table if not exists ergänzt keine Spalten in bestehenden Tabellen)
alter table public.activity_log add column if not exists actor_id   uuid references auth.users (id) on delete set null;
alter table public.activity_log add column if not exists action     text;
alter table public.activity_log add column if not exists details    jsonb not null default '{}'::jsonb;
alter table public.activity_log add column if not exists created_at timestamptz not null default now();
alter table public.activity_log add column if not exists updated_at timestamptz not null default now();

-- Indizes für die häufigsten Abfragen
create index if not exists idx_team_members_user   on public.team_members (user_id);
create index if not exists idx_team_members_team   on public.team_members (team_id);
create index if not exists idx_people_team         on public.people (team_id);
create index if not exists idx_assignments_team_date on public.assignments (team_id, date);
create index if not exists idx_assignments_person  on public.assignments (person_id);
create index if not exists idx_blocks_team_range   on public.blocks (team_id, start_date, end_date);
create index if not exists idx_blocks_person       on public.blocks (person_id);
create index if not exists idx_swaps_team_status   on public.swap_requests (team_id, status);
create index if not exists idx_activity_team_time  on public.activity_log (team_id, created_at desc);

-- ----------------------------------------------------------------------------
-- Hilfsfunktionen für RLS (security definer, fester search_path,
-- damit keine Policy-Rekursion entsteht)
-- ----------------------------------------------------------------------------

create or replace function public.is_team_member(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.team_members
    where team_id = p_team_id and user_id = auth.uid()
  );
$$;

create or replace function public.is_team_admin(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.team_members
    where team_id = p_team_id and user_id = auth.uid() and role = 'admin'
  );
$$;

-- Die mit dem eigenen Login verknüpfte Person in diesem Team (oder null)
create or replace function public.my_person_id(p_team_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select person_id from public.team_members
  where team_id = p_team_id and user_id = auth.uid()
  limit 1;
$$;

revoke all on function public.is_team_member(uuid) from public;
revoke all on function public.is_team_admin(uuid) from public;
revoke all on function public.my_person_id(uuid) from public;
grant execute on function public.is_team_member(uuid) to authenticated;
grant execute on function public.is_team_admin(uuid) to authenticated;
grant execute on function public.my_person_id(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- RPCs: Team erstellen / per Code beitreten / Mitglied per E-Mail hinzufügen
-- (security definer, weil der erste Admin noch keine Mitgliedschaft hat)
-- ----------------------------------------------------------------------------

-- Team anlegen: Ersteller wird Admin, Standard-Einstellungen werden erstellt.
-- Aufruf aus der App: supabase.rpc('create_team', { team_name: '…' })
create or replace function public.create_team(team_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_team_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Nicht angemeldet';
  end if;
  insert into public.teams (name, created_by)
  values (trim(team_name), auth.uid())
  returning id into v_team_id;

  insert into public.team_members (team_id, user_id, role)
  values (v_team_id, auth.uid(), 'admin');

  insert into public.team_settings (team_id) values (v_team_id);

  insert into public.activity_log (team_id, actor_id, action, details)
  values (v_team_id, auth.uid(), 'team_created',
          jsonb_build_object('name', trim(team_name)));

  return v_team_id;
end;
$$;

-- Team per Einladungscode beitreten (als Mitglied).
-- Aufruf: supabase.rpc('join_team', { code: 'AB12CD34' })
create or replace function public.join_team(code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_team_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Nicht angemeldet';
  end if;
  select id into v_team_id from public.teams
  where invite_code = upper(trim(code));
  if v_team_id is null then
    raise exception 'Ungültiger Einladungscode';
  end if;

  insert into public.team_members (team_id, user_id, role)
  values (v_team_id, auth.uid(), 'member')
  on conflict (team_id, user_id) do nothing;

  insert into public.activity_log (team_id, actor_id, action)
  values (v_team_id, auth.uid(), 'member_joined');

  return v_team_id;
end;
$$;

-- Mitglied per E-Mail hinzufügen (nur Admin; die Person muss sich vorher
-- mindestens einmal angemeldet haben, damit ein Profil existiert).
-- Aufruf: supabase.rpc('add_team_member_by_email',
--           { p_team_id: '…', p_email: '…', p_role: 'member', p_person_id: null })
create or replace function public.add_team_member_by_email(
  p_team_id uuid,
  p_email text,
  p_role text default 'member',
  p_person_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_member_id uuid;
begin
  if not public.is_team_admin(p_team_id) then
    raise exception 'Nur Admins dürfen Mitglieder hinzufügen';
  end if;
  if p_role not in ('admin', 'member') then
    raise exception 'Ungültige Rolle';
  end if;

  select id into v_user_id from public.profiles
  where lower(email) = lower(trim(p_email));
  if v_user_id is null then
    raise exception 'Kein Benutzer mit dieser E-Mail gefunden – die Person muss sich zuerst einmal anmelden';
  end if;

  insert into public.team_members (team_id, user_id, role, person_id)
  values (p_team_id, v_user_id, p_role, p_person_id)
  on conflict (team_id, user_id)
  do update set role = excluded.role, person_id = excluded.person_id
  returning id into v_member_id;

  return v_member_id;
end;
$$;

revoke all on function public.create_team(text) from public;
revoke all on function public.join_team(text) from public;
revoke all on function public.add_team_member_by_email(uuid, text, text, uuid) from public;
grant execute on function public.create_team(text) to authenticated;
grant execute on function public.join_team(text) to authenticated;
grant execute on function public.add_team_member_by_email(uuid, text, text, uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- Trigger: updated_at pflegen, Profil bei Registrierung anlegen,
-- letzten Admin schützen
-- ----------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'teams', 'people', 'team_members', 'assignments',
    'blocks', 'swap_requests', 'team_settings', 'activity_log'
  ] loop
    execute format('drop trigger if exists trg_%s_updated_at on public.%I', t, t);
    execute format(
      'create trigger trg_%s_updated_at before update on public.%I
         for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;

-- Profil automatisch anlegen, sobald sich jemand registriert
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'display_name',
             new.raw_user_meta_data ->> 'full_name',
             split_part(coalesce(new.email, ''), '@', 1)),
    coalesce(new.email, '')
  )
  on conflict (id) do update
    set email = excluded.email,
        display_name = case
          when public.profiles.display_name = '' then excluded.display_name
          else public.profiles.display_name
        end;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Profile für bereits existierende Benutzer nachtragen
insert into public.profiles (id, display_name, email)
select id,
       coalesce(raw_user_meta_data ->> 'display_name',
                raw_user_meta_data ->> 'full_name',
                split_part(coalesce(email, ''), '@', 1)),
       coalesce(email, '')
from auth.users
on conflict (id) do nothing;

-- Verhindern, dass ein Team ohne Admin dasteht
create or replace function public.guard_last_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Beim Löschen des ganzen Teams (Cascade) nicht blockieren
  if tg_op = 'DELETE'
     and not exists (select 1 from public.teams where id = old.team_id) then
    return old;
  end if;
  if old.role = 'admin'
     and (tg_op = 'DELETE' or new.role <> 'admin')
     and not exists (
       select 1 from public.team_members
       where team_id = old.team_id and role = 'admin' and id <> old.id
     ) then
    raise exception 'Der letzte Admin eines Teams kann nicht entfernt oder herabgestuft werden';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_last_admin on public.team_members;
create trigger trg_guard_last_admin
  before update or delete on public.team_members
  for each row execute function public.guard_last_admin();

-- ----------------------------------------------------------------------------
-- Row Level Security
-- ----------------------------------------------------------------------------

alter table public.profiles      enable row level security;
alter table public.teams         enable row level security;
alter table public.people        enable row level security;
alter table public.team_members  enable row level security;
alter table public.assignments   enable row level security;
alter table public.blocks        enable row level security;
alter table public.swap_requests enable row level security;
alter table public.team_settings enable row level security;
alter table public.activity_log  enable row level security;

-- Basisrechte für angemeldete Benutzer (RLS schränkt weiter ein).
-- Anonyme Besucher (anon) erhalten bewusst keine Rechte.
grant select, insert, update, delete on
  public.profiles, public.teams, public.people, public.team_members,
  public.assignments, public.blocks, public.swap_requests,
  public.team_settings, public.activity_log
to authenticated;

-- profiles: eigenes Profil sehen/bearbeiten; Profile von Teamkollegen sehen
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or exists (
      select 1
      from public.team_members me
      join public.team_members other on other.team_id = me.team_id
      where me.user_id = auth.uid() and other.user_id = profiles.id
    )
  );

drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles
  for insert to authenticated
  with check (id = auth.uid());

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- teams: Mitglieder sehen, Admins ändern/löschen.
-- Anlegen nur über create_team() (keine Insert-Policy nötig).
drop policy if exists teams_select on public.teams;
create policy teams_select on public.teams
  for select to authenticated
  using (public.is_team_member(id));

drop policy if exists teams_update on public.teams;
create policy teams_update on public.teams
  for update to authenticated
  using (public.is_team_admin(id))
  with check (public.is_team_admin(id));

drop policy if exists teams_delete on public.teams;
create policy teams_delete on public.teams
  for delete to authenticated
  using (public.is_team_admin(id));

-- team_members: Mitglieder sehen die Liste, Admins verwalten sie.
-- Beitreten per Code läuft über join_team(), Hinzufügen über
-- add_team_member_by_email() – direkte Inserts sind Admins vorbehalten.
drop policy if exists team_members_select on public.team_members;
create policy team_members_select on public.team_members
  for select to authenticated
  using (public.is_team_member(team_id));

drop policy if exists team_members_insert on public.team_members;
create policy team_members_insert on public.team_members
  for insert to authenticated
  with check (public.is_team_admin(team_id));

drop policy if exists team_members_update on public.team_members;
create policy team_members_update on public.team_members
  for update to authenticated
  using (public.is_team_admin(team_id))
  with check (public.is_team_admin(team_id));

drop policy if exists team_members_delete on public.team_members;
create policy team_members_delete on public.team_members
  for delete to authenticated
  using (public.is_team_admin(team_id));

-- people: Mitglieder lesen, Admins schreiben
drop policy if exists people_select on public.people;
create policy people_select on public.people
  for select to authenticated
  using (public.is_team_member(team_id));

drop policy if exists people_insert on public.people;
create policy people_insert on public.people
  for insert to authenticated
  with check (public.is_team_admin(team_id));

drop policy if exists people_update on public.people;
create policy people_update on public.people
  for update to authenticated
  using (public.is_team_admin(team_id))
  with check (public.is_team_admin(team_id));

drop policy if exists people_delete on public.people;
create policy people_delete on public.people
  for delete to authenticated
  using (public.is_team_admin(team_id));

-- assignments: Mitglieder lesen, Admins schreiben
-- (Auto-Planung und Drag & Drop sind damit Admin-Funktionen)
drop policy if exists assignments_select on public.assignments;
create policy assignments_select on public.assignments
  for select to authenticated
  using (public.is_team_member(team_id));

drop policy if exists assignments_insert on public.assignments;
create policy assignments_insert on public.assignments
  for insert to authenticated
  with check (public.is_team_admin(team_id));

drop policy if exists assignments_update on public.assignments;
create policy assignments_update on public.assignments
  for update to authenticated
  using (public.is_team_admin(team_id))
  with check (public.is_team_admin(team_id));

drop policy if exists assignments_delete on public.assignments;
create policy assignments_delete on public.assignments
  for delete to authenticated
  using (public.is_team_admin(team_id));

-- blocks (Sperrtage): Mitglieder lesen alle im Team;
-- schreiben darf der Admin alles, ein Mitglied nur die eigenen
-- (person_id = mit dem Login verknüpfte Person)
drop policy if exists blocks_select on public.blocks;
create policy blocks_select on public.blocks
  for select to authenticated
  using (public.is_team_member(team_id));

drop policy if exists blocks_insert on public.blocks;
create policy blocks_insert on public.blocks
  for insert to authenticated
  with check (
    public.is_team_admin(team_id)
    or (public.is_team_member(team_id)
        and person_id = public.my_person_id(team_id))
  );

drop policy if exists blocks_update on public.blocks;
create policy blocks_update on public.blocks
  for update to authenticated
  using (
    public.is_team_admin(team_id)
    or person_id = public.my_person_id(team_id)
  )
  with check (
    public.is_team_admin(team_id)
    or (public.is_team_member(team_id)
        and person_id = public.my_person_id(team_id))
  );

drop policy if exists blocks_delete on public.blocks;
create policy blocks_delete on public.blocks
  for delete to authenticated
  using (
    public.is_team_admin(team_id)
    or person_id = public.my_person_id(team_id)
  );

-- swap_requests: Mitglieder lesen alle im Team und erstellen eigene Anfragen;
-- genehmigen/ablehnen darf nur der Admin. Mitglieder dürfen eigene offene
-- Anfragen bearbeiten oder zurückziehen (cancelled), aber nicht selbst
-- genehmigen.
drop policy if exists swaps_select on public.swap_requests;
create policy swaps_select on public.swap_requests
  for select to authenticated
  using (public.is_team_member(team_id));

drop policy if exists swaps_insert on public.swap_requests;
create policy swaps_insert on public.swap_requests
  for insert to authenticated
  with check (
    public.is_team_member(team_id)
    and requested_by = auth.uid()
    and status = 'pending'
  );

drop policy if exists swaps_update on public.swap_requests;
create policy swaps_update on public.swap_requests
  for update to authenticated
  using (
    public.is_team_admin(team_id)
    or (requested_by = auth.uid() and status = 'pending')
  )
  with check (
    public.is_team_admin(team_id)
    or (requested_by = auth.uid() and status in ('pending', 'cancelled'))
  );

drop policy if exists swaps_delete on public.swap_requests;
create policy swaps_delete on public.swap_requests
  for delete to authenticated
  using (
    public.is_team_admin(team_id)
    or (requested_by = auth.uid() and status = 'pending')
  );

-- team_settings: Mitglieder lesen, Admins ändern
drop policy if exists team_settings_select on public.team_settings;
create policy team_settings_select on public.team_settings
  for select to authenticated
  using (public.is_team_member(team_id));

drop policy if exists team_settings_insert on public.team_settings;
create policy team_settings_insert on public.team_settings
  for insert to authenticated
  with check (public.is_team_admin(team_id));

drop policy if exists team_settings_update on public.team_settings;
create policy team_settings_update on public.team_settings
  for update to authenticated
  using (public.is_team_admin(team_id))
  with check (public.is_team_admin(team_id));

drop policy if exists team_settings_delete on public.team_settings;
create policy team_settings_delete on public.team_settings
  for delete to authenticated
  using (public.is_team_admin(team_id));

-- activity_log: Mitglieder lesen und eigene Einträge anhängen;
-- kein Update/Delete (Protokoll bleibt unveränderlich)
drop policy if exists activity_select on public.activity_log;
create policy activity_select on public.activity_log
  for select to authenticated
  using (public.is_team_member(team_id));

drop policy if exists activity_insert on public.activity_log;
create policy activity_insert on public.activity_log
  for insert to authenticated
  with check (
    public.is_team_member(team_id)
    and actor_id = auth.uid()
  );

-- ----------------------------------------------------------------------------
-- Realtime: Änderungen live an alle Teammitglieder senden
-- ----------------------------------------------------------------------------

-- Vollständige alte Zeile mitsenden (wichtig für Update/Delete-Events mit Filter)
alter table public.people        replica identity full;
alter table public.assignments   replica identity full;
alter table public.blocks        replica identity full;
alter table public.swap_requests replica identity full;
alter table public.team_settings replica identity full;
alter table public.team_members  replica identity full;

do $$
declare
  t text;
begin
  foreach t in array array[
    'people', 'assignments', 'blocks', 'swap_requests',
    'team_settings', 'team_members'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Fertig. Nächste Schritte stehen in INTEGRATION.md
-- (Auth konfigurieren, Team anlegen, Frontend verbinden).

-- ----------------------------------------------------------------------------
-- Atomares Tauschen (Admin): Personen zweier Dienste austauschen.
-- Nötig, weil Unique-Constraints (Person/Tag, Slot/Tag) einen Tausch in
-- zwei einzelnen Updates – v. a. am selben Tag – ablehnen würden.
-- Die Constraints werden deshalb deferrable gemacht und in den RPCs
-- bis zum Transaktionsende aufgeschoben.
-- ----------------------------------------------------------------------------
do $$
declare
  c text;
begin
  foreach c in array array[
    'assignments_team_id_date_person_id_key',
    'assignments_team_id_date_slot_key'
  ] loop
    if exists (select 1 from pg_constraint where conname = c and not condeferrable) then
      execute format('alter table public.assignments alter constraint %I deferrable initially immediate', c);
    end if;
  end loop;
end $$;

-- Aufruf: supabase.rpc('swap_assignments', { p_a: '…', p_b: '…' })
create or replace function public.swap_assignments(p_a uuid, p_b uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_team_id uuid;
  v_person_a uuid;
  v_person_b uuid;
begin
  select team_id, person_id into v_team_id, v_person_a
    from public.assignments where id = p_a;
  if v_team_id is null then raise exception 'Dienst nicht gefunden'; end if;
  select person_id into v_person_b
    from public.assignments where id = p_b and team_id = v_team_id;
  if v_person_b is null then raise exception 'Dienst nicht gefunden'; end if;
  if not public.is_team_admin(v_team_id) then
    raise exception 'Nur Admins dürfen Dienste tauschen';
  end if;

  set constraints all deferred;
  update public.assignments set person_id = v_person_b where id = p_a;
  update public.assignments set person_id = v_person_a where id = p_b;
end;
$$;

-- Tauschanfrage genehmigen: Tausch + Status in einer Transaktion.
-- Aufruf: supabase.rpc('approve_swap', { p_swap_id: '…' })
create or replace function public.approve_swap(p_swap_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_swap public.swap_requests%rowtype;
  v_person_a uuid;
  v_person_b uuid;
begin
  select * into v_swap from public.swap_requests where id = p_swap_id;
  if v_swap.id is null then raise exception 'Tauschanfrage nicht gefunden'; end if;
  if not public.is_team_admin(v_swap.team_id) then
    raise exception 'Nur Admins dürfen Tauschanfragen genehmigen';
  end if;
  if v_swap.status <> 'pending' then
    raise exception 'Tauschanfrage ist nicht mehr offen';
  end if;

  select person_id into v_person_a from public.assignments where id = v_swap.from_assignment_id;
  select person_id into v_person_b from public.assignments where id = v_swap.to_assignment_id;
  if v_person_a is null or v_person_b is null then
    raise exception 'Ein Dienst existiert nicht mehr';
  end if;

  set constraints all deferred;
  update public.assignments set person_id = v_person_b where id = v_swap.from_assignment_id;
  update public.assignments set person_id = v_person_a where id = v_swap.to_assignment_id;
  update public.swap_requests
     set status = 'approved', decided_by = auth.uid(), decided_at = now()
   where id = p_swap_id;

  insert into public.activity_log (team_id, actor_id, action, details)
  values (v_swap.team_id, auth.uid(), 'swap_approved',
          jsonb_build_object('swap_id', p_swap_id));
end;
$$;

revoke all on function public.swap_assignments(uuid, uuid) from public;
revoke all on function public.approve_swap(uuid) from public;
grant execute on function public.swap_assignments(uuid, uuid) to authenticated;
grant execute on function public.approve_swap(uuid) to authenticated;
