// Offline. Mock credentials and fetch, never contact the production database.
const assert = require('node:assert/strict')
const test = require('node:test')
Object.assign(process.env, {
  SUPABASE_URL:'https://example.test', SUPABASE_ANON_KEY:'public-test',
  ARIBA_OWNER_EMAIL:'owner@example.test', ARIBA_HISTORY_TOKEN:'test-only',
  DEEPGRAM_API_KEY:'test-only'
})
const handler=require('../api/agent')
const guideFor=require('../web/advisor')
test('local Ariba suggestions match the topic buttons and sample question',()=>{
  for(const topic of ['Integração','Aprovações','Faturas','Requisições','Fornecedores','Pedidos','Sourcing','Contratos','Catálogos']){
    const guide=guideFor(topic)
    assert.equal(guide[0],topic)
    assert.ok(guide[2] && guide[3] && guide[4].length===3)
  }
  assert.equal(guideFor('Can we review the purchase order?')[0],'Pedidos')
  assert.equal(guideFor('Hello'),undefined)
})
const origin='https://agente-ariba-tradutor.vercel.app'
async function run(body,auth) {
  const req={method:'POST',body,headers:{origin,'content-type':'application/json',authorization:auth}}
  const res={setHeader(){},status(n){this.code=n;return this},json(value){this.value=value}}
  await handler(req,res)
  return res
}
test('only a verified owner can access data and audio',async t=>{
  const requests=[]
  let user={email:'other@example.test',email_confirmed_at:'2026-01-01'}
  t.mock.method(global,'fetch',async(url,opts)=>{
    requests.push({url,opts})
    if(url.endsWith('/user'))return Response.json(user)
    if(url.includes('/rest/v1/')) {
      assert.equal(opts.headers['x-ariba-history'],'test-only')
      return Response.json([{id:'00000000-0000-0000-0000-000000000001'}])
    }
    return Response.json({})
  })
  assert.equal((await run({action:'list'})).code,401)
  await run({action:'login',email:user.email})
  assert.equal(requests.length,0)
  const auth='Bearer test'
  assert.equal((await run({action:'speech'},auth)).code,403)
  assert.equal((await run({action:'consult'},auth)).code,403)
  user={email:'owner@example.test'}
  assert.equal((await run({action:'list'},auth)).code,403)
  assert.equal(requests.length,3)
  user.email_confirmed_at='2026-01-01'
  await run({action:'login',email:user.email})
  assert.ok(requests.at(-1).url.endsWith(encodeURIComponent(origin+'/')))
  assert.equal((await run({action:'list'},auth)).code,200)
  const {value:{id}}=await run({action:'start',source:'en',target:'pt'},auth)
  assert.equal((await run({action:'save',id,original:'Hello',translated:'Olá'},auth)).code,200)
  assert.equal((await run({action:'turns',id},auth)).code,200)
  assert.equal((await run({action:'end',id},auth)).code,200)
  assert.equal((await run({action:'turns',id:'invalid'},auth)).code,400)
})
