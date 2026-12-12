type TurnScrollAnchor={viewport:HTMLElement;row:HTMLElement;offset:number};

export function captureTurnScrollAnchor(viewport:HTMLElement|null):TurnScrollAnchor|null{
 if(!viewport?.clientHeight||viewport.hasAttribute('data-turn-jump')||
    viewport.scrollHeight-viewport.scrollTop-viewport.clientHeight<=2)return null;
 const bounds=viewport.getBoundingClientRect();
 let placeholder:TurnScrollAnchor|null=null;
 for(const row of viewport.querySelectorAll<HTMLElement>('[data-turn-id]')){
  const rect=row.getBoundingClientRect();
  if(rect.bottom<=bounds.top||rect.top>=bounds.bottom)continue;
  const anchor={viewport,row,offset:rect.top-bounds.top};
  if(!row.querySelector('[data-virtualized=placeholder]'))return anchor;
  placeholder??=anchor;
 }
 return placeholder;
}

export function restoreTurnScrollAnchor(anchor:TurnScrollAnchor|null){
 if(!anchor?.row.isConnected)return;
 const {viewport,row,offset}=anchor;
 const delta=row.getBoundingClientRect().top-viewport.getBoundingClientRect().top-offset;
 if(Math.abs(delta)>.5)viewport.scrollTop+=delta;
}

// Prefer a visible prompt. Inside a long answer, match the paragraph at the
// top only if the rendered Markdown has the same block structure as the preview.
function markdownAnchor(anchor:TurnScrollAnchor){
 const {viewport,row,offset}=anchor;
 if(offset>=0)return ()=>anchor;
 const bounds=viewport.getBoundingClientRect();
 const next=row.nextElementSibling;
 if(next instanceof HTMLElement&&next.hasAttribute('data-turn-id')){
  const top=next.getBoundingClientRect().top;
  if(top<bounds.bottom)return ()=>({viewport,row:next,offset:top-bounds.top});
 }
 for(const answer of row.querySelectorAll<HTMLElement>('[data-answer-id]')){
  const body=answer.querySelector<HTMLElement>('.markdown');
  if(!body||body.getBoundingClientRect().bottom<=bounds.top)continue;
  const count=body.childElementCount;
  const index=Array.from(body.children).findIndex(child=>child.getBoundingClientRect().bottom>bounds.top);
  if(index<0)continue;
  const top=body.children[index].getBoundingClientRect().top-bounds.top;
  return ()=>{
   const rendered=answer.querySelector<HTMLElement>('.markdown');
   const block=rendered?.childElementCount===count&&rendered.children[index];
   return block instanceof HTMLElement?{viewport,row:block,offset:top}:anchor;
  };
 }
 return ()=>anchor;
}

// Suspense replaces the previews inside a window without updating the window
// itself. Take one snapshot before the first replacement and restore before paint.
const pendingPreviews=new WeakSet<HTMLElement>();
export function preserveMarkdownPosition(preview:HTMLElement){
 const viewport=preview.closest<HTMLElement>('[data-turn-window]');
 if(!viewport||pendingPreviews.has(viewport))return;
 pendingPreviews.add(viewport);
 const anchor=captureTurnScrollAnchor(viewport);
 const resolve=anchor&&markdownAnchor(anchor);
 queueMicrotask(()=>{
  pendingPreviews.delete(viewport);
  if(resolve&&!viewport.hasAttribute('data-turn-jump'))restoreTurnScrollAnchor(resolve());
 });
}
