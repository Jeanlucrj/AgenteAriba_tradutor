'use strict'
const $ = id => document.getElementById(id)

const GLOBAL_FLAGS = [
  ['allow_registration', 'Permitir novos cadastros'],
  ['public_translator', 'Permitir tradutor público sem login'],
  ['allow_deepgram', 'Liberar Deepgram (áudio)'],
  ['allow_gemini', 'Liberar Gemini manual'],
  ['allow_live', 'Liberar Consultor ao vivo'],
  ['allow_history', 'Liberar Histórico'],
  ['allow_export', 'Liberar Exportar texto']
]

const USER_FLAGS = [
  ['deepgram', 'Deepgram'],
  ['gemini', 'Gemini manual'],
  ['live', 'Consultor ao vivo'],
  ['history', 'Histórico'],
  ['export', 'Exportar']
]

const STATUS_LABELS = {
  pending: 'Aguardando aprovação',
  temporary: 'Senha provisória',
  active: 'Ativo',
  blocked: 'Bloqueado',
  rejected: 'Recusado'
}

const FILTER_OPTIONS = [
  ['all', 'Todos'],
  ['pending', 'Pendentes'],
  ['temporary', 'Provisórios'],
  ['active', 'Ativos'],
  ['blocked', 'Bloqueados'],
  ['rejected', 'Recusados']
]

let session = null
let state = null
let statusFilter = 'all'
let mustChangePassword = false
let lastCredential = null

const setMsg = t => { $('message').textContent = t }

async function json(url, opts = {}) {
  const r = await fetch(url, { ...opts, cache: 'no-store', signal: AbortSignal.timeout(25000) })
  const data = await r.json()
  if (!r.ok) {
    const err = Error(data.error || 'Serviço indisponível.')
    err.status = r.status
    err.data = data
    throw err
  }
  return data
}

function remember(data) {
  session = { token: data.token, expires_at: data.expires_at || Math.floor(Date.now() / 1000) + 43200 }
  sessionStorage.setItem('ariba_session', JSON.stringify(session))
}

function clearSession() {
  session = null
  state = null
  mustChangePassword = false
  sessionStorage.removeItem('ariba_session')
}

async function agentApi(action, data = {}, withAuth = false) {
  const headers = { 'Content-Type': 'application/json' }
  if (withAuth) {
    if (!session?.token) throw Error('Sessão não iniciada.')
    headers.Authorization = 'Bearer ' + session.token
  }
  return json('/api/agent', { method: 'POST', headers, body: JSON.stringify({ action, ...data }) })
}

async function adminApi(action, data = {}) {
  if (!session?.token) throw Error('Entre como administrador.')
  return json('/api/admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token },
    body: JSON.stringify({ action, ...data })
  })
}

function formatDate(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('pt-BR')
}

function showCredential(user, temporaryPassword, temporaryUntil) {
  lastCredential = { user, temporaryPassword, temporaryUntil }
  $('recipient').textContent = `${user.name} (${user.email}) · Válida até ${formatDate(temporaryUntil)}`
  $('secret').value = temporaryPassword
  $('copyFeedback').textContent = ''
  $('credential').showModal()
}

async function copyText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text)
    $('copyFeedback').textContent = okMsg
  } catch {
    $('secret').select()
    $('copyFeedback').textContent = 'Selecione e copie manualmente.'
  }
}

$('copy').onclick = () => {
  if (!lastCredential) return
  copyText(lastCredential.temporaryPassword, 'Senha provisória copiada.')
}

$('copyMessage').onclick = () => {
  if (!lastCredential) return
  const { user, temporaryPassword, temporaryUntil } = lastCredential
  const site = location.origin + '/'
  const msg = [
    `Olá, ${user.name}! Seu acesso ao Agente Ariba foi liberado.`,
    `Site: ${site}`,
    `E-mail: ${user.email}`,
    `Senha provisória: ${temporaryPassword}`,
    `Validade: até ${formatDate(temporaryUntil)}.`,
    'No primeiro acesso, o sistema pedirá para você criar sua senha pessoal.'
  ].join('\n')
  copyText(msg, 'Mensagem pronta copiada para envio externo.')
}

$('done').onclick = () => {
  $('secret').value = ''
  lastCredential = null
  $('credential').close()
}

