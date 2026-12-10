// Teste REAL dos provedores de IA que o cliente pode conectar (OpenAI, Claude, Gemini).
// Faz chamadas de verdade, pelos mesmos caminhos do motor: decidir se vale sugerir (router),
// escrever a sugestão (generator) e escrever relatório e proposta (finalizer). Também roda o
// teste de chave da tela "IA do copiloto". Custa frações de centavo na conta de cada chave.
//
// Uso: bun run scripts/teste-real-provedores.ts   (a partir de services/meeting-engine/)
// Chaves: linhas OPENAI_API_KEY=, GEMINI_API_KEY= e ANTHROPIC_API_KEY= no .env do motor.
// Para testar só alguns: bun run scripts/teste-real-provedores.ts openai gemini
// Provedor sem chave é pulado. As chaves nunca são impressas (nem os pedaços que o provedor devolve).

import { readFileSync } from 'node:fs'
import { CHAT_PROVIDERS, PROVIDER_MODELS, chatComplete, type ChatProvider, type ChatRole } from '../src/lib/chat-providers'
import { classifyKeyFailure } from '../src/lib/client-llm-key'
import { testProviderKey } from '../../../apps/web/src/lib/llm-key-probe'

const ENV_NAME: Record<ChatProvider, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
}

/** Lê do ambiente e, se vier vazio (algumas sessões zeram a variável), direto do .env do motor. */
function keyFor(provider: ChatProvider): string {
  const name = ENV_NAME[provider]
  const fromEnv = (process.env[name] ?? '').trim()
  if (fromEnv) return fromEnv
  try {
    const line = readFileSync(new URL('../.env', import.meta.url), 'utf8')
      .split('\n')
      .find((l) => l.startsWith(`${name}=`))
    return (line ?? '').slice(name.length + 1).trim().replace(/^["']|["']$/g, '')
  } catch {
    return ''
  }
}

// os mesmos limites de resposta que o motor usa em cada papel
const MAX_TOKENS: Record<ChatRole, number> = { router: 400, generator: 1024, finalizer: 4096 }

const SYSTEM =
  'Você é um copiloto de vendas. Responda SOMENTE com um JSON no formato ' +
  '{"sugerir": true ou false, "motivo": "uma frase curta"}. Nada antes, nada depois.'
const USER =
  'Trecho da reunião: [Cliente] Gostei, mas o preço está acima do que eu tinha separado para este ano. ' +
  '[Vendedor] Entendo. Posso te mostrar quanto vocês gastam hoje com o processo manual?'

/** Tira da mensagem a chave e qualquer pedaço de chave que o provedor repita na resposta de erro. */
function redact(text: string, key: string): string {
  return text
    .replaceAll(key, '***')
    .replace(/sk-[A-Za-z0-9_\-*.]{4,}/g, 'sk-***')
    .replace(/AIza[A-Za-z0-9_\-*.]{4,}/g, 'AIza***')
    .replace(/AQ\.[A-Za-z0-9_\-*.]{4,}/g, 'AQ.***')
}

function isJson(text: string): boolean {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return false
  try {
    JSON.parse(text.slice(start, end + 1))
    return true
  } catch {
    return false
  }
}

const only = process.argv.slice(2)
let failures = 0
for (const provider of CHAT_PROVIDERS) {
  if (only.length > 0 && !only.includes(provider)) continue
  const key = keyFor(provider)
  if (!key) {
    console.log(`\n${provider}: PULADO (falta a linha ${ENV_NAME[provider]}= no .env do motor)`)
    continue
  }
  console.log(`\n${provider}`)
  for (const role of ['router', 'generator', 'finalizer'] as const) {
    const started = Date.now()
    const r = await chatComplete(provider, key, { role, system: SYSTEM, userText: USER, maxTokens: MAX_TOKENS[role] })
    const ms = Date.now() - started
    if (r.ok) {
      const json = isJson(r.data.text)
      if (!json) failures++
      console.log(
        `  ${role.padEnd(9)} OK   ${r.data.model} · ${ms} ms · entrada ${r.data.tokensIn} · saída ${r.data.tokensOut} · ${json ? 'JSON válido' : 'RESPOSTA FORA DO FORMATO'}`,
      )
    } else {
      failures++
      const failure = classifyKeyFailure(r.error, provider)
      console.log(`  ${role.padEnd(9)} FALHOU ${PROVIDER_MODELS[provider][role]} · ${r.error.code} ${redact(r.error.message, key)}`)
      console.log(`            o motor trataria como: ${failure.kind} (${failure.reason})`)
      const body = (r.error.details as { body?: unknown } | undefined)?.body
      if (typeof body === 'string') console.log(`            resposta do provedor: ${redact(body, key).replace(/\s+/g, ' ').slice(0, 300)}`)
    }
  }
  const probe = await testProviderKey(provider, key)
  if (!probe.ok) failures++
  console.log(`  teste da tela: ${probe.ok ? 'chave aceita' : `RECUSADA (${redact(probe.error, key)})`}`)
}

console.log(failures === 0 ? '\nTudo certo nos provedores testados.' : `\n${failures} falha(s). Veja as linhas acima.`)
process.exit(failures === 0 ? 0 : 1)
