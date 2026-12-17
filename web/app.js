'use strict'
const $ = id => document.getElementById(id)
const langs = {en:'Inglês',pt:'Português',es:'Espanhol',fr:'Francês',it:'Italiano',de:'Alemão'}
const locale = {en:'en-US',pt:'pt-BR',es:'es-ES',fr:'fr-FR',it:'it-IT',de:'de-DE'}
const examples = {en:'Good morning. Can we review the purchase order?',pt:'Bom dia. Podemos revisar o pedido de compra?',fr:'Bonjour, comment allez-vous ?',es:'Buenos días. ¿Cómo está?',it:'Buongiorno, come sta?',de:'Guten Morgen, wie geht es Ihnen?'}
const source=$('source'),target=$('target'),input=$('input'),output=$('output')
let session,accountInfo,siteConfig={allow_registration:true,public_translator:true,maintenance_notice:''}
let stream,recorder,recognizer,timer,meeting,active=false,queue=Promise.resolve(),entries=[],generation=0
let mustChangePassword=false
const note=t=>$('notice').textContent=t
const message=t=>$('feedback').textContent=t
const status=t=>$('status').textContent=t
let live, audioContext, processor, segments, displayStream, speechQueue=Promise.resolve()

function startAdvisor(){
  if(!$('auto').checked)return
  $('liveAnswer').replaceChildren()
  $('liveError').textContent=''
  $('liveState').textContent='OUVINDO'
  live=liveSession({
    request:async data=>{
      const result=await api('live',data)
      $('liveError').textContent=''
      return result
    },
    busy:on=>{$('liveState').textContent=on?'ANALISANDO…':active?'OUVINDO':'ENCERRADO'},
    onError:e=>{$('liveError').textContent=e.message+' A tradução continua.'},
    answer:({question,en,pt,points})=>{
      $('liveError').textContent=''
      const title=document.createElement('h3')
      title.textContent=question
      const reply=line(en,pt)
      $('liveAnswer').replaceChildren(title,reply)
      if(points?.length){
        const checks=document.createElement('p')
        checks.textContent=points.join(' · ')
        $('liveAnswer').append(checks)
      }
    }
  })
}

function received(text){
  input.value=text
  $('signal').textContent='Fala reconhecida'
  live?.push(text)
  enqueue(()=>translate(text))
}

const error=e=>note(e.message || 'Não foi possível concluir a operação.')

async function json(url,opts={}) {
  const r=await fetch(url,{...opts,cache:'no-store',signal:AbortSignal.timeout(25000)})
  const data=await r.json()
  if(!r.ok){
    const err=Error(data.error_description || data.msg || data.error || 'Serviço indisponível.')
    err.status=r.status
    err.data=data
    throw err
  }
  return data
}

async function auth(action,data={}){
  return json('/api/agent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...data})})
}

function remember(data){
  session={token:data.token,expires_at:data.expires_at||Math.floor(Date.now()/1000)+43200}
  sessionStorage.setItem('ariba_session',JSON.stringify(session))
}

function clearSession(){
  session=null
  accountInfo=null
  mustChangePassword=false
  sessionStorage.removeItem('ariba_session')
}

async function api(action,data={}){
  if(!session?.token) throw Error('Entre para usar este recurso.')
  if(session.expires_at && session.expires_at < Date.now()/1000){
    clearSession()
    applyUI()
    throw Error('Sessão expirada. Entre novamente.')
  }
  try{
    return await json('/api/agent',{
      method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.token},
      body:JSON.stringify({action,...data})
    })
  }catch(e){
    if(e.data?.mustChangePassword){
      mustChangePassword=true
      openPasswordModal(true)
    }
    throw e
  }
}

function setPublicNotice(text){
  const banner=$('siteNotice')
  if(!banner)return
  banner.textContent=text||''
  banner.hidden=!text
}

function setDeviceAccess(deepgramAllowed){
  const device=$('device')
  if(!device?.options)return
  for(const opt of device.options){
    if(opt.value==='mic'||opt.value==='tab')opt.disabled=!deepgramAllowed
  }
  if(!deepgramAllowed && device.value!=='browser')device.value='browser'
}

