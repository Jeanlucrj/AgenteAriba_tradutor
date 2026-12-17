// Offline. Mock credentials and fetch, never contact the production database.
const assert = require('node:assert/strict')
const test = require('node:test')
Object.assign(process.env, {
  SUPABASE_URL:'https://example.test', SUPABASE_ANON_KEY:'public-test',
  ARIBA_OWNER_EMAIL:'owner@example.test', ARIBA_HISTORY_TOKEN:'test-only',
  DEEPGRAM_API_KEY:'test-only'
})
const liveSession=require('../web/live')
test('live meeting groups fragments, suppresses duplicates, ignores statements and retains context',async()=>{
  const calls=[],answers=[],errors=[]
  const live=liveSession({delay:5, busy(){},onError:e=>errors.push(e),answer:r=>answers.push(r),
    request:async data=>{
      calls.push(data)
      return data.original.includes('supplier')?{isQuestion:true,question:'Was the supplier notified?',en:'Check routing.',pt:'Verifique o envio.'}:{isQuestion:false}
    }})
  live.push('An order has been approved.')
  await live.drain()
  assert.equal(answers.length,0)
  live.push('Was the')
  live.push('supplier notified')
  live.push('supplier notified?')
  await new Promise(resolve=>setTimeout(resolve,40))
  assert.equal(calls[1].original,'Was the supplier notified')
  assert.match(calls[1].context,/approved/)
  assert.equal(answers.length,1)
  live.push('Was the supplier notified?')
  await live.drain()
  assert.equal(answers.length,1)
  live.close()
  live.push('ignored after stop')
  assert.equal(calls.length,3)
  assert.deepEqual(errors,[])
})
test('an old answer cannot replace a newer answer',async()=>{
  const answers=[]
  let release
  const live=liveSession({busy(){},onError:assert.fail,answer:r=>answers.push(r.question),
    request:async({original})=>{
      if(original==='first')await new Promise(r=>release=r)
      return {isQuestion:true,question:original}
    }})
  live.push('first')
  live.flush()
  live.push('second')
  live.flush()
  await new Promise(resolve=>setImmediate(resolve))
  release()
  await live.drain()
  assert.deepEqual(answers,['second'])
  live.close()
})
test('live endpoint enforces owner access and returns only new questions',async t=>{
  const old=process.env.GEMINI_API_KEY
  process.env.GEMINI_API_KEY='test'
  t.after(()=>{if(old===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=old})
  let calls=0
  t.mock.method(global,'fetch',async(url,opts)=>{
    if(url.endsWith('/user'))return Response.json({email:opts.headers.Authorization==='Bearer owner'?'owner@example.test':'other@example.test',email_confirmed_at:'today'})
    assert.equal(opts.headers['x-goog-api-key'],'test')
    const body=JSON.parse(JSON.parse(opts.body).contents[0].parts[0].text)
    assert.equal(body.context,'Ariba')
    calls++
    const text=JSON.stringify(body.latest==='Hello'?{isQuestion:false}:{isQuestion:true,question:'Who?',pt:'O comprador.',en:'The buyer.'})
    return Response.json({candidates:[{content:{parts:[{text}]}}]})
  })
  const data={action:'live',original:'Hello',context:'Ariba'}
  assert.equal((await run(data)).code,401)
  assert.equal((await run(data,'Bearer other')).code,403)
  assert.equal(calls,0)
  assert.equal((await run(data,'Bearer owner')).value.isQuestion,false)
  assert.equal((await run({...data,original:'Who?'},'Bearer owner')).value.pt,'O comprador.')
  assert.equal(calls,2)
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
