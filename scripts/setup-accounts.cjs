#!/usr/bin/env node
'use strict'
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(password, salt, 64).toString('hex')
  return `scrypt$${salt}$${derived}`
}

function getPasswordArg(argv) {
  const idx = argv.indexOf('--password')
  if (idx !== -1 && argv[idx + 1]) return argv[idx + 1]
  const eq = argv.find(a => a.startsWith('--password='))
  return eq ? eq.slice('--password='.length) : null
}

const adminToken = crypto.randomBytes(32).toString('hex')
const adminHash = crypto.createHash('sha256').update(adminToken, 'utf8').digest('hex')
const password = getPasswordArg(process.argv.slice(2))

if (password !== null && (password.length < 8 || password.length > 128)) {
  console.error('Erro: a senha opcional deve ter entre 8 e 128 caracteres.')
  process.exit(1)
}

const sqlTemplate = fs.readFileSync(path.join(__dirname, 'accounts.sql'), 'utf8')
const sqlPwdLiteral = password ? `'${hashPassword(password)}'` : 'null'
const sqlReady = sqlTemplate
  .replace(/ADMIN_HASH/g, adminHash)
  .replace(/ADMIN_PASSWORD_HASH/g, sqlPwdLiteral)

console.log('=== 1. Variável de ambiente na Vercel (Production) ===')
console.log(`ARIBA_ADMIN_TOKEN=${adminToken}`)
if (!password) {
  console.log('ARIBA_ADMIN_PASSWORD=<sua_senha_inicial_para_jeanluiz38@gmail.com>')
  console.log('(Opcional: se você definir --password "SuaSenha", o hash já vai no SQL e não precisa de ARIBA_ADMIN_PASSWORD.)')
}
console.log('\n=== 2. SQL pronto para colar no Supabase SQL Editor ===\n')
console.log(sqlReady)
