import { supabaseAdmin } from '@/lib/supabase/admin'
import { isLlmKeyProvider, type LlmKeyProvider } from '@/lib/llm-providers'

export { testProviderKey, type KeyTestResult } from '@/lib/llm-key-probe'

/**
 * Chave de IA do cliente: leitura do estado para a tela (o teste real da chave
 * mora em llm-key-probe.ts e é só repassado daqui).
 * SOMENTE servidor (usa service_role). A tabela workspace_llm_keys não tem
 * policy de cliente; daqui só saem metadados, nunca a chave nem o texto cifrado.
 */

/** O que a tela "IA do copiloto" precisa saber. Nunca inclui a chave. */
export type LlmKeyState =
  | { mode: 'none' }
  | {
      mode: 'own'
      provider: LlmKeyProvider
      hint: string
      working: boolean
      /** Motivo da invalidação (working = false) ou da última falha passageira (working = true). */
      lastError: string | null
      /** Quando a última falha foi anotada (só com a chave ainda ativa). */
      troubleAt: string | null
      testedAt: string | null
    }
  | { mode: 'team'; provider: LlmKeyProvider; teamName: string; working: boolean }
  | { mode: 'unavailable' }

function providerOf(value: unknown): LlmKeyProvider {
  return isLlmKeyProvider(value) ? value : 'anthropic'
}

export async function loadLlmKeyState(workspaceId: string): Promise<LlmKeyState> {
  const admin = supabaseAdmin()
  if (!admin) return { mode: 'unavailable' }

  const { data: row, error } = await admin
    .from('workspace_llm_keys')
    .select('provider, key_hint, source_workspace_id, status, last_error, last_ok_at, updated_at')
    .eq('workspace_id', workspaceId)
    .maybeSingle()
  if (error) {
    console.error('[llm-keys] leitura do estado falhou:', error.message)
    return { mode: 'unavailable' }
  }
  if (!row) return { mode: 'none' }

  if (row.source_workspace_id) {
    const [{ data: team }, { data: source }] = await Promise.all([
      admin.from('workspaces').select('name').eq('id', row.source_workspace_id).maybeSingle(),
      admin
        .from('workspace_llm_keys')
        .select('provider, key_hint, status')
        .eq('workspace_id', row.source_workspace_id)
        .maybeSingle(),
    ])
    return {
      mode: 'team',
      provider: providerOf(source?.provider),
      teamName: (team?.name as string | undefined) ?? 'sua equipe',
      working: Boolean(source?.key_hint) && source?.status === 'active',
    }
  }

  const working = row.status === 'active'
  const lastError = (row.last_error as string | null) ?? null
  return {
    mode: 'own',
    provider: providerOf(row.provider),
    hint: (row.key_hint as string | null) ?? '????',
    working,
    lastError,
    troubleAt: working && lastError ? ((row.updated_at as string | null) ?? null) : null,
    testedAt: (row.last_ok_at as string | null) ?? null,
  }
}
