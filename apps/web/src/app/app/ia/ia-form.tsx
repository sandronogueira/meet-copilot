'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import type { LlmKeyState } from '@/lib/llm-keys'
import { PROVIDER_INFO } from '@/lib/llm-providers'
import { removeLlmKeyAction } from './actions'
import { LlmKeySetup } from './llm-key-setup'

const card = 'bg-[#111214] border border-white/10 rounded-xl p-6 md:p-8 space-y-6'
const ghostBtn =
  'bg-transparent text-sm text-on-surface-variant border border-white/10 rounded-lg px-4 py-2.5 hover:border-white/30 transition-colors disabled:opacity-50'

function fmtDate(iso: string | null): string | null {
  if (!iso) return null
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit' })
}

export function IaForm({ state }: { state: LlmKeyState }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [replacing, setReplacing] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)

  function saved() {
    setError(null)
    setReplacing(false)
    setDone('Chave conectada. O copiloto já usa a IA da sua empresa.')
    router.refresh()
  }

  function remove() {
    setError(null)
    setDone(null)
    startTransition(async () => {
      const r = await removeLlmKeyAction()
      if (r.error) setError(r.error)
      else setDone('Chave removida. O copiloto voltou a usar a nossa IA.')
      setConfirmRemove(false)
    })
  }

  return (
    <div className="max-w-[640px] mx-auto">
      <header className="mb-8">
        <p className="font-label-caps text-label-caps text-primary-fixed tracking-widest mb-3">IA DO COPILOTO</p>
        <h1 className="font-display-lg text-3xl text-primary mb-2">Use a IA da sua empresa</h1>
        <p className="text-on-surface-variant text-body-sm leading-relaxed">
          O copiloto já funciona com a nossa IA. Se preferir, conecte a conta de IA da sua empresa (OpenAI,
          Claude ou Gemini): o consumo passa a sair da conta dela, e o copiloto continua igual.
        </p>
      </header>

      {state.mode === 'unavailable' ? (
        <div className={card}>
          <p className="text-on-surface-variant text-body-sm">
            Esta configuração está indisponível no momento. Tente de novo mais tarde.
          </p>
        </div>
      ) : null}

      {state.mode === 'team' ? (
        <div className={card}>
          <div>
            <p className="text-primary font-medium mb-1">
              Sua conta usa a IA da equipe {state.teamName} ({PROVIDER_INFO[state.provider].name})
            </p>
            <p className="text-on-surface-variant text-body-sm leading-relaxed">
              Você não precisa fazer nada. A chave é cuidada por quem administra a equipe.
            </p>
          </div>
          {!state.working ? (
            <p className="text-error text-body-sm">
              A chave da equipe está com problema. Enquanto isso, o copiloto usa a nossa IA.
            </p>
          ) : null}
        </div>
      ) : null}

      {state.mode === 'own' ? (
        <div className={card}>
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-primary font-medium mb-1">
                {PROVIDER_INFO[state.provider].name} · chave terminada em ••••{state.hint}
              </p>
              <p className="text-on-surface-variant text-body-sm">
                {state.working
                  ? `Conectada${fmtDate(state.testedAt) ? ` e testada em ${fmtDate(state.testedAt)}` : ''}.`
                  : 'Parou de funcionar.'}
              </p>
            </div>
            <span
              className={`text-xs font-bold px-2 py-1 rounded-full border shrink-0 ${
                state.working ? 'text-primary-fixed border-primary-fixed/40' : 'text-error border-error/50'
              }`}
            >
              {state.working ? 'Ativa' : 'Com problema'}
            </span>
          </div>

          {!state.working ? (
            <p className="text-error text-body-sm">
              {state.lastError ?? 'O provedor recusou a chave.'} Enquanto isso, o copiloto usa a nossa IA. Cole
              uma chave nova para voltar a usar a sua.
            </p>
          ) : null}

          {/* chave ativa, mas a última chamada com ela falhou: o dono precisa saber */}
          {state.working && state.lastError ? (
            <p className="border border-white/10 rounded-lg p-3 text-body-sm text-on-surface-variant leading-relaxed">
              Última falha{fmtDate(state.troubleAt) ? ` em ${fmtDate(state.troubleAt)}` : ''}: {state.lastError} Nessa
              hora o copiloto usou a nossa IA. Se isso se repetir, confira o crédito e os limites da sua conta.
            </p>
          ) : null}

          {replacing || !state.working ? <LlmKeySetup initialProvider={state.provider} onSaved={saved} /> : null}

          <div className="flex flex-wrap gap-2">
            {state.working && !replacing ? (
              <button onClick={() => setReplacing(true)} disabled={pending} className={ghostBtn}>
                Trocar a chave ou o provedor
              </button>
            ) : null}
            {replacing && state.working ? (
              <button onClick={() => setReplacing(false)} disabled={pending} className={ghostBtn}>
                Cancelar a troca
              </button>
            ) : null}
            {confirmRemove ? (
              <>
                <button
                  onClick={remove}
                  disabled={pending}
                  className="bg-transparent text-sm font-bold text-error border border-error/50 rounded-lg px-4 py-2.5 hover:bg-error/10 transition-colors disabled:opacity-50"
                >
                  {pending ? 'Removendo…' : 'Confirmar remoção'}
                </button>
                <button onClick={() => setConfirmRemove(false)} disabled={pending} className={ghostBtn}>
                  Cancelar
                </button>
              </>
            ) : (
              <button onClick={() => setConfirmRemove(true)} disabled={pending} className={ghostBtn}>
                Remover a chave
              </button>
            )}
          </div>
        </div>
      ) : null}

      {state.mode === 'none' ? (
        <div className={card}>
          <LlmKeySetup onSaved={saved} />
        </div>
      ) : null}

      {error ? <p className="text-error text-body-sm mt-4">{error}</p> : null}
      {done ? <p className="text-primary-fixed text-body-sm mt-4">{done}</p> : null}
    </div>
  )
}