function applyUI(){
  const signedIn=Boolean(session && accountInfo)
  const perms=accountInfo?.permissions || {}
  const canUsePublic=signedIn || siteConfig.public_translator!==false

  setPublicNotice(accountInfo?.maintenance_notice || siteConfig.maintenance_notice || '')

  if($('tabRegister')) $('tabRegister').hidden=siteConfig.allow_registration===false

  if($('admLink')){
    const isAdmin=signedIn && accountInfo.role==='admin'
    $('admLink').hidden=!isAdmin
    if(isAdmin){
      const pending=accountInfo.pendingCount||0
      $('admLink').textContent=pending>0?`ADM (${pending})`:'ADM'
      $('admLink').classList.toggle('has-pending',pending>0)
    }
  }
  if($('accountBtn')) $('accountBtn').hidden=!signedIn
  $('login').textContent=signedIn?'Sair':'Entrar'

  if(signedIn){
    const canGemini=Boolean(accountInfo.gemini && perms.gemini!==false)
    const canLive=Boolean((accountInfo.live ?? accountInfo.gemini) && perms.live!==false)
    const canDeepgram=Boolean((accountInfo.deepgram ?? true) && perms.deepgram!==false)
    setDeviceAccess(canDeepgram)
    $('gemini').hidden=!canGemini
    if(canLive){
      $('modeInfo').textContent='Consulta opcional. Durante o áudio, as respostas aparecem automaticamente no painel ao vivo.'
      $('auto').disabled=false
      $('simulate').hidden=false
      $('auto').checked=true
      $('liveState').textContent='PRONTO'
      if(canDeepgram)$('device').value='mic'
    }else{
      $('auto').disabled=true
      $('auto').checked=false
      $('simulate').hidden=true
      $('liveState').textContent=perms.live===false?'DESATIVADO PELO ADM':'GEMINI INDISPONÍVEL'
    }
    if(perms.export===false)$('export').disabled=true
  }else{
    setDeviceAccess(true)
    $('gemini').hidden=true
    $('auto').disabled=true
    $('auto').checked=false
    $('simulate').hidden=true
    $('liveState').textContent='ENTRE PARA ATIVAR'
    $('modeInfo').textContent='Sugestões locais por tema, sem IA generativa. O painel acompanha as traduções.'
  }

  if(!canUsePublic){
    note('O tradutor público está pausado pelo administrador. Entre com sua conta para continuar.')
  }
}

async function loadSession(){
  const info=await api('session')
  accountInfo=info
  mustChangePassword=Boolean(info.mustChangePassword)
  applyUI()
  if(mustChangePassword){
    openPasswordModal(true)
    return
  }
  const roleLabel=info.role==='admin'?'Administrador ativo':'Acesso ativo'
  const historyNote=info.permissions?.history===false?' (histórico desativado pelo ADM).':'. As próximas traduções serão salvas.'
  note(`${roleLabel} (${info.email})${historyNote}`)
}

async function init(){
  try{
    const pub=await auth('public')
    if(pub)siteConfig={...siteConfig,...pub}
  }catch{}
  try{
    const saved=sessionStorage.getItem('ariba_session')
    if(saved){
      const parsed=JSON.parse(saved)
      if(parsed?.token)session=parsed
      else if(parsed?.access_token)sessionStorage.removeItem('ariba_session')
    }
    if(session)await loadSession()
    else applyUI()
  }catch(e){
    clearSession()
    applyUI()
    error(e)
  }
}

function resetModalForms(){
  if($('authTabs'))$('authTabs').hidden=true
  if($('auth'))$('auth').hidden=true
  if($('register'))$('register').hidden=true
  if($('passwordForm'))$('passwordForm').hidden=true
  $('records').replaceChildren()
  message('')
}

function switchAuthTab(mode){
  const isRegister=mode==='register' && siteConfig.allow_registration!==false
  $('auth').hidden=isRegister
  $('register').hidden=!isRegister
  $('tabLogin').classList.toggle('active',!isRegister)
  $('tabRegister').classList.toggle('active',isRegister)
  $('modalTitle').textContent=isRegister?'Solicitar cadastro':'Acesso privado'
  message('')
}

function dialog(title,mode='records'){
  resetModalForms()
  $('modalTitle').textContent=title
  if(mode==='login'||mode==='register'){
    $('authTabs').hidden=false
    $('tabRegister').hidden=siteConfig.allow_registration===false
    switchAuthTab(mode)
  }
  $('modal').showModal()
}