function openAdmPassword(mandatory = false) {
  mustChangePassword = mandatory
  $('admPwdTitle').textContent = mandatory ? 'Defina a senha do administrador' : 'Alterar senha do administrador'
  $('admPwdHint').textContent = mandatory
    ? 'Defina sua nova senha pessoal para liberar o painel ADM (mínimo 8 caracteres).'
    : 'Informe sua senha atual e escolha a nova senha (mínimo 8 caracteres).'
  $('admCurrentWrap').hidden = mandatory
  $('admCurrentPwd').required = !mandatory
  $('admCurrentPwd').value = ''
  $('admNewPwd').value = ''
  $('admConfirmPwd').value = ''
  $('admPwdFeedback').textContent = ''
  $('admPwdClose').hidden = mandatory
  if (!$('admPasswordDialog').open) $('admPasswordDialog').showModal()
}

$('admPwdBtn').onclick = () => openAdmPassword(false)
$('admPwdClose').onclick = () => { if (!mustChangePassword) $('admPasswordDialog').close() }
$('admPasswordDialog').oncancel = e => { if (mustChangePassword) e.preventDefault() }

$('admPwdForm').onsubmit = async e => {
  e.preventDefault()
  const next = $('admNewPwd').value
  if (next !== $('admConfirmPwd').value) {
    $('admPwdFeedback').textContent = 'A confirmação da senha não confere.'
    return
  }
  $('admPwdSave').disabled = true
  $('admPwdFeedback').textContent = 'Salvando…'
  try {
    const payload = { newPassword: next }
    if (!mustChangePassword) payload.currentPassword = $('admCurrentPwd').value
    const res = await agentApi('change_password', payload, true)
    remember(res)
    mustChangePassword = false
    $('admPwdClose').hidden = false
    $('admPasswordDialog').close()
    setMsg('Senha do administrador atualizada.')
    await loadDashboard()
  } catch (err) {
    $('admPwdFeedback').textContent = err.message
  } finally {
    $('admPwdSave').disabled = false
  }
}

$('admLogout').onclick = async () => {
  try { await agentApi('logout', {}, true) } catch {}
  clearSession()
  showLogin('Sessão encerrada.')
}

function showLogin(msg) {
  $('dashboard').hidden = true
  $('admPwdBtn').hidden = true
  $('admLogout').hidden = true
  $('loginBox').hidden = false
  setMsg(msg)
}

function makeButton(label, onClick, className = '') {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.textContent = label
  if (className) btn.className = className
  btn.onclick = onClick
  return btn
}

function makeBadge(text, cls) {
  const span = document.createElement('span')
  span.className = 'badge ' + cls
  span.textContent = text
  return span
}

function renderMetrics() {
  const m = state.metrics
  const items = [
    ['Aguardando aprovação', m.pending, m.pending > 0],
    ['Senha provisória', m.temporary, false],
    ['Ativos', m.active, false],
    ['Bloqueados / Recusados', m.blocked + m.rejected, false],
    ['Total de contas', m.total, false]
  ]
  const container = $('metrics')
  container.replaceChildren()
  for (const [label, value, highlight] of items) {
    const sec = document.createElement('section')
    if (highlight) sec.className = 'highlight'
    const b = document.createElement('b')
    b.textContent = String(value)
    const span = document.createElement('span')
    span.textContent = label
    sec.append(b, span)
    container.append(sec)
  }
}

function renderServicesAndSettings() {
  const s = state.services
  const statusText = [
    `Supabase: ${s.supabase ? 'OK' : 'ausente'}`,
    `Histórico: ${s.history ? 'OK' : 'ausente'}`,
    `Deepgram: ${s.deepgram ? 'OK' : 'ausente'}`,
    `Gemini: ${s.gemini ? 'OK' : 'ausente'}`
  ].join(' · ')
  $('services').textContent = statusText

  const general = $('general')
  general.replaceChildren()
  for (const [key, label] of GLOBAL_FLAGS) {
    const wrap = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.dataset.flag = key
    input.checked = Boolean(state.settings[key])
    wrap.append(input, document.createTextNode(label))
    general.append(wrap)
  }
  $('provisionalHours').value = state.settings.provisional_hours || 24
  $('maintenanceNotice').value = state.settings.maintenance_notice || ''
}

