import { PROVIDER_MODELS, type LlmKeyProvider } from './llm-providers'

/**
 * Teste real da chave de IA do cliente, antes de guardar. Módulo PURO: não toca
 * no banco nem em segredo nosso, só fala com o provedor usando a chave recebida.
 * Por isso dá para testar com a rede simulada.
 */

export type KeyTestResult = { ok: true } | { ok: false; error: string }

/** Uma chamada mínima (pouquíssimos tokens) ao modelo, no formato de cada provedor. */
function probeRequest(provider: LlmKeyProvider, apiKey: string, model: string): { url: string; init: RequestInit } {
  const signal = AbortSignal.timeout(12_000)
  if (provider === 'openai') {
    return {
      url: 'https://api.openai.com/v1/chat/completions',
      init: {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model, max_completion_tokens: 16, messages: [{ role: 'user', content: 'ok' }] }),
        signal,
      },
    }
  }
  if (provider === 'gemini') {
    return {
      // a chave vai no cabeçalho, nunca na URL (URL acaba em log)
      url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      init: {
        method: 'POST',
        headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'ok' }] }],
          generationConfig: { maxOutputTokens: 16 },
        }),
        signal,
      },
    }
  }
  return {
    url: 'https://api.anthropic.com/v1/messages',
    init: {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] }),
      signal,
    },
  }
}

/** "A OpenAI recusou", "a conta do Gemini": artigo e preposição certos para cada marca. */
const SUBJECT: Record<LlmKeyProvider, string> = { openai: 'A OpenAI', anthropic: 'A Anthropic', gemini: 'O Gemini' }
const OF: Record<LlmKeyProvider, string> = { openai: 'da OpenAI', anthropic: 'da Anthropic', gemini: 'do Gemini' }

/** Traduz a recusa do provedor para uma frase que o dono da chave entende. */
function explain(provider: LlmKeyProvider, status: number, body: string): string {
  const who = SUBJECT[provider]
  const of = OF[provider]
  const noCredit = `A chave é válida, mas a conta ${of} está sem crédito. Coloque crédito e tente de novo.`

  if (provider === 'gemini' && status === 400 && /API_KEY_INVALID|API key not valid/i.test(body)) {
    return 'O Gemini não reconheceu essa chave. Confira se copiou a chave inteira.'
  }
  if (provider === 'gemini' && status === 400 && /FAILED_PRECONDITION/i.test(body)) {
    return 'A versão gratuita do Gemini não está disponível no seu país. Ative a cobrança no Google AI Studio e tente de novo.'
  }
  if (status === 401 || status === 403) {
    return `${who} não reconheceu essa chave. Confira se copiou a chave inteira.`
  }
  if (status === 402) return noCredit
  if (provider === 'anthropic' && status === 400 && /credit balance|billing/i.test(body)) return noCredit
  if (
    provider === 'openai' &&
    status === 429 &&
    /credit_balance_exhausted|insufficient_quota|spend_limit_exceeded|usage_limit_exceeded/i.test(body)
  ) {
    return noCredit
  }
  if (status === 404) return `Essa conta ${of} não tem acesso a um dos modelos usados pelo copiloto.`
  if (status === 429) {
    return provider === 'gemini'
      ? 'O Gemini limitou o teste agora. Se a cobrança não estiver ativa, ative; senão, tente de novo em um minuto.'
      : `${who} limitou o teste agora. Tente de novo em um minuto.`
  }
  return 'O provedor respondeu com erro ao testar a chave. Tente de novo em instantes.'
}

/**
 * Testa a chave com uma chamada real e minúscula a CADA modelo que o copiloto usa
 * naquele provedor (fração de centavo na conta do cliente). Só assim dá para saber
 * se a chave é aceita, se a conta tem crédito e se tem acesso aos modelos.
 */
export async function testProviderKey(provider: LlmKeyProvider, apiKey: string): Promise<KeyTestResult> {
  const [first, ...others] = PROVIDER_MODELS[provider]
  if (!first) return { ok: false, error: 'Este provedor ainda não está disponível.' }
  // o primeiro modelo sozinho: chave errada ou conta sem crédito param aqui, com uma chamada só
  const head = await probeModel(provider, apiKey, first)
  if (!head.ok) return head
  // os demais ao mesmo tempo, para o teste inteiro caber no tempo da tela (2 x 12s no pior caso)
  const rest = await Promise.all(others.map((model) => probeModel(provider, apiKey, model)))
  return rest.find((r) => !r.ok) ?? { ok: true }
}

async function probeModel(provider: LlmKeyProvider, apiKey: string, model: string): Promise<KeyTestResult> {
  const { url, init } = probeRequest(provider, apiKey, model)
  let res: Response
  try {
    res = await fetch(url, init)
  } catch {
    return { ok: false, error: 'Não conseguimos falar com o provedor agora. Tente de novo em instantes.' }
  }
  if (res.ok) {
    await res.body?.cancel().catch(() => undefined)
    return { ok: true }
  }
  return { ok: false, error: explain(provider, res.status, await res.text().catch(() => '')) }
}
