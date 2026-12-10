# Story: Chave de IA do cliente com três provedores (OpenAI, Claude e Gemini)

**Status:** **Publicado em 2026-12-10** (banco, motor e site; commit `bac7b2d`). Pronto no código e verificado localmente em 2026-12-09. Política de privacidade, guias dos vendedores e roteiro de teste atualizados no mesmo dia. Claude e Gemini testados com chamadas reais; a OpenAI ainda não (a chave disponível foi recusada). O Sandro aprovou o texto novo da política em 2026-12-10. Faltam: o teste real da OpenAI e uma reunião real com um provedor novo (teste 4 do roteiro, com o Elias).

**Continua:** `chave-do-cliente.story.md` (v1, só Anthropic, publicada em 2026-11-25).

**Pedido do Sandro (2026-12-09):** "quero que possa colocar a OPen IA tb as 3 na verdade: 1. Open IA 2. Claude 3. gemini. importante quando o usuário baixe coloque as credenciais com o passo a passo pra ele"

## Por quê

A CapBox é o primeiro cliente e os usuários são vendedores, não técnicos. Cada empresa já tem conta em uma IA diferente. Obrigar todo mundo a abrir conta na Anthropic era um atrito desnecessário, e a v1 só mostrava o campo da chave para quem fosse procurar no menu.

## O fluxo, do ponto de vista de quem usa

1. No cadastro, depois de escolher o clone, aparece a etapa **"IA" (4 de 5)**: "Conecte a IA da sua empresa".
2. A pessoa escolhe uma de três opções: **OpenAI**, **Claude** ou **Gemini**.
3. A tela mostra o passo a passo daquela opção (onde criar a conta, onde colocar crédito, onde gerar a chave), com os links.
4. Ela cola a chave e clica em "Testar e conectar". A chave é testada de verdade antes de ser guardada.
5. Quem não tem a chave na hora clica em "Pular por enquanto". O copiloto funciona com a nossa IA e o painel de reuniões mostra um convite "Conectar a IA" até a pessoa conectar.
6. Quem já usa a chave da equipe (vínculo feito no backoffice) só vê um aviso de que não precisa fazer nada.

A mesma tela de três passos fica no menu **IA do copiloto**, para trocar de chave ou de provedor depois.

## Decisões

| # | Decisão | Racional |
|---|---------|----------|
| D1 | O cliente escolhe **um** provedor, e ele vale para tudo: sugestões ao vivo, relatório e proposta | Uma chave só, uma conta só para acompanhar. Misturar provedores por função confundiria o dono da conta |
| D2 | Modelos por provedor (tabela abaixo), tirados da documentação oficial em 2026-12-09, não de memória | Um modelo rápido e barato decide se vale sugerir; um modelo forte escreve a sugestão, o relatório e a proposta |
| D3 | OpenAI e Gemini entram por uma função única, `chatComplete`, com chamada HTTP direta. Nenhuma biblioteca nova | Não mexe em dependências nem no lockfile. O caminho da Anthropic, já testado em produção, continua o mesmo |
| D4 | O teste antes de guardar chama **todos** os modelos que o copiloto usa naquele provedor | O dono descobre na hora se a conta não tem crédito ou não tem acesso a algum modelo, e não no meio de uma reunião. O primeiro modelo é testado sozinho e os demais juntos, para caber no tempo da tela |
| D5 | **Plano B alargado:** qualquer falha com a chave do cliente refaz a chamada com a chave da plataforma. Se a chave não serve (inválida, sem crédito, sem acesso ao modelo) ela é marcada como inválida. Se o provedor só não entregou daquela vez (limite, instabilidade, resposta fora do formato) a chave continua valendo e a falha fica anotada | A reunião não pode ficar muda. Na v1 uma instabilidade do provedor deixava o tick sem sugestão. **Custo:** nessas horas quem paga é a plataforma; por isso a falha aparece para o dono e no backoffice |
| D6 | Etapa "IA" no cadastro: recomendada, mas com "Pular por enquanto" | Exigir a chave travaria o cadastro de quem não é o dono da conta de IA (vendedor esperando o gestor). O convite no painel cobra depois |
| D7 | No Gemini o passo a passo manda ativar a cobrança e a tela traz um aviso | Na versão gratuita o Google pode usar o conteúdo para melhorar os produtos dele e revisores humanos podem ler. Reunião de vendas é conteúdo sensível |
| D8 | Não pedimos "modo JSON" ao Gemini | A documentação não confirma esse modo sem esquema no Gemini 4. A saída continua validada por Zod e, se vier fora do formato, cai no plano B (D5) |
| D9 | A lista de modelos existe em dois lugares (o site testa, o motor usa), com um teste que falha se divergirem | Mesmo motivo da D7 da v1: evitar mexer em `packages/shared` |
| D10 | `copilot_llm_config` e o tipo compartilhado `LlmProvider` ficaram como estavam | A configuração da plataforma (o que roda quando não há chave do cliente) não faz parte deste pedido |

