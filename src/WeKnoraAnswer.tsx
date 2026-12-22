import {useEffect,useState} from 'react';
import type {AgentRun} from './types';
import {Card,CardContent,CardHeader,CardTitle} from './components/ui/card';
import {Badge} from './components/ui/badge';

type Hit={knowledgeBaseId:string;chunkId:string;title:string;text:string};
type Group={scope:string;hits:Hit[]};
type Tool=AgentRun['tools'][number];
type Citation={call:number;knowledgeBaseId:string;chunkId:string;title:string;quote:string};
type Outcome={status:'group';group:Group}|{status:'error';settings?:boolean}|{status:'unknown'}|{status:'other'};
const operation='local.weknora.search';
const parse=(text:string)=>{try{return JSON.parse(text);}catch{return null;}};
const isWeKnora=(raw:string)=>parse(raw)?.arguments?.operationId===operation;
const isCandidate=(tool:Tool)=>tool.type==='mcpToolCall'&&tool.label==='extension_invoke_operation'&&
 (tool.detailPreview||isWeKnora(tool.detail||''));

async function evidence(runId:string,tool:Tool):Promise<Outcome>{
 let raw=tool.detail||'';
 let known=isWeKnora(raw);
 try{
  if(tool.detailPreview){
   const page=await window.desktop!.getToolText!({id:runId,toolId:tool.historyItemKey??tool.id,offset:0,limit:64000});
   raw=page.text;
   known||=isWeKnora(raw)||/"operationId"\s*:\s*"local\.weknora\.search"/.test(raw);
   if(page.total>raw.length)return known?{status:'error'}:{status:'unknown'};
  }
  return knowledgeRecord(raw,tool,known);
 }catch{return known?{status:'error'}:{status:'unknown'};}
}

// Summary only inspects complete records already present in the current history.
export function knowledgeHits(tool:Tool){
 if(tool.detailPreview||tool.type!=='mcpToolCall'||tool.label!=='extension_invoke_operation'||!tool.detail?.includes(operation))return [];
 const result=knowledgeRecord(tool.detail,tool,false);
 return result.status==='group'?result.group.hits:[];
}
function knowledgeRecord(raw:string,tool:Tool,known:boolean):Outcome{
 try{
  const record=parse(raw);
  if(record?.arguments?.operationId!==operation)return known?{status:'error'}:record?{status:'other'}:{status:'unknown'};
  known=true;
  const result=record.result;
  const content=Array.isArray(result?.content)?result.content:[];
  const payload=result?.structuredContent??content.filter((part:unknown)=>part&&typeof part==='object'&&'type' in part&&part.type==='text'&&'text' in part&&typeof part.text==='string').map((part:{text:string})=>parse(part.text)).find((item:{ok?:boolean}|null)=>item?.ok!==undefined);
  if(tool.status==='failed'||result?.isError===true||payload?.ok!==true)return {status:'error',settings:true};
  if(!Array.isArray(payload.value?.hits))return {status:'error'};
  const scope=typeof record.arguments.input?.knowledgeBaseId==='string'?record.arguments.input.knowledgeBaseId:'';
  const hits=payload.value.hits.filter((hit:Hit)=>hit&&[hit.knowledgeBaseId,hit.chunkId,hit.title,hit.text].every(value=>typeof value==='string'&&value.length)&&(!scope||scope===hit.knowledgeBaseId));
  return {status:'group',group:{scope:scope||'全部配置库',hits}};
 }catch{return known?{status:'error'}:{status:'unknown'};}
}

function citations(answer:string):Citation[]|undefined{
 const data=parse(answer);
 if(!data||!Array.isArray(data.citations))return;
 return data.citations.filter((row:Citation)=>row&&Number.isSafeInteger(row.call)&&row.call>0&&
   [row.knowledgeBaseId,row.chunkId,row.title,row.quote].every(value=>typeof value==='string'&&value.trim()));
}

// A citation-only payload is a machine-readable attachment, not prose. Never
// display its raw, unverified quotes as the main answer. All ordinary answers
// remain independent of the evidence read, including JSON with other fields.
export function isWeKnoraCitationEnvelope(answer:string,tools:Tool[]){
 if(!answer.trimStart().startsWith('{')||!tools.some(isCandidate))return false;
 const data=parse(answer);
 const rows=citations(answer);
 return !!rows?.length&&Object.keys(data).length===1&&rows.length===data.citations.length;
}

export function WeKnoraEvidenceUnavailable({settings=false}:{settings?:boolean}){
 return <p role="status">部分 WeKnora 工具记录无法核对，未展示对应原文引用。{settings&&<> <button type="button" className="underline" onClick={()=>window.dispatchEvent(new CustomEvent('extensions:settings',{detail:'local.weknora'}))}>打开 WeKnora 设置</button></>}</p>;
}

// Optional evidence is a sibling of the host answer, never its owner.
export default function WeKnoraAnswer({tools,runId,answer}:{tools:Tool[];runId:string;answer:string}){
 const candidates=tools.filter(isCandidate);
 const revision=JSON.stringify([runId,...candidates.map(tool=>[tool.historyItemKey??tool.id,tool.detailVersion??tool.detail,tool.detailPreview,tool.status])]);
 const [state,setState]=useState<{revision:string;outcomes:Outcome[]}>();
 useEffect(()=>{
  if(!candidates.length)return;
  let active=true;
  void Promise.all(candidates.map(tool=>evidence(runId,tool))).then(outcomes=>{if(active)setState({revision,outcomes});});
  return ()=>{active=false;};
 },[revision]);
 if(!candidates.length)return null;
 if(state?.revision!==revision)return <p role="status">正在核对工具记录…</p>;
 const {outcomes}=state;
 const proposal=citations(answer);
 const failed=outcomes.some(row=>row.status==='error');
 const showSettings=outcomes.some(row=>row.status==='error'&&row.settings);
 let call=0,knownOrder=true;
 const groups=outcomes.flatMap(row=>{
  if(row.status==='unknown')knownOrder=false;
  if(row.status==='other'||row.status==='unknown')return [];
  call++;
  return row.status==='group'?[{...row.group,call:knownOrder?call:undefined}]:[];
 });
 if(!failed&&!groups.length)return null;
 return <div className="flex flex-col gap-3">{groups.map((group,index)=><Card key={index}><CardHeader><CardTitle>知识检索 · {group.scope}</CardTitle></CardHeader><CardContent className="flex flex-col gap-4">
 {!group.hits.length&&<p>没有可核对的片段。</p>}
 {group.hits.map((hit,position)=>{
  const candidate=group.call===undefined?undefined:proposal?.find(row=>row.call===group.call&&row.knowledgeBaseId===hit.knowledgeBaseId&&row.chunkId===hit.chunkId&&row.title===hit.title&&hit.text.includes(row.quote));
  const quote=candidate?.quote??hit.text.trimStart().slice(0,160);
  return <article key={position}><Badge variant="secondary">原文</Badge><p className="whitespace-pre-wrap break-words">{quote}</p><small className="break-all text-muted-foreground">{hit.title} · 知识库 {hit.knowledgeBaseId} · 片段 {hit.chunkId}</small></article>;
 })}</CardContent></Card>)}
 {failed&&<WeKnoraEvidenceUnavailable settings={showSettings}/>}</div>;
}
