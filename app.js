(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const state = { pc:null, channel:null, objectUrl:null, moments:[], momentIndex:0, slideshowTimer:0, incoming:null, answerPayload:"", sessionId:null, frameTimer:0, clockTimer:0, maxFileBytes:20*1024*1024, petTouched:false, focusMode:false, currentCpu:null, music:null };
  const allowedTypes = new Set(["image/jpeg","image/png","image/webp","image/gif"]);
  const themes = new Set(["midnight","ocean","sunset","matrix","lavender","paper"]);
  function status(value){$("status").textContent=value;}
  function bytesToB64Url(bytes){let b="";const step=0x6000;for(let i=0;i<bytes.length;i+=step)b+=String.fromCharCode(...bytes.subarray(i,Math.min(i+step,bytes.length)));return btoa(b).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");}
  function b64UrlToBytes(value){const s=value.replace(/-/g,"+").replace(/_/g,"/");const p=s+"=".repeat((4-s.length%4)%4);const b=atob(p);const out=new Uint8Array(b.length);for(let i=0;i<b.length;i++)out[i]=b.charCodeAt(i);return out;}
  async function encodePacket(obj){const raw=new TextEncoder().encode(JSON.stringify(obj));if("CompressionStream" in window){const stream=new Blob([raw]).stream().pipeThrough(new CompressionStream("gzip"));return "G"+bytesToB64Url(new Uint8Array(await new Response(stream).arrayBuffer()));}return "P"+bytesToB64Url(raw);}
  async function decodePacket(value){if(!value||value.length<2)throw new Error("No valid offer data found in this QR.");const bytes=b64UrlToBytes(value.slice(1));let raw=bytes;if(value[0]==="G"){if(!("DecompressionStream" in window))throw new Error("This browser cannot decompress the pairing data.");const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));raw=new Uint8Array(await new Response(stream).arrayBuffer());}else if(value[0]!=="P")throw new Error("Unknown pairing payload format.");return JSON.parse(new TextDecoder().decode(raw));}
  function crc32(text){let crc=0xffffffff;for(let i=0;i<text.length;i++){crc^=text.charCodeAt(i);for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return ((crc^0xffffffff)>>>0).toString(16).padStart(8,"0");}
  function crc16(text){let crc=0xffff;for(let i=0;i<text.length;i++){crc^=text.charCodeAt(i)<<8;for(let j=0;j<8;j++)crc=((crc&0x8000)?((crc<<1)^0x1021):(crc<<1))&0xffff;}return crc.toString(16).padStart(4,"0");}
  function waitForIce(peer,timeout=45000){return new Promise((resolve,reject)=>{if(peer.iceGatheringState==="complete")return resolve();const onChange=()=>{if(peer.iceGatheringState==="complete"){cleanup();resolve();}};const timer=setTimeout(()=>{cleanup();reject(new Error("LAN ICE gathering timed out. Check phone browser/network permissions, then create a fresh pairing QR."));},timeout);function cleanup(){clearTimeout(timer);peer.removeEventListener("icegatheringstatechange",onChange);}peer.addEventListener("icegatheringstatechange",onChange);});}
  function setTheme(theme,save=true){if(!themes.has(theme))return;for(const name of themes)document.body.classList.remove(`theme-${name}`);document.body.classList.add(`theme-${theme}`);$('phoneTheme').value=theme;if(save){try{localStorage.setItem("deskDisplayTheme",theme);}catch(_){}}}
  function renderMoment(){
    const items=state.moments;
    const img=$("received"), empty=$("liveEmpty"), frame=$("momentFrame");
    $("momentCount").textContent=`${items.length} ${items.length===1?"moment":"moments"}`;
    $("momentDots").innerHTML="";
    if(!items.length){img.removeAttribute("src");img.classList.add("hidden");empty.classList.remove("hidden");frame.style.setProperty("--moment-image","none");$("receivedMessage").textContent="No moments yet · Send multiple photos or GIFs from your PC";return;}
    state.momentIndex=(state.momentIndex+items.length)%items.length;
    const item=items[state.momentIndex];
    img.src=item.url;img.alt=item.name;img.classList.remove("hidden");empty.classList.add("hidden");
    frame.style.setProperty("--moment-image",`url("${item.url}")`);
    $("receivedMessage").textContent=`${state.momentIndex+1} / ${items.length} · ${item.name}`;
    items.forEach((_,i)=>{const dot=document.createElement("button");dot.className="moment-dot"+(i===state.momentIndex?" active":"");dot.setAttribute("aria-label",`Show moment ${i+1}`);dot.addEventListener("click",()=>{state.momentIndex=i;renderMoment();});$("momentDots").appendChild(dot);});
  }
  function stopSlideshow(){if(state.slideshowTimer){clearInterval(state.slideshowTimer);state.slideshowTimer=0;}$("momentPlay").textContent="▶ Play slideshow";}
  function clearDisplay(){stopSlideshow();state.moments.forEach(item=>URL.revokeObjectURL(item.url));state.moments=[];state.momentIndex=0;renderMoment();}
  function displayFile(blob,name){const url=URL.createObjectURL(blob);state.moments.push({url,name:name||"Untitled moment"});state.momentIndex=state.moments.length-1;renderMoment();}
  function sendControl(obj){if(state.channel?.readyState==="open"){try{state.channel.send(JSON.stringify(obj));}catch(_){}}}
  function resetIncoming(){if(state.incoming?.timer)clearTimeout(state.incoming.timer);state.incoming=null;}
  function rejectFile(id,message){sendControl({kind:"file-error",id,message});$('receivedMessage').textContent=message;resetIncoming();}

  function formatBytes(n){
    if(!Number.isFinite(n)||n<=0)return "0 B";
    const u=["B","KB","MB","GB","TB"];let i=0,v=n;
    while(v>=1024&&i<u.length-1){v/=1024;i++;}
    return `${v.toFixed(i?1:0)} ${u[i]}`;
  }
  function formatTime(seconds){
    if(!Number.isFinite(seconds)||seconds<0)return "0:00";
    const s=Math.floor(seconds),m=Math.floor(s/60),r=String(s%60).padStart(2,"0");
    return `${m}:${r}`;
  }
  function setMeter(id,value){
    const v=Number.isFinite(value)?Math.max(0,Math.min(100,value)):0;
    $(id).style.width=`${v}%`;
  }
  function renderPcStats(s){
    if(!s)return;
    $("cpuValue").textContent=s.cpu?.percent==null?"Sampling…":`${s.cpu.percent}%`;
    $("cpuModel").textContent=s.cpu?.model||"CPU data unavailable";
    setMeter("cpuMeter",s.cpu?.percent);
    $("ramValue").textContent=s.memory?.percent==null?"—":`${s.memory.percent}%`;
    $("ramDetail").textContent=s.memory?`${formatBytes(s.memory.used)} used / ${formatBytes(s.memory.total)}`:"Physical memory unavailable";
    setMeter("ramMeter",s.memory?.percent);
    $("coreValue").textContent=s.cpu?.logicalCores??"—";
    $("coreDetail").textContent=s.cpu?.cores?.length?`${s.cpu.cores.map((v,i)=>`C${i+1} ${v}%`).join(" · ")}`:"Per-core readings unavailable";
    $("tempValue").textContent=s.temperature==null?"N/A":`${Math.round(s.temperature)}°C`;
    $("tempDetail").textContent=s.temperature==null?"Not exposed by this Chrome API on Windows":"Reported by platform";
    $("statsUpdated").textContent="Updated "+new Date(s.sampledAt||Date.now()).toLocaleTimeString();
    state.currentCpu=Number.isFinite(Number(s.cpu?.percent))?Number(s.cpu.percent):null;
    restoreAmbientPetMood();
  }
  function renderMusic(m){
    state.music=m||null;
    $("musicSite").textContent=m?.available?(m.site||"Player"):"No player";
    $("trackTitle").textContent=m?.available?(m.title||"Unknown track"):"Open a supported music tab on your PC";
    $("trackArtist").textContent=m?.available?(m.artist||"Now playing"):(m?.reason||"YouTube · YouTube Music · Spotify · SoundCloud");
    $("playPause").textContent=m?.isPlaying?"Ⅱ":"▶";
    $("visualizer").classList.toggle("playing",!!m?.isPlaying);
    $("musicCurrent").textContent=formatTime(m?.currentTime||0);
    $("musicDuration").textContent=formatTime(m?.duration||0);
    const duration=Number(m?.duration)||0,current=Number(m?.currentTime)||0;
    $("musicSeek").value=duration?Math.round(current/duration*1000):0;
    $("musicSeek").disabled=!duration;
    if(m?.image){$("albumArt").src=m.image;}else{$("albumArt").src="assets/music-placeholder.svg";}
    restoreAmbientPetMood();
  }
  function sendMusic(command,value){
    if(state.channel?.readyState==="open")sendControl({kind:"music-command",command,value});
    else $("musicHelp").textContent="Connect the PC first to control music.";
  }
  function sendDeck(action){
    if(state.channel?.readyState==="open"){
      sendControl({kind:"deck-action",action});
      $("deckStatus").textContent="Action sent to your PC.";
    }else $("deckStatus").textContent="Connect the PC before using Control Deck.";
  }
  let petTimeout=0;
  const petPose = {
    idle:       { file:"sleeping", label:"Sleeping", alt:"Deskling curled up asleep" },
    sleeping:   { file:"sleeping", label:"Sleeping", alt:"Deskling curled up asleep" },
    happy:      { file:"happy", label:"Happy", alt:"Deskling smiling with raised paws" },
    dance:      { file:"dancing", label:"Dancing", alt:"Deskling dancing to music" },
    dancing:    { file:"dancing", label:"Dancing", alt:"Deskling dancing to music" },
    working:    { file:"working", label:"Working", alt:"Deskling focused at a tiny laptop" },
    focused:    { file:"working", label:"Working", alt:"Deskling focused at a tiny laptop" },
    hot:        { file:"worried", label:"Worried", alt:"Deskling looking worried" },
    worried:    { file:"worried", label:"Worried", alt:"Deskling looking worried" },
    celebration:{ file:"celebrating", label:"Celebrating", alt:"Deskling cheering with raised paws" },
    celebrating:{ file:"celebrating", label:"Celebrating", alt:"Deskling cheering with raised paws" }
  };
  function setPetMood(mood,line){
    const pose=petPose[mood]||petPose.sleeping;
    document.body.dataset.petMood=pose.file;
    const image=$("petArt");
    const nextSrc=`assets/deskling-${pose.file}.png`;
    if(image && image.getAttribute("src")!==nextSrc) image.setAttribute("src",nextSrc);
    if(image) image.alt=pose.alt;
    $("petMood").textContent=pose.label;
    if(line)$("petLine").textContent=line;
  }
  function restoreAmbientPetMood(){
    if(state.petTouched)return;
    if(state.focusMode){setPetMood("working","On a focus mission with you.");return;}
    if(state.music?.isPlaying){setPetMood("dance","Dancing to your music");return;}
    if(Number.isFinite(state.currentCpu)&&state.currentCpu>=85){setPetMood("worried","Your PC is working hard.");return;}
    setPetMood("sleeping","Zzz… Taking a little desk nap.");
  }
  function petInteraction(action){
    state.petTouched=true;
    let count=Number(localStorage.getItem("ddPetCount")||0);
    count+=action==="snack"?3:1;
    localStorage.setItem("ddPetCount",String(count));
    $("petCount").textContent=`${count} ${count===1?"pet":"pets"}`;
    $("petLevel").textContent=`Lv. ${1+Math.floor(count/20)}`;
    setPetMood(action==="snack"?"celebrating":"happy",action==="snack"?"Yum! Thanks for the snack!":"Purr! That feels nice!");
    $("petSparkles").classList.remove("sparkle");
    void $("petSparkles").offsetWidth;
    $("petSparkles").classList.add("sparkle");
    sendControl({kind:"pet-interaction",action});
    clearTimeout(petTimeout);
    petTimeout=setTimeout(()=>{state.petTouched=false;restoreAmbientPetMood();},2600);
  }
  function saveWidgetOrder(){
    const order=[...$("dashboardGrid").querySelectorAll(".widget")].map(x=>x.dataset.widget);
    localStorage.setItem("ddWidgetOrder",JSON.stringify(order));
  }
  function setupWidgetLayout(){
    const grid=$("dashboardGrid");
    try{
      const order=JSON.parse(localStorage.getItem("ddWidgetOrder")||"[]");
      const known=new Set([...grid.querySelectorAll(".widget")].map(el=>el.dataset.widget));
      for(const name of order){if(known.has(name)){const el=grid.querySelector(`[data-widget="${name}"]`);if(el)grid.appendChild(el);}}
    }catch(_){}
    document.querySelectorAll("[data-show-widget]").forEach(input=>{
      const name=input.dataset.showWidget;
      const visible=localStorage.getItem(`ddWidgetVisible_${name}`)!=="false";
      input.checked=visible;
      const widget=grid.querySelector(`[data-widget="${name}"]`);
      if(widget)widget.classList.toggle("widget-hidden",!visible);
      input.addEventListener("change",()=>{
        try{localStorage.setItem(`ddWidgetVisible_${name}`,String(input.checked));}catch(_){}
        widget?.classList.toggle("widget-hidden",!input.checked);
      });
    });
    let dragging=null;
    grid.querySelectorAll(".widget .drag-handle").forEach(handle=>{
      handle.addEventListener("pointerdown",event=>{
        if(event.button!==0)return;
        dragging=handle.closest(".widget");
        dragging?.classList.add("dragging");
        try{handle.setPointerCapture(event.pointerId);}catch(_){}
      });
      handle.addEventListener("pointermove",event=>{
        if(!dragging)return;
        const target=document.elementFromPoint(event.clientX,event.clientY)?.closest(".widget");
        if(!target||target===dragging||target.parentElement!==grid)return;
        const rect=target.getBoundingClientRect();
        const after=event.clientY>rect.top+rect.height/2;
        grid.insertBefore(dragging,after?target.nextSibling:target);
      });
      const finish=()=>{
        if(!dragging)return;
        dragging.classList.remove("dragging");
        dragging=null;
        try{saveWidgetOrder();}catch(_){}
      };
      handle.addEventListener("pointerup",finish);
      handle.addEventListener("pointercancel",finish);
      handle.addEventListener("lostpointercapture",finish);
    });
    const focusButton=$("focusLayoutToggle");
    const applyFocus=enabled=>{
      document.body.classList.toggle("focus-layout",enabled);
      focusButton?.setAttribute("aria-pressed",String(enabled));
      if(focusButton)focusButton.textContent=enabled?"◎ Exit focus":"◎ Focus layout";
      try{localStorage.setItem("ddFocusLayout",String(enabled));}catch(_){}
    };
    let savedFocus=false;
    try{savedFocus=localStorage.getItem("ddFocusLayout")==="true";}catch(_){}
    applyFocus(savedFocus);
    focusButton?.addEventListener("click",()=>applyFocus(!document.body.classList.contains("focus-layout")));
  }
  function onChannelMessage(event){
    if(typeof event.data==="string"){
      let msg;try{msg=JSON.parse(event.data);}catch(_){return;}
      if(msg.kind==="file-start"){
        if(state.incoming){rejectFile(msg.id,"A file transfer is already in progress.");return;}
        if(msg.version!==3||typeof msg.id!=="string"||typeof msg.name!=="string"||!allowedTypes.has(msg.type)||!Number.isSafeInteger(msg.size)||msg.size<0||msg.size>state.maxFileBytes){rejectFile(msg.id,"File rejected: unsupported type or file exceeds 20 MiB.");return;}
        state.incoming={id:msg.id,name:msg.name.slice(0,180),type:msg.type,size:msg.size,chunks:[],received:0,lastAck:0,timer:0};
        state.incoming.timer=setTimeout(()=>rejectFile(msg.id,"Transfer timed out. Please resend the file."),60000);
        $('receivedMessage').textContent=`Receiving ${state.incoming.name}… 0%`;
      }else if(msg.kind==="file-abort"){
        if(state.incoming?.id===msg.id){resetIncoming();$('receivedMessage').textContent="Transfer cancelled by PC.";}
      }else if(msg.kind==="file-end"){
        const f=state.incoming;if(!f||f.id!==msg.id)return;if(f.timer)clearTimeout(f.timer);
        if(f.received!==f.size){rejectFile(msg.id,"File incomplete. Please send it again.");return;}
        const blob=new Blob(f.chunks,{type:f.type});const name=f.name;resetIncoming();
        if(blob.size!==f.size){rejectFile(msg.id,"Received file size did not match. Please resend.");return;}
        displayFile(blob,name);sendControl({kind:"file-complete",id:msg.id,name,bytes:blob.size});
      }else if(msg.kind==="clear"){resetIncoming();clearDisplay();$('receivedMessage').textContent="Display cleared.";}
      else if(msg.kind==="message"&&typeof msg.text==="string"){$('receivedMessage').textContent=msg.text.slice(0,300);}
      else if(msg.kind==="theme"&&themes.has(msg.theme)){setTheme(msg.theme);}else if(msg.kind==="pc-stats"){renderPcStats(msg.stats);}else if(msg.kind==="music-state"){renderMusic(msg.music);}else if(msg.kind==="music-result"){ $("musicHelp").textContent=msg.ok?"Music command sent.":(msg.message||"Music command failed.");}
      return;
    }
    if(state.incoming&&event.data instanceof ArrayBuffer){
      const f=state.incoming;f.received+=event.data.byteLength;
      if(f.received>f.size){rejectFile(f.id,"Received more bytes than expected. Transfer rejected.");return;}
      f.chunks.push(event.data);if(f.timer)clearTimeout(f.timer);f.timer=setTimeout(()=>rejectFile(f.id,"Transfer timed out. Please resend the file."),60000);
      const pct=f.size?Math.floor(f.received/f.size*100):100;$('receivedMessage').textContent=`Receiving ${f.name}… ${pct}%`;
      if(f.received-f.lastAck>=128*1024||f.received===f.size){f.lastAck=f.received;sendControl({kind:"file-progress",id:f.id,bytes:f.received});}
    }
  }
  function showAnswerFrames(payload,sessionId){
    if(!window.QRCode)throw new Error("QR generator did not load. Check internet and reload the phone page.");
    // D7 compact frames: fixed-width header, 17-byte data chunks, one XOR
    // recovery packet per six data chunks. The compact frame fits QR v3-L.
    const chunkSize=17,groupSize=6,chunks=[];
    for(let i=0;i<payload.length;i+=chunkSize)chunks.push(payload.slice(i,i+chunkSize));
    if(chunks.length>256)throw new Error(`Answer needs ${chunks.length} data frames, exceeding the safe 256-frame limit. Try a fresh pairing.`);
    const sid=sessionId.replace(/-/g,"").slice(0,8).toLowerCase(),packetCrc=crc32(payload),frames=[];
    const total=chunks.length,payloadLength=payload.length;
    const b36=(n,width)=>n.toString(36).padStart(width,"0");
    const makeFrame=(kind,index,chunk)=>`7${sid}${kind}${b36(index,2)}${b36(total,2)}${b36(payloadLength,4)}${packetCrc}${crc16(chunk)}${chunk}`;
    chunks.forEach((chunk,index)=>frames.push(makeFrame("D",index+1,chunk)));
    for(let offset=0,group=0;offset<chunks.length;offset+=groupSize,group++){
      const parity=new Uint8Array(chunkSize);
      for(let j=offset;j<Math.min(offset+groupSize,chunks.length);j++){
        const part=chunks[j];for(let k=0;k<part.length;k++)parity[k]^=part.charCodeAt(k);
      }
      frames.push(makeFrame("P",group+1,bytesToB64Url(parity)));
    }
    let cursor=0,cycle=1;
    const render=()=>{
      $('qrcode').replaceChildren();
      new QRCode($('qrcode'),{text:frames[cursor],width:800,height:800,correctLevel:QRCode.CorrectLevel.L});
      const frame=frames[cursor],kind=frame[9],index=parseInt(frame.slice(10,12),36);
      $('frameInfo').textContent=`${kind==="D"?"Data":"Recovery"} frame ${index} · ${cursor+1}/${frames.length} · cycle ${cycle}`;
      const fill=$('qrProgressFill');if(fill)fill.style.width=`${Math.round((cursor+1)/frames.length*100)}%`;
      const bar=document.querySelector('.qr-progress');if(bar)bar.setAttribute('aria-valuenow',String(Math.round((cursor+1)/frames.length*100)));
      cursor++;if(cursor>=frames.length){cursor=0;cycle++;}
    };
    render();if(state.frameTimer)clearInterval(state.frameTimer);if(frames.length>1)state.frameTimer=setInterval(render,1200);
    state.answerPayload=payload;$('answerText').value=payload;$('copyAnswer').disabled=false;
    $('pairText').textContent=`Sending ${total} compact data frames + ${Math.ceil(total/groupSize)} recovery frames. One missed frame in each group of six can be rebuilt immediately; if several are missed, the next cycle resends them. Keep this screen open until the PC says Connected.`;
  }
  async function start(){
    try{
      const params=new URLSearchParams(location.hash.slice(1));const packed=params.get("offer");if(!packed)throw new Error("No connection offer found. Scan the QR displayed on your PC.");
      // A refresh destroys the previous RTCPeerConnection. Without a signaling
      // channel, a stale offer cannot silently restore that peer. Detect this
      // case and ask the user to start a fresh QR pairing on the PC.
      const previousOffer=sessionStorage.getItem("deskDisplayActiveOffer");
      if(previousOffer===packed){
        status("Re-pair required");
        $("qrcode").replaceChildren();
        $("frameInfo").textContent="This phone page was refreshed.";
        $("pairText").textContent="For a fresh connection, click Create pairing QR on the PC and scan its new QR with this phone. A full page refresh cannot silently restore a WebRTC peer without a signaling channel.";
        return;
      }
      sessionStorage.setItem("deskDisplayActiveOffer",packed);
      const offer=await decodePacket(packed);if(offer.version!==3||offer.type!=="offer"||!offer.sdp||!offer.sessionId)throw new Error("This is not a valid Desk Display v3 LAN offer. Ensure the PC extension and phone webpage are both updated to v3.");
      state.sessionId=offer.sessionId;const pc=new RTCPeerConnection({bundlePolicy:"max-bundle",rtcpMuxPolicy:"require",iceTransportPolicy:"all",iceCandidatePoolSize:0,iceServers:[]});state.pc=pc;
      pc.oniceconnectionstatechange=()=>{if(pc.iceConnectionState==="checking")status("Checking local network…");if(pc.iceConnectionState==="connected"||pc.iceConnectionState==="completed")status("Network path ready");if(pc.iceConnectionState==="disconnected")status("Temporarily disconnected · trying to recover");if(pc.iceConnectionState==="failed")status("Connection failed · create a fresh pairing QR");};
      pc.onconnectionstatechange=()=>{if(pc.connectionState==="connecting")status("Connecting…");if(pc.connectionState==="failed")status("Connection failed · create a fresh pairing QR");};
      pc.ondatachannel=e=>{const ch=e.channel;state.channel=ch;ch.binaryType="arraybuffer";ch.onmessage=onChannelMessage;ch.onopen=()=>{status("Connected to PC");$('pair').classList.add("hidden");$('screen').classList.remove("hidden");$('receivedMessage').textContent="Connected. Waiting for content from your PC.";if(state.frameTimer)clearInterval(state.frameTimer);sendControl({kind:"phone-status",message:"Phone connected"});};ch.onclose=()=>status("Disconnected · pair again from PC");ch.onerror=()=>status("DataChannel error");};
      await pc.setRemoteDescription(new RTCSessionDescription({type:offer.type,sdp:offer.sdp}));const answer=await pc.createAnswer();await pc.setLocalDescription(answer);status("Preparing compact LAN answer…");await waitForIce(pc);
      const packedAnswer=await encodePacket({version:3,sessionId:state.sessionId,type:pc.localDescription.type,sdp:pc.localDescription.sdp});showAnswerFrames(packedAnswer,state.sessionId);$('playAudio').disabled=false;status("Answer ready · QR or audio");
    }catch(error){status("Pairing error");$('pairText').textContent=error.message||String(error);}
  }

  async function sendAnswerAudio(){
    if(!state.answerPayload){$('audioStatus').textContent='No answer is ready yet.';return;}
    const button=$('playAudio');button.disabled=true;
    let ctx;
    try{
      ctx=new (window.AudioContext||window.webkitAudioContext)();await ctx.resume();
      const payload=state.answerPayload, alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
      if(payload.length>0xffffff)throw new Error('Answer is too large for the audio frame.');
      const packet=crc32(payload)+payload.length.toString(16).padStart(6,'0')+payload;
      const symbolMs=0.16, start=ctx.currentTime+0.22;
      function tone(freq,at,duration){
        const osc=ctx.createOscillator(),gain=ctx.createGain();osc.type='sine';osc.frequency.setValueAtTime(freq,at);
        gain.gain.setValueAtTime(0,at);gain.gain.linearRampToValueAtTime(0.68,at+0.012);
        gain.gain.setValueAtTime(0.68,at+duration-0.018);gain.gain.linearRampToValueAtTime(0,at+duration);
        osc.connect(gain);gain.connect(ctx.destination);osc.start(at);osc.stop(at+duration+0.015);
      }
      // Start tone, followed by an alternating two-frequency synchronisation preamble.
      // The receiver locks to these transitions instead of assuming a fixed start-tone detection delay.
      tone(600,start,0.70);
      const sync=[650,750,650,750,650,750,650,750,650,750,650,750];
      const dataStart=start+0.85+sync.length*symbolMs;
      sync.forEach((f,i)=>tone(f,start+0.85+i*symbolMs,0.14));
      for(let i=0;i<packet.length;i++){
        const n=alphabet.indexOf(packet[i]);
        tone(900+n*50,dataStart+i*symbolMs,0.14);
      }
      const endAt=dataStart+packet.length*symbolMs;
      tone(2700,endAt,0.28);
      const totalSymbols=sync.length+packet.length;
      const seconds=(endAt-start+0.28);
      $('audioStatus').textContent=`Sending synchronisation sequence · 0/${totalSymbols} symbols. Keep this page open and volume high.`;
      const progressTimer=setInterval(()=>{
        const elapsed=ctx.currentTime-(start+0.85);
        const done=Math.min(totalSymbols,Math.max(0,Math.floor(elapsed/symbolMs)));
        $('audioStatus').textContent=done<sync.length
          ?`Sending sync sequence · ${done}/${sync.length}`
          :`Playing answer · ${Math.min(packet.length,done-sync.length)}/${packet.length} symbols · ${Math.floor(Math.min(packet.length,done-sync.length)/packet.length*100)}%`;
      },200);
      setTimeout(()=>{clearInterval(progressTimer);$('audioStatus').textContent='Audio transmission finished. Check the PC for “Answer verified”; replay if not accepted.';button.disabled=false;ctx.close().catch(()=>{});},seconds*1000+500);
    }catch(e){$('audioStatus').textContent=`Audio could not start: ${e.message||e}`;button.disabled=false;try{await ctx?.close();}catch(_){}}
  }
  function updateClock(){$('clock').textContent=new Date().toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"});}
  async function goFullscreen(){try{if(!document.fullscreenElement)await document.documentElement.requestFullscreen();else await document.exitFullscreen();if(screen.orientation?.lock&&document.fullscreenElement){try{await screen.orientation.lock("landscape");}catch(_){}}}catch(_){$('receivedMessage').textContent="Use your browser menu to enter fullscreen. Rotate your phone to landscape.";}}
  $('playAudio').addEventListener('click',sendAnswerAudio);
  $('copyAnswer').addEventListener("click",async()=>{try{await navigator.clipboard.writeText(state.answerPayload);$('pairText').textContent="Full answer copied. You can paste it into the PC manual fallback.";}catch(_){$('answerText').focus();$('answerText').select();$('pairText').textContent="Select the answer text and copy it manually.";}});
  $('fullscreen').addEventListener("click",goFullscreen);
  $('phoneTheme').addEventListener("change",event=>setTheme(event.target.value));
  $('retryInfo').addEventListener("click",()=>alert("With LAN-only two-way QR pairing, refreshing this phone page closes its WebRTC peer. To reconnect, create a fresh pairing QR on the PC and scan it again, then scan the new answer frames. Silent automatic reconnection after a full page refresh requires a signaling channel, which this version intentionally does not use."));

  document.querySelectorAll("[data-music]").forEach(button=>button.addEventListener("click",()=>sendMusic(button.dataset.music)));
  $("musicSeek").addEventListener("change",()=>{const duration=Number(state.music?.duration)||0;if(duration)sendMusic("seek",duration*(Number($("musicSeek").value)/1000));});
  document.querySelectorAll("[data-deck]").forEach(button=>button.addEventListener("click",()=>sendDeck(button.dataset.deck)));
  $("petButton").addEventListener("click",()=>petInteraction("tap"));
  $("feedPet").addEventListener("click",()=>petInteraction("snack"));
  $("focusPet").addEventListener("click",()=>{
    state.focusMode=!state.focusMode;
    $("focusPet").textContent=state.focusMode?"◎ End pet focus":"◎ Focus";
    state.petTouched=false;
    restoreAmbientPetMood();
  });
  $("petArt").addEventListener("pointerup",()=>petInteraction("tap"));
  $("layoutToggle").addEventListener("click",()=>$("layoutSettings").open=!$("layoutSettings").open);
  $("clearLive").addEventListener("click",()=>{sendControl({kind:"clear"});clearDisplay();});
  $("momentPrev").addEventListener("click",()=>{if(state.moments.length){state.momentIndex=(state.momentIndex-1+state.moments.length)%state.moments.length;renderMoment();}});
  $("momentNext").addEventListener("click",()=>{if(state.moments.length){state.momentIndex=(state.momentIndex+1)%state.moments.length;renderMoment();}});
  $("momentPlay").addEventListener("click",()=>{if(state.slideshowTimer){stopSlideshow();return;}if(state.moments.length<2){$("receivedMessage").textContent="Add at least two moments to play a slideshow.";return;}$("momentPlay").textContent="Ⅱ Pause slideshow";state.slideshowTimer=setInterval(()=>{state.momentIndex=(state.momentIndex+1)%state.moments.length;renderMoment();},5000);$("momentPlay").textContent="Ⅱ Pause slideshow";});
  renderMoment();
  setupWidgetLayout();
  setPetMood("sleeping","Zzz… Taking a little desk nap.");
  try{const pets=Number(localStorage.getItem("ddPetCount")||0);$("petCount").textContent=`${pets} pets`;$("petLevel").textContent=`Lv. ${1+Math.floor(pets/20)}`;}catch(_){}
  try{const saved=localStorage.getItem("deskDisplayTheme");setTheme(themes.has(saved)?saved:"midnight",false);}catch(_){setTheme("midnight",false);}
  updateClock();state.clockTimer=setInterval(updateClock,1000);start();
  window.addEventListener("beforeunload",()=>{clearInterval(state.clockTimer);if(state.frameTimer)clearInterval(state.frameTimer);resetIncoming();if(state.objectUrl)URL.revokeObjectURL(state.objectUrl);state.moments.forEach(item=>URL.revokeObjectURL(item.url));state.pc?.close();});
})();
