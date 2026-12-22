// Give only an outgoing message native smooth scrolling. Layout corrections from
// the message scroller use "auto" and inherit the same behavior until it settles.
export function beginSendScroll(viewport:HTMLElement, onInterrupt:()=>void, growingTranscript?:HTMLElement) {
  const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
  if(reducedMotion.matches||!viewport.clientHeight||viewport.scrollHeight-viewport.clientHeight-viewport.scrollTop<1)return;
  const previous=viewport.style.scrollBehavior;
  if(!growingTranscript)viewport.style.scrollBehavior='smooth';
  const initialGap=viewport.scrollHeight-viewport.clientHeight-viewport.scrollTop;
  const started=performance.now();
  let frame=0;
  let observer:ResizeObserver|undefined;
  const events=new AbortController();
  const finish=()=>{
    if(events.signal.aborted)return;
    events.abort();
    window.clearTimeout(timeout);
    cancelAnimationFrame(frame);
    observer?.disconnect();
    viewport.style.scrollBehavior=previous;
  };
  const stop=()=>{
    if(events.signal.aborted)return;
    finish();
    viewport.scrollTo({top:viewport.scrollTop,behavior:'instant'});
  };
  const interrupt=()=>{stop();onInterrupt();};
  const options={passive:true,signal:events.signal};
  for(const name of ['wheel','touchstart','pointerdown'])viewport.addEventListener(name,interrupt,options);
  viewport.addEventListener('keydown',event=>{
    if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key))interrupt();
  },options);
  if(!growingTranscript)viewport.addEventListener('scrollend',()=>{
    if(viewport.scrollHeight-viewport.clientHeight-viewport.scrollTop<2)finish();
  },options);
  reducedMotion.addEventListener('change',interrupt,options);
  // A removed pending bubble can eliminate the target before scrollend fires.
  const timeout=window.setTimeout(finish,1000);
  // A streaming reply above a follow-up can grow while it is moving. Animate
  // the remaining gap so new lines cannot push the bubble back down.
  const alignFollowup=()=>{
    const progress=Math.min(1,(performance.now()-started)/travelMs);
    const gap=initialGap*(1-progress)**3;
    viewport.scrollTo({top:viewport.scrollHeight-viewport.clientHeight-gap,behavior:'instant'});
    if(progress===1)finish();
  };
  if(growingTranscript){
    const tick=()=>{alignFollowup();if(!events.signal.aborted)frame=requestAnimationFrame(tick);};
    frame=requestAnimationFrame(tick);
    observer=new ResizeObserver(alignFollowup);
    observer.observe(growingTranscript);
  }
  return {active:()=>!events.signal.aborted,cancel:stop,alignFollowup:growingTranscript?alignFollowup:undefined};
}

type OutgoingMotion = {origin: number; firstFrame?: number; distance?: number};
const outgoing = new Map<string, OutgoingMotion>();
const travelMs = 360;

// A virtual page can lose thousands of pixels above the outgoing turn when
// the host acknowledges it. Animate the turn's distance from its destination,
// never an absolute scrollTop that belongs to the previous page.
export function beginWindowedSendScroll(viewport:HTMLElement, pending:HTMLElement, inset:number, maxTravel:number, followEnd:()=>void) {
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
  let row=pending;
  const offset=()=>row.getBoundingClientRect().top-viewport.getBoundingClientRect().top;
  const initial=offset();
  const reserved=viewport.scrollHeight-viewport.scrollTop-initial;
  const destination=()=>Math.max(inset,viewport.clientHeight-reserved);
  // A single answer can be many screens tall. Stay inside the overscan so
  // a fast receipt cannot unmount the target halfway through the animation.
  const distance=Math.min(maxTravel,viewport.clientHeight,Math.max(0,initial-destination()));
  const start=performance.now();
  let frame=0,stopped=false;
  const cancel=()=>{
    stopped=true;
    cancelAnimationFrame(frame);
    observer.disconnect();
  };
  const align=()=>{
    if(stopped)return;
    if(!row.isConnected||!viewport.clientHeight){cancel();return;}
    const progress=distance>1&&!reduced.matches?Math.min(1,(performance.now()-start)/travelMs):1;
    const delta=offset()-destination()-distance*(1-progress)**3;
    if(Math.abs(delta)>.5)viewport.scrollTop+=delta;
    if(progress<1){
      if(!frame)frame=requestAnimationFrame(()=>{frame=0;align();});
    }else if(row!==pending){
      cancel();
      if(viewport.scrollHeight-viewport.scrollTop-viewport.clientHeight<2)followEnd();
    }
  };
  const observer=new ResizeObserver(align);
  observer.observe(viewport);
  observer.observe(viewport.querySelector('[data-slot=message-scroller-content]')!);
  align();
  return {
    active:()=>!stopped,cancel,
    accept(turn:HTMLElement){row=turn;align();},
    waiting:()=>row===pending,
  };
}

export function rememberSendOrigin(id: string, input: HTMLTextAreaElement | null) {
  if (!input || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const motion: OutgoingMotion = {origin: input.getBoundingClientRect().top};
  outgoing.set(id, motion);
  // A delayed receipt mounts at rest. Never replay a send on a later visit.
  window.setTimeout(() => { if (outgoing.get(id) === motion) outgoing.delete(id); }, travelMs + 200);
}

export function connectSentMessage(requestId: string | undefined, messageId: string | undefined) {
  const motion = requestId && outgoing.get(requestId);
  if (!motion || !messageId) return;
  outgoing.set(messageId, motion);
  window.setTimeout(() => { if (outgoing.get(messageId) === motion) outgoing.delete(messageId); }, travelMs + 200);
}

export function animateSentMessage(id: string | undefined, content: HTMLElement | null) {
  const motion = id && outgoing.get(id);
  if (!motion || !content || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const now = Number(document.timeline.currentTime ?? performance.now());
  motion.firstFrame ??= now;
  if (now - motion.firstFrame >= travelMs) return;
  if (motion.distance === undefined) {
    const box = content.getBoundingClientRect();
    const viewport = content.closest('.conversation-scroll, .wf-request-list');
    const bottom = viewport?.getBoundingClientRect().bottom ?? motion.origin;
    // Keep the moving bubble inside the transcript, including multiline drafts.
    motion.distance = Math.max(0, Math.min(motion.origin - box.top, bottom - box.bottom));
  }
  if (motion.distance < 1) return;
  const animation = content.animate(
    [{transform: `translateY(${motion.distance}px)`}, {transform: 'translateY(0)'}],
    {duration: travelMs, easing: 'cubic-bezier(.22,.68,.22,1)'},
  );
  animation.startTime = motion.firstFrame;
  return () => animation.cancel();
}
