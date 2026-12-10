'use server'

import crypto from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireSuperadmin } from '@/lib/superadmin'
import { supabaseAdmin } from '@/lib/supabase/admin'

export interface ActionResult {
  error?: string
}

export interface PasswordResult extends ActionResult {
  password?: string
}

/** Senha forte de 16 chars — nunca persiste em texto puro além do retorno único pra UI. */
function generatePassword(): string {
  return crypto.randomBytes(16).toString('base64url').slice(0, 16)
}

/** Busca o workspace do usuário-alvo pra anexar na auditoria (audit_logs exige workspace_id). */
async function targetWorkspaceId(
  admin: NonNullable<ReturnType<typeof supabaseAdmin>>,
  userId: string,
): Promise<string | null> {
  const { data } = await admin
    .from('profiles')
    .select('default_workspace_id')
    .eq('user_id', userId)
    .single()
  return (data?.default_workspace_id as string | null) ?? null
}

const createTesterSchema = z.object({
  fullName: z.string().min(2, 'Informe o nome').max(80),
  email: z.string().email('E-mail inválido'),
})

/** Cria tester direto (D1): e-mail pré-confirmado, sem SMTP. O trigger de signup provisiona o resto. */
export async function createTesterAction(
  input: z.infer<typeof createTesterSchema>,
): Promise<PasswordResult> {
  const { userId: actorUserId } = await requireSuperadmin()
  const parsed = createTesterSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message }

  const admin = supabaseAdmin()
  if (!admin) return { error: 'Supabase admin indisponível (env ausente).' }

  const password = generatePassword()
  const { data, error } = await admin.auth.admin.createUser({
    email: parsed.data.email,
    password,
    email_confirm: true,
    user_metadata: { full_name: parsed.data.fullName },
  })
  if (error) return { error: error.message }

  const newUserId = data.user?.id
  if (!newUserId) return { error: 'Usuário criado, mas sem ID retornado.' }

  const workspaceId = await targetWorkspaceId(admin, newUserId)
  if (workspaceId) {
    await logAudit(admin, {
      workspace_id: workspaceId,
      actor_user_id: actorUserId,
      actor_type: 'user',
      action: 'backoffice.create_tester',
      target_type: 'user',
      target_id: newUserId,
      meta: { email: parsed.data.email, full_name: parsed.data.fullName },
    })
  }

  revalidatePath('/backoffice')
  return { password }
}

/** Trilha de auditoria NUNCA falha em silêncio — ação admin sem rastro é risco de governança. */
async function logAudit(
  admin: NonNullable<ReturnType<typeof supabaseAdmin>>,
  entry: Record<string, unknown>,
): Promise<void> {
  const { error } = await admin.from('audit_logs').insert(entry)
  if (error) console.error('[backoffice] auditoria falhou:', error.message, '· action:', entry.action)
}

const inviteTesterSchema = z.object({
  fullName: z.string().min(2, 'Informe o nome').max(80),
  email: z.string().email('E-mail inválido'),
})

/**
 * Convite por e-mail (D6): admin.auth.admin.inviteUserByEmail cria o user e dispara o
 * e-mail nativo do Supabase (sem SMTP próprio); o trigger de signup provisiona
 * workspace/profile no mesmo insert em auth.users, igual ao createTesterAction.
 * O TEXTO do e-mail é personalizado no dashboard Supabase (Auth → Email Templates →
 * Invite user) — fora do alcance desta action.
 */
export async function inviteTesterAction(
  input: z.infer<typeof inviteTesterSchema>,
): Promise<ActionResult> {
  const { userId: actorUserId } = await requireSuperadmin()
  const parsed = inviteTesterSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message }

  const admin = supabaseAdmin()
  if (!admin) return { error: 'Supabase admin indisponível (env ausente).' }

  const { data, error } = await admin.auth.admin.inviteUserByEmail(parsed.data.email, {
    data: { full_name: parsed.data.fullName },
    redirectTo: 'https://meet.2020agency.co/auth/callback',
  })
  if (error) return { error: error.message }

  const newUserId = data.user?.id
  if (!newUserId) return { error: 'Convite enviado, mas sem ID de usuário retornado.' }

  const workspaceId = await targetWorkspaceId(admin, newUserId)
  if (workspaceId) {
    await logAudit(admin, {
      workspace_id: workspaceId,
      actor_user_id: actorUserId,
      actor_type: 'user',
      action: 'backoffice.invite_tester',
      target_type: 'user',
      target_id: newUserId,
      meta: { email: parsed.data.email, full_name: parsed.data.fullName },
    })
  }

  revalidatePath('/backoffice')
  return {}
}

const banSchema = z.object({
  userId: z.string().uuid(),
  ban: z.boolean(),
})

