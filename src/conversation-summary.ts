import {fileKey,turnFileOutputs} from '../electron/file-output-policy.mjs';
import {chatFilePath} from './chat-file-path';
import type {ConversationTurn} from './conversation-turns';
import {messageAttachments} from './message-attachments';
import type {AgentRun,DeliveredFile,PersistentInputRequest} from './types';
import {knowledgeHits} from './WeKnoraAnswer';
import {t} from './i18n';

type Tool=AgentRun['tools'][number];
export type SummarySource={
 kind:'upload'|'project'|'web'|'knowledge'|'business';
 key:string;turn:string;name:string;path:string;excerpt?:string;
};
export function summaryFiles(run:AgentRun,turns:ConversationTurn[]){
 const seen=new Set<string>(),files:DeliveredFile[]=[];
 // Newest turn wins. Match the transcript's first delivery per path within a turn.
 for(let i=turns.length-1;i>=0;i--){
  for(const file of turns[i].artifacts){
   if(file.kind!=='delivery')continue;
   const key=fileKey(run.cwd,file.path);
   if(!seen.has(key)){seen.add(key);files.push(file);}
  }
 }
 return files;
}
function webPage(tool:Tool){
 if(tool.type!=='webSearch'||tool.detailPreview)return;
 try{
  const raw=JSON.parse(tool.detail).action?.url;
  if(typeof raw!=='string')return;
  const url=new URL(raw);
  if(['http:','https:'].includes(url.protocol)&&!url.username&&!url.password)return url;
 }catch{/* A search query or partial record is not a page. */}
}
export function summarySources(run:AgentRun,turns:ConversationTurn[],files:DeliveredFile[]){
 const sources=new Map<string,SummarySource>();
 const outputs=new Set(files.map(file=>fileKey(run.cwd,file.path)));
 const root=run.remote?.path||run.cwd;
 for(let index=turns.length-1;index>=0;index--){
  const {user,messages,tools}=turns[index];
  const turn=user.historyItemKey??user.id;
  const add=(kind:SummarySource['kind'],name:string,path:string,identity=path,excerpt?:string)=>{
   const key=JSON.stringify([kind,identity]);
   if(!sources.has(key))sources.set(key,{kind,key,turn,name,path,excerpt});
  };
  for(const message of [user,...messages]){
   if(message.role==='user'&&(!message.inputDeliveryState||message.inputDeliveryState==='delivered')){
    for(const file of messageAttachments(message.text,message.attachments).attachments){
     add('upload',file.name,file.path);
    }
   }
   for(const op of message.workspaceActivity?.operations||[]){
    if(op.returned>0)add('business',op.title,message.workspaceActivity!.extensionId,JSON.stringify([message.workspaceActivity!.extensionId,op.id]));
   }
  }
  for(const tool of tools){
   if(tool.status!=='completed'||tool.historyCleared)continue;
   const page=webPage(tool);
   if(page)add('web',page.hostname+page.pathname,page.href);
   for(const hit of knowledgeHits(tool)){
    add('knowledge',hit.title,hit.knowledgeBaseId,JSON.stringify([hit.knowledgeBaseId,hit.chunkId]),hit.text.slice(0,320));
   }
   if(!run.projectId||!root)continue;
   for(const action of tool.commandActions||[]){
    if(action.type!=='read'||!action.path)continue;
    const path=chatFilePath(root,action.path,window.desktop?.platform||'',!!run.remote).relative;
    if(!path||outputs.has(fileKey(root,path)))continue;
    add('project',path.split('/').pop()||path,path,fileKey(root,path));
   }
  }
 }
 return [...sources.values()];
}
export function summaryChanges(run:AgentRun,turn?:ConversationTurn){
 if(!turn)return [];
 return turnFileOutputs({...run,tools:turn.tools,artifacts:turn.artifacts},turn.user.id).batches.filter(batch=>batch.files.length);
}
export function summaryAgents(turn?:ConversationTurn){
 const agents=new Map<string,Tool>();
 for(const tool of turn?.tools||[]){
  if(tool.type==='analysis')agents.set(tool.nativeThreadId||tool.analysisAgent?.id||tool.id,tool);
 }
 return [...agents.values()];
}
export type SummaryAction={kind:'approval'|'input'|'form';id:string;label:string;action:string};
export function summaryActions(run:AgentRun,approvals:AgentRun['approvals'],requests:PersistentInputRequest[],forms:{id:string;template:{title:string}}[]){
 const items:SummaryAction[]=[];
 if(run.archivedAt||run.status==='stopping')return items;
 for(const item of approvals){
  let label=t(item.method.includes('fileChange')?'允许修改文件？':item.method==='computerUse/app/requestApproval'?'应用访问授权':'待处理授权');
  try{
   const reason=JSON.parse(item.detail)?.reason;
   if(typeof reason==='string'&&reason.trim())label=reason;
  }catch{/* Raw command details stay in the approval surface. */}
  items.push({kind:'approval',id:item.id,label,action:t('查看授权')});
 }
 for(const request of [...run.questions||[]].sort((a,b)=>Number(b.blocking)-Number(a.blocking))){
  const first=request.questions[0];
  items.push({kind:'input',id:'native:'+request.id,label:first?.isSecret?t('待补充信息'):first?.question||t('等待你的回答'),action:t('去回答')});
 }
 for(const request of requests){
  if(request.state==='pending'&&!request.sourceInvalid)items.push({kind:'input',id:request.id,label:request.template.title,action:t('继续填写')});
 }
 for(const form of forms)items.push({kind:'form',id:form.id,label:form.template.title,action:t('继续填写')});
 return items;
}