### Modelos usados

| Provedor | Decide se vale sugerir | Escreve a sugestão | Relatório e proposta |
|----------|------------------------|--------------------|----------------------|
| OpenAI | `gpt-6-luna` | `gpt-6.1-terra` | `gpt-6.2-sol` |
| Claude (Anthropic) | `claude-haiku-4-5-20251001` | `claude-sonnet-5` | `claude-sonnet-5` |
| Gemini | `gemini-3.5-flash-lite` | `gemini-4-hydrogen` | `gemini-4-hydrogen` |

## Tarefas

- [x] Pesquisa na documentação oficial: modelos, endereços, erros e onde gerar a chave
- [x] Migração `0013_llm_key_providers.sql` (a tabela passa a aceitar `openai` e `gemini`)
- [x] Motor: `chatComplete` para OpenAI e Gemini, ligado nas sugestões ao vivo, no relatório e na proposta
- [x] Motor: plano B alargado e anotação da falha na linha da chave
- [x] Site: escolha do provedor, passo a passo e teste real da chave
- [x] Cadastro: etapa "IA" (4 de 5); painel: convite "Conectar a IA"; instalação: passo 6
- [x] Backoffice: mostra o provedor de cada cliente e a data da última falha
- [x] Typecheck, testes, build e conferência das telas
- [x] Aplicar a migração 0013 no banco de produção (2026-12-10, pelo editor de SQL do painel; conferido: `workspace_llm_keys_provider_check` aceita `anthropic`, `openai` e `gemini` e é a única regra de provedor)
- [x] Publicar o site (Vercel) e o motor (EasyPanel) (2026-12-10, commit `bac7b2d`, na ordem banco, motor, site)
- [x] Teste real do Claude e do Gemini (chamadas de verdade pelos caminhos do motor)
- [ ] Teste real da OpenAI (falta uma chave válida e com crédito)
- [x] Política de privacidade citando OpenAI e Google (Gemini), com a trava de publicação fechada de novo
- [x] Guias dos vendedores (instalação e uso) e roteiro de teste com a chave de IA; os três PDFs gerados de novo
- [x] Sandro aprovar o texto novo da política (aprovado em 2026-12-10, com a palavra "Aprovo"; a data está em `approvedOn`, em `apps/web/src/lib/privacy.ts`)
- [ ] Reunião real usando um provedor novo (teste 4 do roteiro, feito pelo Elias)

## File List

**Novos**
- `supabase/migrations/0013_llm_key_providers.sql`
- `services/meeting-engine/src/lib/chat-providers.ts` e `chat-providers.test.ts`
- `apps/web/src/lib/llm-providers.ts` e `llm-providers.test.ts`: os três provedores, o passo a passo e a conferência do formato da chave
- `apps/web/src/lib/llm-key-probe.ts`: teste real da chave em cada provedor
- `apps/web/src/app/app/ia/llm-key-setup.tsx`: os três passos (escolher, pegar a chave, colar), usado no menu e no cadastro
- `services/meeting-engine/scripts/teste-real-provedores.ts`: teste real dos três provedores (lê as chaves do ambiente, nunca imprime)
- `docs/stories/chave-do-cliente-tres-provedores.story.md`

**Alterados**
- `services/meeting-engine/src/lib/client-llm-key.ts` e o teste: o que cada erro de cada provedor significa
- `services/meeting-engine/src/lib/persistence.ts`: lê o provedor da chave; `noteClientLlmKeyTrouble`
- `services/meeting-engine/src/pipeline/CopilotPipeline.ts`, `session/SessionManager.ts`: sugestões ao vivo pelo provedor do cliente
- `services/meeting-engine/src/pipeline/Finalizer.ts`, `index.ts`: relatório e proposta pelo provedor do cliente
- `apps/web/src/lib/llm-keys.ts`, `apps/web/src/app/app/ia/actions.ts`, `ia-form.tsx`
- `apps/web/src/app/onboarding/progress.ts`, `page.tsx`, `onboarding-flow.tsx`: etapa "IA"
- `apps/web/src/app/app/page.tsx`: convite no painel de reuniões
- `apps/web/src/app/app/install/page.tsx`: passo 6
- `apps/web/src/app/backoffice/page.tsx`, `backoffice-view.tsx`, `actions.ts`
- `docs/stories/chave-do-cliente.story.md`: aponta para esta story
- `apps/web/src/app/privacidade/page.tsx`: OpenAI e Google (Gemini) na tabela de quem recebe dados e a seção "Qual IA recebe o texto da conversa"
- `apps/web/src/lib/privacy.ts`: data nova do texto e `approvedOn` vazio até a nova aprovação
- `docs/LOJA-CHROME.md`: o resumo da política acompanha o texto novo
- `docs/tutoriais/guias.html` e os três PDFs (instalação, uso e roteiro de teste)

