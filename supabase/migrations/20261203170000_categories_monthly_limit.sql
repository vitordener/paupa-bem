-- Orçamento: limite mensal opcional por categoria de despesa (vale para todos os meses).
alter table public.categories
  add column monthly_limit numeric(12,2),
  add constraint categories_monthly_limit_positive check (monthly_limit is null or monthly_limit > 0),
  add constraint categories_monthly_limit_expense_only check (monthly_limit is null or kind = 'expense');
comment on column public.categories.monthly_limit is 'Limite de gastos por mês (só para despesas). Nulo = sem limite.';