function renderPending() {
  const pending = state.users.filter(u => u.status === 'pending')
  $('pendingBox').hidden = pending.length === 0
  $('pendingBadge').textContent = String(pending.length)
  const list = $('pendingList')
  list.replaceChildren()

  for (const user of pending) {
    const row = document.createElement('div')
    row.className = 'account'
    const head = document.createElement('div')
    head.className = 'account-head'
    const name = document.createElement('b')
    name.textContent = user.name
    head.append(name, makeBadge('Novo cadastro', 'pending'))

    const info = document.createElement('p')
    info.textContent = `${user.email} · Solicitado em ${formatDate(user.created_at)}`

    const actions = document.createElement('div')
    actions.className = 'actions'
    actions.append(
      makeButton('Aprovar e gerar senha provisória', () => runAction('approve_user', { id: user.id }, true), 'primary'),
      makeButton('Recusar', () => runAction('reject_user', { id: user.id }), 'danger')
    )
    row.append(head, info, actions)
    list.append(row)
  }
}

function renderFilterPills() {
  const wrap = $('statusFilters')
  wrap.replaceChildren()
  for (const [key, label] of FILTER_OPTIONS) {
    const count = key === 'all' ? state.users.length : state.users.filter(u => u.status === key).length
    const btn = makeButton(`${label} (${count})`, () => {
      statusFilter = key
      renderFilterPills()
      renderUsers()
    }, statusFilter === key ? 'active' : '')
    wrap.append(btn)
  }
}

function renderUsers() {
  const term = $('filter').value.trim().toLowerCase()
  const list = $('users')
  list.replaceChildren()

  const filtered = state.users.filter(u => {
    if (statusFilter !== 'all' && u.status !== statusFilter) return false
    if (!term) return true
    return u.name.toLowerCase().includes(term) || u.email.toLowerCase().includes(term)
  })

  if (!filtered.length) {
    const empty = document.createElement('p')
    empty.textContent = 'Nenhuma conta encontrada para este filtro.'
    list.append(empty)
    return
  }

  for (const user of filtered) {
    const card = document.createElement('div')
    card.className = 'account'

    const head = document.createElement('div')
    head.className = 'account-head'
    const name = document.createElement('b')
    name.textContent = user.name
    head.append(name)
    if (user.role === 'admin') head.append(makeBadge('ADMIN', 'admin'))
    head.append(makeBadge(STATUS_LABELS[user.status] || user.status, user.status))
    if (user.hasSession) head.append(makeBadge('Sessão ativa', 'active'))
    if (user.provisionalExpired) head.append(makeBadge('Provisória expirada', 'blocked'))

    const meta = document.createElement('p')
    const details = [
      user.email,
      `Criado: ${formatDate(user.created_at)}`,
      `Último acesso: ${formatDate(user.last_login)}`
    ]
    if (user.status === 'temporary' && user.temporary_until) {
      details.push(`Provisória até: ${formatDate(user.temporary_until)}`)
    }
    meta.textContent = details.join(' · ')
    card.append(head, meta)

    if (user.role === 'admin') {
      const admActions = document.createElement('div')
      admActions.className = 'actions'
      admActions.append(makeButton('Alterar minha senha', () => openAdmPassword(false)))
      card.append(admActions)
      list.append(card)
      continue
    }

    const flags = document.createElement('div')
    flags.className = 'flags'
    const boxes = {}
    for (const [key, label] of USER_FLAGS) {
      const wrap = document.createElement('label')
      const input = document.createElement('input')
      input.type = 'checkbox'
      input.checked = user.permissions?.[key] !== false
      boxes[key] = input
      wrap.append(input, document.createTextNode(label))
      flags.append(wrap)
    }
    card.append(flags)

    const actions = document.createElement('div')
    actions.className = 'actions'

    actions.append(makeButton('Salvar permissões', () => {
      const permissions = {}
      for (const [key] of USER_FLAGS) permissions[key] = boxes[key].checked
      return runAction('set_permissions', { id: user.id, permissions })
    }))

    if (user.status === 'pending') {
      actions.append(
        makeButton('Aprovar e gerar senha provisória', () => runAction('approve_user', { id: user.id }, true), 'primary'),
        makeButton('Recusar', () => runAction('reject_user', { id: user.id }), 'danger')
      )
    } else if (user.status === 'temporary' || user.status === 'active') {
      actions.append(
        makeButton('Gerar nova senha provisória', () => runAction('reset_password', { id: user.id }, true)),
        makeButton('Bloquear', () => runAction('set_status', { id: user.id, status: 'blocked' }), 'danger')
      )
      if (user.hasSession) {
        actions.append(makeButton('Encerrar sessão', () => runAction('revoke_session', { id: user.id })))
      }
    } else {
      actions.append(
        makeButton('Reativar com senha provisória', () => runAction('reset_password', { id: user.id }, true), 'primary')
      )
      if (user.status === 'blocked' && user.hasPassword) {
        actions.append(makeButton('Desbloquear', () => runAction('set_status', { id: user.id, status: 'active' })))
      }
    }

    if (['pending', 'rejected', 'blocked'].includes(user.status)) {
      actions.append(makeButton('Excluir', () => runAction('delete_user', { id: user.id }), 'danger'))
    }

    card.append(actions)
    list.append(card)
  }
}

