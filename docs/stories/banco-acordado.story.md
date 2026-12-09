# Story: Manter o banco acordado

**Status:** Publicado em 2026-12-09. Falta só a prova do tempo: o banco continuar ativo depois de 8 dias sem uso humano.
**Origem:** em 2026-12-09 o banco estava fora do ar pela segunda vez por inatividade. Pergunta ao Sandro: "Deixo uma chamada automática diária para o banco não pausar de novo?" Resposta: "Sim, deixar".
**Executor:** Fable 5.2

## Por quê

O banco está no plano gratuito do Supabase, que pausa o projeto depois de cerca de uma semana sem uso. Pausado, o endereço do banco deixa de existir, e o site e o motor continuam no ar sem conseguir autenticar ninguém. O produto vai ser entregue à CapBox e não pode cair por ficar alguns dias sem reunião.

## O que foi feito

- `apps/web/src/app/api/keepalive/route.ts`: rota pública que faz uma leitura mínima no banco (uma linha dos clones globais, que qualquer visitante já pode ler) e responde `{ ok, at }`.
- `apps/web/vercel.json`: tarefa agendada da Vercel que chama a rota uma vez por dia, às 9h UTC (6h de Brasília). O plano atual da Vercel permite uma execução diária.

## Decisões

| # | Decisão | Racional |
|---|---------|----------|
| D1 | Tarefa agendada da Vercel, não do motor | O motor tem mudanças não gravadas de outra story nos mesmos arquivos; a rota nova no site é um arquivo isolado |
| D2 | Rota sem login e sem segredo | Só lê dado público e não devolve dado nenhum; evita mais uma chave para o Sandro colar |
| D3 | Leitura em `sales_experts` | Tabela que sempre tem linhas (clones globais) e já é legível sem login |

## Tarefas

- [x] Rota `/api/keepalive`
- [x] Agendamento diário em `apps/web/vercel.json`
- [x] Publicar o site e conferir a rota e o agendamento no ar (2026-12-09, commit `3be7b2b`: `/api/keepalive` respondeu `{"ok":true}` e a Vercel lista a tarefa `0 9 * * *` como ativa)
- [ ] Conferir, depois de 8 dias sem uso humano, que o banco não pausou

## Limitações conhecidas

- É um paliativo do plano gratuito. O Supabase pode mudar a regra de inatividade; a solução definitiva é o plano pago.
- Se a publicação do site for desfeita para uma versão anterior a esta, o agendamento some junto.
- Se o banco já estiver pausado, a rota não o religa: só evita a pausa.

## File List

- `apps/web/src/app/api/keepalive/route.ts` (novo)
- `apps/web/vercel.json` (novo)
- `docs/stories/banco-acordado.story.md` (novo)
