import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import { jwtVerify } from 'jose'
import { loadConfig } from './config'
import { Persistence } from './lib/persistence'
import { SessionManager, type SessionClaims } from './session/SessionManager'
import { GroqWhisperProvider } from './stt/GroqWhisperProvider'
import type { STTProvider } from './stt/STTProvider'
import { CopilotPipeline } from './pipeline/CopilotPipeline'
import { Finalizer, type ClientLlm, type FinalizeOutcome, type LlmApiKeys } from './pipeline/Finalizer'
import { defaultLlmConfig } from './lib/llm-defaults'
import { classifyKeyFailure } from './lib/client-llm-key'
import type { ChatProvider } from './lib/chat-providers'

const config = loadConfig()
const persistence = new Persistence(config)

const pipeline = config.ANTHROPIC_API_KEY ? new CopilotPipeline(config.ANTHROPIC_API_KEY) : null
if (!pipeline) console.warn('[config] ANTHROPIC_API_KEY ausente: copiloto (sugestões) desativado')
/** Chaves de IA da PLATAFORMA, usadas quando o cliente não tem chave própria. */
const platformLlmKeys: LlmApiKeys = {
  anthropic: config.ANTHROPIC_API_KEY,
  groq: config.GROQ_API_KEY,
  nvidia: config.NVIDIA_API_KEY,
}
const finalizer = config.ANTHROPIC_API_KEY ? new Finalizer(platformLlmKeys) : null

// Alucinações clássicas do Whisper em áudio silencioso (pt) — descartadas.
const WHISPER_HALLUCINATIONS =
  /legendas?\s+(pela\s+comunidade|adriana|por|amara)|amara\.org|obrigado por assistir|inscreva-se no canal|^\s*(tchau[,.!\s]*)+$|^\s*\.+\s*$/i

const sessions = new SessionManager(persistence, pipeline)
const wsSecret = new TextEncoder().encode(config.ENGINE_WS_SECRET)
const startedAt = Date.now()

const stt: STTProvider | null = config.GROQ_API_KEY
  ? new GroqWhisperProvider(config.GROQ_API_KEY)
  : null
if (!stt) console.warn('[config] GROQ_API_KEY ausente: /ingest desativado')

const MAX_CHUNK_BYTES = 4 * 1024 * 1024

async function verifyToken(token: string): Promise<SessionClaims | null> {
  try {
    const { payload } = await jwtVerify(token, wsSecret)
    if (typeof payload.meetingId !== 'string' || typeof payload.workspaceId !== 'string') return null
    return {
      meetingId: payload.meetingId,
      workspaceId: payload.workspaceId,
      selfLabel: typeof payload.selfLabel === 'string' ? payload.selfLabel : undefined,
    }
  } catch {
    return null
  }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json',
    // chamado por extensão Chrome (origem chrome-extension://) — CORS liberado
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
  })
  res.end(JSON.stringify(body))
}

/**
 * POST /ingest?token=<JWT>&track=mic|tab&startedMs=<n>
 * Body: chunk de áudio (webm/opus ~15s) capturado pela extensão.
 * mic = o usuário (selfLabel) · tab = os demais participantes (prospect).
 */
async function handleIngest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!stt) {
    json(res, 503, { ok: false, error: { code: 'STT_OFF', message: 'GROQ_API_KEY não configurada' } })
    return
  }

  const url = new URL(req.url ?? '/', 'http://localhost')
  const claims = await verifyToken(url.searchParams.get('token') ?? '')
  if (!claims) {
    json(res, 403, { ok: false, error: { code: 'TOKEN', message: 'token inválido' } })
    return
  }

  const track = url.searchParams.get('track') === 'mic' ? 'mic' : 'tab'
  const startedMs = Number(url.searchParams.get('startedMs')) || 0

  const parts: Buffer[] = []
  let size = 0
  for await (const part of req) {
    size += (part as Buffer).length
    if (size > MAX_CHUNK_BYTES) {
      json(res, 413, { ok: false, error: { code: 'TOO_BIG', message: 'chunk acima de 4MB' } })
      return
    }
    parts.push(part as Buffer)
  }
  const audio = Buffer.concat(parts)
  if (audio.length < 1000) {
    json(res, 200, { ok: true, data: { skipped: 'chunk vazio' } })
    return
  }

  const mime = req.headers['content-type'] ?? 'audio/webm'
  const result = await stt.transcribeChunk(audio, mime, 'pt')
  if (!result.ok) {
    console.error(`[ingest ${claims.meetingId}] STT falhou:`, result.error)
    json(res, 502, result)
    return
  }

  const text = result.data.text
  if (text.length === 0) {
    json(res, 200, { ok: true, data: { skipped: 'sem fala no chunk' } })
    return
  }
  if (text.length < 120 && WHISPER_HALLUCINATIONS.test(text)) {
    console.log(`[ingest ${claims.meetingId}] alucinação descartada: "${text.slice(0, 60)}"`)
    json(res, 200, { ok: true, data: { skipped: 'alucinação de silêncio' } })
    return
  }

  const session = sessions.open(claims)
  await session.ingestSegment({
    speakerLabel: track === 'mic' ? (claims.selfLabel ?? 'Você') : 'Participante',
    text,
    startedMs,
    endedMs: startedMs + 15_000,
    isFinal: true,
  })

  json(res, 200, { ok: true, data: { text } })
}

