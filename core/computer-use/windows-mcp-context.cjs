'use strict';
const {creationControl}=require('./create-intent.cjs');

// These labels describe the current surface. A text match never supplies a
// click target, even if the text happens to be an action requested by a user.
function statusText(label){
  return label.replace(/\s*([:：/])\s*/gu,'$1');
}

function contextLabels(words,creation,clean){
  if(!creation)return [];
  const result=[];
  for(const word of words){
    const text=statusText(clean(word.label));
    if(!text || text.length>32 || !word.width || !word.height)continue;
    const status=/^(?:字数[:：]?\s*0|0\s*(?:字|words?)|第?\s*1\s*\/\s*1\s*页?)$/iu.test(text);
    const entry=creationControl(creation,'UIA Button',text) ||
      /^(?:空白|新建空白|从模板创建|模板|Blank|Templates?|Create from template)$/iu.test(text);
    if(status || entry)result.push({...word,text,status});
  }
  return result;
}

function previewContext(labels,image,size,images,share){
  return labels.slice(0,10).map(({text,x,y,width,height,status})=>{
    const hint={label:text,role:status?'status':'visible text',region:
      (y<size.height/3?'top':y<size.height*2/3?'middle':'bottom')+'-'+
      (x<size.width/3?'left':x<size.width*2/3?'center':'right')};
    if(share && images.length<5 && width<=260 && height<=55){
      const left=Math.max(0,Math.floor(x)-42),top=Math.max(0,Math.floor(y)-14);
      const rect={x:left,y:top,width:Math.min(size.width-left,Math.ceil(width)+84),
        height:Math.min(size.height-top,Math.ceil(height)+28)};
      if(rect.width>0 && rect.height>0){
        const patch=image.crop(rect).toPNG();
        if(patch.length<=90000){
          hint.imageIndex=images.length;
          images.push({type:'image',mimeType:'image/png',data:patch.toString('base64')});
        }
      }
    }
    return hint;
  });
}


// Require several independent landmarks of an active word processor. A tab
// icon, document title, or embedded web document alone is insufficient.
function editorEvidence(words,clean,size){
  const labels=words.map(w=>({...w,text:statusText(clean(w.label))}));
  const count=labels.find(w=>w.y>=size.height*.8 &&
    /^(?:字数[:：]?\s*[\d,]+|[\d,]+\s*(?:字|words?))$/iu.test(w.text));
  const ribbon=labels.filter(w=>w.y<size.height*.28 &&
    /^(?:开始|插入|页面布局|布局|引用|审阅|视图|Home|Insert|Page Layout|Layout|References|Review|View)$/iu.test(w.text));
  if(!count || new Set(ribbon.map(w=>w.text)).size<3)return;
  return {kind:'text',wordCount:count.text,toolbar:[...new Set(ribbon.map(w=>w.text))]};
}
module.exports={contextLabels,previewContext,editorEvidence};
