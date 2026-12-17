// Offline. Mock credentials and fetch, never contact the production database.
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const test = require('node:test')

const ADMIN_EMAIL = 'jeanluiz38@gmail.com'
const ADMIN_TOKEN = 'admin-token-test-only'
const HISTORY_TOKEN = 'history-token-test-only'
const ORIGIN = 'https://agente-ariba-tradutor.vercel.app'

Object.assign(process.env, {
  SUPABASE_URL: 'https://example.test',
  SUPABASE_ANON_KEY: 'public-test',
  ARIBA_HISTORY_TOKEN: HISTORY_TOKEN,
  ARIBA_ADMIN_TOKEN: ADMIN_TOKEN,
  ARIBA_ADMIN_PASSWORD: 'InitAdminPassword123!',
  DEEPGRAM_API_KEY: 'test-only',
  ARIBA_ALLOWED_ORIGIN: ORIGIN
})

const liveSession = require('../web/live')
const agentHandler = require('../api/agent')
const adminHandler = require('../api/admin')
const guideFor = require('../web/advisor')
const { segmentAudio, encodeWave } = require('../web/audio')

function createFakeSupabase() {
  const accounts = [
    {
      id: '00000000-0000-0000-0000-0000000000aa',
      email: ADMIN_EMAIL,
      name: 'Jean Luiz',
      role: 'admin',
      status: 'active',
      created_at: '2026-12-16T10:00:00.000Z',
      last_login: null,
      password_hash: null,
      temporary_until: null,
      session_hash: null,
      session_until: null,
      failed: 0,
      locked_until: null,
      permissions: { deepgram: true, gemini: true, live: true, history: true, export: true }
    }
  ]
  const settings = {
    id: 'global',
    config: {
      allow_registration: true,
      public_translator: true,
      allow_deepgram: true,
      allow_gemini: true,
      allow_live: true,
      allow_history: true,
      allow_export: true,
      provisional_hours: 24,
      maintenance_notice: ''
    }
  }
  const meetings = [
    {
      id: '00000000-0000-0000-0000-000000000001',
      started_at: '2026-12-01T10:00:00.000Z',
      ended_at: '2026-12-01T10:30:00.000Z',
      source_lang: 'en',
      target_lang: 'pt',
      ariba_user: null
    }
  ]
  const turns = []

  function filterRows(rows, params) {
    return rows.filter(row => {
      for (const [key, val] of params.entries()) {
        if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(key)) continue
        if (val.startsWith('eq.')) {
          if (String(row[key]) !== val.slice(3)) return false
        } else if (val === 'is.null') {
          if (row[key] !== null && row[key] !== undefined) return false
        }
      }
      return true
    })
  }

  function handler(url, opts = {}) {
    assert.ok(!url.includes('/auth/v1/'), 'Supabase Auth must never be called: ' + url)
    if (!url.startsWith('https://example.test/rest/v1/')) return null
    const u = new URL(url)
    const table = u.pathname.replace('/rest/v1/', '')
    const method = (opts.method || 'GET').toUpperCase()
    const body = typeof opts.body === 'string' ? JSON.parse(opts.body) : undefined

    if (table === 'ariba_accounts' || table === 'ariba_settings') {
      assert.equal(opts.headers['x-ariba-admin'], ADMIN_TOKEN)
      if (table === 'ariba_settings') {
        if (method === 'GET') return Response.json([{ config: settings.config }])
        if (method === 'POST') {
          settings.config = body.config
          return Response.json([{ config: settings.config }])
        }
      }
      if (method === 'GET') {
        const matched = filterRows(accounts, u.searchParams)
        return Response.json(matched.map(r => ({ ...r })))
      }
      if (method === 'POST') {
        const row = {
          id: crypto.randomUUID(),
          created_at: new Date().toISOString(),
          last_login: null,
          password_hash: null,
          temporary_until: null,
          session_hash: null,
          session_until: null,
          failed: 0,
          locked_until: null,
          permissions: { deepgram: true, gemini: true, live: true, history: true, export: true },
          ...body
        }
        accounts.push(row)
        return Response.json([{ ...row }])
      }
      if (method === 'PATCH') {
        const matched = filterRows(accounts, u.searchParams)
        matched.forEach(r => Object.assign(r, body))
        return Response.json(matched.map(r => ({ ...r })))
      }
      if (method === 'DELETE') {
        const matched = filterRows(accounts, u.searchParams)
        for (const m of matched) {
          const idx = accounts.indexOf(m)
          if (idx !== -1) accounts.splice(idx, 1)
        }
        return Response.json(matched.map(r => ({ id: r.id })))
      }
    }

    if (table === 'meetings' || table === 'meeting_turns') {
      assert.equal(opts.headers['x-ariba-history'], HISTORY_TOKEN)
      const userHeader = opts.headers['x-ariba-user'] || null
      if (table === 'meetings') {
        if (method === 'GET') {
          const scoped = meetings.filter(m => (m.ariba_user || null) === userHeader)
          return Response.json(filterRows(scoped, u.searchParams))
        }
        if (method === 'POST') {
          assert.equal(body.ariba_user || null, userHeader)
          const row = {
            id: crypto.randomUUID(),
            started_at: new Date().toISOString(),
            ended_at: null,
            ariba_user: null,
            ...body
          }
          meetings.push(row)
          return Response.json([{ id: row.id }])
        }
        if (method === 'PATCH') {
          const scoped = meetings.filter(m => (m.ariba_user || null) === userHeader)
          const matched = filterRows(scoped, u.searchParams)
          matched.forEach(m => Object.assign(m, body))
          return Response.json(matched.map(m => ({ id: m.id })))
        }
      }
      if (table === 'meeting_turns') {
        if (method === 'GET') {
          const visibleIds = new Set(meetings.filter(m => (m.ariba_user || null) === userHeader).map(m => m.id))
          const scoped = turns.filter(t => visibleIds.has(t.meeting_id))
          return Response.json(filterRows(scoped, u.searchParams))
        }
        if (method === 'POST') {
          const parent = meetings.find(m => m.id === body.meeting_id && (m.ariba_user || null) === userHeader)
          assert.ok(parent, 'RLS prevents inserting turn into another user meeting')
          const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...body }
          turns.push(row)
          return Response.json([{ id: row.id }])
        }
      }
    }

    return null
  }

  return { accounts, settings, meetings, turns, handler }
}

