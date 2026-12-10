import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { CHAT_PROVIDERS, PROVIDER_MODELS, chatComplete, isChatProvider } from './chat-providers'

// Rodar: `bun run test` (raiz do monorepo).
// A rede é SIMULADA (fetch trocado): estes testes provam o formato do pedido e a
// leitura da resposta conforme a documentação, não que a OpenAI ou o Gemini aceitam
// o pedido de verdade. Isso só uma chave real prova.

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

interface Captured {
  url: string
  headers: Record<string, string>
  body: Record<string, unknown>
}

function mockFetch(status: number, payload: unknown): Captured[] {
  const calls: Captured[] = []
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    calls.push({
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
    })
    return new Response(typeof payload === 'string' ? payload : JSON.stringify(payload), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  return calls
}

const FAKE = 'chave-de-mentira-so-para-teste'

test('os três provedores têm modelo para cada papel', () => {
  assert.deepEqual([...CHAT_PROVIDERS], ['anthropic', 'openai', 'gemini'])
  for (const provider of CHAT_PROVIDERS) {
    for (const role of ['router', 'generator', 'finalizer'] as const) {
      assert.ok(PROVIDER_MODELS[provider][role].length > 3, `${provider}/${role}`)
    }
  }
  assert.equal(isChatProvider('openai'), true)
  assert.equal(isChatProvider('groq'), false)
  assert.equal(isChatProvider(null), false)
})

test('OpenAI: pedido no formato do Chat Completions e leitura da resposta', async () => {
  const calls = mockFetch(200, {
    choices: [{ message: { content: ' {"valeSugestao": true} ' } }],
    usage: { prompt_tokens: 120, completion_tokens: 18 },
  })
  const res = await chatComplete('openai', FAKE, { role: 'router', system: 'Responda SOMENTE JSON', userText: 'oi', maxTokens: 400 })
  assert.equal(res.ok, true)
  if (res.ok) assert.deepEqual(res.data, { text: '{"valeSugestao": true}', model: 'gpt-6-luna', tokensIn: 120, tokensOut: 18 })

  const call = calls[0]!
  assert.equal(call.url, 'https://api.openai.com/v1/chat/completions')
  assert.equal(call.headers.Authorization, `Bearer ${FAKE}`)
  assert.equal(call.body.model, 'gpt-6-luna')
  assert.equal(call.body.max_completion_tokens, 400) // raciocínio desligado: sem folga
  assert.equal(call.body.reasoning_effort, 'none')
  assert.deepEqual(call.body.response_format, { type: 'json_object' })
  assert.deepEqual(call.body.messages, [
    { role: 'system', content: 'Responda SOMENTE JSON' },
    { role: 'user', content: 'oi' },
  ])
  // parâmetros que a doc manda NÃO enviar nesses modelos
  assert.equal('max_tokens' in call.body, false)
  assert.equal('temperature' in call.body, false)
})

test('OpenAI: relatório usa o modelo forte, raciocínio baixo e folga no teto de saída', async () => {
  const calls = mockFetch(200, { choices: [{ message: { content: '{}' } }], usage: {} })
  await chatComplete('openai', FAKE, { role: 'finalizer', system: 'JSON', userText: 'x', maxTokens: 4096 })
  assert.equal(calls[0]!.body.model, 'gpt-6.2-sol')
  assert.equal(calls[0]!.body.reasoning_effort, 'low') // o sol recusa "none"
  assert.equal(calls[0]!.body.max_completion_tokens, 4096 + 6000)
})

test('OpenAI: json:false não pede modo JSON (teste de chave)', async () => {
  const calls = mockFetch(200, { choices: [{ message: { content: 'ok' } }] })
  await chatComplete('openai', FAKE, { role: 'router', system: 's', userText: 'ok', maxTokens: 8, json: false })
  assert.equal('response_format' in calls[0]!.body, false)
})

test('Gemini: pedido no formato generateContent e leitura da resposta', async () => {
  const calls = mockFetch(200, {
    candidates: [{ content: { parts: [{ text: 'pensando...', thought: true }, { text: '{"suggestions": []}' }] } }],
    usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 40, thoughtsTokenCount: 25 },
  })
  const res = await chatComplete('gemini', FAKE, { role: 'generator', system: 'Responda SOMENTE JSON', userText: 'oi', maxTokens: 1024 })
  assert.equal(res.ok, true)
  // o trecho de raciocínio não entra no texto, mas é cobrado como saída
  if (res.ok) assert.deepEqual(res.data, { text: '{"suggestions": []}', model: 'gemini-4-hydrogen', tokensIn: 300, tokensOut: 65 })

  const call = calls[0]!
  assert.equal(call.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent')
  assert.equal(call.headers['x-goog-api-key'], FAKE)
  assert.equal('Authorization' in call.headers, false)
  assert.equal(call.url.includes(FAKE), false) // a chave nunca vai na URL
  assert.deepEqual(call.body.system_instruction, { parts: [{ text: 'Responda SOMENTE JSON' }] })
  assert.deepEqual(call.body.contents, [{ role: 'user', parts: [{ text: 'oi' }] }])
  assert.deepEqual(call.body.generationConfig, {
    maxOutputTokens: 1024 + 2048,
    thinkingConfig: { thinkingLevel: 'low' }, // o hydrogen não desliga o raciocínio
  })
})

test('Gemini: o roteador usa o modelo barato com raciocínio mínimo', async () => {
  const calls = mockFetch(200, { candidates: [{ content: { parts: [{ text: '{}' }] } }] })
  await chatComplete('gemini', FAKE, { role: 'router', system: 's', userText: 'u', maxTokens: 400 })
  assert.match(calls[0]!.url, /gemini-3\.5-flash-lite:generateContent$/)
  assert.deepEqual((calls[0]!.body.generationConfig as { thinkingConfig: unknown }).thinkingConfig, { thinkingLevel: 'minimal' })
})

test('erro HTTP vira LLM_HTTP com status, corpo e provedor', async () => {
  mockFetch(429, { error: { code: 'credit_balance_exhausted', type: 'insufficient_quota' } })
  const res = await chatComplete('openai', FAKE, { role: 'router', system: 's', userText: 'u', maxTokens: 10 })
  assert.equal(res.ok, false)
  if (!res.ok) {
    assert.equal(res.error.code, 'LLM_HTTP')
    assert.equal(res.error.message, 'HTTP 429')
    const details = res.error.details as { status: number; body: string; provider: string }
    assert.equal(details.status, 429)
    assert.equal(details.provider, 'openai')
    assert.match(details.body, /credit_balance_exhausted/)
    assert.equal(JSON.stringify(res.error).includes(FAKE), false) // a chave não vaza no erro
  }
})

test('resposta sem texto e resposta que não é JSON viram erro, sem lançar', async () => {
  mockFetch(200, { choices: [{ message: { content: null } }] })
  const vazia = await chatComplete('openai', FAKE, { role: 'router', system: 's', userText: 'u', maxTokens: 10 })
  assert.equal(!vazia.ok && vazia.error.code, 'LLM_EMPTY_RESPONSE')

  mockFetch(200, { candidates: [] })
  const semCandidato = await chatComplete('gemini', FAKE, { role: 'router', system: 's', userText: 'u', maxTokens: 10 })
  assert.equal(!semCandidato.ok && semCandidato.error.code, 'LLM_EMPTY_RESPONSE')

  mockFetch(200, '<html>erro do proxy</html>')
  const html = await chatComplete('gemini', FAKE, { role: 'router', system: 's', userText: 'u', maxTokens: 10 })
  assert.equal(!html.ok && html.error.code, 'LLM_PARSE')
})

test('falha de rede vira LLM_NET, sem lançar', async () => {
  globalThis.fetch = (async () => {
    throw new Error('socket hang up')
  }) as unknown as typeof fetch
  const res = await chatComplete('openai', FAKE, { role: 'router', system: 's', userText: 'u', maxTokens: 10 })
  assert.equal(!res.ok && res.error.code, 'LLM_NET')
})

// ── O site e o motor falam dos mesmos modelos ─────────────────────────────────
import { PROVIDER_MODELS as WEB_MODELS } from '../../../../apps/web/src/lib/llm-providers'

test('a lista de modelos que o site testa é a mesma que o motor usa', () => {
  for (const provider of CHAT_PROVIDERS) {
    const engine = [...new Set(Object.values(PROVIDER_MODELS[provider]))].sort()
    assert.deepEqual([...WEB_MODELS[provider]].sort(), engine, provider)
  }
})
