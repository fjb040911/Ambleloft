import {answerScrollMotion} from './answer-scroll-motion';
import {spaceScroller} from './workforce-space-state';

const answers='[data-discussion-answer], [data-answer-id]';
const blocks=':is(.markdown,.trace-markdown) > *';
function keyOf(answer:HTMLElement){
 return [answer.closest('.wf-request')?.id,answer.closest('[data-expert-id]')?.id,
  answer.dataset.discussionAnswer??answer.dataset.answerId].join('/');
}

// Discussion uses the space's shared scroll viewport. The sticky navigation,
// speaker and composer reduce the area in which the first lines can be read.
export function discussionAnswerScroll(list:HTMLElement,isFollowing:()=>boolean,hold:()=>void){
 const viewport=spaceScroller(list);
 const navigation=list.closest('.wf-space-tabs')?.querySelector('.wf-space-navigation');
 const footer=list.parentElement?.querySelector('.wf-discussion-footer');
 const viewTop=()=>viewport===document.scrollingElement?0:viewport.getBoundingClientRect().top;
 const pageY=(el:Element)=>el.getBoundingClientRect().top-viewTop()+viewport.scrollTop;
 function lastAnswer(){
  const round=list.querySelector(':scope > .wf-request:last-of-type');
  if(!round)return;
  // A follow-up is a new reading target even while its parent keeps streaming.
  const scope=round.querySelector(':scope > [id^="wf-followup-"]:last-of-type')||round;
  return Array.from(scope.querySelectorAll<HTMLElement>(answers)).at(-1);
 }
 const initial=lastAnswer();
 let seen=initial?keyOf(initial):undefined;
 let motion:ReturnType<typeof answerScrollMotion>|undefined;
 let frame=0;
 type Reading={node:Element;scope:Element|null;answer:HTMLElement|null;index:number;top:number};
 let reading:Reading|undefined;
 function release(){
  cancelAnimationFrame(frame);frame=0;motion=undefined;reading=undefined;
  const answer=lastAnswer();seen=answer?keyOf(answer):undefined;
 }
 function capture(){
  if(motion||isFollowing()||!list.getClientRects().length)return;
  const top=Math.max(viewTop(),navigation?.getBoundingClientRect().bottom??0);
  const bottom=Math.min(viewTop()+viewport.clientHeight,footer?.getBoundingClientRect().top??innerHeight);
  const rect=list.getBoundingClientRect();
  // Hit-test the reading area instead of measuring every paragraph in history
  // on each wheel event. Skip sticky headers and the inner thinking viewport.
  const x=rect.left+rect.width/2;
  for(let y=top+8;y<bottom;y+=24){
   const node=document.elementFromPoint(x,y)?.closest(blocks+', [data-slot="bubble-content"]');
   if(!node||!list.contains(node)||node.closest('.wf-host-trace, .process-panel')&&!node.closest(answers))continue;
   const answer=node.closest<HTMLElement>(answers);
   reading={node,scope:node.closest('[data-expert-id],.wf-request'),answer,index:answer?Array.from(answer.querySelectorAll(blocks)).indexOf(node):-1,top:pageY(node)};
   return;
  }
  reading=undefined;
 }
 function preserve(){
  if(!reading)return;
  let node=reading.node;
  if(!node.isConnected&&reading.answer){
   const id=reading.answer.dataset.answerId??reading.answer.dataset.discussionAnswer;
   const replacement=id&&reading.scope?.querySelector<HTMLElement>(`[data-answer-id="${CSS.escape(id)}"],[data-discussion-answer="${CSS.escape(id)}"]`);
   if(replacement)node=replacement.querySelectorAll(blocks)[reading.index]||replacement;
  }
  if(!node.isConnected){reading=undefined;return;}
  const top=pageY(node),delta=top-reading.top;
  reading.node=node;reading.top=top;
  if(Math.abs(delta)>.5)viewport.scrollTo({top:viewport.scrollTop+delta,behavior:'instant'});
 }
 function sync(){
  if(!list.getClientRects().length)return false;
  const answer=lastAnswer();
  const key=answer&&keyOf(answer);
  const fresh=key!==seen;
  if(fresh){motion=undefined;seen=key;}
  if(!isFollowing()&&!motion)preserve();
  if(!answer||(!motion&&!(fresh&&isFollowing())))return false;
  const rect=(answer.querySelector(blocks)||answer).getBoundingClientRect();
  const navBottom=Math.max(viewTop(),navigation?.getBoundingClientRect().bottom??0);
  const speaker=answer.closest('.wf-response')?.querySelector('.wf-speaker-header')?.getBoundingClientRect();
  const top=navBottom+(speaker?.height||0);
  const bottom=Math.min(viewTop()+viewport.clientHeight,footer?.getBoundingClientRect().top??innerHeight);
  if(bottom<=top||!rect.height)return false;
  if(!motion){
   motion=answerScrollMotion(rect.top-top,rect.height,bottom-top);
   reading=undefined;hold();
  }
  const sample=motion(performance.now());
  const delta=rect.top-top-sample.offset;
  if(Math.abs(delta)>.5)viewport.scrollTo({top:viewport.scrollTop+delta,behavior:'instant'});
  if(sample.moving&&!frame)frame=requestAnimationFrame(()=>{frame=0;sync();});
  return true;
 }
 const observer=new ResizeObserver(sync);
 for(const node of [list,viewport,footer])if(node)observer.observe(node);
 return {sync,release,capture,held:()=>!!motion,dispose(){release();observer.disconnect();}};
}
