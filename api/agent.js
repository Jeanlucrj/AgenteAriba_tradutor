const { SUPABASE_URL: base, SUPABASE_ANON_KEY: apikey, ARIBA_OWNER_EMAIL: owner,
  ARIBA_HISTORY_TOKEN: token, DEEPGRAM_API_KEY: deepgram } = process.env
const langs = ['pt','en','es','fr','de','it']
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
async function db(path, method='GET', data) {
  const response = await fetch(base+'/rest/v1/'+path, {
    method, redirect:'error', signal:AbortSignal.timeout(10000),
    headers:{apikey,'x-ariba-history':token,'Content-Type':'application/json',Prefer:'return=representation'},
    body:JSON.stringify(data)
  })
  if(!response.ok) throw Error('db')
  return response.json()
}
module.exports = async (req,res) => {
  res.setHeader('Cache-Control','private, no-store')
  const fail=(status,error)=>res.status(status).json({error})
  const ok=value=>res.status(200).json(value)
  if(!base || !apikey || !owner || !token) return fail(503,'Acesso privado indisponível.')
  if(req.method==='GET' && req.query?.action==='config') return fail(410,'Esta aba está desatualizada. Abra o tradutor em uma nova aba ou pressione Ctrl+F5.')
  if(req.method!=='POST') return fail(405,'Use a versão atual do tradutor.')
  const {action,id,source,target,original,translated,audio,offset=0}=req.body||{}
  const origin='https://agente-ariba-tradutor.vercel.app'
  if(action==='login' || action==='refresh'){
    if(req.headers.origin!==origin || !req.headers['content-type']?.startsWith('application/json')) return fail(403,'Origem inválida.')
    const login=action==='login'
    if(login && String(req.body.email).trim().toLowerCase()!==owner.toLowerCase()) return ok({requested:true})
    if(!login && typeof req.body.refresh_token!=='string')return fail(400,'Sessão inválida.')
    const path=login?'otp?redirect_to='+encodeURIComponent(origin+'/'):'token?grant_type=refresh_token'
    try {
      const response=await fetch(base+'/auth/v1/'+path,{
        method:'POST',headers:{apikey,'Content-Type':'application/json'},redirect:'error',
        body:JSON.stringify(login?{email:owner,create_user:true}:{refresh_token:req.body.refresh_token}),
        signal:AbortSignal.timeout(10000)
      })
      if(!response.ok)return fail(response.status,login?'O Supabase recusou o envio. Verifique o limite de e-mails.':'Sessão expirada. Entre novamente.')
      if(login)return ok({requested:true})
      const {access_token,refresh_token,expires_at}=await response.json()
      return ok({access_token,refresh_token,expires_at})
    }catch{return fail(502,'Serviço de acesso indisponível.')}
  }
  const auth=req.headers.authorization
  if(!auth?.startsWith('Bearer ')) return fail(401,'Entre para acessar o histórico.')
  try {
    const user=await fetch(base+'/auth/v1/user',{headers:{apikey,Authorization:auth},redirect:'error',signal:AbortSignal.timeout(8000)})
    if(!user.ok) return fail(401,'Sessão expirada. Entre novamente.')
    const u=await user.json()
    if(!u.email_confirmed_at || u.is_anonymous || u.email?.toLowerCase()!==owner.toLowerCase()) return fail(403,'Esta conta não tem acesso ao agente.')
    if(action==='logout'){
      await fetch(base+'/auth/v1/logout?scope=local',{method:'POST',headers:{apikey,Authorization:auth},redirect:'error'})
      return ok({closed:true})
    }
    if(action==='session') return ok({email:u.email,gemini:!!process.env.GEMINI_API_KEY})
    if(action==='live'){
      const {context=''}=req.body
      if(!process.env.GEMINI_API_KEY)return fail(503,'Gemini não configurado.')
      if(typeof original!=='string'||!original.trim()||original.length>4000||typeof context!=='string'||context.length>2400)return fail(400,'Trecho inválido.')
      try{return ok(await require('../shared/live')(original,context))}
      catch(e){return fail(502,e.message==='Gemini 429'?'Limite do Gemini atingido.':'Análise temporariamente indisponível.')}
    }
    if(action==='consult'){
      if(!process.env.GEMINI_API_KEY)return fail(503,'Gemini não configurado. Use a orientação local.')
      if(typeof original!=='string'||!original.trim()||original.length>4000)return fail(400,'Selecione um trecho de até 4.000 caracteres.')
      const {analyzeConversation}=require('../shared/ariba')
      const answer=await analyzeConversation([original])
      if(!answer)return fail(502,'Gemini indisponível. A orientação local continua disponível.')
      return ok({en:answer.suggestedResponse,pt:answer.suggestedResponsePT,points:answer.keyPoints})
    }
    if(action==='list') return ok(await db('meetings?select=id,started_at,ended_at,source_lang,target_lang&order=started_at.desc&limit=100'))
    if(action==='speech' && langs.includes(source) && typeof audio==='string' && audio.length<1200000) {
      const bytes=Buffer.from(audio,'base64')
      if(bytes.readUInt32BE(0)!==0x1a45dfa3) return fail(400,'Formato de áudio inválido.')
      const r=await fetch('https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true&language='+source,{
        method:'POST',headers:{Authorization:'Token '+deepgram,'Content-Type':'audio/webm'},
        body:bytes,signal:AbortSignal.timeout(18000),redirect:'error'
      })
      if(!r.ok) return fail(502,'Falha na transcrição. Confira o saldo do Deepgram ou use o microfone do navegador.')
      return ok({text:(await r.json()).results.channels[0].alternatives[0].transcript})
    }
    if(action==='start' && langs.includes(source) && langs.includes(target)) {
      const [row]=await db('meetings?select=id','POST',{source_lang:source,target_lang:target})
      return ok(row)
    }
    if(typeof id!=='string'||!uuid.test(id)) return fail(400,'Identificador inválido.')
    if(action==='turns' && Number.isSafeInteger(offset) && offset>=0) return ok(await db('meeting_turns?select=original_text,translated_text&meeting_id=eq.'+id+'&order=created_at.asc,id.asc&limit=100&offset='+offset))
    if(action==='save' && [original,translated].every(t=>typeof t==='string'&&t.length<=4000) && original.trim()){
      await db('meeting_turns?select=id','POST',{meeting_id:id,original_text:original,translated_text:translated})
      return ok({saved:true})
    }
    if(action==='end'){
      await db('meetings?id=eq.'+id+'&ended_at=is.null&select=id','PATCH',{ended_at:new Date().toISOString()})
      return ok({ended:true})
    }
    return fail(400,'Operação inválida.')
  } catch {return fail(502,'Não foi possível concluir a operação. Tente novamente.')}
}
