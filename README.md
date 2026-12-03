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

## Conectar ao Supabase
1. Crie um projeto Supabase exclusivo para o PoupaBem.
2. No Supabase, abra Project Settings → API.
3. Copie Project URL e a chave `anon`/publishable.
4. Copie `.env.example` para `.env.local`.
5. Preencha as variáveis em `.env.local`.
6. Reinicie `npm run dev`.

**Importante:** o modo Supabase deste protótipo é apenas uma etapa de integração e ainda não está pronto para uso com dados financeiros reais. Antes de publicar, vamos implementar autenticação, `user_id`, políticas RLS, validação no servidor e a estrutura SQL definitiva. Não coloque `service_role` no navegador.

## Próximas etapas
- Autenticação e isolamento de dados por usuário.
- Contas/carteiras e saldo inicial.
- Categorias editáveis.
- Cartões e faturas.
- Upload privado de comprovantes e leitura por IA, sempre com confirmação do usuário.
- Testes, backup e publicação.

## Estrutura
- `app/page.tsx`: dashboard e cadastro de movimentações
- `app/globals.css`: identidade visual responsiva
- `lib/supabase.ts`: cliente Supabase
