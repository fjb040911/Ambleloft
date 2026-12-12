import {engineErrorText} from './model-service-feedback';
import {useTraceSweep} from './useTraceSweep';
import ChatDisclosure from './ChatDisclosure';
import {Message, MessageContent, MessageHeader} from './components/ui/message';
import {useDraftState} from './useDraftState';
import {TraceCollapsible,TraceCollapsibleTrigger,TraceCollapsibleContent,TraceLine,TraceTitle,TraceDescription} from './components/ui/trace';
import {useState,useEffect,useLayoutEffect,useRef} from 'react';
import {MessageCircle} from 'lucide-react';
import {Avatar,AvatarFallback} from './components/ui/avatar';
import {Badge} from './components/ui/badge';
import {Button} from './components/ui/button';
import {Alert,AlertDescription} from './components/ui/alert';
import FormFields,{type FormValues} from './FormFields';
import Markdown from './Markdown';
import {ThinkingWindow} from './ThinkingWindow';
import LiveTraceActivity from './LiveTraceActivity';
import {useCopy} from './WorkforceInputs';
import {revealContribution} from './DiscussionIdentity';
import UserMessage from './UserMessage';
import type {DiscussionFollowup,DiscussionHost,SpaceRequest} from './workforce-types';

export function DiscussionFollowups({request,pending}:{request:SpaceRequest;pending?:Pick<DiscussionFollowup,'id'|'text'|'attachments'>}){
 const L=useCopy();
 const labels:Record<string,string>={pending:L('等待投递','Awaiting delivery'),queued:L('等待投递','Awaiting delivery'),dispatching:L('正在投递','Sending'),delivered:L('已送达，等待应用确认','Delivered; awaiting application'),applied:L('专家已确认应用','Expert confirmed application'),unknown:L('投递结果待核实','Delivery outcome unknown'),unconfirmed:L('专家尚未确认应用','Application not confirmed'),failed:L('未能送达','Delivery failed'),interrupted:L('已停止','Stopped')};
 const saved=request.followups||[];
 const followups=pending&&!saved.some(f=>f.id===pending.id)
  ? [...saved,{id:pending.id,text:pending.text,state:'sending',attachments:pending.attachments,deliveries:[],reply:'',error:''}]
  : saved;
 return <>{followups.map(f=><div key={f.id} id={'wf-followup-'+f.id} className="flex min-w-0 flex-col gap-3" aria-label={f.state==='sending'?L('正在发送的消息','Sending message'):L('讨论追问','Discussion follow-up')}>
  <UserMessage motionId={f.id} text={f.text} attachments={f.attachments}/>
  {f.state!=='sending'&&<Message role="region" className="wf-response wf-host-response" aria-label={L('主持人追问回复','Host follow-up response')}>
   <MessageContent><MessageHeader>{L('主持人','Host')}</MessageHeader>
   {f.reply&&<div data-discussion-answer={f.id}><Markdown text={f.reply}/></div>}
   {['queued','processing'].includes(f.state)&&<p role="status" className="wf-muted">{L('主持人正在处理这条消息，专家继续工作。','The host is processing this message while experts keep working.')}</p>}
   {f.state==='superseded'&&<p className="wf-muted">{L('已处理重新发送的消息。','The resent message has been processed.')}</p>}
   {f.error&&<Alert variant="destructive"><AlertDescription>{engineErrorText(f.error)}</AlertDescription></Alert>}
   {f.state==='interrupted'&&<p className="wf-muted">{L('消息已保留，处理已停止。','Message preserved; processing stopped.')}</p>}
   {f.deliveries.length>0&&<ul className="m-0 list-none p-0 text-sm text-muted-foreground">{f.deliveries.map(d=><li key={d.id}>{request.participants.find(p=>p.employeeId===d.employeeId)?.role?.name||request.participants.find(p=>p.employeeId===d.employeeId)?.contribution?.author.name||d.employeeId} · {labels[d.state]||d.state}</li>)}</ul>}
  </MessageContent></Message>}
 </div>)}</>;
}

