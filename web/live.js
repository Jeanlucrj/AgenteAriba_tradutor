// Keep analysis off the audio, translation and persistence queues.
function liveSession({request,answer,onError,busy,delay=450}){
  let previous='',lastTime=0,pending='',context='',timer,closed=false
  let sent=0,shown=0,lastQuestion='',answeredAt=0
  const inFlight=new Set()
  const normalized=s=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
  function flush(){
    clearTimeout(timer)
    if(closed||!pending||inFlight.size>=2)return
    const original=pending
    pending=''
    const seq=++sent
    const prior=context
    const task=Promise.resolve().then(()=>request({original,context:prior})).then(result=>{
      if(closed||seq<=shown||!result.isQuestion)return
      const key=normalized(result.question)
      if(key===lastQuestion&&Date.now()-answeredAt<20000)return
      lastQuestion=key
      answeredAt=Date.now()
      shown=seq
      answer(result)
    }).catch(e=>{if(!closed&&seq>shown)onError(e)}).finally(()=>{
      inFlight.delete(task)
      if(closed)return
      if(pending)flush()
      if(!inFlight.size&&!pending)busy(false)
    })
    context=(context+'\n'+original).slice(-2400)
    inFlight.add(task)
    busy(true)
  }
  function push(text){
    if(closed||!text.trim())return
    const key=normalized(text)
    const now=Date.now()
    if(!key||(previous===key&&now-lastTime<6000))return
    if(now-lastTime>120000)context=''
    previous=key
    lastTime=now
    if(!pending)timer=setTimeout(flush,delay)
    pending=(pending+' '+text.trim()).trim().slice(-4000)
  }
  function close(){
    closed=true
    clearTimeout(timer)
    pending=context=''
    busy(false)
  }
  async function drain(){
    flush()
    while(inFlight.size)await Promise.all([...inFlight])
  }
  return {push,close,flush,drain}
}
if(typeof module!=='undefined')module.exports=liveSession
