// Works can describe a short chime, never a file, URL or executable synth.
// Use the same limited, click-free samples for the editor and the actor.
export const sampleRate=24000;
export function samples({notes,noteMs,wave='sine',gain=.4}){
  const n=Math.round(sampleRate*noteMs/1000);
  const pcm=new Float32Array(n*notes.length);
  for(let i=0;i<notes.length;i++){
    const freq=notes[i]/sampleRate;
    for(let j=0;j<n;j++){
      const phase=(j*freq)%1;
      const value=wave==='triangle'?1-4*Math.abs(phase-.5):Math.sin(phase*2*Math.PI);
      const envelope=Math.min(1,j/96)*(1-j/n)**1.4;
      pcm[i*n+j]=value*envelope*gain*.55;
    }
  }
  return pcm;
}

export function createChime({open=()=>new AudioContext(),unavailable=()=>{}}={}){
  let context,source,level,reported=false;
  function stop(){
    if(!source)return;
    source.onended=null;source.stop();source.disconnect();level.disconnect();
    source=null;
  }
  function release(){
    stop();
    const current=context;context=null;
    current?.close().catch(()=>{});
  }
  function failure(){
    release();
    if(!reported)unavailable();
    reported=true;
  }
  function play(sound,volume,elapsedMs=0){
    stop();
    if(!sound||!volume)return;
    const offset=(elapsedMs-(sound.delayMs??0))/1000;
    if(offset>=sound.noteMs*sound.notes.length/1000)return;
    try{
      const ctx=context??=open();
      if(ctx.state!=='running')ctx.resume().catch(()=>{if(ctx===context)failure();});
      const pcm=samples(sound);
      const buffer=ctx.createBuffer(1,pcm.length,sampleRate);
      buffer.copyToChannel(pcm,0);
      level=ctx.createGain();
      level.gain.value=volume/100;
      level.connect(ctx.destination);
      const note=source=ctx.createBufferSource();
      note.buffer=buffer;note.connect(level);
      note.onended=()=>{if(source===note)stop();};
      note.start(ctx.currentTime+Math.max(0,-offset),Math.max(0,offset));
    }catch{failure();}
  }
  return {play,stop,release};
}