## Política de privacidade e guias (2026-12-09)

**Política.** A página passou a dizer, conforme o código: sem chave própria, o texto da conversa vai para a IA da plataforma (Anthropic, Groq ou NVIDIA); com a chave da empresa, só para o provedor escolhido (OpenAI, Anthropic ou Google Gemini), e os outros dois não recebem nada; se essa chave falhar, a IA da plataforma atende naquela chamada. Também avisa que, com chave própria, vale o contrato da conta da empresa com o provedor, e cita o caso da versão gratuita do Gemini. A transcrição do áudio continua sempre na Groq.

**Trava de publicação.** A aprovação de 2026-11-26 valia para o texto antigo. Como o texto mudou, `approvedOn` foi esvaziado. Conferido no build de produção: com o campo vazio a página `/privacidade` responde "não encontrada" e os links para ela somem. Por isso o site só pode ser publicado depois que o Sandro aprovar o texto novo.

**Aprovação (2026-12-10).** O Sandro leu o resumo do texto novo e respondeu "Aprovo". `approvedOn` recebeu `2026-12-10` e a trava abriu de novo.

**Aviso da extensão.** Não mudou e não precisa mudar: ele fala em "serviços de inteligência artificial", sem citar nomes, e continua verdadeiro. `apps/extension` não foi tocado. Ficou para o Sandro decidir se quer que a extensão peça a autorização de novo (subir o `CONSENT_VERSION`), já que a lista de provedores possíveis cresceu.

**Guias.** O guia de instalação fala em 5 etapas e ganhou o passo 4, "Na etapa IA, veja qual é o seu caso" (equipe, vendedor sem chave, dono da conta); os passos seguintes foram renumerados. O guia de uso trocou a nota sobre a Anthropic pela seção "Para o dono da conta", com os três provedores. O roteiro de teste ganhou o teste 4, com um bloco de "Sim ou Não" por provedor. **Os PDFs novos só devem ir para os vendedores depois de o site novo estar no ar**, porque descrevem o cadastro de 5 etapas.

## Teste real da OpenAI: o que é preciso

- Uma chave da plataforma de API da OpenAI (`platform.openai.com`). A assinatura do ChatGPT não serve: são contas separadas.
- Crédito na conta, em "Billing" (mínimo de 5 dólares).
- A chave é criada em "API keys", botão "Create new secret key", com a permissão padrão ("All"). Começa com `sk-` e aparece uma vez só.
- A conta precisa ter acesso aos três modelos da tabela acima. O teste da tela chama os três e diz qual falhou.
- Onde colar, com o site novo no ar: menu "IA do copiloto", opção OpenAI, botão "Testar e conectar". Depois, seguir o teste 4 do roteiro (`docs/tutoriais/Meet-Copilot-Roteiro-de-Teste.pdf`). Quem cola a chave é o Elias ou o Sandro.
- Antes de publicar, se quiserem adiantar: `services/meeting-engine/scripts/teste-real-provedores.ts openai`, com a chave na variável `OPENAI_API_KEY` do terminal. O roteiro não imprime a chave.
- Se a OpenAI falhar depois de publicada, o dano é contido: ou a tela recusa a chave na hora de conectar, ou o plano B (D5) atende a reunião com a IA da plataforma e a falha fica anotada.

## Verificação (2026-12-09)

| O que foi conferido | Resultado |
|---------------------|-----------|
| `bun run typecheck` | Passou |
| `bun run test` | 70 testes, 0 falhas |
| `next build` com `NODE_ENV=production` | Passou |
| Telas no navegador (página temporária, já apagada) | Escolha da IA, passo a passo dos três, aviso do Gemini, chave ativa com falha anotada, chave que parou, chave da equipe e a etapa 4 de 5 do cadastro (sem chave, com chave e com equipe). Nenhum erro no console |
| **Claude, chamada real** | Os três papéis responderam em JSON válido, de 1 a 1,6 segundo cada. O teste da tela aceitou a chave e recusou, com a mensagem certa, uma chave errada de propósito |
| **Gemini, chamada real** | Com a `GEMINI_API_KEY` que já estava no terminal do Sandro. Duas rodadas, os três papéis em JSON válido. Tempo bem variável: de 1,3 a 8 segundos para decidir e de 2,9 a 7,6 segundos para escrever. O teste da tela aceitou a chave |
| **OpenAI, chamada real** | A `OPENAI_API_KEY` do terminal do Sandro foi recusada pela OpenAI (erro 401, chave inválida). Isso confirmou de verdade o caminho de erro: o motor classifica como chave recusada e a tela mostra "A OpenAI não reconheceu essa chave". **A resposta normal da OpenAI não foi testada** |

