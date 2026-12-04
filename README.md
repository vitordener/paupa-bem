# PoupaBem — primeira versão

## Requisitos
- Node.js 20.9 ou superior
- VS Code

## Rodar localmente
1. Extraia a pasta `poupabem`.
2. Abra a pasta no VS Code.
3. Abra o terminal do VS Code.
4. Execute:

```bash
npm install
npm run dev
```

5. Abra http://localhost:3000

A primeira versão funciona em modo demonstração e salva os lançamentos no armazenamento local do navegador. Os valores iniciais são apenas exemplos.

## Testes de tela

Em `e2e/`, testes com Playwright que abrem o app e conferem a tela no computador e no celular. O relógio do navegador fica parado em sexta, 04/12/2026, 12h (Brasília), porque os dados de exemplo têm datas fixas: o resultado não depende do dia em que o teste roda.

No modo demonstração (sem `.env.local`), `npm run e2e:demo` roda:
- `e2e/week.demo.mjs`: o cartão "Esta semana".
- `e2e/import.demo.mjs`: importação de extrato OFX e de fatura em CSV (arquivos de exemplo em `e2e/fixtures/`).
- `e2e/search.demo.mjs`: busca com período ("mês passado", "últimos 7 dias", "este mês") e atalho salvo, resumo por categoria, comparação com o mês anterior e filtro ao tocar na categoria.
- `e2e/limits.demo.mjs`: teto geral da semana (definir, guardar, remover), sugestão pela média, histórico das semanas e teto por categoria (amarelo, vermelho, mudar, remover).
- `e2e/notifications.demo.mjs`: prévia dos resumos na tela, de domingo (texto com tetos, troca de semana, semana vazia) e do dia 1º (comparação com o mês anterior, mês vazio), sem botão de envio.

1. Tire o `.env.local` da pasta (modo demonstração), rode `npm run build` e `npx next start -p 3100`.
2. Em outro terminal: `npm run e2e:demo` (outro endereço: `E2E_URL=http://localhost:3000/ npm run e2e:demo`).

No modo real (com `.env.local`), `npm run e2e:real` roda `e2e/notifications.real.mjs`: entra com uma conta de teste e confere a prévia dos resumos (texto na tela, escolha da semana e do mês, o que vai para a função e o erro sem aparelho). Finge as notificações ativadas e responde no lugar da função, então não envia nada de verdade. O login vem das variáveis `E2E_EMAIL` e `E2E_PASSWORD` (sem elas, o teste é pulado); use uma conta só para testes, nunca a sua.

No GitHub, o fluxo `.github/workflows/testes.yml` roda tudo isso sozinho a cada envio para a `main` e em pull requests: `npm test` (todos os testes de unidade), `npm run lint`, `npm run typecheck`, confere se o `app/dark.css` está em dia, faz o build no modo demonstração e roda `npm run e2e:demo`. Não usa o banco nem senhas (o teste do modo real fica só para rodar à mão). O resultado aparece na aba Actions do repositório e ao lado de cada commit.

Precisa do pacote `playwright` com o Chromium instalados na máquina (não fica nas dependências do app, para não pesar o deploy).

## Supabase (login e banco de dados)
O app usa o projeto Supabase **PoupaBem** (região São Paulo). Com as variáveis configuradas, ele exige login por e-mail e senha, e cada usuário vê apenas os próprios lançamentos (políticas RLS na tabela `transactions`). Sem as variáveis, o app volta ao modo demonstração, que salva os dados só no navegador.

