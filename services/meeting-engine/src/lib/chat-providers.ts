import { ok, err, type ModuleOutput } from '@meet-copilot/shared'
import { Anthropic, MODELS } from './anthropic'

/**
 * Uma chamada de texto, três provedores: Anthropic (Claude), OpenAI e Google Gemini.
 *
 * O cliente escolhe UM provedor e cola a chave dele; o copiloto usa esse provedor
 * nas sugestões ao vivo, no relatório e na proposta. Este arquivo esconde as
 * diferenças de cada API atrás de `chatComplete`. Sem SDK: é fetch direto, como
 * o resto do motor.
 *
 * MODELOS E PARÂMETROS: conferidos na documentação oficial em 2026-12-09.
 *   OpenAI   developers.openai.com/api/docs/models (Chat Completions)
 *   Gemini   aistudio.google.com/docs/models (generateContent nativo)
 * As famílias mudam rápido. Antes de trocar um id, confira a página do provedor.
 */

export const CHAT_PROVIDERS = ['anthropic', 'openai', 'gemini'] as const
export type ChatProvider = (typeof CHAT_PROVIDERS)[number]

export function isChatProvider(value: unknown): value is ChatProvider {
  return typeof value === 'string' && (CHAT_PROVIDERS as readonly string[]).includes(value)
}

/**
 * Papel da chamada. router = decide barato se vale sugerir; generator = escreve a
 * sugestão ao vivo (latência importa); finalizer = relatório e proposta (qualidade importa).
 */
export type ChatRole = 'router' | 'generator' | 'finalizer'

export const PROVIDER_MODELS: Record<ChatProvider, Record<ChatRole, string>> = {
  anthropic: { router: MODELS.router, generator: MODELS.generator, finalizer: 'claude-sonnet-5' },
  // luna: o mais barato; terra: "fast responses" e aceita raciocínio desligado; sol: o de uso geral
  openai: { router: 'gpt-6-luna', generator: 'gpt-6.1-terra', finalizer: 'gpt-6.2-sol' },
  // flash-lite e hydrogen são os dois recomendados para projetos novos e existem no nível gratuito
  gemini: { router: 'gemini-3.5-flash-lite', generator: 'gemini-4-hydrogen', finalizer: 'gemini-4-hydrogen' },
}

/** Nome do provedor em texto de usuário. */
export const PROVIDER_LABEL: Record<ChatProvider, string> = {
  anthropic: 'A Anthropic',
  openai: 'A OpenAI',
  gemini: 'O Gemini',
}

export interface ChatRequest {
  role: ChatRole
  system: string
  userText: string
  /** Tokens de RESPOSTA visível esperados. A folga de raciocínio de cada provedor é somada aqui dentro. */
  maxTokens: number
  /** Só Anthropic: cache do system (prefixo pesado e repetido). */
  cacheSystem?: boolean
  /** false = não pedir modo JSON ao provedor (usado no teste de chave). Padrão: true. */
  json?: boolean
  timeoutMs?: number
}

export interface ChatResult {
  text: string
  model: string
  tokensIn: number
  tokensOut: number
}

const DEFAULT_TIMEOUT_MS: Record<ChatRole, number> = { router: 30_000, generator: 30_000, finalizer: 300_000 }

/**
 * Raciocínio por papel. OpenAI: luna e terra aceitam "none"; o sol recusa "none"
 * e a doc manda usar "low". Gemini 4 não desliga o raciocínio: "low" é o mínimo
 * do hydrogen, e "minimal" só existe no flash-lite.
 */
const OPENAI_EFFORT: Record<ChatRole, string> = { router: 'none', generator: 'none', finalizer: 'low' }
const GEMINI_THINKING: Record<ChatRole, string> = { router: 'minimal', generator: 'low', finalizer: 'medium' }
/** Os tokens de raciocínio contam no teto de saída nos dois provedores: sem folga, o JSON sai cortado. */
const REASONING_HEADROOM: Record<ChatRole, number> = { router: 512, generator: 2_048, finalizer: 6_000 }

function httpError(provider: ChatProvider, status: number, body: string): ModuleOutput<never> {
  return err('LLM_HTTP', `HTTP ${status}`, { status, body: body.slice(0, 600), provider })
}

async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs: number,
): Promise<{ res: Response } | { netError: string }> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
    return { res }
  } catch (e) {
    return { netError: e instanceof Error ? e.message : 'falha de rede/timeout' }
  }
}