function openPasswordModal(mandatory=false){
  resetModalForms()
  $('modalTitle').textContent=mandatory?'Defina sua nova senha':'Alterar senha'
  $('pwdHint').textContent=mandatory
    ?'Por segurança, troque sua senha provisória antes de usar o sistema (mínimo 8 caracteres).'
    :'Informe sua senha atual e escolha uma nova senha (mínimo 8 caracteres).'
  $('currentPwdWrap').hidden=mandatory
  $('currentPwd').required=!mandatory
  $('currentPwd').value=''
  $('newPwd').value=''
  $('confirmPwd').value=''
  $('passwordForm').hidden=false
  $('close').hidden=mandatory
  if(!$('modal').open)$('modal').showModal()
}

$('close').onclick=()=>{
  if(mustChangePassword)return
  $('modal').close()
}

$('modal').oncancel=e=>{
  if(mustChangePassword)e.preventDefault()
}

if($('tabLogin'))$('tabLogin').onclick=()=>switchAuthTab('login')
if($('tabRegister'))$('tabRegister').onclick=()=>switchAuthTab('register')
if($('accountBtn'))$('accountBtn').onclick=()=>{if(session)openPasswordModal(false)}

$('login').onclick=async()=>{
  if(!session) return dialog('Acesso privado','login')
  await stop()
  try{await api('logout')}catch{}
  clearSession()
  applyUI()
  note('Sessão encerrada.')
}

$('auth').onsubmit=async e=>{
  e.preventDefault()
  $('send').disabled=true
  message('Validando acesso…')
  try{
    const data=await auth('login',{email:$('email').value.trim(),password:$('password').value})
    remember(data)
    $('password').value=''
    $('modal').close()
    await loadSession()
  }catch(e){
    message(e.message)
  }finally{
    $('send').disabled=false
  }
}

$('register').onsubmit=async e=>{
  e.preventDefault()
  $('regSend').disabled=true
  message('Enviando cadastro…')
  try{
    await auth('register',{name:$('regName').value.trim(),email:$('regEmail').value.trim()})
    $('regName').value=''
    $('regEmail').value=''
    message('Cadastro recebido! O administrador aprovará na página ADM e enviará sua senha provisória por fora.')
  }catch(e){
    message(e.message)
  }finally{
    $('regSend').disabled=false
  }
}

$('passwordForm').onsubmit=async e=>{
  e.preventDefault()
  const next=$('newPwd').value
  const confirm=$('confirmPwd').value
  if(next!==confirm)return message('A confirmação da senha não confere.')
  $('pwdSave').disabled=true
  message('Salvando nova senha…')
  try{
    const payload={newPassword:next}
    if(!mustChangePassword)payload.currentPassword=$('currentPwd').value
    const data=await api('change_password',payload)
    remember(data)
    mustChangePassword=false
    $('close').hidden=false
    $('modal').close()
    await loadSession()
    note('Senha atualizada com sucesso.')
  }catch(e){
    message(e.message)
  }finally{
    $('pwdSave').disabled=false
  }
}

function line(a,b){
  const p=document.createElement('p'),strong=document.createElement('strong')
  p.textContent=a
  strong.textContent=b
  p.append(strong)
  return p
}

function button(label,click){
  const el=document.createElement('button')
  el.textContent=label
  el.onclick=click
  return el
}

const records=$('records')

async function turns(id,offset=0){
  try{
    message('Carregando…')
    const rows=await api('turns',{id,offset})
    if(!offset) records.replaceChildren(button('← Voltar às reuniões',list))
    else records.lastChild.remove()
    for(const r of rows){
      const p=line(r.original_text,r.translated_text||'')
      p.append(button('Consultar Ariba',()=>{
        $('modal').close()
        consult(r.original_text,r.translated_text)
        $('advisor').scrollIntoView({block:'center'})
      }))
      records.append(p)
    }
    if(rows.length===100)records.append(button('Mais trechos',()=>turns(id,offset+100)))
    message(rows.length||offset?'':'Sem trechos registrados.')
  }catch(e){message(e.message)}
}

