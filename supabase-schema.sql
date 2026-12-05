create table if not exists public.parasite_user_data (
  user_id uuid primary key references auth.users (id) on delete cascade,
  study_data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.parasite_user_data enable row level security;

create policy "Users can read their own study data"
  on public.parasite_user_data
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can insert their own study data"
  on public.parasite_user_data
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update their own study data"
  on public.parasite_user_data
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update on public.parasite_user_data to authenticated;