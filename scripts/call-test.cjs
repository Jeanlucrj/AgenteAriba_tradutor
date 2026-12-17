// Offline test of the real page event handlers with a simulated microphone.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

test('live mic: final speech automatically requests advice and displays both languages', async () => {
  const fields = {}
  const el = () => ({
    value: '',
    textContent: '',
    hidden: false,
    disabled: false,
    checked: false,
    children: [],
    options: [],
    classList: { add() {}, remove() {}, toggle() {} },
    add() {},
    append(...items) { this.children.push(...items) },
    prepend() {},
    replaceChildren(...items) { this.children = items }
  })
  for (const [, id] of fs.readFileSync('web/index.html', 'utf8').matchAll(/id="([^"]+)"/g)) fields[id] = el()
  let mic
  const spoken = []
  const ctx = vm.createContext({
    document: { getElementById: id => fields[id], createElement: el },
    window: { SpeechRecognition: class { start() { mic = this } abort() {} } },
    location: { hash: '' },
    sessionStorage: {
      getItem: () => JSON.stringify({ expires_at: 9e9, token: 'test-session-token' }),
      setItem() {},
      removeItem() {}
    },
    Option: class {},
    setTimeout,
    clearTimeout,
    AbortSignal,
    URLSearchParams,
    fetch: async (url, opts) => {
      if (url.startsWith('https://translate.')) return Response.json([[['Teste']]])
      const data = JSON.parse(opts.body)
      if (data.action === 'public') {
        return Response.json({ allow_registration: true, public_translator: true, maintenance_notice: '' })
      }
      if (data.action === 'session') {
        return Response.json({
          email: 'jeanluiz38@gmail.com',
          role: 'admin',
          mustChangePassword: false,
          gemini: true,
          live: true,
          deepgram: true,
          pendingCount: 0,
          permissions: { deepgram: true, gemini: true, live: true, history: true, export: true, admin: true }
        })
      }
      if (data.action === 'live') {
        spoken.push(data.original)
        return Response.json({ isQuestion: true, question: 'What is missing?', en: 'The order ID.', pt: 'O número do pedido.' })
      }
      return Response.json({ id: '123' })
    }
  })
  for (const file of ['advisor', 'live', 'audio', 'app']) vm.runInContext(fs.readFileSync('web/' + file + '.js', 'utf8'), ctx)
  await new Promise(r => setImmediate(r))
  await new Promise(r => setImmediate(r))
  fields.device.value = 'browser'
  fields.source.value = 'en'
  fields.auto.checked = true
  await fields.listen.onclick()
  const say = (transcript, isFinal) => mic.onresult({ resultIndex: 0, results: [{ 0: { transcript }, isFinal }] })
  say('What', false)
  say('What is missing', true)
  await new Promise(r => setTimeout(r, 550))
  assert.deepEqual(spoken, ['What is missing'])
  const [heading, reply] = fields.liveAnswer.children
  assert.equal(heading.textContent, 'What is missing?')
  assert.equal(reply.textContent, 'The order ID.')
  assert.equal(reply.children[0].textContent, 'O número do pedido.')
  await fields.listen.onclick()
  fields.auto.checked = false
  await fields.listen.onclick()
  say('Private question', true)
  await fields.listen.onclick()
  assert.equal(spoken.length, 1)
})