export function ExpertContributions({request,children,actions,onVisibility}:{request:SpaceRequest;children:React.ReactNode;actions?:React.ReactNode;onVisibility?:(id:string,open:boolean)=>void}){
 const L=useCopy(),[open,setOpen]=useDraftState('discussion-experts:'+request.id,false),ref=useRef<HTMLDivElement>(null);
 useEffect(()=>{onVisibility?.(request.id,open);},[request.id,!!request.host,open,onVisibility]);
 useEffect(()=>{const el=ref.current;if(!el)return;const reveal=()=>setOpen(true);el.addEventListener('reveal-expert',reveal);return()=>el.removeEventListener('reveal-expert',reveal);},[!!request.host,!!request.participants.length]);
 if(!request.host)return <>{children}</>;
 if(!request.participants.length)return null;
 return <div ref={ref} id={'wf-experts-'+request.id} className="wf-host-experts">
  {actions}
  <TraceCollapsible open={open} onOpenChange={setOpen}>
   <TraceCollapsibleTrigger><TraceLine><TraceTitle>{L('专家分析与执行记录','Expert analysis and execution records')}</TraceTitle><TraceDescription>{request.participants.length}</TraceDescription></TraceLine></TraceCollapsibleTrigger>
   <TraceCollapsibleContent>{open&&children}</TraceCollapsibleContent>
  </TraceCollapsible>
 </div>;
}