async function run(handler, body, token) {
  const headers = { origin: ORIGIN, 'content-type': 'application/json' }
  if (token) headers.authorization = 'Bearer ' + token
  const req = { method: 'POST', body, headers }
  const res = { setHeader() {}, status(n) { this.code = n; return this }, json(value) { this.value = value } }
  await handler(req, res)
  return res
}

test('live meeting groups fragments, suppresses duplicates, ignores statements and retains context', async () => {
  const calls = [], answers = [], errors = []
  const live = liveSession({
    delay: 5,
    busy() {},
    onError: e => errors.push(e),
    answer: r => answers.push(r),
    request: async data => {
      calls.push(data)
      return data.original.includes('supplier')
        ? { isQuestion: true, question: 'Was the supplier notified?', en: 'Check routing.', pt: 'Verifique o envio.' }
        : { isQuestion: false }
    }
  })
  live.push('An order has been approved.')
  await live.drain()
  assert.equal(answers.length, 0)
  live.push('Was the')
  live.push('supplier notified')
  live.push('supplier notified?')
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(calls[1].original, 'Was the supplier notified')
  assert.match(calls[1].context, /approved/)
  assert.equal(answers.length, 1)
  live.push('Was the supplier notified?')
  await live.drain()
  assert.equal(answers.length, 1)
  live.close()
  live.push('ignored after stop')
  assert.equal(calls.length, 3)
  assert.deepEqual(errors, [])
})

test('an old answer cannot replace a newer answer', async () => {
  const answers = []
  let release
  const live = liveSession({
    busy() {},
    onError: assert.fail,
    answer: r => answers.push(r.question),
    request: async ({ original }) => {
      if (original === 'first') await new Promise(r => release = r)
      return { isQuestion: true, question: original }
    }
  })
  live.push('first')
  live.flush()
  live.push('second')
  live.flush()
  await new Promise(resolve => setImmediate(resolve))
  release()
  await live.drain()
  assert.deepEqual(answers, ['second'])
  live.close()
})

test('local Ariba suggestions match the topic buttons and sample question', () => {
  for (const topic of ['Integração', 'Aprovações', 'Faturas', 'Requisições', 'Fornecedores', 'Pedidos', 'Sourcing', 'Contratos', 'Catálogos']) {
    const guide = guideFor(topic)
    assert.equal(guide[0], topic)
    assert.ok(guide[2] && guide[3] && guide[4].length === 3)
  }
  assert.equal(guideFor('Can we review the purchase order?')[0], 'Pedidos')
  assert.equal(guideFor('Hello'), undefined)
})

