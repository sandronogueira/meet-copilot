'use client'

import { useState, useTransition } from 'react'
import { LLM_KEY_PROVIDERS, PROVIDER_INFO, type LlmKeyProvider } from '@/lib/llm-providers'
import { saveLlmKeyAction } from './actions'

const field =
  'w-full bg-surface-container-high border border-white/10 rounded-lg px-4 py-2.5 text-primary text-sm focus:outline-none focus:border-primary-fixed transition-colors'
const label = 'block font-label-caps text-label-caps text-on-surface-variant uppercase mb-3'

interface Props {
  /** Ao trocar uma chave que já existe, começa no provedor dela. */
  initialProvider?: LlmKeyProvider
  /** Chamado depois que a chave foi testada e guardada. */
  onSaved?: (provider: LlmKeyProvider) => void
}

/**
 * Os três passos para conectar a IA da empresa: escolher o provedor, pegar a
 * chave (com o passo a passo dele) e colar. Usado na tela "IA do copiloto" e no
 * cadastro inicial.
 */
export function LlmKeySetup({ initialProvider, onSaved }: Props) {
  const [pending, startTransition] = useTransition()
  const [provider, setProvider] = useState<LlmKeyProvider | null>(initialProvider ?? null)
  const [apiKey, setApiKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const info = provider ? PROVIDER_INFO[provider] : null

  function pick(next: LlmKeyProvider) {
    setProvider(next)
    // chave de um provedor não serve no outro: trocar de provedor limpa o campo
    setApiKey('')
    setError(null)
  }

  function save() {
    if (!provider) return
    setError(null)
    startTransition(async () => {
      const r = await saveLlmKeyAction({ provider, apiKey })
      if (r.error) {
        setError(r.error)
        return
      }
      // a chave some da tela assim que é guardada: daqui em diante só os 4 últimos caracteres
      setApiKey('')
      onSaved?.(provider)
    })
  }

  return (
    <div className="space-y-6">
      <div>
        <p className={label}>1. Escolha a IA da sua empresa</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {LLM_KEY_PROVIDERS.map((id) => {
            const p = PROVIDER_INFO[id]
            const on = provider === id
            return (
              <button
                key={id}
                type="button"
                onClick={() => pick(id)}
                aria-pressed={on}
                disabled={pending}
                className={`text-left rounded-lg p-4 border transition-colors disabled:opacity-50 ${
                  on
                    ? 'border-primary-fixed bg-primary-fixed/10'
                    : 'bg-transparent border-white/10 hover:border-white/30'
                }`}
              >
                <span className={`block text-sm font-bold ${on ? 'text-primary-fixed' : 'text-primary'}`}>{p.name}</span>
                <span className="block text-[12px] text-on-surface-variant mt-1 leading-snug">{p.tagline}</span>
              </button>
            )
          })}
        </div>
        {!info ? (
          <p className="text-[12px] text-on-surface-variant mt-3">
            Escolha uma das três para ver o passo a passo. Se a sua empresa ainda não tem conta em nenhuma,
            qualquer uma serve.
          </p>
        ) : null}
      </div>

      {info ? (
        <>
          <div>
            <p className={label}>2. Pegue a sua chave ({info.name})</p>
            <ol className="space-y-3">
              {info.steps.map((step, i) => (
                <li key={step} className="flex gap-3 text-body-sm text-on-surface leading-relaxed">
                  <span className="shrink-0 w-6 h-6 rounded-full border border-primary-fixed/40 text-primary-fixed text-[12px] font-bold flex items-center justify-center">
                    {i + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            {info.warning ? (
              <p className="mt-4 border border-primary-fixed/30 bg-primary-fixed/5 rounded-lg p-3 text-body-sm text-on-surface leading-relaxed">
                <strong className="text-primary-fixed">Atenção.</strong> {info.warning}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-x-5 gap-y-1 mt-3">
              {info.links.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary-fixed text-[13px] underline underline-offset-4"
                >
                  {link.label}
                </a>
              ))}
            </div>
          </div>

          <div>
            <label className={label} htmlFor="llm-key">
              3. Cole a chave aqui
            </label>
            <input
              id="llm-key"
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={info.placeholder}
              aria-label={info.keyLabel}
              autoComplete="off"
              spellCheck={false}
              className={field}
            />
            <p className="text-[12px] text-on-surface-variant mt-1.5">
              Testamos a chave antes de guardar. Ela fica cifrada e não aparece de novo na tela.
            </p>
          </div>

          {error ? <p className="text-error text-body-sm">{error}</p> : null}

          <button
            type="button"
            onClick={save}
            disabled={pending || apiKey.trim().length < 20}
            className="w-full px-4 py-3 rounded-md bg-primary-fixed text-on-primary-fixed font-bold text-sm hover:shadow-[0_0_15px_rgba(0,251,251,0.4)] transition-all disabled:opacity-50"
          >
            {pending ? 'Testando a chave…' : 'Testar e conectar'}
          </button>
        </>
      ) : null}
    </div>
  )
}
