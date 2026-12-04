-- Resumo de domingo, versão 3: além do teto geral, diz como terminou cada categoria com teto semanal.
-- O teto geral passa a ser o que valia naquela semana (weekly_limit_history), não o de hoje.
-- category_limits: [{name, spent, limit}] das categorias com teto, da mais estourada para a mais folgada.
-- A versão 2 fica no banco sem uso.
create function public.weekly_push_summaries_v3(p_end date, p_user uuid default null, p_hour integer default null)
returns table (user_id uuid, expense numeric, income numeric, prev_expense numeric, top_category text, top_amount numeric,
  tx_count integer, weekly_limit numeric, category_limits jsonb)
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
  ),
  cats as (
    select cat.user_id, cat.name, cat.weekly_limit as lim,
      coalesce((select sum(c.amount) from cur c where c.user_id = cat.user_id and c.category_id = cat.id and c.type = 'expense'), 0) as spent
    from public.categories cat
    join users u on u.user_id = cat.user_id
    where cat.weekly_limit is not null
  )
  select u.user_id,
    coalesce((select sum(amount) from cur where cur.user_id = u.user_id and type = 'expense'), 0),
    coalesce((select sum(amount) from cur where cur.user_id = u.user_id and type = 'income'), 0),
    prev.expense,
    top.name, top.amount,
    (select count(*)::integer from cur where cur.user_id = u.user_id),
    case
      when exists (select 1 from public.weekly_limit_history h where h.user_id = u.user_id and h.week <= p_end - 6)
        then (select h.amount from public.weekly_limit_history h where h.user_id = u.user_id and h.week <= p_end - 6 order by h.week desc limit 1)
      when exists (select 1 from public.weekly_limit_history h where h.user_id = u.user_id) then null
      else (select wl.amount from public.weekly_limits wl where wl.user_id = u.user_id)
    end,
    (select jsonb_agg(jsonb_build_object('name', c.name, 'spent', c.spent, 'limit', c.lim) order by c.spent / c.lim desc, c.name)
      from cats c where c.user_id = u.user_id)
  from users u
  left join prev on prev.user_id = u.user_id
  left join top on top.user_id = u.user_id
$$;
revoke execute on function public.weekly_push_summaries_v3(date, uuid, integer) from public, anon, authenticated;
grant execute on function public.weekly_push_summaries_v3(date, uuid, integer) to service_role;
