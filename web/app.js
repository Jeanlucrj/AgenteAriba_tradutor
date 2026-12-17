'use strict'
const $ = id => document.getElementById(id)
const langs = {en:'Inglês',pt:'Português',es:'Espanhol',fr:'Francês',it:'Italiano',de:'Alemão'}
const locale = {en:'en-US',pt:'pt-BR',es:'es-ES',fr:'fr-FR',it:'it-IT',de:'de-DE'}
const examples = {en:'Good morning. Can we review the purchase order?',pt:'Bom dia. Podemos revisar o pedido de compra?',fr:'Bonjour, comment allez-vous ?',es:'Buenos días. ¿Cómo está?',it:'Buongiorno, come sta?',de:'Guten Morgen, wie geht es Ihnen?'}
const source=$('source'),target=$('target'),input=$('input'),output=$('output')
let session,stream,recorder,recognizer,timer,meeting,active=false,queue=Promise.resolve(),entries=[],generation=0
const note=t=>$('notice').textContent=t
const message=t=>$('feedback').textContent=t
const status=t=>$('status').textContent=t
let live, audioContext, meter, displayStream, speechQueue=Promise.resolve()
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
  live?.push(text)
  enqueue(()=>translate(text))
}
const tabs=typeof BroadcastChannel==='function'?new BroadcastChannel('ariba-login'):null
if(tabs) tabs.onmessage=({data})=>{
  if(data==='signed-in'&&!session){
    const info='Acesso confirmado. Use o Histórico na aba aberta pelo link do e-mail.'
    note(info)
    if($('modal').open)message(info)
  }
}
const error=e=>note(e.message || 'Não foi possível concluir a operação.')
async function json(url,opts={}) {
  const r=await fetch(url,{...opts,cache:'no-store',signal:AbortSignal.timeout(25000)})
  const data=await r.json()
  if(!r.ok) throw Error(data.error_description || data.msg || data.error || 'Serviço indisponível.')
  return data
}
async function auth(action,data){
  return json('/api/agent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...data})})
}
function remember(data){
  session={access_token:data.access_token,refresh_token:data.refresh_token,expires_at:data.expires_at||Date.now()/1000+Number(data.expires_in||3600)}
  sessionStorage.setItem('ariba_session',JSON.stringify(session))
}
let renewal
async function api(action,data={}){
  if(!session) throw Error('Entre para usar este recurso.')
  if(session.expires_at<Date.now()/1000+60){
    renewal ||= auth('refresh',{refresh_token:session.refresh_token}).then(remember).finally(()=>renewal=null)
    await renewal
  }
  return json('/api/agent',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},body:JSON.stringify({action,...data})})
}
async function init(){
  const hash=new URLSearchParams(location.hash.slice(1))
  if(location.hash) history.replaceState(null,'','/')
  if(hash.get('error')) return note('Link inválido ou expirado. Solicite outro acesso.')
  try {
    if(hash.has('access_token')) remember(Object.fromEntries(hash))
    else session=JSON.parse(sessionStorage.getItem('ariba_session'))
    if(session){
      const info=await api('session')
      if(hash.has('access_token'))tabs?.postMessage('signed-in')
      if(info.gemini){
        $('gemini').hidden=false
        $('modeInfo').textContent='Consulta opcional. Durante o áudio, as respostas aparecem automaticamente no painel ao vivo.'
        $('auto').disabled=false
        $('simulate').hidden=false
        $('auto').checked=true
        $('liveState').textContent='PRONTO'
        $('device').value='tab'
      }else{
        $('liveState').textContent='GEMINI INDISPONÍVEL'
      }
      $('login').textContent='Sair'
      note('Acesso privado ativo. As próximas traduções serão salvas.')
    }
  } catch(e){session=null;sessionStorage.removeItem('ariba_session');error(e)}
}
function dialog(title,login=false){
  $('modalTitle').textContent=title
  $('auth').hidden=!login
  $('records').replaceChildren()
  message('')
  $('modal').showModal()
}
$('close').onclick=()=>$('modal').close()
$('login').onclick=async()=>{
  if(!session) return dialog('Acesso privado',true)
  await stop()
  try{await api('logout')}catch{}
  sessionStorage.removeItem('ariba_session')
  location.replace('/')
}
$('auth').onsubmit=async e=>{
  e.preventDefault()
  $('send').disabled=true
  message('Solicitando acesso…')
  try{
    await auth('login',{email:$('email').value.trim()})
    message('Se o e-mail estiver autorizado, abra o link recebido e use o Histórico na nova aba. Confira também o spam.')
  }catch(e){message('Falha no envio. '+e.message)}
  finally{$('send').disabled=false}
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
  if(!session) return dialog('Histórico privado',true)
  dialog('Últimas reuniões')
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
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([entries.join('\n\n')],{type:'text/plain;charset=utf-8'}))
  a.download='conversa-ariba.txt'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
