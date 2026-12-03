-- Resumo do mês por notificação no celular (Web Push).
-- As chaves VAPID e o segredo do agendamento ficam no Vault (criados à parte, fora do repositório):
--   poupabem_vapid_public, poupabem_vapid_private, poupabem_cron_secret
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Aparelhos que aceitaram receber notificações.
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null unique check (endpoint like 'https://%' and length(endpoint) <= 1000),
  p256dh text not null check (length(p256dh) between 1 and 200),
  auth text not null check (length(auth) between 1 and 100),
  created_at timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
create policy "push_select_own" on public.push_subscriptions for select to authenticated using ((select auth.uid()) = user_id);
create policy "push_delete_own" on public.push_subscriptions for delete to authenticated using ((select auth.uid()) = user_id);
-- Inserir só pela função abaixo (que troca o dono quando o aparelho muda de conta).

create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Entre na sua conta para ativar as notificações.' using errcode = 'insufficient_privilege';
  end if;
  -- Quem tem o endpoint é o próprio aparelho: se ele estava em outra conta, passa para esta.
  delete from public.push_subscriptions where endpoint = p_endpoint;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (auth.uid(), p_endpoint, p_p256dh, p_auth);
end $$;
revoke execute on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;

-- Resumo de um mês para cada usuário com notificações (só o servidor usa).
create function public.monthly_push_summaries(p_month date, p_user uuid default null)
returns table (user_id uuid, income numeric, expense numeric, prev_expense numeric, top_category text, top_amount numeric, tx_count integer)
language sql stable security invoker set search_path = '' as $$
  with users as (
    select distinct s.user_id from public.push_subscriptions s where p_user is null or s.user_id = p_user
  ),
  cur as (
    select t.user_id, t.type, t.category_id, t.amount from public.transactions t
    join users u on u.user_id = t.user_id
    where t.date >= p_month and t.date < (p_month + interval '1 month')::date
  ),
  prev as (
    select t.user_id, sum(t.amount) as expense from public.transactions t
    join users u on u.user_id = t.user_id
    where t.type = 'expense' and t.date >= (p_month - interval '1 month')::date and t.date < p_month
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
    coalesce((select sum(amount) from cur where cur.user_id = u.user_id and type = 'income'), 0),
    coalesce((select sum(amount) from cur where cur.user_id = u.user_id and type = 'expense'), 0),
    prev.expense,
    top.name, top.amount,
    (select count(*)::integer from cur where cur.user_id = u.user_id)
  from users u
  left join prev on prev.user_id = u.user_id
  left join top on top.user_id = u.user_id
$$;
revoke execute on function public.monthly_push_summaries(date, uuid) from public, anon, authenticated;
grant execute on function public.monthly_push_summaries(date, uuid) to service_role;

-- Chaves para a função de envio (só o servidor lê).
create function public.push_config() returns table (vapid_public text, vapid_private text, cron_secret text)
language sql stable security definer set search_path = '' as $$
  select
    (select decrypted_secret from vault.decrypted_secrets where name = 'poupabem_vapid_public'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'poupabem_vapid_private'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'poupabem_cron_secret')
$$;
revoke execute on function public.push_config() from public, anon, authenticated;
grant execute on function public.push_config() to service_role;

-- Todo dia 1º às 12:00 UTC (9h em Brasília): envia o resumo do mês que acabou.
select cron.schedule('poupabem-resumo-mensal', '0 12 1 * *', $cron$
  select net.http_post(
    url := 'https://uvbtdwzygyfegjwozhns.supabase.co/functions/v1/monthly-summary',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'poupabem_cron_secret')),
    body := '{"mode":"cron"}'::jsonb,
    timeout_milliseconds := 60000
  )
$cron$);