/**
 * Roda uma geração pós-reunião com a IA do CLIENTE (provedor e chave dele), quando houver.
 * Se falhar por causa da chave ou do provedor dele, a geração é refeita com a chave da
 * plataforma: o usuário recebe o entregável de qualquer jeito.
 *  - rejected (inválida, sem crédito): a chave é marcada e a tela "IA do copiloto" avisa o dono.
 *  - unavailable (limite, instabilidade, erro, resposta fora do formato): a chave segue valendo
 *    e a falha fica anotada para o dono e o backoffice verem.
 */
async function withClientLlmKey<T>(
  workspaceId: string,
  run: (client: ClientLlm | null) => Promise<FinalizeOutcome<T>>,
): Promise<{ outcome: FinalizeOutcome<T>; keySource: 'workspace' | 'platform'; provider: ChatProvider | null }> {
  const client = await persistence.resolveClientLlmKey(workspaceId)
  if (!client) return { outcome: await run(null), keySource: 'platform', provider: null }

  const first = await run(client)
  const failure = first.result.ok ? null : classifyKeyFailure(first.result.error, client.provider)
  if (!failure) return { outcome: first, keySource: 'workspace', provider: client.provider }

  if (failure.kind === 'rejected') {
    console.warn(
      `[finalize] chave de IA do cliente (${client.provider}) recusada (workspace ${workspaceId}): ${failure.reason}`,
    )
    await persistence.markClientLlmKeyInvalid(client.ownerWorkspaceId, failure.reason)
  } else {
    console.warn(
      `[finalize] IA do cliente (${client.provider}) não entregou (workspace ${workspaceId}): ${failure.reason} Esta geração sai pela chave da plataforma.`,
    )
    await persistence.noteClientLlmKeyTrouble(client.ownerWorkspaceId, failure.reason)
  }
  return { outcome: await run(null), keySource: 'platform', provider: null }
}

/**
 * POST /report | /proposal ?token=<JWT meetingId+workspaceId>
 * Fecha a reunião: gera o entregável a partir da transcrição persistida,
 * grava no banco e transmite ao painel (broadcast 'report' | 'proposal').
 */