async function list(){
  if(!session) return dialog('Histórico privado','login')
  if(accountInfo?.permissions?.history===false) return note('Histórico desabilitado pelo administrador para esta conta.')
  dialog('Últimas reuniões','records')
  message('Carregando…')
  try{
    const meetings=await api('list')
    for(const m of meetings)records.append(button(new Date(m.started_at).toLocaleString('pt-BR')+' · '+(langs[m.source_lang]||m.source_lang)+' → '+(langs[m.target_lang]||m.target_lang),()=>turns(m.id)))
    message(meetings.length?'':'Nenhuma reunião registrada.')
  }catch(e){message(e.message)}
}

$('history').onclick=list

for(const [code,name] of Object.entries(langs)){
  source.add(new Option(name,code))
  target.add(new Option(name,code))
}
target.value='pt'

function labels(){
  $('from').textContent=langs[source.value]
  $('to').textContent=langs[target.value]
  output.textContent=''
  $('engine').textContent='Tradução'
}
labels()
source.onchange=target.onchange=labels

$('swap').onclick=()=>{
  const prev=source.value
  source.value=target.value
  target.value=prev
  if(output.textContent) input.value=output.textContent
  labels()
}
$('sample').onclick=()=>{input.value=examples[source.value];labels()}
$('clear').onclick=()=>{input.value='';labels();note('')}
$('copy').onclick=async()=>{
  if(!output.textContent)return
  try{await navigator.clipboard.writeText(output.textContent);note('Tradução copiada.')}catch{note('Selecione o texto para copiar.')}
}
$('read').onclick=()=>{
  if(!output.textContent)return
  if(!window.speechSynthesis)return note('Voz indisponível neste navegador.')
  speechSynthesis.cancel()
  const s=new SpeechSynthesisUtterance(output.textContent)
  s.lang=locale[target.value]
  speechSynthesis.speak(s)
}
$('export').onclick=()=>{
  if(accountInfo?.permissions?.export===false)return note('Exportação desabilitada pelo administrador para esta conta.')
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([entries.join('\n\n')],{type:'text/plain;charset=utf-8'}))
  a.download='conversa-ariba.txt'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}

async function translate(text){
  if(!session && siteConfig.public_translator===false)throw Error('Entre com sua conta para usar o tradutor.')
  if(source.value===target.value)throw Error('Selecione idiomas diferentes.')
  input.value=text
  output.textContent=''
  status('Traduzindo…')
  const q=new URLSearchParams({sl:source.value,tl:target.value,q:text})
  let result
  for(const url of ['https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&','https://clients5.google.com/translate_a/t?client=dict-chrome-ex&']){
    try{
      const d=await json(url+q)
      result=Array.isArray(d[0])?d[0].map(a=>a[0]).join(''):d[0]
      if(result)break
    }catch{}
  }
  if(!result)throw Error('A fala foi reconhecida, mas a tradução falhou. Confira sua conexão.')
  output.textContent=result
  if(!live)consult(text,result)
  $('engine').textContent='Google'
  if(!entries.length)$('feed').replaceChildren()
  entries.push(text+'\n'+result)
  $('feed').prepend(line(text,result))
  $('export').disabled=accountInfo?.permissions?.export===false
  if(session && accountInfo?.permissions?.history!==false && !mustChangePassword){
    try{
      if(!meeting)meeting=(await api('start',{source:source.value,target:target.value})).id
      await api('save',{id:meeting,original:text,translated:result})
      if(!active)await finish()
    }catch{note('Tradução disponível nesta página. Falha ao salvar no histórico.')}
  }
}

async function finish(){
  const id=meeting
  meeting=null
  if(id)await api('end',{id})
}

function lock(on){
  const canLive=Boolean(accountInfo && (accountInfo.live ?? accountInfo.gemini) && accountInfo.permissions?.live!==false)
  $('auto').disabled=on||!canLive
  $('simulate').hidden=on||!canLive||!$('auto').checked
  for(const id of ['source','target','device','swap','translate','sample','clear','login'])$(id).disabled=on
  input.readOnly=on
}

$('translate').onclick=async()=>{
  if(!session && siteConfig.public_translator===false)return dialog('Acesso privado','login')
  if(!input.value.trim())return note('Digite um texto ou use o exemplo.')
  note('')
  lock(true)
  $('listen').disabled=true
  try{await translate(input.value.trim())}catch(e){error(e)}
  finally{status('Pronto');lock(false);$('listen').disabled=false}
}

