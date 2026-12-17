// PCM mono. Deliver 50 ms frames without sending the microphone to the speakers.
class FrameProcessor extends AudioWorkletProcessor {
  constructor(){
    super()
    this.frame=new Float32Array(Math.round(sampleRate/20))
    this.offset=0
  }
  process(inputs){
    const input=inputs[0]?.[0]
    if(input)for(const sample of input){
      this.frame[this.offset++]=sample
      if(this.offset===this.frame.length){
        this.port.postMessage(this.frame)
        this.offset=0
      }
    }
    return true
  }
}
registerProcessor('ariba-pcm',FrameProcessor)