async function translate(text){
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
  if(!result)throw Error('Tradução indisponível. Confira a conexão e tente novamente.')
  output.textContent=result
  if(!live)consult(text,result)
  $('engine').textContent='Google'
  if(!entries.length)$('feed').replaceChildren()
  entries.push(text+'\n'+result)
  $('feed').prepend(line(text,result))
  $('export').disabled=false
  if(session){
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
  $('auto').disabled=on||$('gemini').hidden
  $('simulate').hidden=on||$('gemini').hidden||!$('auto').checked
  for(const id of ['source','target','device','swap','translate','sample','clear','login'])$(id).disabled=on
  input.readOnly=on
}
$('translate').onclick=async()=>{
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
  if(recorder?.state==='recording') {
    const current=recorder
    await new Promise(resolve=>{current.addEventListener('stop',resolve,{once:true});current.stop()})
  }
  stream?.getTracks().forEach(t=>t.stop())
  displayStream?.getTracks().forEach(t=>t.stop())
  displayStream=null
  if(audioContext)await audioContext.close().catch(()=>{})
  meter=audioContext=null
  stream=recorder=null
  status('Finalizando…')
  await speechQueue
  await Promise.all([queue,live?.drain()])
  live?.close()
  live=null
  try{await finish()}catch{note('Não foi possível encerrar a reunião no histórico.')}
  lock(false)
  $('listen').textContent='Iniciar áudio'
  $('listen').classList.remove('active')
  $('listen').disabled=false
  status('Pronto')
}
function capture(run){
  if(!active||run!==generation)return
  const r=recorder=new MediaRecorder(stream,{mimeType:'audio/webm;codecs=opus'})
  r.ondataavailable=({data})=>{
    if(data.size<700)return
    speechQueue=speechQueue.then(async()=>{
      const bytes=new Uint8Array(await data.arrayBuffer())
      let raw=''
      for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384))
      const {text}=await api('speech',{audio:btoa(raw),source:source.value})
      if(text)received(text)
    }).catch(e=>{error(e);if(active)void stop()})
  }
  r.onerror=()=>{note('Erro ao gravar o áudio.');void stop()}
  r.onstop=()=>capture(run)
  r.start()
  const start=performance.now()
  let heard=0
  const samples=meter&&new Float32Array(meter.fftSize)
  function checkPause(){
    if(!active||run!==generation||r.state!=='recording')return
    const now=performance.now()
    if(meter){
      meter.getFloatTimeDomainData(samples)
      let energy=0
      for(const s of samples)energy+=s*s
      if(energy/samples.length>0.00006)heard=now
    }
    if(now-start>=4500||(heard&&now-heard>460&&now-start>=950))r.stop()
    else timer=setTimeout(checkPause,100)
  }
  timer=setTimeout(checkPause,100)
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
  const mode=$('device').value
  if(mode!=='browser'&&!session)return dialog('Acesso ao Deepgram',true)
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
      if(!window.MediaRecorder?.isTypeSupported('audio/webm;codecs=opus'))throw Error('Use o Chrome ou Edge para compartilhar áudio.')
      if(window.AudioContext)try{audioContext=new AudioContext()}catch{}
      stream=mode==='tab'?await navigator.mediaDevices.getDisplayMedia({audio:true,video:true}):await navigator.mediaDevices.getUserMedia({audio:true})
      const tracks=stream.getAudioTracks()
      if(!tracks.length)throw Error('Selecione uma aba e marque a opção de compartilhar áudio.')
      displayStream=stream
      for(const t of displayStream.getVideoTracks()){
        t.enabled=false
        t.onended=()=>stop()
      }
      stream=new MediaStream(tracks)
      if(audioContext)try{
        meter=audioContext.createAnalyser()
        audioContext.createMediaStreamSource(stream).connect(meter)
      }catch{meter=null}
      tracks[0].onended=()=>stop()
      capture(run)
    }
    startAdvisor()
    status('Ouvindo')
    $('listen').textContent='Parar áudio'
    $('listen').classList.add('active')
    $('listen').disabled=false
  }catch(e){error(e);await stop()}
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