async function handleFinalize(
  req: IncomingMessage,
  res: ServerResponse,
  kind: 'report' | 'proposal',
): Promise<void> {
  if (!finalizer) {
    json(res, 503, { ok: false, error: { code: 'AI_OFF', message: 'ANTHROPIC_API_KEY ausente' } })
    return
  }
  if (!persistence.hasDb) {
    json(res, 503, { ok: false, error: { code: 'DB_OFF', message: 'service key ausente no engine' } })
    return
  }
  const url = new URL(req.url ?? '/', 'http://localhost')
  const claims = await verifyToken(url.searchParams.get('token') ?? '')
  if (!claims) {
    json(res, 403, { ok: false, error: { code: 'TOKEN', message: 'token inválido' } })
    return
  }

  const transcript = await persistence.loadTranscript(claims.meetingId)
  if (transcript.trim().length < 40) {
    json(res, 400, {
      ok: false,
      error: { code: 'EMPTY', message: 'Ainda não há transcrição suficiente nesta reunião.' },
    })
    return
  }

  const cfg =
    (await persistence.loadLlmConfig(claims.workspaceId, 'post_call')) ??
    defaultLlmConfig(claims.workspaceId, 'post_call')

  // cópia local: mantém o tipo não nulo dentro das funções passadas adiante
  const fin = finalizer

  if (kind === 'report') {
    const { outcome: report, keySource, provider } = await withClientLlmKey(claims.workspaceId, (client) =>
      fin.generateReport(cfg, transcript, client),
    )
    // Custo já gasto: registra o usage mesmo que o parsing do output falhe adiante.
    if (report.usage) {
      void persistence.recordLlmUsage(
        claims.workspaceId,
        claims.meetingId,
        'post_call',
        provider ?? cfg.provider,
        report.usage,
        keySource,
      )
    }
    if (!report.result.ok) {
      json(res, 502, report.result)
      return
    }
    await persistence.saveReport(claims.workspaceId, claims.meetingId, report.result.data)
    await persistence.broadcastEvent(claims.meetingId, 'report', report.result.data)
    json(res, 200, { ok: true, data: report.result.data })
    return
  }

  // proposal
  const ctx = await persistence.loadContext(claims.workspaceId, claims.meetingId)
  const {
    outcome: proposal,
    keySource: proposalKeySource,
    provider: proposalProvider,
  } = await withClientLlmKey(claims.workspaceId, (client) => fin.generateProposal(cfg, transcript, ctx, client))
  if (proposal.usage) {
    void persistence.recordLlmUsage(
      claims.workspaceId,
      claims.meetingId,
      'post_call',
      proposalProvider ?? cfg.provider,
      proposal.usage,
      proposalKeySource,
    )
  }
  if (!proposal.result.ok) {
    json(res, 502, proposal.result)
    return
  }
  const content = proposal.result.data
  const slug = `${(content.clienteNome || 'proposta')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 30)}-${Math.random().toString(36).slice(2, 10)}`
  const saved = await persistence.insertProposal(
    claims.workspaceId,
    claims.meetingId,
    slug,
    `Proposta · ${content.clienteNome || 'Cliente'}`,
    content.clienteNome || null,
    content,
  )
  if (!saved.ok) {
    json(res, 500, saved)
    return
  }
  const payload = { slug, url: `/p/${slug}` }
  await persistence.broadcastEvent(claims.meetingId, 'proposal', payload)
  json(res, 200, { ok: true, data: payload })
}

/**
 * GET /experts | POST /expert?expertId= — ?token=<JWT meetingId+workspaceId>
 * Lista os clones do workspace e troca o clone ativo NO MEIO da reunião:
 * atualiza o workspace, recarrega o contexto da sessão em memória e avisa
 * o painel via broadcast 'expert'.
 */
async function handleExperts(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!persistence.hasDb) {
    json(res, 503, { ok: false, error: { code: 'DB_OFF', message: 'service key ausente no engine' } })
    return
  }
  const url = new URL(req.url ?? '/', 'http://localhost')
  const claims = await verifyToken(url.searchParams.get('token') ?? '')
  if (!claims) {
    json(res, 403, { ok: false, error: { code: 'TOKEN', message: 'token inválido' } })
    return
  }

  if (req.method === 'GET') {
    const result = await persistence.listExperts(claims.workspaceId)
    json(res, result.ok ? 200 : 500, result)
    return
  }

  const expertId = url.searchParams.get('expertId') ?? ''
  if (!expertId) {
    json(res, 400, { ok: false, error: { code: 'EXPERT_ID', message: 'expertId ausente' } })
    return
  }
  const result = await persistence.setActiveExpert(claims.workspaceId, expertId)
  if (!result.ok) {
    json(res, 400, result)
    return
  }
  // sessão ao vivo (se houver) passa a pensar como o clone novo já no próximo tick
  await sessions.get(claims.meetingId)?.reloadContext()
  await persistence.broadcastEvent(claims.meetingId, 'expert', result.data)
  console.log(`[experts ${claims.meetingId}] clone ativo → ${result.data.name}`)
  json(res, 200, result)
}

/**
 * POST /end?token=<JWT> — encerramento explícito da reunião (botão Encerrar
 * da extensão). Libera a sessão em memória (timer/buffer/canal) e marca a
 * meeting como done — sem isso, sessões viravam vazamento permanente.
 */
