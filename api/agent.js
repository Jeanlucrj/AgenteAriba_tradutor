'use strict'
const {
  UUID_RE,
  SESSION_TTL_MS,
  LOCK_TTL_MS,
  MAX_FAILED_ATTEMPTS,
  DEFAULT_USER_PERMISSIONS,
  isAllowedOrigin,
  hashPassword,
  verifyPassword,
  verifyBootstrapPassword,
  generateSessionToken,
  normalizeEmail,
  normalizeName,
  envConfig,
  adminDb,
  historyDb,
  getGlobalSettings,
  findAccountByEmail,
  authenticateRequest,
  effectivePermissions
} = require('../shared/accounts')

const langs = ['pt', 'en', 'es', 'fr', 'de', 'it']

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store')
  const fail = (status, error, extra = {}) => res.status(status).json({ error, ...extra })
  const ok = value => res.status(200).json(value)

  const { base, apikey, historyToken, adminToken } = envConfig()
  if (!base || !apikey || !historyToken || !adminToken) return fail(503, 'Acesso privado indisponível.')
  if (req.method === 'GET' && req.query?.action === 'config') {
    return fail(410, 'Esta aba está desatualizada. Abra o tradutor em uma nova aba ou pressione Ctrl+F5.')
  }
  if (req.method !== 'POST') return fail(405, 'Use a versão atual do tradutor.')

  const body = req.body || {}
  const { action, id, source, target, original, translated, audio, offset = 0 } = body

  try {
    if (action === 'public') {
      const settings = await getGlobalSettings()
      return ok({
        allow_registration: settings.allow_registration,
        public_translator: settings.public_translator,
        maintenance_notice: settings.maintenance_notice
      })
    }

    if (action === 'register') {
      if (!isAllowedOrigin(req)) return fail(403, 'Origem inválida.')
      const settings = await getGlobalSettings()
      if (!settings.allow_registration) return fail(403, 'Novos cadastros estão temporariamente fechados.')
      const name = normalizeName(body.name)
      const email = normalizeEmail(body.email)
      if (!name) return fail(400, 'Informe seu nome completo (2 a 80 caracteres).')
      if (!email) return fail(400, 'Informe um e-mail válido.')
      const existing = await findAccountByEmail(email)
      if (existing) return ok({ requested: true })
      await adminDb('ariba_accounts?select=id', 'POST', {
        email,
        name,
        role: 'user',
        status: 'pending',
        permissions: DEFAULT_USER_PERMISSIONS
      })
      return ok({ requested: true })
    }

    if (action === 'login') {
      if (!isAllowedOrigin(req)) return fail(403, 'Origem inválida.')
      const email = normalizeEmail(body.email)
      const password = body.password
      if (!email || typeof password !== 'string' || !password || password.length > 128) {
        return fail(400, 'Informe e-mail e senha válidos.')
      }
      const account = await findAccountByEmail(email)
      if (!account) return fail(401, 'E-mail ou senha inválidos.')
      if (account.locked_until && Date.parse(account.locked_until) > Date.now()) {
        return fail(429, 'Muitas tentativas incorretas. Aguarde alguns minutos e tente novamente.')
      }
      if (account.status === 'pending') return fail(403, 'Seu cadastro aguarda aprovação do administrador.')
      if (account.status === 'blocked' || account.status === 'rejected') {
        return fail(403, 'Esta conta não tem permissão de acesso.')
      }
      if (account.status === 'temporary' && account.temporary_until && Date.parse(account.temporary_until) < Date.now()) {
        return fail(401, 'Sua senha provisória expirou. Solicite uma nova ao administrador.')
      }

      let valid = false
      if (account.password_hash) {
        valid = verifyPassword(password, account.password_hash)
      } else if (account.role === 'admin') {
        const bootstrap = process.env.ARIBA_ADMIN_PASSWORD
        if (!bootstrap) return fail(503, 'Senha inicial do administrador não configurada no servidor.')
        valid = verifyBootstrapPassword(password, bootstrap)
      }

      if (!valid) {
        const failed = (account.failed || 0) + 1
        const locked = failed >= MAX_FAILED_ATTEMPTS
        await adminDb(`ariba_accounts?id=eq.${account.id}&select=id`, 'PATCH', {
          failed: locked ? 0 : failed,
          locked_until: locked ? new Date(Date.now() + LOCK_TTL_MS).toISOString() : null
        })
        return fail(locked ? 429 : 401, locked
          ? 'Muitas tentativas incorretas. Aguarde 15 minutos e tente novamente.'
          : 'E-mail ou senha inválidos.')
      }

      const { token, hash } = generateSessionToken()
      const sessionUntilMs = Date.now() + SESSION_TTL_MS
      await adminDb(`ariba_accounts?id=eq.${account.id}&select=id`, 'PATCH', {
        session_hash: hash,
        session_until: new Date(sessionUntilMs).toISOString(),
        last_login: new Date().toISOString(),
        failed: 0,
        locked_until: null
      })

      const mustChangePassword = account.status === 'temporary' || !account.password_hash
      return ok({
        token,
        expires_at: Math.floor(sessionUntilMs / 1000),
        mustChangePassword,
        user: {
          email: account.email,
          name: account.name,
          role: account.role,
          status: account.status
        }
      })
    }

    const auth = await authenticateRequest(req)
    if (!auth) return fail(401, 'Entre para acessar este recurso.')
    const { account, mustChangePassword } = auth

    if (action === 'logout') {
      await adminDb(`ariba_accounts?id=eq.${account.id}&select=id`, 'PATCH', {
        session_hash: null,
        session_until: null
      })
      return ok({ closed: true })
    }

    if (action === 'session') {
      const settings = await getGlobalSettings()
      const permissions = effectivePermissions(account, settings)
      let pendingCount = 0
      if (account.role === 'admin') {
        const pending = await adminDb('ariba_accounts?status=eq.pending&select=id')
        pendingCount = pending.length
      }
      return ok({
        email: account.email,
        name: account.name,
        role: account.role,
        status: account.status,
        mustChangePassword,
        permissions,
        gemini: Boolean(process.env.GEMINI_API_KEY && permissions.gemini),
        live: Boolean(process.env.GEMINI_API_KEY && permissions.live),
        deepgram: Boolean(process.env.DEEPGRAM_API_KEY && permissions.deepgram),
        pendingCount,
        maintenance_notice: settings.maintenance_notice
      })
    }

    if (action === 'change_password') {
      const currentPassword = body.currentPassword
      const newPassword = body.newPassword
      if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) {
        return fail(400, 'A nova senha deve ter entre 8 e 128 caracteres.')
      }
      if (!mustChangePassword) {
        if (typeof currentPassword !== 'string' || !currentPassword || !verifyPassword(currentPassword, account.password_hash)) {
          return fail(401, 'Senha atual incorreta.')
        }
        if (verifyPassword(newPassword, account.password_hash)) {
          return fail(400, 'A nova senha deve ser diferente da senha atual.')
        }
      } else if (account.password_hash && verifyPassword(newPassword, account.password_hash)) {
        return fail(400, 'Escolha uma nova senha diferente da provisória.')
      }

      const { token, hash } = generateSessionToken()
      const sessionUntilMs = Date.now() + SESSION_TTL_MS
      await adminDb(`ariba_accounts?id=eq.${account.id}&select=id`, 'PATCH', {
        password_hash: hashPassword(newPassword),
        status: 'active',
        temporary_until: null,
        session_hash: hash,
        session_until: new Date(sessionUntilMs).toISOString(),
        failed: 0,
        locked_until: null
      })
      return ok({ changed: true, token, expires_at: Math.floor(sessionUntilMs / 1000) })
    }

    if (mustChangePassword) {
      return fail(403, 'Defina sua nova senha antes de continuar.', { mustChangePassword: true })
    }

    const settings = await getGlobalSettings()
    const perms = effectivePermissions(account, settings)

    if (action === 'live') {
      if (!perms.live) return fail(403, 'Consultor Ariba ao vivo desabilitado para esta conta.')
      const { context = '' } = body
      if (!process.env.GEMINI_API_KEY) return fail(503, 'Gemini não configurado.')
      if (typeof original !== 'string' || !original.trim() || original.length > 4000 || typeof context !== 'string' || context.length > 2400) {
        return fail(400, 'Trecho inválido.')
      }
      try {
        return ok(await require('../shared/live')(original, context))
      } catch (e) {
        return fail(502, e.message === 'Gemini 429' ? 'Limite do Gemini atingido.' : 'Análise temporariamente indisponível.')
      }
    }

    if (action === 'consult') {
      if (!perms.gemini) return fail(403, 'Consulta ao Gemini desabilitada para esta conta.')
      if (!process.env.GEMINI_API_KEY) return fail(503, 'Gemini não configurado. Use a orientação local.')
      if (typeof original !== 'string' || !original.trim() || original.length > 4000) {
        return fail(400, 'Selecione um trecho de até 4.000 caracteres.')
      }
      const { analyzeConversation } = require('../shared/ariba')
      const answer = await analyzeConversation([original])
      if (!answer) return fail(502, 'Gemini indisponível. A orientação local continua disponível.')
      return ok({ en: answer.suggestedResponse, pt: answer.suggestedResponsePT, points: answer.keyPoints })
    }

    if (action === 'speech') {
      if (!perms.deepgram) return fail(403, 'Transcrição via Deepgram desabilitada para esta conta.')
      if (!process.env.DEEPGRAM_API_KEY) return fail(503, 'Deepgram não configurado.')
      if (!langs.includes(source) || typeof audio !== 'string' || audio.length >= 1200000) {
        return fail(400, 'Áudio inválido.')
      }
      const bytes = Buffer.from(audio, 'base64')
      const wav = bytes.length > 44 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE'
      if (!wav && (bytes.length < 4 || bytes.readUInt32BE(0) !== 0x1a45dfa3)) {
        return fail(400, 'Formato de áudio inválido.')
      }
      const r = await fetch('https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true&language=' + source, {
        method: 'POST',
        headers: { Authorization: 'Token ' + process.env.DEEPGRAM_API_KEY, 'Content-Type': wav ? 'audio/wav' : 'audio/webm' },
        body: bytes,
        signal: AbortSignal.timeout(18000),
        redirect: 'error'
      })
      if (!r.ok) return fail(502, 'Falha na transcrição. Confira o saldo do Deepgram ou use o microfone do navegador.')
      return ok({ text: (await r.json()).results.channels[0].alternatives[0].transcript })
    }

    const userScope = account.role === 'admin' ? null : account.id

    if (action === 'list') {
      if (!perms.history) return fail(403, 'Histórico desabilitado para esta conta.')
      return ok(await historyDb('meetings?select=id,started_at,ended_at,source_lang,target_lang&order=started_at.desc&limit=100', 'GET', undefined, userScope))
    }

    if (action === 'start' && langs.includes(source) && langs.includes(target)) {
      if (!perms.history) return fail(403, 'Histórico desabilitado para esta conta.')
      const payload = { source_lang: source, target_lang: target }
      if (userScope) payload.ariba_user = userScope
      const [row] = await historyDb('meetings?select=id', 'POST', payload, userScope)
      return ok(row)
    }

    if (typeof id !== 'string' || !UUID_RE.test(id)) return fail(400, 'Identificador inválido.')

    if (action === 'turns' && Number.isSafeInteger(offset) && offset >= 0) {
      if (!perms.history) return fail(403, 'Histórico desabilitado para esta conta.')
      return ok(await historyDb('meeting_turns?select=original_text,translated_text&meeting_id=eq.' + id + '&order=created_at.asc,id.asc&limit=100&offset=' + offset, 'GET', undefined, userScope))
    }

    if (action === 'save' && [original, translated].every(t => typeof t === 'string' && t.length <= 4000) && original.trim()) {
      if (!perms.history) return fail(403, 'Histórico desabilitado para esta conta.')
      await historyDb('meeting_turns?select=id', 'POST', { meeting_id: id, original_text: original, translated_text: translated }, userScope)
      return ok({ saved: true })
    }

    if (action === 'end') {
      if (!perms.history) return fail(403, 'Histórico desabilitado para esta conta.')
      await historyDb('meetings?id=eq.' + id + '&ended_at=is.null&select=id', 'PATCH', { ended_at: new Date().toISOString() }, userScope)
      return ok({ ended: true })
    }

    return fail(400, 'Operação inválida.')
  } catch {
    return fail(502, 'Não foi possível concluir a operação. Tente novamente.')
  }
}