async function runAction(action, payload, showsCredential = false) {
  setMsg('Processando…')
  try {
    const res = await adminApi(action, payload)
    await loadDashboard()
    if (showsCredential && res.temporaryPassword) {
      showCredential(res.user, res.temporaryPassword, res.temporaryUntil)
      setMsg(`Senha provisória gerada para ${res.user.email}.`)
    } else {
      setMsg('Alteração salva com sucesso.')
    }
  } catch (err) {
    setMsg(err.message)
  }
}

async function loadDashboard() {
  try {
    const data = await adminApi('overview')
    state = data
    $('loginBox').hidden = true
    $('dashboard').hidden = false
    $('admPwdBtn').hidden = false
    $('admLogout').hidden = false
    renderMetrics()
    renderServicesAndSettings()
    renderPending()
    renderFilterPills()
    renderUsers()
    const pendingNote = data.metrics.pending > 0
      ? ` · ${data.metrics.pending} novo(s) cadastro(s) aguardando aprovação!`
      : ''
    setMsg(`Conectado como ${data.admin.email}${pendingNote}`)
  } catch (err) {
    if (err.data?.mustChangePassword) {
      $('loginBox').hidden = true
      $('dashboard').hidden = true
      $('admLogout').hidden = false
      setMsg('Defina sua nova senha de administrador para continuar.')
      openAdmPassword(true)
      return
    }
    if (err.status === 401) {
      clearSession()
      showLogin('Entre com sua conta de administrador.')
      return
    }
    $('dashboard').hidden = true
    $('loginBox').hidden = true
    $('admLogout').hidden = !session
    setMsg(err.message)
  }
}

$('admLogin').onsubmit = async e => {
  e.preventDefault()
  $('admEnter').disabled = true
  setMsg('Validando acesso…')
  try {
    const res = await agentApi('login', {
      email: $('admEmail').value.trim(),
      password: $('admPassword').value
    })
    remember(res)
    $('admPassword').value = ''
    if (res.mustChangePassword) {
      $('loginBox').hidden = true
      $('admLogout').hidden = false
      openAdmPassword(true)
    } else {
      await loadDashboard()
    }
  } catch (err) {
    setMsg(err.message)
  } finally {
    $('admEnter').disabled = false
  }
}

$('settings').onsubmit = async e => {
  e.preventDefault()
  $('saveSettings').disabled = true
  setMsg('Salvando controles gerais…')
  try {
    const settings = {
      provisional_hours: Number($('provisionalHours').value) || 24,
      maintenance_notice: $('maintenanceNotice').value.trim()
    }
    for (const input of $('general').querySelectorAll('input[data-flag]')) {
      settings[input.dataset.flag] = input.checked
    }
    await adminApi('save_settings', { settings })
    await loadDashboard()
    setMsg('Controles gerais salvos com sucesso.')
  } catch (err) {
    setMsg(err.message)
  } finally {
    $('saveSettings').disabled = false
  }
}

$('create').onsubmit = async e => {
  e.preventDefault()
  $('createBtn').disabled = true
  setMsg('Gerando acesso…')
  try {
    const res = await adminApi('create_user', {
      name: $('name').value.trim(),
      email: $('email').value.trim()
    })
    $('name').value = ''
    $('email').value = ''
    await loadDashboard()
    showCredential(res.user, res.temporaryPassword, res.temporaryUntil)
    setMsg(`Usuário ${res.user.email} criado com senha provisória.`)
  } catch (err) {
    setMsg(err.message)
  } finally {
    $('createBtn').disabled = false
  }
}

$('reload').onclick = () => loadDashboard()
$('filter').oninput = () => { if (state) renderUsers() }

async function init() {
  try {
    const saved = sessionStorage.getItem('ariba_session')
    if (saved) {
      const parsed = JSON.parse(saved)
      if (parsed?.token) session = parsed
    }
  } catch {}
  if (!session) return showLogin('Entre com sua conta de administrador para gerenciar o site.')
  await loadDashboard()
}

init()
