'use strict'
const {
  UUID_RE,
  PUBLIC_ACCOUNT_FIELDS,
  DEFAULT_USER_PERMISSIONS,
  hashPassword,
  generateProvisionalPassword,
  normalizeEmail,
  normalizeName,
  sanitizeUserPermissions,
  envConfig,
  adminDb,
  getGlobalSettings,
  saveGlobalSettings,
  findAccountByEmail,
  findAccountById,
  authenticateRequest,
  sanitizeAccount
} = require('../shared/accounts')

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store')
  const fail = (status, error, extra = {}) => res.status(status).json({ error, ...extra })
  const ok = value => res.status(200).json(value)

  const { base, apikey, adminToken } = envConfig()
  if (!base || !apikey || !adminToken) return fail(503, 'Painel administrativo indisponível.')
  if (req.method !== 'POST') return fail(405, 'Método inválido.')

  const body = req.body || {}
  const { action, id } = body

  try {
    const auth = await authenticateRequest(req)
    if (!auth) return fail(401, 'Entre como administrador para continuar.')
    const { account, mustChangePassword } = auth
    if (account.role !== 'admin') return fail(403, 'Acesso restrito ao administrador.')
    if (mustChangePassword) {
      return fail(403, 'Defina sua nova senha de administrador antes de continuar.', { mustChangePassword: true })
    }

    if (action === 'overview') {
      const [rows, settings] = await Promise.all([
        adminDb(`ariba_accounts?select=${PUBLIC_ACCOUNT_FIELDS}&order=created_at.desc&limit=500`),
        getGlobalSettings()
      ])
      const users = rows.map(sanitizeAccount)
      const metrics = {
        total: users.length,
        pending: users.filter(u => u.status === 'pending').length,
        temporary: users.filter(u => u.status === 'temporary').length,
        active: users.filter(u => u.status === 'active').length,
        blocked: users.filter(u => u.status === 'blocked').length,
        rejected: users.filter(u => u.status === 'rejected').length
      }
      const services = {
        supabase: Boolean(base && apikey),
        deepgram: Boolean(process.env.DEEPGRAM_API_KEY),
        gemini: Boolean(process.env.GEMINI_API_KEY),
        history: Boolean(process.env.ARIBA_HISTORY_TOKEN)
      }
      return ok({ admin: sanitizeAccount(account), settings, services, metrics, users })
    }

    if (action === 'save_settings') {
      if (!body.settings || typeof body.settings !== 'object') return fail(400, 'Configurações inválidas.')
      const settings = await saveGlobalSettings(body.settings)
      return ok({ settings })
    }

    if (action === 'create_user') {
      const name = normalizeName(body.name)
      const email = normalizeEmail(body.email)
      if (!name) return fail(400, 'Informe o nome completo (2 a 80 caracteres).')
      if (!email) return fail(400, 'Informe um e-mail válido.')
      const existing = await findAccountByEmail(email)
      if (existing) return fail(409, 'Já existe uma conta cadastrada com este e-mail.')

      const settings = await getGlobalSettings()
      const provisionalPassword = generateProvisionalPassword()
      const temporaryUntil = new Date(Date.now() + settings.provisional_hours * 3600 * 1000).toISOString()
      const [created] = await adminDb(`ariba_accounts?select=${PUBLIC_ACCOUNT_FIELDS}`, 'POST', {
        email,
        name,
        role: 'user',
        status: 'temporary',
        password_hash: hashPassword(provisionalPassword),
        temporary_until: temporaryUntil,
        permissions: sanitizeUserPermissions(body.permissions, DEFAULT_USER_PERMISSIONS)
      })
      return ok({ user: sanitizeAccount(created), temporaryPassword: provisionalPassword, temporaryUntil })
    }

    if (typeof id !== 'string' || !UUID_RE.test(id)) return fail(400, 'Identificador de conta inválido.')
    const target = await findAccountById(id)
    if (!target) return fail(404, 'Conta não encontrada.')

    if (action === 'approve_user' || action === 'reset_password') {
      if (target.role === 'admin') {
        return fail(400, 'Use a opção Alterar minha senha para a conta administradora.')
      }
      const settings = await getGlobalSettings()
      const provisionalPassword = generateProvisionalPassword()
      const temporaryUntil = new Date(Date.now() + settings.provisional_hours * 3600 * 1000).toISOString()
      const [updated] = await adminDb(`ariba_accounts?id=eq.${id}&select=${PUBLIC_ACCOUNT_FIELDS}`, 'PATCH', {
        status: 'temporary',
        password_hash: hashPassword(provisionalPassword),
        temporary_until: temporaryUntil,
        session_hash: null,
        session_until: null,
        failed: 0,
        locked_until: null
      })
      return ok({ user: sanitizeAccount(updated), temporaryPassword: provisionalPassword, temporaryUntil })
    }

    if (action === 'reject_user') {
      if (target.role === 'admin') return fail(400, 'Não é possível recusar a conta administradora.')
      if (target.status !== 'pending') return fail(400, 'Apenas cadastros pendentes podem ser recusados.')
      const [updated] = await adminDb(`ariba_accounts?id=eq.${id}&select=${PUBLIC_ACCOUNT_FIELDS}`, 'PATCH', {
        status: 'rejected',
        password_hash: null,
        temporary_until: null,
        session_hash: null,
        session_until: null
      })
      return ok({ user: sanitizeAccount(updated) })
    }

    if (action === 'set_status') {
      if (target.role === 'admin') return fail(400, 'Não é possível alterar o status da conta administradora.')
      const status = body.status
      if (status !== 'blocked' && status !== 'active') return fail(400, 'Status inválido.')
      if (status === 'active' && !target.password_hash) {
        return fail(400, 'Gere uma senha provisória antes de ativar esta conta.')
      }
      const patch = status === 'blocked'
        ? { status: 'blocked', session_hash: null, session_until: null }
        : { status: 'active', failed: 0, locked_until: null }
      const [updated] = await adminDb(`ariba_accounts?id=eq.${id}&select=${PUBLIC_ACCOUNT_FIELDS}`, 'PATCH', patch)
      return ok({ user: sanitizeAccount(updated) })
    }

    if (action === 'set_permissions') {
      if (target.role === 'admin') return fail(400, 'O administrador mantém todas as permissões.')
      const permissions = sanitizeUserPermissions(body.permissions, target.permissions)
      const [updated] = await adminDb(`ariba_accounts?id=eq.${id}&select=${PUBLIC_ACCOUNT_FIELDS}`, 'PATCH', { permissions })
      return ok({ user: sanitizeAccount(updated) })
    }

    if (action === 'revoke_session') {
      if (target.id === account.id) return fail(400, 'Use o botão Sair para encerrar sua própria sessão.')
      const [updated] = await adminDb(`ariba_accounts?id=eq.${id}&select=${PUBLIC_ACCOUNT_FIELDS}`, 'PATCH', {
        session_hash: null,
        session_until: null
      })
      return ok({ user: sanitizeAccount(updated) })
    }

    if (action === 'delete_user') {
      if (target.role === 'admin') return fail(400, 'Não é possível excluir a conta administradora.')
      if (!['pending', 'rejected', 'blocked'].includes(target.status)) {
        return fail(400, 'Bloqueie a conta antes de excluí-la.')
      }
      await adminDb(`ariba_accounts?id=eq.${id}&select=id`, 'DELETE')
      return ok({ deleted: true })
    }

    return fail(400, 'Operação administrativa inválida.')
  } catch {
    return fail(502, 'Não foi possível concluir a operação administrativa.')
  }
}