Para rodar localmente com o banco:
1. Copie `.env.example` para `.env.local`.
2. Preencha `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (Supabase → Project Settings → API Keys).
3. Reinicie `npm run dev`.

A estrutura do banco está em `supabase/migrations/`. Não coloque a chave `service_role` no navegador.

No Render, as mesmas duas variáveis ficam em Environment. Como começam com `NEXT_PUBLIC_`, elas entram no código no momento do build, então qualquer mudança nelas exige um novo deploy.

## Próximas etapas
- Contas/carteiras e saldo inicial.
- Cartões e faturas.
- Upload privado de comprovantes e leitura por IA, sempre com confirmação do usuário.
- Testes, backup e publicação.

## Estrutura
- `app/page.tsx`: dashboard e cadastro de movimentações
- `app/globals.css`: identidade visual responsiva
- `app/components/AuthScreen.tsx`: tela de login, cadastro e recuperação de senha
- `app/components/BudgetPanel.tsx`: orçamento do mês (limite por categoria)
- `app/components/CategoryBreakdown.tsx`: gastos por categoria do período
- `app/components/CategoryManager.tsx`: criar, renomear e excluir categorias
- `app/components/EvolutionChart.tsx`: gráfico da evolução mês a mês (saldo acumulado e sobra do mês)
- `app/components/AccountsPanel.tsx`: saldo de cada conta e fatura de cada cartão
- `app/components/AccountManager.tsx`: criar, editar e excluir contas e cartões de crédito
- `app/components/TransferModal.tsx`: transferências entre contas
- `app/components/GoalsPanel.tsx`: metas de economia (progresso e quanto guardar por mês)
- `app/components/GoalDetail.tsx`: guardar, retirar e histórico de uma meta
- `app/components/GoalForm.tsx`: criar, editar e excluir metas
- `app/components/RecurringManager.tsx`: lançamentos recorrentes (editar ou parar de repetir)
- `app/components/TransactionModal.tsx`: formulário de lançamento (sugere a categoria enquanto você digita: regra, histórico ou palavra-chave, via `findCategory` em `lib/statement.ts`)
- `app/components/UpcomingPanel.tsx`: recorrentes que ainda vão cair no mês
- `app/components/ListFiltersPanel.tsx`: filtros da lista (tipo, faixa de valor e intervalo de datas)
- `app/components/ReceiptField.tsx`: anexar, ver, trocar e remover a foto do comprovante
- `app/components/AnnualReport.tsx` e `lib/report.ts`: relatório do ano (totais, mês a mês, categorias, destaques e tabela), com "Salvar PDF" pela impressão do navegador. Testes: `npm run test:report`
- `app/components/ImportModal.tsx`: importa o extrato do banco (OFX ou CSV), marca duplicados e transferências, sugere categorias e gerencia as regras de importação ("uber" → Transporte), com opção de aplicar a regra aos lançamentos antigos
- `app/components/NotificationsModal.tsx`: escolher quais avisos receber (resumo do mês e da semana, orçamento, contas a vencer e a antecedência) e ativar as notificações no aparelho. Com as notificações ativadas, "Enviar um teste agora" manda o resumo do mês até agora e "Prévia dos resumos" tem duas abas: "Dia 1º (mês)" mostra o resumo de um dos últimos 12 meses fechados, como chega no dia 1º (`monthPreview` e `closedMonths` em `lib/monthPreview.ts`, com o texto de `supabase/functions/monthly-summary/monthly.ts`; a função aceita `mode: "test"` com `month`, até 12 meses para trás, e sem `month` continua mandando o mês atual até agora; testes em `npm run test:month-preview` e `npm run test:monthly-push`). "Domingo (semana)" mostra na própria tela o texto que chegaria no domingo para uma semana fechada (segunda a domingo), escolhida entre as últimas 8 (a última vem marcada; `closedWeeks` em `lib/week.ts`). A prévia aparece também sem notificações ativadas e no modo demonstração: é calculada no aparelho com os lançamentos, o teto que valia na semana e os tetos por categoria (`weekPreview` em `lib/weekPreview.ts`, que usa o mesmo `weekly.ts` da função para o texto sair igual; testes em `npm run test:week-preview`). Com as notificações ativadas, "Receber esta prévia nos meus aparelhos" manda esse resumo de verdade, só para os aparelhos de quem pediu. A função `monthly-summary` recebe `mode: "weekly-test"` com o login do usuário e `end` (o domingo da semana); aceita até 12 semanas para trás e, para semana ainda aberta, manda a última fechada (`previewEnd` em `weekly.ts`; `sendWeeklyPreview` em `lib/push.ts`)
- `app/components/InstallPrompt.tsx`: convite para instalar o app no celular (Android e iPhone)
- `app/components/PwaSetup.tsx`: registra o service worker (só em produção)
- `app/components/ThemeToggle.tsx`: alterna o tema (automático, claro, escuro)
- `app/dark.css`: tema escuro, **gerado** a partir do `globals.css` por `npm run dark-css` (rode depois de mudar cores)
- `app/manifest.ts`, `public/sw.js`, `public/offline.html` e ícones: app instalável (PWA) com página offline
- `lib/finance.ts`: tipos e cálculos (valores, datas, períodos)
- `lib/csv.ts`: exportar movimentações em CSV (formato do Excel brasileiro)
- `lib/receipt.ts`: reduz a foto do comprovante (máx. 1600px, JPEG) antes de enviar
- `lib/ocr.ts` e `lib/receiptParse.ts`: lê a foto do comprovante no aparelho (Tesseract, grátis) e acha valor, data e estabelecimento. Testes: `npm run test:receipt`. Os arquivos do OCR são copiados para `public/ocr` no build (`scripts/copy-ocr.mjs`)
- `lib/statement.ts`: lê extratos OFX e CSV (Nubank, Itaú, Inter, BB e outros), sugere categoria e acha duplicados. Testes: `npm run test:statement`
- Compra dividida: no lançamento, "Dividir em categorias" separa o valor em até 10 categorias (uma linha em branco fica com o resto). Cada parte é um lançamento normal com o mesmo `split_group`, então orçamento, relatórios, fatura e avisos continuam certos. A função `save_split_transaction` troca a compra inteira de uma vez (tudo ou nada); uma parte só desfaz a divisão.
- `lib/search.ts`: busca da lista — entende nome, categoria e conta sem acento, valores (`> 100`, `até 50`, `100-200`, `entre 1.000 e 5.000`, `89,90`), datas (`15/11`, `novembro`, `2025`), períodos relativos a hoje (`hoje`, `ontem`, `esta semana`, `semana passada`, `este mês`, `mês passado`, `este ano`, `ano passado`, `últimos 30 dias`, `últimas 2 semanas`, `últimos 3 meses`) e tipo (`saídas`, `entradas`, `transferências`); testes em `npm run test:search`. Resumo por categoria: com busca ou filtro ativo, o botão "Por categoria" ao lado dos totais da lista abre o total de saídas e de entradas por categoria do que a lista mostra (valor, quantidade e fatia, do maior para o menor; `totalsByCategory` em `lib/search.ts`). Tocar numa categoria filtra a lista por ela; tocar de novo volta. Comparação: quando a lista tem um intervalo de datas fechado (mês escolhido, período da busca ou datas dos filtros), cada categoria mostra quanto mudou em relação ao período anterior de mesmo tamanho (mês inteiro → mês anterior, ano → ano anterior, senão os N dias antes; `previousRange`), com a mesma busca e os mesmos filtros (`withoutPeriod`). Seta verde quando a saída caiu ou a entrada subiu; categorias que tinham valor antes e agora não aparecem ficam listadas em "Nada agora em". Buscas que fixam datas (`novembro`, `15/11`, `2025`) e "Todo o período" sem datas não comparam. Com período na busca, a lista usa esse período no lugar do mês escolhido (o subtítulo avisa)
- `lib/week.ts`: resumo da semana (segunda a domingo) para o painel "Esta semana"; testes em `npm run test:week`
- Buscas salvas: "Salvar esta busca" guarda a busca como atalho acima da lista (tabela `saved_searches`, até 12 por conta, sincroniza entre aparelhos). Tocar no atalho aplica; tocar de novo limpa. No atalho ativo, o lápis dá um nome curto (até 30 letras, coluna `name`; só o nome pode ser alterado); apagar o nome volta a mostrar a busca. Se um mês aberto não tem resultado, a lista oferece "Buscar em todo o período". Ordem: no atalho ativo, as setas ‹ › mudam a posição (coluna `saved_searches.position`, gravada de uma vez pela função `reorder_saved_searches`, que recusa a lista se os atalhos mudaram em outro aparelho; se não salvar, a ordem volta e aparece um aviso). Atalho novo entra no fim. Atalho padrão: no atalho ativo, o alfinete faz a lista já abrir com essa busca (coluna `saved_searches.is_default`, no máximo um por pessoa por um índice único; a função `set_default_search` troca o padrão de uma vez). Só vale ao abrir o app e se ainda não houver busca digitada. Período no atalho: o atalho guarda o texto da busca, então `saídas últimos 30 dias` ou `este mês` sempre mostra o período contado a partir do dia em que o app é aberto (sem mudança no banco).
- Desfazer exclusão: ao excluir um lançamento, as parcelas ou uma compra dividida, aparece por 7 segundos um aviso com "Desfazer", que recoloca exatamente o que saiu (mesmo id, parcelas, divisão e comprovante). Lançamento único não pede mais confirmação.
- Lixeira: excluir manda para a tabela `deleted_transactions` (função `trash_transactions`, um "lote" por exclusão). O botão "Lixeira" na lista mostra o que foi excluído nos últimos 30 dias, com "Recuperar" (`restore_transactions`; conta apagada volta em branco, categoria apagada impede) e "Excluir de vez"/"Esvaziar lixeira". Todo dia às 3h41 (Brasília) o agendamento `poupabem-limpar-lixeira` chama a função (`mode: "purge"`), que apaga o que passou de 30 dias e as fotos que ficaram sem uso.
- Excluir vários: "Selecionar" no topo da lista transforma as linhas em caixas de marcar (compra dividida marca todas as partes; transferências ficam de fora). A barra mostra quantos e o total de saídas/entradas, com "Marcar todos" e "Excluir". Tudo vai para a lixeira como um lote só, com um único "Desfazer". Na mesma barra, "Mudar categoria…" (só entradas ou só saídas; compras divididas ficam de fora) e "Mudar conta…" (inclui "Sem conta") alteram todos de uma vez, também com "Desfazer".
- Regras (tela própria): o botão "Regras" ao lado de "Importar" abre a lista de regras de importação sem precisar de um extrato (`ImportModal` com `rulesOnly`). Cada regra mostra quantos lançamentos seus ela pega; o lápis edita o texto e a categoria (texto novo apaga a regra antiga; a prévia diz quantos lançamentos a regra pegaria), a lixeira exclui e "Aplicar a N antigos" muda os lançamentos que já existem.
- Regra a partir da seleção: depois de "Mudar categoria…" em vários lançamentos, um aviso acima da lista sugere regras de importação (`app/components/RuleOffer.tsx`, `suggestRules`). Agrupa pelo nome do estabelecimento (o mesmo texto que a importação sugere, `suggestPattern`), mostra até 3, deixa editar o texto e cria com `saveImportRule`. Não sugere o que as regras atuais já mandam para essa categoria nem o que uma regra mais específica desviaria; avisa quando troca uma regra existente. Desfazer a mudança esconde o aviso. Depois de criar a regra, se houver lançamentos antigos que ela pega e que estão em outra categoria (`pendingForRule`; compras divididas ficam de fora), mostra os primeiros e oferece "Mudar N lançamentos", com desfazer.
- `lib/push.ts`: notificações (Web Push): ativar, desativar, enviar teste e ler/salvar as preferências (`notification_prefs`)
- `supabase/functions/monthly-summary`: função que monta e envia o resumo (agendada todo dia 1º às 9h de Brasília). As chaves VAPID ficam no Vault do Supabase
- Aviso de orçamento: o gatilho `budget_alerts_check` (tabela `transactions`) vê quando uma categoria com limite chega a 80% ou 100% no mês atual e chama a mesma função (`mode: "budget"`); a tabela `budget_alerts` guarda o que já foi avisado, para não repetir
- Contas a vencer: todo dia às 9h07 ou 20h07 (Brasília) o pg_cron chama a função (`mode: "due"`), que usa `due_push_reminders` para achar a fatura do cartão (mesma conta do app) e as despesas mensais que vencem daqui a 1, 2 ou 3 dias (a antecedência que cada pessoa escolheu; 2 por padrão)
- Resumo da semana: todo domingo às 9h13 ou 20h13 (Brasília) o pg_cron chama a função (`mode: "weekly"`, agendamentos `poupabem-resumo-semanal[-noite]`), que usa `weekly_push_summaries_v2` para somar o gasto de segunda a domingo, comparar com a semana anterior e dizer a categoria com mais gasto. Liga e desliga em `notification_prefs.weekly_summary` (ligado por padrão) e segue o mesmo horário.
- Esta semana (painel): cartão ao lado da lista com o gasto de segunda até hoje, comparado com a semana passada até o mesmo dia (`lib/week.ts`, testes em `npm run test:week`), a categoria com mais gasto e barras por dia (esta semana × semana passada). Passar o mouse ou tocar num dia mostra os valores.
- Teto da semana: em "Esta semana", "Definir teto da semana" guarda um valor (tabela `weekly_limits`, um por pessoa, com RLS; no modo demonstração fica no navegador). O cartão mostra a barra (verde, amarela a partir de 80%, vermelha acima do teto), quanto ainda resta até domingo e quanto dá por dia nos dias que faltam (contando hoje). O resumo de domingo diz se a semana ficou dentro do teto (`weekly_push_summaries_v3`, com o teto que valia naquela semana segundo `weekly_limit_history`; as versões antigas ficaram no banco sem uso). O resumo também diz como terminou cada categoria com teto semanal, ex.: "Tetos por categoria: Delivery passou R$ 20,00; Lazer ficou dentro (sobraram R$ 15,00)." (até 3, das mais estouradas para as mais folgadas; texto em `supabase/functions/monthly-summary/weekly.ts`, testes em `npm run test:weekly-push`). Aviso no meio da semana: um gatilho em `transactions` (`weekly_limit_alerts_check`) soma o gasto de segunda até hoje (horário de Brasília) e, ao chegar a 80% e a 100% do teto, chama a função de notificações (`mode: "weekly-limit"`); `weekly_limit_alerts` guarda o que já foi enviado, para não repetir na mesma semana. Segue a opção "Orçamento" das notificações. Histórico: com teto definido, o cartão mostra as últimas semanas fechadas (até 8, a partir da semana do primeiro lançamento; `weekHistory` em `lib/week.ts`) em barras verdes (dentro), vermelhas (acima) ou cinza (sem teto), com uma marca tracejada no teto de cada semana e "dentro do teto em X de N". Cada semana é comparada com o teto que valia nela: um gatilho em `weekly_limits` grava cada mudança em `weekly_limit_history` (uma linha por semana, a última mudança da semana fica; remover grava "sem teto"; o cliente só lê). Semanas antes do primeiro teto aparecem em cinza e não entram na conta (`limitForWeek`/`recordLimit` em `lib/week.ts`). Apagar a conta não grava histórico (o gatilho ignora usuário que já não existe). Sugestão de teto: ao definir ou mudar o teto, o formulário mostra a média gasta por semana nas semanas fechadas (até 8; semanas sem gasto contam como zero) e dois botões que preenchem o campo: a média arredondada (de 5 em 5 até R$ 100, de 10 em 10 até R$ 1.000, depois de 50 em 50) e uma meta 10% menor (`limitSuggestion` em `lib/week.ts`). Com menos de 2 semanas fechadas ou sem gasto, explica quando a sugestão vai aparecer. Teto por categoria: abaixo do teto geral, "Teto para uma categoria" define um limite de segunda a domingo só para uma categoria de despesa (coluna `categories.weekly_limit`, só despesas e maior que zero; no modo demonstração fica no navegador), com a mesma sugestão pela média daquela categoria. Cada categoria com teto mostra quanto já saiu nela, a barra (verde, amarela a partir de 80%, vermelha acima) e quanto resta; o lápis muda ou remove. O mesmo gatilho de avisos (`weekly_limit_alerts_check`) confere o teto de cada categoria lançada na semana e manda o aviso de 80% e 100% junto com o geral (`weekly_category_limit_alerts` guarda o que já foi, por categoria, semana e nível); a notificação diz a categoria, ex.: "Delivery: 85% do teto da semana". Componentes `CategoryLimits` e `LimitSuggestionChips`.
- Preferências: a tabela `notification_prefs` guarda, por conta, quais avisos a pessoa quer; sem linha, tudo fica ligado. Os três envios respeitam a escolha (o teste manual sempre manda).
- Horário: o resumo do mês e as contas a vencer saem às 9h ou às 20h (Brasília), conforme `notification_prefs.send_hour`. Há dois agendamentos de cada (`poupabem-resumo-mensal[-noite]`, `poupabem-contas-a-vencer[-noite]`) que mandam `hour` para a função. O aviso de orçamento sai na hora do lançamento.
- `lib/store.ts`: acesso aos dados (Supabase ou navegador, com a mesma interface)
- `lib/supabase.ts`: cliente Supabase
- `supabase/migrations/`: estrutura do banco e políticas RLS