test('audio segmentation and WAV encoding produce valid RIFF/WAVE speech accepted by agent speech', async t => {
  const db = createFakeSupabase()
  let receivedContentType = ''
  t.mock.method(global, 'fetch', async (url, opts) => {
    const handled = db.handler(url, opts)
    if (handled) return handled
    if (url.startsWith('https://api.deepgram.com/')) {
      receivedContentType = opts.headers['Content-Type']
      return Response.json({ results: { channels: [{ alternatives: [{ transcript: 'Hello Ariba' }] }] } })
    }
    throw Error('Unexpected fetch: ' + url)
  })

  const emitted = []
  const levels = []
  const seg = segmentAudio(16000, bytes => emitted.push(bytes), v => levels.push(v))
  const voice = new Float32Array(800).fill(0.2)
  const silence = new Float32Array(800).fill(0)
  seg.feed(voice)
  for (let i = 0; i < 9; i++) seg.feed(silence)
  assert.equal(emitted.length, 1)
  assert.ok(levels.length === 10)
  const wav = encodeWave(voice, 16000)
  assert.equal(Buffer.from(wav.buffer).toString('ascii', 0, 4), 'RIFF')
  assert.equal(Buffer.from(wav.buffer).toString('ascii', 8, 12), 'WAVE')

  // Bootstrap admin login, set permanent password, then send WAV speech
  const loginRes = await run(agentHandler, { action: 'login', email: ADMIN_EMAIL, password: 'InitAdminPassword123!' })
  assert.equal(loginRes.code, 200)
  assert.equal(loginRes.value.mustChangePassword, true)
  const pwdRes = await run(agentHandler, { action: 'change_password', newPassword: 'AdminStrongPassword!99' }, loginRes.value.token)
  assert.equal(pwdRes.code, 200)
  const speechRes = await run(agentHandler, { action: 'speech', source: 'en', audio: Buffer.from(emitted[0]).toString('base64') }, pwdRes.value.token)
  assert.equal(speechRes.code, 200)
  assert.equal(speechRes.value.text, 'Hello Ariba')
  assert.equal(receivedContentType, 'audio/wav')
})