input.onkeydown=e=>{if(e.ctrlKey&&e.key==='Enter')$('translate').click()}

function enqueue(task){
  queue=queue.then(task).catch(error).finally(()=>{if(active)status('Ouvindo')})
}

async function stop(){
  if(!active)return
  active=false
  generation++
  $('listen').disabled=true
  clearTimeout(timer)
  recognizer?.abort()
  recognizer=null
  if(processor){
    processor.port.onmessage=null
    processor.disconnect()
    segments.flush()
  }
  processor=segments=null
  if(recorder?.state==='recording') {
    const current=recorder
    await new Promise(resolve=>{current.addEventListener('stop',resolve,{once:true});current.stop()})
  }
  stream?.getTracks().forEach(t=>t.stop())
  displayStream?.getTracks().forEach(t=>t.stop())
  displayStream=null
  if(audioContext)await audioContext.close().catch(()=>{})
  audioContext=null
  stream=recorder=null
  status('Finalizando…')
  await speechQueue
  await Promise.all([queue,live?.drain()])
  live?.close()
  live=null
  $('volume').value=0
  $('signal').textContent='Áudio encerrado'
  try{await finish()}catch{note('Não foi possível encerrar a reunião no histórico.')}
  lock(false)
  $('listen').textContent='Iniciar áudio'
  $('listen').classList.remove('active')
  $('listen').disabled=false
  status('Pronto')
}

async function capture(run,track){
  await audioContext.audioWorklet.addModule('/pcm.js?v=5')
  processor=new AudioWorkletNode(audioContext,'ariba-pcm',{channelCount:1,channelCountMode:'explicit'})
  const signal=$('signal')
  const label=track.label||'Entrada de áudio'
  signal.textContent='Ouvindo · '+label
  let lastVoice=Date.now(),lastVisual=0
  segments=segmentAudio(audioContext.sampleRate,bytes=>{
    let raw=''
    for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384))
    const audio=btoa(raw)
    signal.textContent='Transcrevendo…'
    speechQueue=speechQueue.then(async()=>{
      const {text}=await api('speech',{audio,source:source.value})
      if(text?.trim())received(text)
      else signal.textContent='Sem fala reconhecida. Confira o volume e o idioma de origem.'
    }).catch(e=>{
      error(e)
      if(active&&generation===run)signal.textContent='Falha ao transcrever. Tentando no próximo trecho.'
    })
  },volume=>{
    const now=Date.now()
    if(volume>0.002)lastVoice=now
    if(now-lastVisual>95){
      $('volume').value=Math.min(100,Math.round(volume*1200))
      lastVisual=now
    }
    if(now-lastVoice>5500)signal.textContent='Sem sinal · Confira a entrada de áudio e o volume de '+label
    else if(volume>0.002&&signal.textContent.startsWith('Sem sinal'))signal.textContent='Ouvindo · '+label
  })
  processor.port.onmessage=e=>{if(run===generation&&active)segments.feed(e.data)}
  processor.onprocessorerror=()=>{note('Falha na captura de áudio. Inicie novamente.');void stop()}
  audioContext.createMediaStreamSource(stream).connect(processor)
  processor.connect(audioContext.destination)
}

$('auto').onchange=()=>{
  $('liveState').textContent=$('auto').checked?'PRONTO':'DESLIGADO'
  $('simulate').hidden=!$('auto').checked
  $('liveAnswer').replaceChildren()
  $('liveError').textContent=''
}

$('simulate').onclick=async()=>{
  if(active||live||!$('auto').checked)return
  lock(true)
  $('listen').disabled=true
  startAdvisor()
  try{
    live.push('We are reviewing a purchase order in SAP Ariba.')
    live.push('What should we check if the supplier has not received it?')
    await live.drain()
  }finally{
    live.close()
    live=null
    lock(false)
    $('liveState').textContent='EXEMPLO'
    $('listen').disabled=false
  }
}

