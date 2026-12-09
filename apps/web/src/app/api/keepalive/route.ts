import { NextResponse } from 'next/server'

/**
 * GET /api/keepalive: mantém o banco acordado.
 *
 * O banco está no plano gratuito do Supabase, que pausa o projeto depois de
 * cerca de uma semana sem uso. Pausado, o endereço do banco some e ninguém
 * consegue entrar (aconteceu em julho e de novo em dezembro de 2026).
 * A Vercel chama esta rota uma vez por dia (ver apps/web/vercel.json) e ela faz
 * uma leitura mínima e pública no banco, o que conta como uso.
 *
 * Sem login e sem segredo de propósito: só lê uma linha que qualquer visitante
 * já pode ler (clones globais) e não devolve dado nenhum.
 */
export const dynamic = 'force-dynamic'

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) {
    return NextResponse.json({ ok: false, error: 'config ausente' }, { status: 503 })
  }

  try {
    const res = await fetch(`${url}/rest/v1/sales_experts?select=slug&scope=eq.global&limit=1`, {
      headers: { apikey: key, authorization: `Bearer ${key}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) {
      console.error('[keepalive] o banco respondeu com erro:', res.status)
      return NextResponse.json({ ok: false, status: res.status }, { status: 502 })
    }
    return NextResponse.json({ ok: true, at: new Date().toISOString() })
  } catch (e) {
    console.error('[keepalive] não foi possível falar com o banco:', e instanceof Error ? e.message : e)
    return NextResponse.json({ ok: false, error: 'banco inacessível' }, { status: 502 })
  }
}
