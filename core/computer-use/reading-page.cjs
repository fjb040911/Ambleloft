'use strict';

// The native pane bounds and OCR word centres use the same single-window image coordinates.
function detailPage(pane,words,rows){
  const {x,y,w,h}=pane;
  const content=words.filter(word=>word.x>x && word.x<x+w && word.y>y && word.y<y+h);
  if(content.length<2 || !rows?.length)return;
  const body=content.filter(word=>word.y>y+h*.23);
  if(!body.length)return;
  const geometry=[x,y,w,h,...rows.flatMap(row=>[row.x,row.y,row.w,row.h])].join(',');
  const distance=word=>Math.abs(word.y-y-h*.57)/h+Math.abs(word.x-x-w*.5)/w;
  const anchor=body.reduce((best,word)=>distance(word)<distance(best)?word:best);
  return {geometry,anchor,lines:content.map(word=>word.label),tailVisible:pane.axTailVisible===true,
    viewport:body.map(word=>[word.label,word.x,word.y])};
}

function comparePages(before,after){
  const sameRegion=before.geometry===after.geometry;
  const sameViewport=sameRegion && before.viewport.length===after.viewport.length &&
    before.viewport.every(([text,x,y],i)=>{
      const [next,nx,ny]=after.viewport[i];
      return text===next && Math.abs(x-nx)<=2 && Math.abs(y-ny)<=2;
    });
  return {sameRegion,sameViewport};
}
module.exports={detailPage,comparePages};