O teste real fica guardado em `services/meeting-engine/scripts/teste-real-provedores.ts` e pode ser repetido a qualquer momento.

## O que NÃO foi testado de verdade

- A OpenAI respondendo (falta uma chave válida e com crédito). Os formatos de pedido e de resposta só passaram por testes com a rede simulada.
- Qualquer provedor novo dentro de uma reunião real (motor em produção mais a extensão).
- Guardar a chave pela tela contra o banco: depende da migração 0013.
- O convite no painel de reuniões (`/app`) e a coluna nova do backoffice: conferidos por tipos e build, não abertos no navegador (pedem login).
- Erros reais de limite e de falta de crédito em OpenAI e Gemini: só simulados, a partir do que a documentação descreve.

## Para publicar (só com o "pode publicar" do Sandro)

A ordem importa: **aprovação, banco, motor, site**.

1. O Sandro aprova o texto novo da política e a data vai em `approvedOn` (`apps/web/src/lib/privacy.ts`). Sem isso o site não pode ser publicado: `/privacidade` sairia do ar, e a extensão tem um link para ela.
2. Commit do trabalho.
3. Migração `0013` no banco de produção. Ela só alarga a lista de provedores aceitos e não muda nenhuma linha que já existe. Pode ir primeiro sem risco: o motor e o site que estão no ar continuam funcionando.
4. Motor (EasyPanel). Tem de ir **antes** do site. O motor que está no ar não lê o provedor da chave: se o site novo deixasse alguém guardar uma chave da OpenAI ou do Gemini, o motor antigo a mandaria para a Anthropic como se fosse dela. A chamada falharia, a chave seria marcada como inválida e, pior, a chave do cliente teria sido enviada ao provedor errado. O motor novo com o site antigo funciona igual a hoje, porque todas as chaves guardadas são da Anthropic.
5. Site (Vercel). Só depois do banco (sem a migração, guardar uma chave da OpenAI ou do Gemini dá erro) e do motor.
6. Com o site novo no ar: mandar os PDFs novos aos vendedores e fazer o teste 4 do roteiro (Elias).

## Publicação (2026-12-10)

Feita com o "Sim, publicar" do Sandro, na ordem banco, motor, site.

| Passo | O que foi feito | Como foi conferido |
|-------|-----------------|--------------------|
| GitHub | Commit `bac7b2d` em `main` | `main` igual a `origin/main` |
| Banco | Migração `0013` pelo editor de SQL do painel | `workspace_llm_keys_provider_check` aceita `anthropic`, `openai` e `gemini`; é a única regra de provedor |
| Motor | Deploy no EasyPanel a partir do GitHub | `/health` com `uptimeS` de 32 segundos logo depois; `/experts` devolveu os 8 clones |
| Site | Cópia limpa do `bac7b2d`, `vercel deploy --prod` (deployment `meet-copilot-68yt5zqor`) | `/privacidade` responde 200 com OpenAI, Gemini e a seção "Qual IA recebe o texto da conversa", data "9 de dezembro de 2026"; link da política presente no login e na página inicial; `/app/ia` e `/onboarding` pedem login; download da extensão e `/api/keepalive` respondem; o agendamento diário continua listado |
| Cadastro | Conta do Sandro aberta no navegador, sem preencher nada | A tela mostra "Etapa 1 de 5" com a etapa "IA" na lista |

Para voltar o site à versão anterior: `vercel promote https://meet-copilot-ouv5gy77w-sandro-nogueiras-projects.vercel.app --scope sandro-nogueiras-projects`. O motor novo funciona com o site antigo; a migração não precisa ser desfeita.

**Continua sem teste real depois da publicação:** a tela "IA do copiloto" (`/app/ia`) aberta em produção (a conta do Sandro ainda está na etapa 1 do cadastro), guardar uma chave de verdade pela tela, a OpenAI respondendo e uma reunião real com um provedor novo. São o teste 4 do roteiro, com o Elias.

## Limitações conhecidas

- Nos testes o Gemini foi mais lento e mais irregular que o Claude. Com ele as sugestões ao vivo podem chegar alguns segundos depois.
- Pelo plano B (D5), quando o provedor do cliente falha a plataforma paga aquela chamada. A falha fica anotada com a data, mas não há limite automático.
- O teste antes de guardar usa um pedido mínimo, diferente do pedido completo do motor. Uma chave pode passar no teste e o pedido completo falhar; nesse caso o plano B cobre e a falha aparece na tela.
- As sugestões ao vivo continuam sem registrar quem pagou (a tabela `suggestions` não tem esse campo); `usage_events` de relatório e proposta registra.
- O Google não documenta o formato da chave do Gemini, então a tela só recusa o que claramente é de outro provedor.
- A falha anotada fica na tela até a chave ser guardada de novo; por isso aparece sempre com a data.