async function completeOpenAI(apiKey: string, req: ChatRequest): Promise<ModuleOutput<ChatResult>> {
  const model = PROVIDER_MODELS.openai[req.role]
  const effort = OPENAI_EFFORT[req.role]
  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: req.system },
      { role: 'user', content: req.userText },
    ],
    // max_tokens é deprecado; max_completion_tokens inclui os tokens de raciocínio
    max_completion_tokens: req.maxTokens + (effort === 'none' ? 0 : REASONING_HEADROOM[req.role]),
    reasoning_effort: effort,
    // temperature é omitido de propósito: a doc manda não enviar nesses modelos
  }
  // Modo JSON da OpenAI exige a palavra "JSON" no contexto; todos os prompts do copiloto a têm.
  if (req.json !== false) body.response_format = { type: 'json_object' }

  const out = await postJson(
    'https://api.openai.com/v1/chat/completions',
    { Authorization: `Bearer ${apiKey}` },
    body,
    req.timeoutMs ?? DEFAULT_TIMEOUT_MS[req.role],
  )
  if ('netError' in out) return err('LLM_NET', out.netError)
  if (!out.res.ok) return httpError('openai', out.res.status, await out.res.text().catch(() => ''))

  let json: {
    choices?: Array<{ message?: { content?: string | null } }>
    usage?: { prompt_tokens?: number; completion_tokens?: number }
  }
  try {
    json = (await out.res.json()) as typeof json
  } catch {
    return err('LLM_PARSE', 'resposta não-JSON da OpenAI')
  }
  const text = (json.choices?.[0]?.message?.content ?? '').trim()
  if (!text) return err('LLM_EMPTY_RESPONSE', 'a OpenAI respondeu sem texto')
  return ok({ text, model, tokensIn: json.usage?.prompt_tokens ?? 0, tokensOut: json.usage?.completion_tokens ?? 0 })
}

async function completeGemini(apiKey: string, req: ChatRequest): Promise<ModuleOutput<ChatResult>> {
  const model = PROVIDER_MODELS.gemini[req.role]
  // generateContent nativo: é "legado, mas totalmente suportado", e o formato dele é o
  // único documentado por inteiro. O modo JSON não é pedido: a doc só o mostra junto de
  // um schema; o prompt já exige JSON e extractJson tolera cercas e texto em volta.
  const body = {
    system_instruction: { parts: [{ text: req.system }] },
    contents: [{ role: 'user', parts: [{ text: req.userText }] }],
    generationConfig: {
      maxOutputTokens: req.maxTokens + REASONING_HEADROOM[req.role],
      thinkingConfig: { thinkingLevel: GEMINI_THINKING[req.role] },
      // temperature é omitido de propósito: ignorado hoje, erro 400 no futuro
    },
  }
  const out = await postJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    { 'x-goog-api-key': apiKey },
    body,
    req.timeoutMs ?? DEFAULT_TIMEOUT_MS[req.role],
  )
  if ('netError' in out) return err('LLM_NET', out.netError)
  if (!out.res.ok) return httpError('gemini', out.res.status, await out.res.text().catch(() => ''))

  let json: {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number }
  }
  try {
    json = (await out.res.json()) as typeof json
  } catch {
    return err('LLM_PARSE', 'resposta não-JSON do Gemini')
  }
  const text = (json.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? '')
    .join('')
    .trim()
  if (!text) return err('LLM_EMPTY_RESPONSE', 'o Gemini respondeu sem texto')
  const usage = json.usageMetadata ?? {}
  return ok({
    text,
    model,
    tokensIn: usage.promptTokenCount ?? 0,
    // o raciocínio é cobrado como saída
    tokensOut: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
  })
}

async function completeAnthropic(apiKey: string, req: ChatRequest): Promise<ModuleOutput<ChatResult>> {
  const model = PROVIDER_MODELS.anthropic[req.role]
  const res = await new Anthropic(apiKey).complete({
    model,
    system: [{ type: 'text', text: req.system, ...(req.cacheSystem ? { cache_control: { type: 'ephemeral' as const } } : {}) }],
    userText: req.userText,
    maxTokens: req.maxTokens,
    // só o router (haiku) recebe temperature; o sonnet-5 não aceita
    temperature: req.role === 'router' ? 0.1 : undefined,
  })
  if (!res.ok) return res
  const u = res.data.usage
  return ok({
    text: res.data.text,
    model,
    tokensIn: u.input_tokens + (u.cache_read_input_tokens ?? 0),
    tokensOut: u.output_tokens,
  })
}

/** Faz UMA chamada de texto no provedor indicado. Nunca lança: devolve ModuleOutput. */
export async function chatComplete(
  provider: ChatProvider,
  apiKey: string,
  req: ChatRequest,
): Promise<ModuleOutput<ChatResult>> {
  if (provider === 'openai') return completeOpenAI(apiKey, req)
  if (provider === 'gemini') return completeGemini(apiKey, req)
  return completeAnthropic(apiKey, req)
}
