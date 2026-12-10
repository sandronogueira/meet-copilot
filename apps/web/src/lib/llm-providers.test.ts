import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { LLM_KEY_PROVIDERS, PROVIDER_INFO, PROVIDER_MODELS, isLlmKeyProvider, keyFormatProblem } from './llm-providers'
import { testProviderKey } from './llm-key-probe'

// Rodar: `bun run test` (raiz do monorepo). Nenhuma chave real aparece aqui e a
// rede é SIMULADA: o teste real de cada provedor só acontece com a chave de alguém.

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

const OPENAI_KEY = 'sk-proj-chave-de-mentira-para-teste-0123456789'
const ANTHROPIC_KEY = 'sk-ant-api03-chave-de-mentira-para-teste-0123456789'
const GEMINI_KEY = 'AQ.chave-de-mentira-do-gemini-0123456789'

interface Call {
  url: string
  headers: Record<string, string>
  body: Record<string, unknown>
}

/** Cada chamada recebe a próxima resposta da fila; a última se repete. */
function mockFetch(responses: Array<{ status: number; body?: unknown }>): Call[] {
  const calls: Call[] = []
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    calls.push({
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
    })
    const r = responses[Math.min(calls.length - 1, responses.length - 1)]!
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status })
  }) as typeof fetch
  return calls
}

test('os três provedores, na ordem pedida, com passo a passo e links', () => {
  assert.deepEqual([...LLM_KEY_PROVIDERS], ['openai', 'anthropic', 'gemini'])
  for (const id of LLM_KEY_PROVIDERS) {
    const info = PROVIDER_INFO[id]
    assert.equal(info.id, id)
    assert.ok(info.steps.length >= 3, `${id}: passo a passo`)
    assert.ok(info.links.length >= 1 && info.links.every((l) => l.href.startsWith('https://')), `${id}: links`)
    assert.ok(PROVIDER_MODELS[id].length >= 2, `${id}: modelos`)
    // regra do produto: nenhum texto que alguém lê leva travessão
    assert.doesNotMatch(JSON.stringify(info), /[\u2014\u2013]/, `${id}: travessão`)
  }
  assert.equal(isLlmKeyProvider('gemini'), true)
  assert.equal(isLlmKeyProvider('groq'), false)
})

test('o Gemini avisa sobre a versão gratuita', () => {
  assert.match(PROVIDER_INFO.gemini.warning ?? '', /versão gratuita/)
})

test('formato da chave: aceita a certa e aponta colagem no provedor errado', () => {
  assert.equal(keyFormatProblem('openai', OPENAI_KEY), null)
  assert.equal(keyFormatProblem('anthropic', ANTHROPIC_KEY), null)
  assert.equal(keyFormatProblem('gemini', GEMINI_KEY), null)
  assert.equal(keyFormatProblem('gemini', 'AIzaSy-formato-antigo-do-google-0123456789'), null)

  assert.match(keyFormatProblem('openai', ANTHROPIC_KEY)!, /chave da Anthropic/)
  assert.match(keyFormatProblem('anthropic', OPENAI_KEY)!, /chave da OpenAI/)
  assert.match(keyFormatProblem('gemini', OPENAI_KEY)!, /chave da OpenAI/)
  assert.match(keyFormatProblem('gemini', ANTHROPIC_KEY)!, /chave da Anthropic/)
  assert.match(keyFormatProblem('openai', GEMINI_KEY)!, /formato da OpenAI/)
  assert.match(keyFormatProblem('anthropic', GEMINI_KEY)!, /formato da Anthropic/)
})

test('formato da chave: curta demais ou com espaço no meio é recusada', () => {
  assert.match(keyFormatProblem('openai', 'sk-curta')!, /completa/)
  assert.match(keyFormatProblem('gemini', 'chave com espaço no meio 0123456789')!, /espaços/)
  // espaço sobrando nas pontas é perdoado: acontece ao copiar
  assert.equal(keyFormatProblem('openai', `  ${OPENAI_KEY}\n`), null)
})

test('teste da chave OpenAI: chama os três modelos do copiloto, com a chave só no cabeçalho', async () => {
  const calls = mockFetch([{ status: 200 }])
  assert.deepEqual(await testProviderKey('openai', OPENAI_KEY), { ok: true })
  assert.deepEqual(calls.map((c) => c.body.model), PROVIDER_MODELS.openai)
  for (const c of calls) {
    assert.equal(c.url, 'https://api.openai.com/v1/chat/completions')
    assert.equal(c.headers.Authorization, `Bearer ${OPENAI_KEY}`)
    assert.equal(c.body.max_completion_tokens, 16)
    assert.equal('max_tokens' in c.body, false)
  }
})

test('teste da chave Gemini e Anthropic: endpoint e cabeçalho de cada um', async () => {
  const gemini = mockFetch([{ status: 200 }])
  assert.deepEqual(await testProviderKey('gemini', GEMINI_KEY), { ok: true })
  assert.equal(gemini.length, PROVIDER_MODELS.gemini.length)
  assert.match(gemini[0]!.url, /\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/)
  assert.equal(gemini[0]!.headers['x-goog-api-key'], GEMINI_KEY)
  assert.equal(gemini.some((c) => c.url.includes(GEMINI_KEY)), false)

  const anthropic = mockFetch([{ status: 200 }])
  assert.deepEqual(await testProviderKey('anthropic', ANTHROPIC_KEY), { ok: true })
  assert.deepEqual(anthropic.map((c) => c.body.model), PROVIDER_MODELS.anthropic)
  assert.equal(anthropic[0]!.headers['x-api-key'], ANTHROPIC_KEY)
})

test('teste da chave: para no primeiro erro e explica em linguagem de usuário', async () => {
  const invalida = mockFetch([{ status: 400, body: { error: { status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } } }])
  const r1 = await testProviderKey('gemini', GEMINI_KEY)
  assert.equal(invalida.length, 1)
  assert.deepEqual(r1, { ok: false, error: 'O Gemini não reconheceu essa chave. Confira se copiou a chave inteira.' })

  mockFetch([{ status: 401, body: { error: { message: 'Incorrect API key provided' } } }])
  assert.match(((await testProviderKey('openai', OPENAI_KEY)) as { error: string }).error, /A OpenAI não reconheceu/)

  mockFetch([{ status: 429, body: { error: { code: 'credit_balance_exhausted' } } }])
  assert.match(((await testProviderKey('openai', OPENAI_KEY)) as { error: string }).error, /conta da OpenAI está sem crédito/)

  mockFetch([{ status: 429, body: { error: { status: 'RESOURCE_EXHAUSTED' } } }])
  assert.match(((await testProviderKey('gemini', GEMINI_KEY)) as { error: string }).error, /cobrança/)

  // o primeiro modelo passa, o segundo não existe para a conta
  mockFetch([{ status: 200 }, { status: 404, body: { error: { code: 'model_not_found' } } }])
  assert.match(((await testProviderKey('openai', OPENAI_KEY)) as { error: string }).error, /não tem acesso a um dos modelos/)
})

test('teste da chave: falha de rede vira mensagem, sem lançar e sem mostrar a chave', async () => {
  globalThis.fetch = (async () => {
    throw new Error(`falha ao conectar usando ${OPENAI_KEY}`)
  }) as unknown as typeof fetch
  const r = await testProviderKey('openai', OPENAI_KEY)
  assert.equal(r.ok, false)
  if (!r.ok) assert.equal(r.error.includes(OPENAI_KEY), false)
})