export function DiscussionHostReply({requestId,host,participants,children}:{requestId:string;host:DiscussionHost;participants:SpaceRequest['participants'];children?:React.ReactNode}){
 const L=useCopy(),live=['preparing','running','stopping'].includes(host.status),activity=host.activity;
 const [reasoningOpen,setReasoningOpen]=useDraftState('discussion-host-reasoning:'+requestId,false),[stepsOpen,setStepsOpen]=useDraftState('discussion-host-steps:'+requestId,false);
 const previousActivity=useRef({live,id:activity?.id});
 useLayoutEffect(()=>{const previous=previousActivity.current;if(previous.live&&(!live||previous.id!==activity?.id))setReasoningOpen(false);previousActivity.current={live,id:activity?.id};},[live,activity?.id]);
 const labels:Record<string,string>={preparing:L('准备中','Preparing'),running:L('协调中','Coordinating'),'needs-input':L('待你确认','Your input needed'),ready:L('可整理为任务','Ready to shape into tasks'),completed:L('本轮已完成','Round complete'),failed:L('协调未完成','Coordination incomplete'),interrupted:L('已停止','Stopped')};
 const thinking=host.status==='running'&&activity?.phase==='reasoning';
 let phaseLabel:string|undefined;
 if(host.status==='preparing')phaseLabel=L('正在准备','Preparing');
 else if(host.status==='stopping')phaseLabel=L('正在停止','Stopping');
 else switch(activity?.phase){
  case 'retrying': phaseLabel=L('模型连接中断，正在重试…','Model connection interrupted. Retrying…');break;
  case 'planning': phaseLabel=L('正在规划任务与检查项目关系','Planning tasks and checking project relationships');break;
  case 'experts': {
   const started=participants.some(p=>p.runId&&['started','preparing','running','waiting','stopping'].includes(p.status));
   phaseLabel=started?L('等待专家完成分析','Waiting for expert analysis'):L('正在协调专家','Coordinating experts');
   if(!started&&(!participants.length||participants.some(p=>!p.runId&&p.status==='preparing')))phaseLabel=L('正在启动专家','Starting experts');
   break;
  }
  case 'responding': phaseLabel=L('正在整理回复','Preparing a response');break;
  case 'reasoning': phaseLabel=L('思考中','Thinking');break;
 }
 const lastStep=host.steps.at(-1);
 const showStepSweep=host.status==='running'&&!!lastStep&&(!activity||activity.phase==='complete'||
  (activity.phase==='waiting'||activity.phase==='responding')&&lastStep.at>=activity.startedAt);
 const stepSweep=useTraceSweep<HTMLDivElement>(showStepSweep?lastStep.id:undefined);
 return <Message role="region" className="wf-response wf-host-response" aria-label={L('主持人回复','Host response')}>
  <MessageContent><MessageHeader className="wf-speaker-header"><Avatar aria-hidden="true"><AvatarFallback><MessageCircle className="size-4"/></AvatarFallback></Avatar><div className="wf-speaker-name"><strong>{L('主持人','Host')}</strong><span>{host.model||(live?L('正在准备模型','Preparing model'):L('模型信息未记录','Model not recorded'))}</span></div><Badge variant={host.status==='failed'?'destructive':'secondary'}>{host.task?.restarted&&host.status==='completed'?L('新引导已开始','New guide started'):labels[host.status]||host.status}</Badge></MessageHeader>
  {activity?.reasoningCleared&&<small>{L('本轮思考记录已清理','Reasoning for this turn was cleared')}</small>}
  {activity?.reasoning&&!thinking&&<div className="wf-host-trace"><ThinkingWindow key={activity.id} text={activity.reasoning} title={L('查看模型思考','View model reasoning')} live={false} disclosure={{open:reasoningOpen,onOpenChange:setReasoningOpen}}/></div>}
  {!live&&host.steps.length>1&&<ChatDisclosure className="wf-host-trace" open={stepsOpen} onOpenChange={setStepsOpen} heading={<>{L('查看协调过程','View coordination steps')} · {host.steps.length-1}</>}>{stepsOpen&&host.steps.slice(0,-1).map(s=><div key={s.id}><Markdown text={s.text}/></div>)}</ChatDisclosure>}
  {(live?host.steps:host.steps.slice(-1)).map(step=><div key={step.id} data-discussion-answer={step===lastStep&&step.text&&(step.action==='reply'||!live)?step.id:undefined} ref={step===lastStep?stepSweep:undefined}><Markdown text={step.text}/></div>)}
  {live&&<LiveTraceActivity activityId={activity?.id} highlight={!showStepSweep&&host.status!=='stopping'} waiting hasProgress={host.steps.length>0} label={phaseLabel}>
   {thinking&&activity?.reasoning?<ThinkingWindow sweepKey={activity.id} text={activity.reasoning} title="思考中" live disclosure={{open:reasoningOpen,onOpenChange:setReasoningOpen}}/>:null}
  </LiveTraceActivity>}
  {host.error&&<Alert variant="destructive"><AlertDescription>{host.error==='terminated'?L('模型连接中断，本轮回复未完成。','The model connection was interrupted before this reply finished.'):engineErrorText(host.error)}</AlertDescription></Alert>}
  {host.retryPass===undefined&&['failed','interrupted'].includes(host.status)&&<p className="wf-muted">{L('已保留本轮结果。在输入框补充或发送“继续”，主持人会重新评估下一步。','Results are preserved. Add a message or send “continue” to reassess the next step.')}</p>}
  {host.task&&!host.task.restarted&&<p className="wf-muted">{L('计划草稿','Plan draft')} · v{host.task.draftRevision}{host.task.changes&&<> · {L('新增','Added')} {host.task.changes.added.length} · {L('调整','Changed')} {host.task.changes.changed.length} · {L('移除','Removed')} {host.task.changes.removed.length}</>}</p>}
  {host.progress&&<p className="wf-muted">{L('状态查询时间：','Status checked: ')}{new Date(host.progress.observedAt).toLocaleString()} · {L('已验收','Accepted')} {host.progress.nodes.filter(n=>n.accepted).length}/{host.progress.nodes.length}</p>}
  {children}
 </MessageContent></Message>;
}
export function DiscussionQuestions({request,disabled,submit}:{request:SpaceRequest;disabled:boolean;submit(text:string,answers:FormValues):Promise<boolean>}){
 const L=useCopy(),q=request.host!.question!,key='workforce-host-answer:'+request.id+':'+q.requestKey;
 const [collapsed,setCollapsed]=useState(()=>{try{return localStorage.getItem(key+':collapsed')==='true';}catch{return false;}});
 const collapse=(value:boolean)=>{setCollapsed(value);try{localStorage.setItem(key+':collapsed',String(value));}catch{}};
 const [values,setValues]=useState<FormValues>(()=>{try{return JSON.parse(localStorage.getItem(key)||'null')||q.prefill||{};}catch{return q.prefill||{};}}),[errors,setErrors]=useState<Record<string,string>>({}),[sending,setSending]=useState(false);
 useEffect(()=>{try{localStorage.setItem(key,JSON.stringify(values));}catch{}},[key,values]);
 if(collapsed)return <div className="wf-actions"><span className="wf-muted">{L('问题已收起，未提交的回答已保留。','Question collapsed. Unsubmitted answers are preserved.')}</span><Button variant="ghost" size="sm" onClick={()=>collapse(false)}>{L('继续回答','Continue answering')}</Button></div>;
 return <form className="wf-host-questions" onSubmit={e=>{e.preventDefault();if(disabled||sending)return;const missing=Object.fromEntries(q.source.definition.fields.filter(f=>f.required&&!String(values[f.name]??'').trim()).map(f=>[f.name,L('请补充这一项','Complete this field')]));setErrors(missing);if(Object.keys(missing).length)return;setSending(true);const text=q.source.definition.fields.map(f=>f.label+'：'+(f.options?.find(o=>o.value===values[f.name])?.label||values[f.name]||'')).join('\n');void submit(text,values).then(ok=>{if(ok)localStorage.removeItem(key);}).finally(()=>setSending(false));}}>
  <div className="wf-actions"><Button type="button" size="sm" variant="ghost" onClick={()=>collapse(true)}>{L('稍后回答','Answer later')}</Button></div>
  <FormFields fields={q.source.definition.fields} values={values} change={(name,value)=>{setValues(v=>({...v,[name]:value}));setErrors(e=>({...e,[name]:''}));}} errors={errors} locked={disabled||sending}/>
  <div className="wf-host-question-actions"><span className="wf-muted">{L('也可以直接在聊天中补充或调整目标。','You can also reply in chat or revise the goal.')}</span><Button type="submit" disabled={disabled||sending}>{sending?L('正在发送…','Sending…'):L('确认并继续','Confirm and continue')}</Button></div>
 </form>;
}
export function DiscussionBrief({request,requests,createTasks,disabled,actionLabel,onSource}:{request:SpaceRequest;requests:SpaceRequest[];createTasks?():void;disabled?:boolean;actionLabel?:string;onSource?(id:string):void}){
 const L=useCopy(),brief=request.host?.brief;if(!brief)return null;
 const labels={decision:L('用户决定','User decision'),proposal:L('建议（未确认）','Suggestion (unconfirmed)'),question:L('待确认','Open question'),verification:L('待验证','To verify')};
 const sources=[...new Set(brief.items.flatMap(i=>i.sourceIds))],latest=requests.at(-1);
 const jump=(id:string)=>{if(onSource){onSource(id);return;}const r=requests.find(r=>r.id===id||r.followups?.some(f=>f.id===id||f.id+':host'===id)||r.host?.steps.some(step=>step.id===id)||r.participants.some(p=>p.contribution?.id===id||`${r.id}:${p.employeeId}`===id));if(!r)return;const p=r.participants.find(p=>p.contribution?.id===id||`${r.id}:${p.employeeId}`===id);if(p){revealContribution(r,p);return;}const el=document.getElementById('wf-request-'+r.id);const details=el?.closest('details');if(details)details.open=true;el?.scrollIntoView({block:'start'});el?.focus({preventScroll:true});};
 return <section className="wf-host-brief"><h3>{L('当前目标','Current goal')}</h3><p>{brief.goal}</p>{latest?.id!==request.id&&<p className="wf-muted">{L('后续有新讨论，等待主持人更新。','Newer discussion is awaiting consolidation.')}</p>}
  <ul>{brief.items.map(i=><li key={i.id}><Badge variant="outline">{labels[i.kind]}</Badge><p>{i.text}</p><div className="wf-host-sources">{i.sourceIds.map(id=><Button key={id} variant="link" size="sm" onClick={()=>jump(id)}>{L('来源','Source')} {sources.indexOf(id)+1}</Button>)}</div></li>)}</ul>
  {createTasks&&<Button variant="outline" disabled={disabled} onClick={createTasks}>{actionLabel||L('整理为任务','Shape into tasks')}</Button>}
 </section>;
}
