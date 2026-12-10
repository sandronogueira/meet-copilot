import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keyRejectionReason } from './client-llm-key'

// Rodar: `bun run test` (raiz do monorepo).

test('chave recusada pela Anthropic (401/403) condena a chave', () => {
  // formato do cliente direto (sugestões ao vivo)
  assert.match(keyRejectionReason({ code: 'ANTHROPIC', message: 'HTTP 401', details: '{"error":"invalid x-api-key"}' })!, /recusou/)
  // formato do roteador (relatório e proposta)
  assert.match(keyRejectionReason({ code: 'LLM_HTTP', message: 'HTTP 403', details: { status: 403, body: 'forbidden' } })!, /recusou/)
})

test('conta sem crédito condena a chave', () => {
  const body = '{"type":"error","error":{"message":"Your credit balance is too low to access the Anthropic API."}}'
  assert.match(keyRejectionReason({ code: 'ANTHROPIC', message: 'HTTP 400', details: body })!, /sem crédito/)
  assert.match(keyRejectionReason({ code: 'LLM_HTTP', message: 'HTTP 400', details: { status: 400, body } })!, /sem crédito/)
})

test('erro passageiro NÃO condena a chave', () => {
  assert.equal(keyRejectionReason({ code: 'ANTHROPIC', message: 'HTTP 429', details: 'rate limit' }), null)
  assert.equal(keyRejectionReason({ code: 'ANTHROPIC', message: 'HTTP 529', details: 'overloaded' }), null)
  assert.equal(keyRejectionReason({ code: 'LLM_HTTP', message: 'HTTP 500', details: { status: 500, body: '' } }), null)
  assert.equal(keyRejectionReason({ code: 'ANTHROPIC_NET', message: 'timeout' }), null)
  assert.equal(keyRejectionReason({ code: 'LLM_NET', message: 'falha de rede/timeout' }), null)
})

test('400 que não é de cobrança (pedido malformado) não condena a chave', () => {
  assert.equal(keyRejectionReason({ code: 'ANTHROPIC', message: 'HTTP 400', details: '{"error":"max_tokens: field required"}' }), null)
})

test('erros que não vêm do provedor são ignorados', () => {
  assert.equal(keyRejectionReason({ code: 'REPORT_SCHEMA', message: 'HTTP 401 dentro de um texto qualquer' }), null)
  assert.equal(keyRejectionReason({ code: 'LLM_NO_KEY', message: 'API key ausente para provider anthropic' }), null)
})

// ── Três provedores (OpenAI, Anthropic, Gemini) ───────────────────────────────
import { classifyKeyFailure } from './client-llm-key'

const http = (status: number, body: unknown) => ({
  code: 'LLM_HTTP',
  message: `HTTP ${status}`,
  details: { status, body: typeof body === 'string' ? body : JSON.stringify(body) },
})

test('OpenAI: chave inválida e conta sem crédito condenam a chave', () => {
  const invalida = classifyKeyFailure(http(401, { error: { message: 'Incorrect API key provided' } }), 'openai')
  assert.deepEqual(invalida, { kind: 'rejected', reason: 'A OpenAI recusou a chave (inválida, revogada ou sem permissão).' })

  for (const code of ['credit_balance_exhausted', 'organization_spend_limit_exceeded', 'project_spend_limit_exceeded']) {
    const semCredito = classifyKeyFailure(http(429, { error: { code } }), 'openai')
    assert.deepEqual(semCredito, { kind: 'rejected', reason: 'A conta da OpenAI está sem crédito.' }, code)
  }
  // o tipo antigo ainda pode vir no lugar do código novo
  assert.equal(classifyKeyFailure(http(429, { error: { type: 'insufficient_quota' } }), 'openai').kind, 'rejected')
})

test('OpenAI: limite de requisições e sobrecarga são passageiros, não condenam a chave', () => {
  assert.equal(classifyKeyFailure(http(429, { error: { type: 'rate_limit_error', code: 'slow_down' } }), 'openai').kind, 'unavailable')
  assert.equal(classifyKeyFailure(http(503, { error: { code: 'server_is_overloaded' } }), 'openai').kind, 'unavailable')
  assert.equal(keyRejectionReason(http(429, { error: { code: 'slow_down' } }), 'openai'), null)
})

test('Gemini: chave inválida vem como 400 com API_KEY_INVALID', () => {
  const body = { error: { status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.', details: [{ reason: 'API_KEY_INVALID' }] } }
  assert.deepEqual(classifyKeyFailure(http(400, body), 'gemini'), {
    kind: 'rejected',
    reason: 'O Gemini recusou a chave (inválida, revogada ou sem permissão).',
  })
  // o mesmo 400 em outro provedor é pedido malformado, não culpa da chave
  assert.equal(classifyKeyFailure(http(400, body), 'openai').kind, 'unavailable')
})

test('Gemini: sem permissão, saldo esgotado e país sem nível gratuito condenam a chave', () => {
  assert.equal(classifyKeyFailure(http(403, { error: { status: 'PERMISSION_DENIED' } }), 'gemini').kind, 'rejected')
  assert.deepEqual(classifyKeyFailure(http(402, { error: { status: 'RESOURCE_EXHAUSTED' } }), 'gemini'), {
    kind: 'rejected',
    reason: 'A conta do Gemini está sem crédito.',
  })
  const pais = classifyKeyFailure(http(400, { error: { status: 'FAILED_PRECONDITION' } }), 'gemini')
  assert.equal(pais.kind, 'rejected')
  assert.match(pais.reason, /Ative a cobrança/)
})

test('Gemini: cota ou limite esgotado (429) é passageiro: a chave segue valendo', () => {
  const cota = classifyKeyFailure(http(429, { error: { status: 'RESOURCE_EXHAUSTED' } }), 'gemini')
  assert.equal(cota.kind, 'unavailable')
  assert.match(cota.reason, /O Gemini limitou o uso da chave/)
})

test('modelo indisponível para a conta (404) condena a chave nos três provedores', () => {
  assert.match(keyRejectionReason(http(404, { error: { status: 'NOT_FOUND' } }), 'gemini')!, /conta do Gemini não tem acesso ao modelo/)
  assert.match(keyRejectionReason(http(404, { error: { code: 'model_not_found' } }), 'openai')!, /conta da OpenAI não tem acesso ao modelo/)
  assert.match(keyRejectionReason({ code: 'ANTHROPIC', message: 'HTTP 404', details: 'not_found_error' })!, /conta da Anthropic/)
})

test('rede, resposta fora do formato e pedido recusado não condenam a chave, mas pedem o plano B', () => {
  for (const error of [
    { code: 'LLM_NET', message: 'timeout' },
    { code: 'LLM_EMPTY_RESPONSE', message: 'a OpenAI respondeu sem texto' },
    { code: 'REPORT_SCHEMA', message: 'saída do modelo não validou o schema do relatório' },
    http(400, { error: { message: 'Unsupported parameter' } }),
  ]) {
    const failure = classifyKeyFailure(error, 'openai')
    assert.equal(failure.kind, 'unavailable', error.code)
    assert.ok(failure.reason.length > 10)
    assert.equal(keyRejectionReason(error, 'openai'), null)
  }
  assert.equal(classifyKeyFailure(http(400, { error: { status: 'INVALID_ARGUMENT' } }), 'gemini').kind, 'unavailable')
})
