-- ============================================================================
-- 0013: a chave de IA do cliente passa a aceitar tres provedores
--
-- A 0012 criou workspace_llm_keys aceitando so 'anthropic'. O cliente agora
-- escolhe UM entre OpenAI, Anthropic (Claude) e Google Gemini e cola a chave
-- dele. Aqui so muda a regra da coluna provider; nenhuma linha e alterada e
-- quem ja tem chave da Anthropic continua igual.
--
-- Em linhas de equipe (source_workspace_id preenchido) o provedor que vale e
-- o da linha do dono da chave; a coluna da linha de vinculo e so informativa.
-- Idempotente: pode rodar mais de uma vez.
-- ============================================================================

alter table workspace_llm_keys
  drop constraint if exists workspace_llm_keys_provider_check;

alter table workspace_llm_keys
  add constraint workspace_llm_keys_provider_check
  check (provider in ('anthropic', 'openai', 'gemini'));
