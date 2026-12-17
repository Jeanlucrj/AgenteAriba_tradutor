'use strict'
const crypto = require('node:crypto')

const UUID_RE = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i
const USER_PERM_KEYS = ['deepgram', 'gemini', 'live', 'history', 'export']
const SESSION_TTL_MS = 12 * 3600 * 1000
const LOCK_TTL_MS = 15 * 60 * 1000
const MAX_FAILED_ATTEMPTS = 5
const PROVISIONAL_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

const DEFAULT_SETTINGS = {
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

const DEFAULT_USER_PERMISSIONS = {
  deepgram: true,
  gemini: true,
  live: true,
  history: true,
  export: true
}

const PUBLIC_ACCOUNT_FIELDS = 'id,email,name,role,status,created_at,last_login,temporary_until,session_until,failed,locked_until,permissions'
const AUTH_ACCOUNT_FIELDS = PUBLIC_ACCOUNT_FIELDS + ',password_hash'

function getAllowedOrigin() {
  return process.env.ARIBA_ALLOWED_ORIGIN || 'https://agente-ariba-tradutor.vercel.app'
}

function isAllowedOrigin(req) {
  return req.headers.origin === getAllowedOrigin() &&
    Boolean(req.headers['content-type']?.startsWith('application/json'))
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex')
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(password, salt, 64).toString('hex')
  return `scrypt$${salt}$${derived}`
}

function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false
  const parts = stored.split('$')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false
  const [, salt, hex] = parts
  if (!salt || !/^[a-f0-9]+$/i.test(hex)) return false
  try {
    const expected = Buffer.from(hex, 'hex')
    const actual = crypto.scryptSync(password, salt, expected.length)
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual)
  } catch {
    return false
  }
}

function verifyBootstrapPassword(password, expected) {
  if (typeof password !== 'string' || typeof expected !== 'string' || !expected) return false
  const a = crypto.createHash('sha256').update(password, 'utf8').digest()
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest()
  return crypto.timingSafeEqual(a, b)
}

