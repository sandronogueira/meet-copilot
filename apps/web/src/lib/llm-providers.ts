/**
 * Os três provedores de IA que o cliente pode conectar, com o passo a passo de cada um.
 *
 * Módulo PURO (sem 'use client' nem 'use server', sem imports de alias): é usado pela
 * tela, pelas actions e pelos testes do motor, que conferem se a lista de modelos
 * daqui é a mesma de services/meeting-engine/src/lib/chat-providers.ts.
 *
 * Endereços e regras conferidos na documentação oficial em 2026-12-09.
 */

/** Na ordem em que o Sandro pediu: OpenAI, Claude, Gemini. */
export const LLM_KEY_PROVIDERS = ['openai', 'anthropic', 'gemini'] as const
export type LlmKeyProvider = (typeof LLM_KEY_PROVIDERS)[number]

export function isLlmKeyProvider(value: unknown): value is LlmKeyProvider {
  return typeof value === 'string' && (LLM_KEY_PROVIDERS as readonly string[]).includes(value)
}

/**
 * Modelos que o motor usa em cada provedor. O teste da chave chama TODOS antes de
 * guardar, para o dono descobrir agora (e não no meio de uma reunião) se a conta
 * dele não tem acesso a algum.
 */
export const PROVIDER_MODELS: Record<LlmKeyProvider, string[]> = {
  openai: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol'],
  anthropic: ['claude-haiku-4-5-20251001', 'claude-sonnet-5'],
  gemini: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
}

export interface ProviderInfo {
  id: LlmKeyProvider
  /** Nome que o usuário reconhece. */
  name: string
  /** Quem é, em uma frase. */
  tagline: string
  keyLabel: string
  placeholder: string
  steps: string[]
  links: { label: string; href: string }[]
  /** Aviso que o usuário precisa ler antes de usar (opcional). */
  warning?: string
}

export const PROVIDER_INFO: Record<LlmKeyProvider, ProviderInfo> = {
  openai: {
    id: 'openai',
    name: 'OpenAI',
    tagline: 'A empresa que faz o ChatGPT.',
    keyLabel: 'Chave da OpenAI',
    placeholder: 'sk-…',
    steps: [
      'Entre em platform.openai.com e crie uma conta. Ela é separada da conta do ChatGPT: assinar o ChatGPT não dá crédito aqui.',
      'Em "Billing", coloque crédito. O mínimo é 5 dólares; sem crédito a chave não funciona.',
      'Em "API keys", clique em "Create new secret key" e copie a chave na hora: ela aparece uma vez só. Começa com sk-.',
    ],
    links: [
      { label: 'Criar a chave na OpenAI', href: 'https://platform.openai.com/api-keys' },
      { label: 'Colocar crédito', href: 'https://platform.openai.com/account/billing' },
    ],
  },
  anthropic: {
    id: 'anthropic',
    name: 'Claude',
    tagline: 'A IA da Anthropic. É a que o copiloto usa por padrão.',
    keyLabel: 'Chave da Anthropic',
    placeholder: 'sk-ant-…',
    steps: [
      'Entre em console.anthropic.com e crie uma conta. A Anthropic é a empresa que faz o Claude.',
      'Em "Billing", coloque crédito. Sem crédito a chave não funciona.',
      'Em "API Keys", clique em "Create Key" e copie a chave. Ela começa com sk-ant-.',
    ],
    links: [{ label: 'Criar a chave na Anthropic', href: 'https://console.anthropic.com/settings/keys' }],
  },
  gemini: {
    id: 'gemini',
    name: 'Gemini',
    tagline: 'A IA do Google.',
    keyLabel: 'Chave do Gemini',
    placeholder: 'Cole a chave do Google AI Studio',
    steps: [
      'Entre em aistudio.google.com/apikey com a sua conta Google e clique em "Create API key". Copie a chave.',
      'Ative a cobrança: em aistudio.google.com/projects, abra o projeto e clique em "Set up billing". O mínimo é 5 dólares.',
      'Cole a chave aqui embaixo.',
    ],
    links: [
      { label: 'Criar a chave no Google AI Studio', href: 'https://aistudio.google.com/apikey' },
      { label: 'Ativar a cobrança', href: 'https://aistudio.google.com/projects' },
    ],
    warning:
      'Não pule o passo 2. Na versão gratuita do Gemini, o Google pode usar o conteúdo das suas reuniões para melhorar os produtos dele, e pessoas podem ler. Com a cobrança ativa isso não acontece.',
  },
}

/**
 * Confere só o FORMATO da chave, para pegar colagem no provedor errado antes de
 * gastar uma chamada. Devolve a mensagem de erro ou null. Quem prova que a chave
 * funciona é o teste real (lib/llm-key-probe.ts).
 */
export function keyFormatProblem(provider: LlmKeyProvider, rawKey: string): string | null {
  const key = rawKey.trim()
  if (key.length < 20) return 'Cole a chave completa.'
  if (/\s/.test(key)) return 'A chave não pode ter espaços nem quebras de linha. Copie de novo, só a chave.'

  const looksAnthropic = key.startsWith('sk-ant-')
  const looksOpenAi = key.startsWith('sk-') && !looksAnthropic

  if (provider === 'anthropic') {
    if (looksOpenAi) return 'Essa parece ser uma chave da OpenAI. Escolha "OpenAI" acima ou cole a chave da Anthropic.'
    if (!looksAnthropic) return 'Essa chave não tem o formato da Anthropic. Ela começa com "sk-ant-".'
    return null
  }
  if (provider === 'openai') {
    if (looksAnthropic) return 'Essa é uma chave da Anthropic. Escolha "Claude" acima ou cole a chave da OpenAI.'
    if (!looksOpenAi) return 'Essa chave não tem o formato da OpenAI. Ela começa com "sk-".'
    return null
  }
  // Gemini: o Google não documenta prefixo nem tamanho (o formato mudou em 2026), então só
  // dá para recusar o que claramente é de outro provedor.
  if (looksAnthropic) return 'Essa é uma chave da Anthropic. Escolha "Claude" acima ou cole a chave do Gemini.'
  if (looksOpenAi) return 'Essa parece ser uma chave da OpenAI. Escolha "OpenAI" acima ou cole a chave do Gemini.'
  return null
}