test('own accounts, ADM approval flow, provisional password, permissions and RLS isolation work without Supabase Auth', async t => {
  const oldGemini = process.env.GEMINI_API_KEY
  process.env.GEMINI_API_KEY = 'gemini-test'
  t.after(() => {
    if (oldGemini === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = oldGemini
  })

  const db = createFakeSupabase()
  let geminiCalls = 0
  t.mock.method(global, 'fetch', async (url, opts) => {
    const handled = db.handler(url, opts)
    if (handled) return handled
    if (url.includes('generativelanguage.googleapis.com')) {
      geminiCalls++
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ isQuestion: true, question: 'Status?', en: 'Check PO.', pt: 'Verifique o pedido.' }) }] } }] })
    }
    throw Error('Unexpected fetch: ' + url)
  })

  // 1. Public config works without login
  const pub = await run(agentHandler, { action: 'public' })
  assert.equal(pub.code, 200)
  assert.equal(pub.value.allow_registration, true)

  // 2. Unauthenticated requests are rejected
  assert.equal((await run(agentHandler, { action: 'list' })).code, 401)
  assert.equal((await run(adminHandler, { action: 'overview' })).code, 401)

  // 3. New user self-registers -> pending
  const reg = await run(agentHandler, { action: 'register', name: 'Maria Silva', email: 'Maria@Example.com' })
  assert.equal(reg.code, 200)
  assert.equal(reg.value.requested, true)
  const pendingUser = db.accounts.find(a => a.email === 'maria@example.com')
  assert.ok(pendingUser)
  assert.equal(pendingUser.status, 'pending')

  // Pending user cannot log in
  const pendingLogin = await run(agentHandler, { action: 'login', email: 'maria@example.com', password: 'anything' })
  assert.equal(pendingLogin.code, 403)

  // 4. Admin logs in for the first time with ARIBA_ADMIN_PASSWORD
  const admLogin = await run(agentHandler, { action: 'login', email: ADMIN_EMAIL, password: 'InitAdminPassword123!' })
  assert.equal(admLogin.code, 200)
  assert.equal(admLogin.value.mustChangePassword, true)

  // Mandatory password change blocks /api/admin and /api/agent data actions until changed
  assert.equal((await run(adminHandler, { action: 'overview' }, admLogin.value.token)).code, 403)
  assert.equal((await run(agentHandler, { action: 'list' }, admLogin.value.token)).code, 403)

  const admPwd = await run(agentHandler, { action: 'change_password', newPassword: 'JeanPermanentPassword1!' }, admLogin.value.token)
  assert.equal(admPwd.code, 200)
  const adminToken = admPwd.value.token

  // Admin overview shows pending user and original history namespace
  const overview = await run(adminHandler, { action: 'overview' }, adminToken)
  assert.equal(overview.code, 200)
  assert.equal(overview.value.metrics.pending, 1)

  const admMeetings = await run(agentHandler, { action: 'list' }, adminToken)
  assert.equal(admMeetings.code, 200)
  assert.equal(admMeetings.value.length, 1)
  assert.equal(admMeetings.value[0].id, '00000000-0000-0000-0000-000000000001')

  // 5. Admin approves Maria and gets provisional password
  const approved = await run(adminHandler, { action: 'approve_user', id: pendingUser.id }, adminToken)
  assert.equal(approved.code, 200)
  assert.match(approved.value.temporaryPassword, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/)
  assert.equal(approved.value.user.status, 'temporary')

  // Maria logs in with provisional password -> forced to change password
  const mariaLogin = await run(agentHandler, { action: 'login', email: 'maria@example.com', password: approved.value.temporaryPassword })
  assert.equal(mariaLogin.code, 200)
  assert.equal(mariaLogin.value.mustChangePassword, true)
  assert.equal((await run(agentHandler, { action: 'list' }, mariaLogin.value.token)).code, 403)

  // Maria cannot access /api/admin even after changing password
  const mariaPwd = await run(agentHandler, { action: 'change_password', newPassword: 'MariaNewPassword!2026' }, mariaLogin.value.token)
  assert.equal(mariaPwd.code, 200)
  const mariaToken = mariaPwd.value.token
  assert.equal((await run(adminHandler, { action: 'overview' }, mariaToken)).code, 403)

  // 6. Maria history is isolated from Admin history
  const mariaList0 = await run(agentHandler, { action: 'list' }, mariaToken)
  assert.equal(mariaList0.code, 200)
  assert.equal(mariaList0.value.length, 0)

  const mariaStart = await run(agentHandler, { action: 'start', source: 'en', target: 'pt' }, mariaToken)
  assert.equal(mariaStart.code, 200)
  await run(agentHandler, { action: 'save', id: mariaStart.value.id, original: 'Status?', translated: 'Status?' }, mariaToken)
  await run(agentHandler, { action: 'end', id: mariaStart.value.id }, mariaToken)

  const mariaList1 = await run(agentHandler, { action: 'list' }, mariaToken)
  assert.equal(mariaList1.value.length, 1)
  const admListAfter = await run(agentHandler, { action: 'list' }, adminToken)
  assert.equal(admListAfter.value.length, 1)

  // 7. Global settings disable live for regular users, but admin still has access
  const savedCfg = await run(adminHandler, {
    action: 'save_settings',
    settings: { allow_live: false, allow_registration: false, maintenance_notice: 'Manutenção programada' }
  }, adminToken)
  assert.equal(savedCfg.code, 200)

  const mariaLiveBlocked = await run(agentHandler, { action: 'live', original: 'Status?', context: '' }, mariaToken)
  assert.equal(mariaLiveBlocked.code, 403)
  assert.equal(geminiCalls, 0)

  const admLiveAllowed = await run(agentHandler, { action: 'live', original: 'Status?', context: '' }, adminToken)
  assert.equal(admLiveAllowed.code, 200)
  assert.equal(admLiveAllowed.value.pt, 'Verifique o pedido.')
  assert.equal(geminiCalls, 1)

  // Closed registration rejects new users
  const closedReg = await run(agentHandler, { action: 'register', name: 'Outro', email: 'outro@example.com' })
  assert.equal(closedReg.code, 403)

  // 8. Admin creates user directly, blocks Maria, and revokes session
  const created = await run(adminHandler, { action: 'create_user', name: 'Carlos Lima', email: 'carlos@example.com' }, adminToken)
  assert.equal(created.code, 200)
  assert.ok(created.value.temporaryPassword)

  const blocked = await run(adminHandler, { action: 'set_status', id: pendingUser.id, status: 'blocked' }, adminToken)
  assert.equal(blocked.code, 200)
  assert.equal((await run(agentHandler, { action: 'list' }, mariaToken)).code, 401)

  // 9. Lockout after 5 wrong password attempts and expired provisional password rejection
  const carlos = db.accounts.find(a => a.email === 'carlos@example.com')
  carlos.temporary_until = new Date(Date.now() - 60000).toISOString()
  assert.equal((await run(agentHandler, { action: 'login', email: 'carlos@example.com', password: created.value.temporaryPassword })).code, 401)

  for (let i = 0; i < 4; i++) {
    assert.equal((await run(agentHandler, { action: 'login', email: ADMIN_EMAIL, password: 'wrong-password' })).code, 401)
  }
  assert.equal((await run(agentHandler, { action: 'login', email: ADMIN_EMAIL, password: 'wrong-password' })).code, 429)
  assert.equal((await run(agentHandler, { action: 'login', email: ADMIN_EMAIL, password: 'JeanPermanentPassword1!' })).code, 429)
})