/** Bloqueio/reativação = ban nativo do Supabase Auth (D4) — sem coluna nova, banido não loga. */
export async function setUserBanAction(input: z.infer<typeof banSchema>): Promise<ActionResult> {
  const { userId: actorUserId } = await requireSuperadmin()
  const parsed = banSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message }

  const admin = supabaseAdmin()
  if (!admin) return { error: 'Supabase admin indisponível (env ausente).' }

  const { error } = await admin.auth.admin.updateUserById(parsed.data.userId, {
    ban_duration: parsed.data.ban ? '87600h' : 'none',
  })
  if (error) return { error: error.message }

  const workspaceId = await targetWorkspaceId(admin, parsed.data.userId)
  if (workspaceId) {
    await logAudit(admin, {
      workspace_id: workspaceId,
      actor_user_id: actorUserId,
      actor_type: 'user',
      action: parsed.data.ban ? 'backoffice.ban' : 'backoffice.unban',
      target_type: 'user',
      target_id: parsed.data.userId,
      meta: {},
    })
  }

  revalidatePath('/backoffice')
  return {}
}

const resetPasswordSchema = z.object({
  userId: z.string().uuid(),
})

/** Reset de senha do tester — nova senha exibida uma única vez na UI. */
export async function resetTesterPasswordAction(
  input: z.infer<typeof resetPasswordSchema>,
): Promise<PasswordResult> {
  const { userId: actorUserId } = await requireSuperadmin()
  const parsed = resetPasswordSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message }

  const admin = supabaseAdmin()
  if (!admin) return { error: 'Supabase admin indisponível (env ausente).' }

  const password = generatePassword()
  const { error } = await admin.auth.admin.updateUserById(parsed.data.userId, { password })
  if (error) return { error: error.message }

  const workspaceId = await targetWorkspaceId(admin, parsed.data.userId)
  if (workspaceId) {
    await logAudit(admin, {
      workspace_id: workspaceId,
      actor_user_id: actorUserId,
      actor_type: 'user',
      action: 'backoffice.reset_password',
      target_type: 'user',
      target_id: parsed.data.userId,
      meta: {},
    })
  }

  revalidatePath('/backoffice')
  return { password }
}

const teamKeySchema = z.object({
  workspaceId: z.string().uuid(),
  sourceWorkspaceId: z.string().uuid().nullable(),
})

/**
 * Liga (ou desliga) um workspace à chave de IA de OUTRO workspace. É assim que os
 * vendedores de um cliente usam a chave da empresa sem nunca tocar nela.
 * Só o backoffice faz isso: um usuário comum não consegue apontar a conta dele
 * para a chave de ninguém (a tabela não tem policy de cliente).
 */
export async function setTeamLlmKeyAction(input: z.infer<typeof teamKeySchema>): Promise<ActionResult> {
  const { userId: actorUserId } = await requireSuperadmin()
  const parsed = teamKeySchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message }
  const { workspaceId, sourceWorkspaceId } = parsed.data

  const admin = supabaseAdmin()
  if (!admin) return { error: 'Supabase admin indisponível (env ausente).' }

  const { data: current } = await admin
    .from('workspace_llm_keys')
    .select('key_hint')
    .eq('workspace_id', workspaceId)
    .maybeSingle()
  if (current?.key_hint) {
    return { error: 'Este usuário tem chave própria. Ele precisa remover a chave antes de entrar numa equipe.' }
  }

  if (sourceWorkspaceId === null) {
    const { error } = await admin
      .from('workspace_llm_keys')
      .delete()
      .eq('workspace_id', workspaceId)
      .not('source_workspace_id', 'is', null)
    if (error) return { error: error.message }
  } else {
    if (sourceWorkspaceId === workspaceId) return { error: 'Uma conta não pode ser a equipe dela mesma.' }
    const { data: source } = await admin
      .from('workspace_llm_keys')
      .select('key_hint, provider')
      .eq('workspace_id', sourceWorkspaceId)
      .maybeSingle()
    if (!source?.key_hint) return { error: 'A conta escolhida não tem chave de IA própria.' }

    const { error } = await admin.from('workspace_llm_keys').upsert(
      {
        workspace_id: workspaceId,
        // só informativo: o provedor que vale é o da linha do dono da chave
        provider: (source.provider as string | null) ?? 'anthropic',
        key_ciphertext: null,
        key_hint: null,
        source_workspace_id: sourceWorkspaceId,
        status: 'active',
        last_error: null,
        created_by: actorUserId,
      },
      { onConflict: 'workspace_id' },
    )
    if (error) return { error: error.message }
  }

  await logAudit(admin, {
    workspace_id: workspaceId,
    actor_user_id: actorUserId,
    actor_type: 'user',
    action: sourceWorkspaceId ? 'backoffice.llm_team_link' : 'backoffice.llm_team_unlink',
    target_type: 'workspace',
    target_id: workspaceId,
    meta: { source_workspace_id: sourceWorkspaceId },
  })

  revalidatePath('/backoffice')
  return {}
}