async function handleEnd(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const claims = await verifyToken(url.searchParams.get('token') ?? '')
  if (!claims) {
    json(res, 403, { ok: false, error: { code: 'TOKEN', message: 'token inválido' } })
    return
  }
  await persistence.broadcastEvent(claims.meetingId, 'meeting_ended', { ts: Date.now() })
  sessions.close(claims.meetingId)
  await persistence.endMeeting(claims.meetingId)
  console.log(`[end ${claims.meetingId}] reunião encerrada pelo usuário`)
  json(res, 200, { ok: true })
}

const server = createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        ok: true,
        uptimeS: Math.round((Date.now() - startedAt) / 1000),
        sessions: sessions.count,
        memMB: Math.round(process.memoryUsage().rss / 1048576),
        idleMs: sessions.idleMs,
        supabase: Boolean(config.SUPABASE_URL),
        stt: stt?.name ?? null,
        copilot: Boolean(pipeline),
      }),
    )
    return
  }
  if (req.url?.startsWith('/ingest')) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
      })
      res.end()
      return
    }
    if (req.method === 'POST') {
      void handleIngest(req, res).catch((e: unknown) => {
        console.error('[ingest] erro não tratado:', e)
        if (!res.headersSent) json(res, 500, { ok: false })
      })
      return
    }
  }
  const pathname = (req.url ?? '/').split('?')[0]
  if (pathname === '/end') {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
      })
      res.end()
      return
    }
    if (req.method === 'POST') {
      void handleEnd(req, res).catch((e: unknown) => {
        console.error('[end] erro não tratado:', e)
        if (!res.headersSent) json(res, 500, { ok: false })
      })
      return
    }
  }
  if (pathname === '/experts' || pathname === '/expert') {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
      })
      res.end()
      return
    }
    if ((pathname === '/experts' && req.method === 'GET') || (pathname === '/expert' && req.method === 'POST')) {
      void handleExperts(req, res).catch((e: unknown) => {
        console.error('[experts] erro não tratado:', e)
        if (!res.headersSent) json(res, 500, { ok: false })
      })
      return
    }
  }
  const finalizeKind = req.url?.startsWith('/report')
    ? 'report'
    : req.url?.startsWith('/proposal')
      ? 'proposal'
      : null
  if (finalizeKind) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
      })
      res.end()
      return
    }
    if (req.method === 'POST') {
      void handleFinalize(req, res, finalizeKind).catch((e: unknown) => {
        console.error(`[${finalizeKind}] erro não tratado:`, e)
        if (!res.headersSent) json(res, 500, { ok: false })
      })
      return
    }
  }
  res.writeHead(404).end()
})

const wss = new WebSocketServer({ noServer: true })

/**
 * Upgrade em /stream?token=<JWT> — token curto assinado pelo apps/web na
 * criação do bot (HS256, claims: meetingId, workspaceId, selfLabel).
 */
server.on('upgrade', (req, socket, head) => {
  void (async () => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (url.pathname !== '/stream') {
      socket.destroy()
      return
    }
    const token = url.searchParams.get('token')
    if (!token) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      socket.destroy()
      return
    }

    let claims: SessionClaims
    try {
      const { payload } = await jwtVerify(token, wsSecret)
      if (typeof payload.meetingId !== 'string' || typeof payload.workspaceId !== 'string') {
        throw new Error('claims incompletas')
      }
      claims = {
        meetingId: payload.meetingId,
        workspaceId: payload.workspaceId,
        selfLabel: typeof payload.selfLabel === 'string' ? payload.selfLabel : undefined,
      }
    } catch {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
      socket.destroy()
      return
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      attachSession(ws, claims)
    })
  })()
})

function attachSession(ws: WebSocket, claims: SessionClaims): void {
  const session = sessions.open(claims)

  ws.on('message', (data) => {
    void session.handleRawMessage(data.toString()).catch((e: unknown) => {
      // fail-soft: nenhum frame derruba a sessão
      console.error(`[ws ${claims.meetingId}] erro ao processar frame:`, e)
    })
  })

  ws.on('close', () => {
    // Recall pode reconectar — a sessão persiste até o webhook de fim (bot done)
    console.log(`[ws ${claims.meetingId}] desconectado (sessão mantida para reconexão)`)
  })
}

server.listen(config.PORT, () => {
  console.log(`meeting-engine ouvindo em :${config.PORT} (WSS em /stream, health em /health)`)
})

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    console.log(`recebido ${sig}, encerrando...`)
    server.close(() => process.exit(0))
  })
}