$('listen').onclick=async()=>{
  if(active)return stop()
  if(!session && siteConfig.public_translator===false)return dialog('Acesso privado','login')
  const mode=$('device').value
  if(mode!=='browser'&&!session)return dialog('Acesso ao Deepgram','login')
  if(mode!=='browser'&&accountInfo?.permissions?.deepgram===false)return note('Deepgram desabilitado pelo administrador para esta conta.')
  if(source.value===target.value)return note('Selecione idiomas diferentes.')
  note('')
  lock(true)
  active=true
  const run=++generation
  $('listen').disabled=true
  status('Conectando…')
  try{
    if(mode==='browser'){
      const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition
      if(!Recognition)throw Error('Abra no Chrome ou escolha o Deepgram.')
      const r=recognizer=new Recognition()
      r.lang=locale[source.value]
      r.interimResults=true
      r.continuous=true
      r.onresult=e=>{
        if(run!==generation)return
        for(let i=e.resultIndex;i<e.results.length;i++){
          const text=e.results[i][0].transcript.trim()
          if(text && e.results[i].isFinal)received(text)
          else input.value=text
        }
      }
      r.onerror=e=>{if(run===generation){note('Microfone: '+e.error+'. Confira as permissões ou use o Deepgram.');void stop()}}
      r.onend=()=>{
        if(run===generation&&active)timer=setTimeout(()=>{
          if(run===generation&&active)try{r.start()}catch(e){error(e);void stop()}
        },250)
      }
      r.start()
    }else{
      if(!window.AudioContext)throw Error('Abra o site no Chrome ou Edge atualizado.')
      audioContext=new AudioContext({sampleRate:16000})
      const resume=audioContext.resume()
      stream=mode==='tab'?await navigator.mediaDevices.getDisplayMedia({audio:true,video:true}):await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,autoGainControl:true,noiseSuppression:true,echoCancellation:true}})
      await resume
      const tracks=stream.getAudioTracks()
      if(!tracks.length)throw Error('Selecione uma aba e marque a opção de compartilhar áudio.')
      displayStream=stream
      for(const t of displayStream.getVideoTracks()){
        t.enabled=false
        t.onended=()=>stop()
      }
      stream=new MediaStream(tracks)
      tracks[0].onended=()=>stop()
      await capture(run,tracks[0])
    }
    startAdvisor()
    status('Ouvindo')
    $('listen').textContent='Parar áudio'
    $('listen').classList.add('active')
    $('listen').disabled=false
  }catch(e){
    if(e.name==='NotAllowedError')note('Acesso ao áudio negado. Permita o microfone neste site ou compartilhe uma aba com áudio.')
    else if(e.name==='NotFoundError')note('Microfone não encontrado. Confira o dispositivo padrão do computador.')
    else error(e)
    await stop()
  }
}

init()

function showAdvice(title,en,pt,points){
  const advice=$('advice')
  const heading=document.createElement('h3')
  heading.textContent=title
  advice.replaceChildren(heading)
  if(en||pt)advice.append(line(en||'',pt||''))
  if(Array.isArray(points)&&points.length){
    const details=document.createElement('p')
    details.textContent='Verificar · '+points.join(' • ')
    advice.append(details)
  }
}

let currentSuggestion=0
function consult(original,translated=''){
  currentSuggestion++
  $('question').value=original
  $('mode').textContent='GUIA LOCAL'
  const guide=guideFor(original+' '+(translated||''))
  if(!guide)return showAdvice('Escolha um tema para orientar a resposta.','','',[])
  const [name,,en,pt,points]=guide
  showAdvice(name+' · Resposta sugerida',en,pt,points)
}

for(const [name] of guides){
  $('topics').append(button(name,()=>consult(name)))
}
$('ask').onsubmit=e=>{
  e.preventDefault()
  consult($('question').value.trim())
}
$('openAgent').onclick=()=>{
  if(live||$('auto').checked)return $('liveBox').scrollIntoView({block:'center'})
  if(input.value.trim())consult(input.value.trim(),output.textContent)
  $('advisor').scrollIntoView({block:'center'})
  $('question').focus({preventScroll:true})
}
$('gemini').onclick=async()=>{
  const original=$('question').value.trim()
  if(!original)return $('question').focus()
  const seq=++currentSuggestion
  $('gemini').disabled=true
  $('mode').textContent='ANALISANDO…'
  try{
    const result=await api('consult',{original})
    if(seq!==currentSuggestion)return
    $('mode').textContent='GEMINI'
    showAdvice('Análise do trecho',result.en,result.pt,result.points)
  }catch(e){
    if(seq===currentSuggestion){$('mode').textContent='GUIA LOCAL';note(e.message)}
  }finally{$('gemini').disabled=false}
}
