import { PROVIDER_LABEL, type ChatProvider } from './chat-providers'

/**
 * Quando uma chamada com a chave do CLIENTE falha, este arquivo decide o que a
 * falha significa. Em QUALQUER falha o motor refaz a chamada com a chave da
 * plataforma (a reunião do vendedor não pode ficar muda, e o relatório tem de sair).
 * O que muda é o que acontece com a chave:
 *
 *  - rejected: a chave não serve (inválida, revogada, sem crédito, sem acesso ao
 *    modelo). Ela é marcada como inválida, a tela avisa o dono e o motor para de usá-la.
 *  - unavailable: o provedor do cliente não entregou desta vez (limite de uso,
 *    instabilidade, erro, resposta fora do formato). A chave continua valendo; a
 *    falha fica anotada para o dono e para o backoffice verem.
 *
 * Os códigos de cada provedor foram conferidos na documentação oficial em 2026-12-09.
 */

export interface LlmErrorLike {
  code: string
  message: string
  details?: unknown
}

export type KeyFailure = { kind: 'rejected'; reason: string } | { kind: 'unavailable'; reason: string }

function statusOf(error: LlmErrorLike): number | null {
  const details = error.details
  if (details && typeof details === 'object' && typeof (details as { status?: unknown }).status === 'number') {
    return (details as { status: number }).status
  }
  const match = /HTTP (\d{3})/.exec(error.message)
  return match ? Number(match[1]) : null
}

function bodyOf(error: LlmErrorLike): string {
  const details = error.details
  if (typeof details === 'string') return details
  if (details && typeof details === 'object' && typeof (details as { body?: unknown }).body === 'string') {
    return (details as { body: string }).body
  }
  return ''
}

/** Sinais de "acabou o crédito ou o limite de gasto" no corpo do erro. */
const ANTHROPIC_NO_CREDIT = /credit balance|billing/i
const OPENAI_NO_CREDIT = /credit_balance_exhausted|insufficient_quota|spend_limit_exceeded|usage_limit_exceeded/i

/** "a conta da OpenAI", "a conta do Gemini": o nome da marca fica com as maiúsculas certas. */
const ACCOUNT_OF: Record<ChatProvider, string> = {
  anthropic: 'da Anthropic',
  openai: 'da OpenAI',
  gemini: 'do Gemini',
}

export function classifyKeyFailure(error: LlmErrorLike, provider: ChatProvider = 'anthropic'): KeyFailure {
  const who = PROVIDER_LABEL[provider]
  const rejected = (reason: string): KeyFailure => ({ kind: 'rejected', reason })
  const unavailable = (reason: string): KeyFailure => ({ kind: 'unavailable', reason })

  // ANTHROPIC = cliente direto da Anthropic; LLM_HTTP = os demais caminhos
  const fromProvider = error.code === 'ANTHROPIC' || error.code === 'LLM_HTTP'
  const status = fromProvider ? statusOf(error) : null
  if (status === null) {
    // rede, tempo esgotado, resposta vazia ou fora do formato
    return unavailable(`${who} não respondeu a tempo ou respondeu fora do formato esperado.`)
  }

  const body = bodyOf(error)
  const noCredit = rejected(`A conta ${ACCOUNT_OF[provider]} está sem crédito.`)

  if (status === 401 || status === 403) {
    return rejected(`${who} recusou a chave (inválida, revogada ou sem permissão).`)
  }
  // 402: saldo pré-pago esgotado
  if (status === 402) return noCredit
  if (status === 404) {
    return rejected(`A conta ${ACCOUNT_OF[provider]} não tem acesso ao modelo usado pelo copiloto.`)
  }
  if (status === 400) {
    if (provider === 'gemini' && /API_KEY_INVALID|API key not valid/i.test(body)) {
      return rejected('O Gemini recusou a chave (inválida, revogada ou sem permissão).')
    }
    if (provider === 'gemini' && /FAILED_PRECONDITION/i.test(body)) {
      return rejected(
        'A versão gratuita do Gemini não está disponível no país desta conta. Ative a cobrança no Google AI Studio.',
      )
    }
    if (provider === 'anthropic' && ANTHROPIC_NO_CREDIT.test(body)) return noCredit
    // 400 comum é pedido que o provedor não aceitou: problema nosso, não da chave
    return unavailable(`${who} não aceitou o pedido do copiloto (erro 400).`)
  }
  if (status === 429) {
    // a OpenAI usa 429 tanto para "sem crédito" quanto para "devagar": o corpo diz qual
    if (provider === 'openai' && OPENAI_NO_CREDIT.test(body)) return noCredit
    return unavailable(`${who} limitou o uso da chave (limite de requisições ou de cota).`)
  }
  if (status >= 500) return unavailable(`${who} estava instável.`)
  return unavailable(`${who} respondeu com erro (${status}).`)
}

/**
 * Motivo, em linguagem de usuário, pelo qual a chave do cliente não serve.
 * null = a falha não condena a chave.
 */
export function keyRejectionReason(error: LlmErrorLike, provider: ChatProvider = 'anthropic'): string | null {
  const failure = classifyKeyFailure(error, provider)
  return failure.kind === 'rejected' ? failure.reason : null
}
