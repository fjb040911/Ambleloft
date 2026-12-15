'use strict';

// Preserve punctuation and case in identifiers. Only normalize Unicode composition.
const label=value=>String(value??'').trim().normalize('NFC');
function requestedTarget(text,appNames,hint,ignoreAppHint=false){
  const apps=new Set(appNames.map(n=>label(n).toLowerCase()));
  // Direct open/select clauses cover bare identifiers. Models can supply a verbatim
  // target for other phrasing, including names containing spaces.
  const clauses=text.matchAll(/(?:打开|进入|选择|选中|双击|连接(?:到)?|\b(?:open|select|connect to)\s+)\s*(?:已保存的\s*)?(?:名为\s*)?(?:[「“"`]([^」”"`\n]+)[」”"`]|([A-Za-z0-9_][A-Za-z0-9_.-]*))/gi);
  const explicit=[...clauses].filter(m=>{
    const start=m.index+m[0].lastIndexOf(m[1]||m[2]);
    const rest=text.slice(start).toLowerCase();
    if(m[2] && /^(?:请)?打开\s*$/u.test(text.slice(0,start)) &&
       /^(?:macos|windows|linux)$/iu.test(m[2]) && /^\s*自带的?\s*/u.test(text.slice(start+m[2].length))){
      const product=rest.slice(m[2].length).replace(/^\s*自带的?\s*/u,'');
      if([...apps].some(app=>app && product.startsWith(app) && !/^[a-z0-9_.-]/i.test(product.slice(app.length))))return false;
    }
    // A localized application suffix can follow a Latin product name.
    // Restrict this to the initial launch clause, never a quoted item.
    if(m[2] && /^(?:请)?打开\s*$/u.test(text.slice(0,start)) &&
       /^\s+(?:实用工具|应用程序|客户端)(?=[，,。]|$)/u.test(text.slice(start+m[2].length)) &&
       [...apps].some(app=>app.startsWith(m[2].toLowerCase()+' ')))return false;
    return ![...apps].some(app=>rest.startsWith(app) && !/^[a-z0-9_.-]/i.test(rest.slice(app.length)));
  }).map(m=>label(m[1]||m[2])).filter(n=>!apps.has(n.toLowerCase()));
  if(explicit.length)return explicit[0];
  if(hint!=null){
    if(typeof hint!=='string'||!hint.trim()||hint.length>160||!text.includes(hint))throw Error('目标名称必须逐字来自本轮用户请求');
    const name=label(hint);
    if(!ignoreAppHint || !apps.has(name.toLowerCase()))return name;
  }
}

async function matchTarget(name,elements,words,rows,inspect,candidates){
  const exact=value=>label(value)===name;
  const controls=elements.filter(e=>exact(e.label)&&['select','expand','showMenu','openItem','click'].includes(e.action));
  const matches=[];
  // Near spellings only nominate a patch for inspection. They never authorize a click.
  for(const word of words){
    const value=label(word.label);
    if(!value || Math.abs(value.length-name.length)>1)continue;
    if(!exact(value)){
      let i=0;
      while(i<Math.min(value.length,name.length)&&value[i]===name[i])i++;
      if(value.slice(i+(value.length>=name.length?1:0))!==name.slice(i+(name.length>=value.length?1:0)))continue;
    }
    const evidence=await inspect(word);
    const row=rows.find(row=>word.x>=row.x&&word.x<row.x+row.w&&word.y>=row.y&&word.y<row.y+row.h);
    if(candidates && (exact(value)||exact(evidence.crop))){
      const hits=evidence.hits;
      const located=hits?.mouseWindow==='target' && hits?.accessibilityWindow==='target' &&
        evidence.localMatch===true && exact(evidence.crop);
      const control=controls.find(c=>c.id===evidence.controlID);
      const op=located && evidence.collectionItem ? {action:'openCollectionItem',x:word.x,y:word.y}
        :located && control && evidence.labels.some(exact) ? {action:control.action,id:control.id} : undefined;
      candidates.push({word,role:evidence.role||'unknown',ancestry:evidence.ancestry||[],canCrop:located && !!evidence.role,collection:!!evidence.collectionItem,row:!!row,op});
    }
    const semanticMatch=evidence.labels.some(exact);
    const rowMatch=evidence.listText===true&&!!row&&!evidence.labels.length&&exact(value)&&exact(evidence.crop);
    const visualMatch=evidence.visualOnly===true && evidence.uniqueDetailLabel===true &&
      evidence.hits?.mouseWindow==='target' && evidence.hits?.accessibilityWindow==='target' &&
      !evidence.labels.some(value=>label(value)) && !controls.length && exact(evidence.crop);
    if((semanticMatch||rowMatch||visualMatch)&&(exact(value)||exact(evidence.crop))){
      matches.push({word,row:!!row,exactVisual:true,collectionItem:evidence.collectionItem===true&&exact(evidence.crop)&&evidence.uniqueDetailLabel===true,controlID:evidence.controlID});
    }else if(exact(value)||exact(evidence.crop)){
      // Visible duplicates and conflicts prevent a different exact candidate winning.
      matches.push({word,row:!!row,exactVisual:false});
    }
  }
  // An AX container can attest to the unique visible row even when OCR misses its label.
  // Selection uses the retained AX object and is revalidated before dispatch.
  if(controls.length===1 && controls[0].role==='AXRow' && controls[0].visibleRow===true &&
     controls[0].action==='select' && !matches.length && !candidates?.length){
    return {action:'select',id:controls[0].id};
  }
  if(controls.length===1 && matches.length===1 && matches[0].exactVisual && controls[0].id===matches[0].controlID){
    return {action:controls[0].action,id:controls[0].id};
  }
  if(!controls.length&&matches.length===1&&matches[0].exactVisual){
    const {word,row,collectionItem}=matches[0];
    if(collectionItem)return {action:'openCollectionItem',x:word.x,y:word.y};
    return {action:row?'listText':'point',x:word.x,y:word.y};
  }
}
// Use the host's semantic operation even if the model requested a physical
// double-click. Selecting a row alone does not prove what double-clicking does.
function namedNavigationPolicy(action,{doubleClick=false,listText=false,pointNavigation=false}={}){
  if(action==='openItem'||action==='openCollectionItem')return 'reuse';
  if(action==='click')return doubleClick?'stop':'approve';
  if(doubleClick)return 'stop';
  if(['select','expand','showMenu'].includes(action)||listText||pointNavigation)return 'reuse';
  return 'stop';
}
module.exports={requestedTarget,matchTarget,namedNavigationPolicy};
