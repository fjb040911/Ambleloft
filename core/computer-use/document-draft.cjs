'use strict';
const {creationType}=require('./create-intent.cjs');
// Only a successful creation in this turn can introduce a writable surface.
// The model supplies prose, never a path, shortcut or target identity.
function wantsDraft(task,type){
  if(type!=='text' || /(?:不要|禁止|不用|别|勿|不写|仅新建|只新建|do not|don't|never|without|leave (?:it )?blank)/iu.test(task))return false;
  if(/(?:终端|命令行|密码|搜索框|地址栏|单元格|网址|文件名|路径|terminal|password|address bar|search box|file ?name)/iu.test(task))return false;
  // Bind the writing request to the new document, not the name of an
  // application or an unrelated action in an earlier clause.
  const clauses=task.normalize('NFKC').split(/[，,。.!！;；\n]/u);
  const create=clauses.findIndex(c=>creationType(c)==='text');
  if(create<0)return false;
  const next=clauses[create+1]?.trim()||'';
  const instruction=next.replace(/^(?:再|然后|并且|并|接着)\s*/u,'')
    .replace(/^(?:在|往|给)?(?:这个|该|新)?(?:文字)?文档(?:中|里|内(?!容))?(?:的)?\s*/u,'');
  return /^(?:正文|内容)?\s*(?:写|录入|填入|输入|撰写)/u.test(instruction)
    || /^(?:正文|内容)(?:为|是|[:：])/u.test(instruction)
    || /^(?:(?:and|then)\s+)?(?:write|compose|insert|type|populate)\b/iu.test(next);
}
function prose(body){
  if(typeof body!=='string'||!body.trim()||body.length>2000||/[\p{C}\u2028\u2029]/u.test(body.replace(/\n/g,'')))
    throw Error('仅可提供非空文档正文，最多 2000 个 UTF-16 单元，换行请使用 LF');
  return body;
}
function draftScope(task,type){
  const enabled=wantsDraft(task,type);
  let origin,locked,attempted=false;
  const identity=w=>JSON.stringify([w.pid,w.id,w.name]);
  return {
    created(w,windows){
      if(!enabled||attempted||locked)return;
      if(!origin)origin={pid:w.pid,old:new Set()};
      origin.deadline=Date.now()+15000;
      origin.old.add(identity(w));
      for(const prior of windows)origin.old.add(identity(prior));
    },
    invalidate(){origin=undefined;attempted=true;},
    track(w){
      if(!origin||attempted)return;
      if(w.pid!==origin.pid || (locked ? identity(w)!==locked : Date.now()>origin.deadline))this.invalidate();
    },
    get pending(){return !!origin && !attempted;},
    get locked(){return !!locked;},
    offer(w,windows,editor){
      this.track(w);
      if(!origin||attempted||!editor||origin.pid!==w.pid||!w.focused||w.foreground===false||w.hasSheet||windows.filter(v=>v.focused).length!==1)return false;
      const key=identity(w);
      if(origin.old.has(key)||locked&&locked!==key)return false;
      // Require an untitled editor, never a saved file or an existing tab.
      if(!/^(?:未命名|无标题|新建文档|文字文稿|文档|Document|Untitled|Untitled Document)\s*[-–]?\s*\d*(?:\s+[-–—]\s+[^.]+)?$/iu.test(w.name.trim()))return false;
      locked=key;
      return true;
    },
    consume(w,body){
      if(!origin||attempted||identity(w)!==locked)throw Error('新文档引用已失效，未执行输入');
      prose(body);
      attempted=true;
    }
  };
}

// Compare whole independent readings. Never assemble a synthetic result by
// picking characters from the draft, or ignore punctuation differences.
function compareLines(body,readings){
  const compact=s=>s.normalize('NFC').replace(/\s/g,'');
  const expected=body.split('\n').map(compact).filter(Boolean);
  let best,score=Infinity;
  for(const [index,lines] of readings.entries()){
    const actual=lines.map(compact).filter(Boolean);
    const uncertain=[];
    for(let i=0;i<Math.max(expected.length,actual.length);i++){
      if(expected[i]!==actual[i])uncertain.push(i+1);
    }
    if(uncertain.length<score){
      score=uncertain.length;
      best={reading:index+1,lines,uncertain};
    }
    if(score===0)break;
  }
  return {method:'visible lines (ignoring whitespace)',matched:score===0,
    ...(best||{reading:null,lines:[],uncertain:expected.map((_,i)=>i+1)})};
}
module.exports={draftScope,prose,wantsDraft,compareLines};
