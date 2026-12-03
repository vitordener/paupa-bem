-- Resumo semanal: todo domingo (no horário escolhido), quanto a pessoa gastou de segunda a domingo,
-- comparado com a semana anterior, e a categoria com mais gasto.
alter table public.notification_prefs add column weekly_summary boolean not null default true;

-- p_end: o domingo que fecha a semana. p_hour: só quem escolheu esse horário (null = todos).
create function public.weekly_push_summaries(p_end date, p_user uuid default null, p_hour integer default null)
returns table (user_id uuid, expense numeric, income numeric, prev_expense numeric, top_category text, top_amount numeric, tx_count integer)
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
    (select count(*)::integer from cur where cur.user_id = u.user_id)
  from users u
  left join prev on prev.user_id = u.user_id
  left join top on top.user_id = u.user_id
$$;
revoke execute on function public.weekly_push_summaries(date, uuid, integer) from public, anon, authenticated;
grant execute on function public.weekly_push_summaries(date, uuid, integer) to service_role;

-- Domingo, 9h e 20h de Brasília (12h e 23h UTC).
select cron.schedule('poupabem-resumo-semanal', '13 12 * * 0', $cron$
  select net.http_post(
    url := 'https://uvbtdwzygyfegjwozhns.supabase.co/functions/v1/monthly-summary',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'poupabem_cron_secret')),
    body := '{"mode":"weekly","hour":9}'::jsonb,
    timeout_milliseconds := 60000
  )
$cron$);
select cron.schedule('poupabem-resumo-semanal-noite', '13 23 * * 0', $cron$
  select net.http_post(
    url := 'https://uvbtdwzygyfegjwozhns.supabase.co/functions/v1/monthly-summary',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'poupabem_cron_secret')),
    body := '{"mode":"weekly","hour":20}'::jsonb,
    timeout_milliseconds := 60000
  )
$cron$);