function generateProvisionalPassword() {
  let raw = ''
  for (let i = 0; i < 12; i++) {
    raw += PROVISIONAL_ALPHABET[crypto.randomInt(PROVISIONAL_ALPHABET.length)]
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`
}

function generateSessionToken() {
  const token = crypto.randomBytes(32).toString('base64url')
  return { token, hash: sha256Hex(token) }
}

function normalizeEmail(value) {
  if (typeof value !== 'string') return null
  const email = value.trim().toLowerCase()
  if (!email || email.length > 180 || !EMAIL_RE.test(email)) return null
  return email
}

function normalizeName(value) {
  if (typeof value !== 'string') return null
  const name = value.trim().replace(/\s+/g, ' ')
  if (name.length < 2 || name.length > 80) return null
  return name
}

function sanitizeUserPermissions(raw, fallback = DEFAULT_USER_PERMISSIONS) {
  const next = {}
  for (const key of USER_PERM_KEYS) {
    if (raw && typeof raw[key] === 'boolean') next[key] = raw[key]
    else next[key] = fallback[key] !== false
  }
  return next
}

function normalizeSettings(raw) {
  const merged = { ...DEFAULT_SETTINGS }
  if (!raw || typeof raw !== 'object') return merged
  for (const key of ['allow_registration', 'public_translator', 'allow_deepgram', 'allow_gemini', 'allow_live', 'allow_history', 'allow_export']) {
    if (typeof raw[key] === 'boolean') merged[key] = raw[key]
  }
  if (Number.isInteger(raw.provisional_hours) && raw.provisional_hours >= 1 && raw.provisional_hours <= 168) {
    merged.provisional_hours = raw.provisional_hours
  }
  if (typeof raw.maintenance_notice === 'string') {
    merged.maintenance_notice = raw.maintenance_notice.trim().slice(0, 300)
  }
  return merged
}

function envConfig() {
  return {
    base: process.env.SUPABASE_URL,
    apikey: process.env.SUPABASE_ANON_KEY,
    historyToken: process.env.ARIBA_HISTORY_TOKEN,
    adminToken: process.env.ARIBA_ADMIN_TOKEN
  }
}

async function postgrest(path, { method = 'GET', data, headers = {} } = {}) {
  const { base, apikey } = envConfig()
  const init = {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: {
      apikey,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...headers
    }
  }
  if (data !== undefined) init.body = JSON.stringify(data)
  const response = await fetch(base + '/rest/v1/' + path, init)
  if (!response.ok) throw Error('db:' + response.status)
  if (response.status === 204) return []
  return response.json()
}

async function adminDb(path, method = 'GET', data, extraHeaders = {}) {
  const { adminToken } = envConfig()
  return postgrest(path, {
    method,
    data,
    headers: { 'x-ariba-admin': adminToken, ...extraHeaders }
  })
}

async function historyDb(path, method = 'GET', data, userId = null) {
  const { historyToken } = envConfig()
  const headers = { 'x-ariba-history': historyToken }
  if (userId) headers['x-ariba-user'] = userId
  return postgrest(path, { method, data, headers })
}

async function getGlobalSettings() {
  const rows = await adminDb('ariba_settings?id=eq.global&select=config&limit=1')
  return normalizeSettings(rows[0]?.config)
}

async function saveGlobalSettings(patch) {
  const current = await getGlobalSettings()
  const next = normalizeSettings({ ...current, ...(patch && typeof patch === 'object' ? patch : {}) })
  await adminDb(
    'ariba_settings?on_conflict=id&select=config',
    'POST',
    { id: 'global', config: next, updated_at: new Date().toISOString() },
    { Prefer: 'resolution=merge-duplicates,return=representation' }
  )
  return next
}

async function findAccountByEmail(email) {
  const clean = normalizeEmail(email)
  if (!clean) return null
  const rows = await adminDb(`ariba_accounts?email=eq.${encodeURIComponent(clean)}&select=${AUTH_ACCOUNT_FIELDS}&limit=1`)
  return rows[0] || null
}

async function findAccountById(id) {
  if (typeof id !== 'string' || !UUID_RE.test(id)) return null
  const rows = await adminDb(`ariba_accounts?id=eq.${id}&select=${AUTH_ACCOUNT_FIELDS}&limit=1`)
  return rows[0] || null
}

async function authenticateRequest(req) {
  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) return null
  const token = auth.slice(7).trim()
  if (!token || token.length > 200) return null
  const hash = sha256Hex(token)
  const rows = await adminDb(`ariba_accounts?session_hash=eq.${hash}&select=${AUTH_ACCOUNT_FIELDS}&limit=1`)
  const account = rows[0]
  if (!account) return null
  if (!account.session_until || Date.parse(account.session_until) <= Date.now()) return null
  if (account.status !== 'active' && account.status !== 'temporary') return null
  const mustChangePassword = account.status === 'temporary' || !account.password_hash
  return { account, mustChangePassword }
}

function effectivePermissions(account, settings) {
  if (account.role === 'admin') {
    return { deepgram: true, gemini: true, live: true, history: true, export: true, admin: true }
  }
  const perms = { admin: false }
  for (const key of USER_PERM_KEYS) {
    perms[key] = Boolean(settings['allow_' + key] && account.permissions?.[key] !== false)
  }
  return perms
}

function sanitizeAccount(account) {
  const { password_hash, session_hash, ...safe } = account
  const now = Date.now()
  return {
    ...safe,
    permissions: sanitizeUserPermissions(account.permissions),
    hasPassword: Boolean(password_hash),
    hasSession: Boolean(account.session_until && Date.parse(account.session_until) > now),
    provisionalExpired: account.status === 'temporary' && Boolean(account.temporary_until && Date.parse(account.temporary_until) < now)
  }
}

module.exports = {
  UUID_RE,
  USER_PERM_KEYS,
  SESSION_TTL_MS,
  LOCK_TTL_MS,
  MAX_FAILED_ATTEMPTS,
  DEFAULT_SETTINGS,
  DEFAULT_USER_PERMISSIONS,
  PUBLIC_ACCOUNT_FIELDS,
  AUTH_ACCOUNT_FIELDS,
  getAllowedOrigin,
  isAllowedOrigin,
  sha256Hex,
  hashPassword,
  verifyPassword,
  verifyBootstrapPassword,
  generateProvisionalPassword,
  generateSessionToken,
  normalizeEmail,
  normalizeName,
  sanitizeUserPermissions,
  normalizeSettings,
  envConfig,
  adminDb,
  historyDb,
  getGlobalSettings,
  saveGlobalSettings,
  findAccountByEmail,
  findAccountById,
  authenticateRequest,
  effectivePermissions,
  sanitizeAccount
}
