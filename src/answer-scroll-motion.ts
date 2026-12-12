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
