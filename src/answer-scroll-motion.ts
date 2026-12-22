// All chat surfaces use the same opening inset, readable area and easing.
// Coordinates are relative to the unobscured reading viewport.
export function answerScrollMotion(opening:number,height:number,available:number,minimumOffset=14){
 const readable=opening>=0&&opening+Math.min(height,48)<=available;
 const target=readable?opening:Math.max(14,minimumOffset);
 const start=performance.now();
 const animate=!readable&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
 return (now:number)=>{
  const progress=animate?Math.min(1,(now-start)/280):1;
  return {offset:target+(opening-target)*(1-progress)**3,moving:progress<1};
 };
}

// Each streamed chunk extends the scroll range. Ease toward that moving end
// without restarting the animation or pushing the opening off screen.
export function streamAnswerMotion(opening:number){
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 let offset=opening,previous=performance.now();
 return (current:number,remaining:number)=>{
  const now=performance.now(),elapsed=Math.min(32,now-previous);
  previous=now;
  // A final compositor frame can land after native send scrolling stops.
  // Adopt its forward movement instead of undoing it on the next sample.
  offset=Math.min(offset,Math.max(14,current));
  const target=Math.min(offset,Math.max(14,current-remaining));
  const gap=(offset-target)*Math.exp(-elapsed/75);
  const moving=!reduced.matches&&gap>0.5;
  offset=target+(moving?gap:0);
  return {offset,moving};
 };
}
