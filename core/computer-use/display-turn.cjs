'use strict';

// This optimization applies to one named app and one display outcome only.
// Keep mixed work (including connector reads), questions and edits on normal routing.
function displayRequest(prompt,intent){
  if(!intent?.revision || !intent.alias)return;
  const text=prompt.normalize('NFKC').trim().replace(/[。.!！]$/u,'').replace(/[ \t]+/g,' ');
  const match=text.match(/^(?:请 *)?(打开|启动|open |launch ) *([^,\n]+) *, *((?:给我看|显示|展示) *(.+?)|(?:打开|显示) *(.+?)给我看|show (?:me )?(?:the )?(.+?))$/iu);
  if(!match || match[2].trim().toLowerCase()!==intent.alias.normalize('NFKC').trim().toLowerCase())return;
  const target=(match[4]||match[5]||match[6]).trim();
  if(!/^[\p{L}\p{N}][\p{L}\p{N} -]{0,47}$/u.test(target) ||
     !/(页面|列表|视图|面板|选项卡|选项|设置|窗口|对话框|\b(?:page|list|view|panel|tab|options|settings|window|dialog))$/iu.test(target) ||
     /然后|并|再|不要|读|滚动|发送|保存|修改|删除|新建|统计|告诉|解释|\b(?:then|and|or|not|read|scroll|send|save|edit|delete|create|count|explain)\b/iu.test(target))return;
  return {target,english:/^[a-z]/iu.test(match[1])};
}

const namespace='mcp__amble_extensions';
const open='computer_use_open_app';
// A page is a display goal, not the name of a collection item. Preserve
// the full observation and its navigation policy before the model picks a ref.
function displayEntry(tool){
  const schema=tool.parameters;
  if(!schema?.properties?.app || schema.required?.some(key=>key!=='app'))return;
  return {...tool,description:'Open or reuse the app named by the user. Supply its exact name as app. Observe the window before choosing a navigation control. The host checks permission.',
    parameters:{...schema,properties:{app:schema.properties.app},additionalProperties:false,required:['app']}};
}
function openTool(tools){
  const matches=[];
  for(const t of tools||[]){
    if(t.type==='namespace' && t.name===namespace){
      for(const child of t.tools||[])if(child.type==='function' && child.name===open)
        matches.push({...t,tools:[child]});
    }else if(t.type==='function' && t.name===namespace+'__'+open)matches.push(t);
  }
  if(matches.length!==1)return;
  const [tool]=matches;
  if(tool.type==='function')return displayEntry(tool);
  const entry=displayEntry(tool.tools[0]);
  if(entry)return {...tool,tools:[entry]};
}

// The opaque receipt ID must come back through the current tool output.
// Neither the model's claim nor a prior turn's transcript is evidence.
function echoesReceipt(input,proof){
  if(!Array.isArray(input))return false;
  const call=input.at(-2),out=input.at(-1);
  if(call?.type!=='function_call'||!call.call_id||out?.type!=='function_call_output'||call.call_id!==out.call_id)return false;
  if(!(call.name===proof.name && call.namespace===namespace || call.name===namespace+'__'+proof.name))return false;
  return JSON.stringify(out.output??'').includes(proof.id);
}
function displayTurn(context,prompt,grants){
  const intent=context.desktopIntent;
  const request=displayRequest(prompt,intent);
  if(!request || context.discussionUpdate || context.skills?.explicit || context.creationActive || context.attachments?.length)return;
  const {run,turnKey,config}=context;
  let first=true,started=false,proof,called=false,disabled=false;
  const active=()=>!disabled && !context.done && !context.cancelled && context.turnKey===turnKey &&
    context.config===config && !context.formInputs?.size && !context.permissionTransition &&
    !run.approvals?.length && !run.questions?.length && run.desktopActivity?.phase!=='paused' &&
    !context.owner?.isDestroyed?.() && !context.owner?.window?.isDestroyed?.() &&
    grants.read(intent.key)?.revision===intent.revision;
  return {
    disable(){disabled=true;proof=undefined;},
    begin(){called=true;proof=undefined;},
    record(name,desktop){
      proof=undefined;
      if(!started || !active() || !desktop.progress?.displaySatisfied || desktop.failure || desktop.lastAction?.status==='unknown' ||
        desktop.currentDispatch==='unknown' || desktop.evidence?.stage!=='destinationObserved' ||
        !desktop.evidence.targetRef || !desktop.evidence.id || !desktop.window?.id)return;
      const label=desktop.displayedDestination?.normalize('NFKC').trim().toLowerCase();
      if(!label||!request.target.toLowerCase().startsWith(label))return;
      proof={id:desktop.evidence.id,name,at:performance.now()};
    },
    route(data,diagnostic){
      if(!active() || diagnostic.parentThreadId || !run.threadId || diagnostic.threadId!==run.threadId || !data.stream)return;
      if(first){
        first=false;
        if(called || data.input?.at(-1)?.role!=='user' || data.tool_choice && data.tool_choice!=='auto')return;
        const tool=openTool(data.tools);
        if(!tool)return;
        started=true;
        return {data:{...data,tools:[tool],tool_choice:'required',parallel_tool_calls:false}};
      }
      if(!proof || performance.now()-proof.at>5000 || !echoesReceipt(data.input,proof))return;
      proof=undefined;
      return {confirmation:request.english?'Desktop control verified the '+request.target+' is visible.':
        '电脑操控已核对，当前窗口已显示「'+request.target+'」。'};
    },
    missingCall(){return started && !called && active();}
  };
}
module.exports={displayRequest,displayTurn};
