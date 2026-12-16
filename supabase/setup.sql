-- コマナビ（時間割アプリ）のデータベースを用意する SQL
-- Supabase の SQL Editor に全部貼って、1回だけ Run してください（2回目は「already exists」のエラーになります）。
-- 表5つ・関数4つ・アクセスの決まり（RLS）・最初の行を作ります。

-- ── 表 ──────────────────────────────────────────────
-- 管理者（時間割を編集できる人）のメールアドレス
create table public.admins (
  email text not null,
  constraint admins_pkey primary key (email)
);

-- 編集中の時間割（id = 'main' の1行を使う）。先生の氏名と管理者のアドレスは、アプリが暗号にしてから入れる
create table public.timetable_data (
  id text not null,
  data jsonb not null,
  updated_at timestamp with time zone null default now(),
  constraint timetable_data_pkey primary key (id)
);

-- バックアップ（世代）
create table public.timetable_backups (
  id serial not null,
  data jsonb not null,
  label text null,
  created_at timestamp with time zone null default now(),
  constraint timetable_backups_pkey primary key (id)
);
create index if not exists timetable_backups_created_at_idx
  on public.timetable_backups using btree (created_at desc);

-- 公開した時間割（id = 'main' の1行を使う）
create table public.timetable_published (
  id text not null default 'main'::text,
  data jsonb null,
  published_at timestamp with time zone null default now(),
  constraint timetable_published_pkey primary key (id)
);

-- 閲覧 URL の札（?t=…）
create table public.timetable_tokens (
  token text not null,
  type text null,
  class_id text null,
  created_at timestamp with time zone null default now(),
  constraint timetable_tokens_pkey primary key (token)
);

-- ── 関数 ────────────────────────────────────────────
-- ログイン中の人が管理者か（メールアドレスは小文字にして比べる）。2つとも中身は同じ
create or replace function public.is_admin_email()
returns boolean language sql stable security definer set search_path to 'public'
as $$ select exists (select 1 from public.admins where lower(email) = lower(auth.jwt()->>'email')); $$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path to 'public'
as $$ select exists (select 1 from public.admins where lower(email) = lower(auth.jwt()->>'email')); $$;

-- 閲覧 URL 用：札が一致したときだけ、その札と、公開した時間割を返す
create or replace function public.token_lookup(p_token text)
returns setof public.timetable_tokens language sql stable security definer set search_path to 'public'
as $$ select * from public.timetable_tokens where token = p_token; $$;

create or replace function public.published_by_token(p_token text)
returns setof public.timetable_published language sql stable security definer set search_path to 'public'
as $$
  select p.* from public.timetable_published p
  where p.id = 'main' and exists (select 1 from public.timetable_tokens t where t.token = p_token);
$$;

-- ── アクセスの決まり（RLS）。管理者だけが読み書きできる。閲覧 URL は上の関数を通して読む ──
alter table public.admins enable row level security;
alter table public.timetable_data enable row level security;
alter table public.timetable_backups enable row level security;
alter table public.timetable_published enable row level security;
alter table public.timetable_tokens enable row level security;

create policy admins_manage on public.admins for all to authenticated using (public.is_admin_email()) with check (public.is_admin_email());
create policy data_admin_all on public.timetable_data for all to public using (public.is_admin()) with check (public.is_admin());
create policy backups_admin_all on public.timetable_backups for all to public using (public.is_admin()) with check (public.is_admin());
create policy published_read_admin on public.timetable_published for select to public using (public.is_admin());
create policy published_write_admin on public.timetable_published for insert to public with check (public.is_admin());
create policy published_update_admin on public.timetable_published for update to public using (public.is_admin()) with check (public.is_admin());
create policy tokens_admin_all on public.timetable_tokens for all to public using (public.is_admin()) with check (public.is_admin());

-- ── 最初の行 ────────────────────────────────────────
-- アプリは main の行を書き換えて保存する（行を新しく作らない）ので、空の行を用意しておく
insert into public.timetable_data (id, data) values ('main', '{}'::jsonb);
