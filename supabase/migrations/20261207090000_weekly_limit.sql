-- Teto de gasto semanal (segunda a domingo), por conta. Sem linha = sem teto.
create table public.weekly_limits (
  user_id    uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  amount     numeric(12,2) not null check (amount > 0 and amount < 1000000000),
  updated_at timestamptz not null default now()
);
alter table public.weekly_limits enable row level security;
revoke all on public.weekly_limits from anon;
grant select, insert, update, delete on public.weekly_limits to authenticated;
revoke truncate, references, trigger on public.weekly_limits from authenticated;
create policy "weekly_limits_select_own" on public.weekly_limits
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "weekly_limits_insert_own" on public.weekly_limits
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "weekly_limits_update_own" on public.weekly_limits
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "weekly_limits_delete_own" on public.weekly_limits
  for delete to authenticated using ((select auth.uid()) = user_id);

-- O resumo de domingo passa a dizer quanto do teto foi usado (função nova; o envio passa a usá-la;
-- a antiga weekly_push_summaries fica sem uso).
create function public.weekly_push_summaries_v2(p_end date, p_user uuid default null, p_hour integer default null)
returns table (user_id uuid, expense numeric, income numeric, prev_expense numeric, top_category text, top_amount numeric, tx_count integer, weekly_limit numeric)
language sql stable security invoker set search_path = '' as $$
  with users as (
    select distinct s.user_id from public.push_subscriptions s
    left join public.notification_prefs np on np.user_id = s.user_id
    where (p_user is null and coalesce(np.weekly_summary, true) and (p_hour is null or coalesce(np.send_hour, 9) = p_hour))
       or s.user_id = p_user
  ),
  cur as (
    select t.user_id, t.type, t.category_id, t.amount from public.transactions t
    join users u on u.user_id = t.user_id
    where t.date between p_end - 6 and p_end
  ),
  prev as (
    select t.user_id, sum(t.amount) as expense from public.transactions t
    join users u on u.user_id = t.user_id
    where t.type = 'expense' and t.date between p_end - 13 and p_end - 7
    group by t.user_id
  ),
  top as (
    select distinct on (c.user_id) c.user_id, cat.name, sum(c.amount) as amount
    from cur c join public.categories cat on cat.id = c.category_id
    where c.type = 'expense'
    group by c.user_id, cat.name
    order by c.user_id, sum(c.amount) desc
  )
  select u.user_id,
    coalesce((select sum(amount) from cur where cur.user_id = u.user_id and type = 'expense'), 0),
    coalesce((select sum(amount) from cur where cur.user_id = u.user_id and type = 'income'), 0),
    prev.expense,
    top.name, top.amount,
    (select count(*)::integer from cur where cur.user_id = u.user_id),
    wl.amount
  from users u
  left join prev on prev.user_id = u.user_id
  left join top on top.user_id = u.user_id
  left join public.weekly_limits wl on wl.user_id = u.user_id
$$;
revoke execute on function public.weekly_push_summaries_v2(date, uuid, integer) from public, anon, authenticated;
grant execute on function public.weekly_push_summaries_v2(date, uuid, integer) to service_role;
