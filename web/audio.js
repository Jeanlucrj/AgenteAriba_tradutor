function encodeWave(samples,rate){
  const buffer=new ArrayBuffer(44+samples.length*2)
  const d=new DataView(buffer)
  const label=(pos,s)=>{for(let i=0;i<s.length;i++)d.setUint8(pos+i,s.charCodeAt(i))}
  label(0,'RIFF')
  d.setUint32(4,buffer.byteLength-8,true)
  label(8,'WAVEfmt ')
  d.setUint32(16,16,true)
  d.setUint16(20,1,true)
  d.setUint16(22,1,true)
  d.setUint32(24,rate,true)
  d.setUint32(28,rate*2,true)
  d.setUint16(32,2,true)
  d.setUint16(34,16,true)
  label(36,'data')
  d.setUint32(40,samples.length*2,true)
  for(let i=0;i<samples.length;i++)d.setInt16(44+i*2,Math.round(Math.max(-1,Math.min(1,samples[i]))*32767),true)
  return new Uint8Array(buffer)
}
function segmentAudio(rate,emit,level){
  let frames=[],talking=false,quiet=0
  function flush(){
    if(talking&&frames.length){
      const joined=new Float32Array(frames.length*frames[0].length)
      frames.forEach((frame,i)=>joined.set(frame,i*frame.length))
      emit(encodeWave(joined,rate))
    }
    frames=[]
    talking=false
    quiet=0
  }
  function feed(frame){
    let energy=0
    for(const value of frame)energy+=value*value
    const volume=Math.sqrt(energy/frame.length)
    level(volume)
    frames.push(frame)
    if(volume>0.002){talking=true;quiet=0}
    else quiet++
    if(!talking&&frames.length>6)frames.shift()
    if(talking&&(quiet>=9||frames.length>=80))flush()
  }
  return {feed,flush}
}
if(typeof module!=='undefined')module.exports={segmentAudio,encodeWave}
