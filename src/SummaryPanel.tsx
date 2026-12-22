import {useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type ReactNode} from 'react';
import {ArrowLeft,ArrowUpRight,BookOpen,CheckCircle2,ChevronDown,ChevronRight,Circle,CircleAlert,CircleHelp,CirclePause,Database,FileDiff,Globe,Link2,ListTodo,LoaderCircle,MessageSquare,PanelRightClose,Plus,Search} from 'lucide-react';
import {Button} from './components/ui/button';
import {AgentAvatar,agentIdentity} from './AnalysisTask';
import {AttachmentPreview} from './ChatAttachments';
import DeliveredFiles from './DeliveredFiles';
import FileTypeIcon from './FileTypeIcon';
import FileResizer from './FileResizer';
import {summaryAgents,summaryChanges,summaryFiles,summarySources,type SummaryAction,type SummarySource} from './conversation-summary';
import type {ConversationTurn} from './conversation-turns';
import {isRunning,runStatus} from './run-status';
import {workerStatus} from './worker-status';
import {composerError} from './model-service-feedback';
import {useToolText} from './ToolText';
import {t} from './i18n';
import type {AgentRun,DeliveredFile,TurnFileChanges} from './types';
import './summary-panel.css';

export interface SummaryHost {
 host:HTMLDivElement|null;
 visible:boolean;
 close(restoreFocus?:boolean):void;
 canBrowseFiles:boolean;
 pending(id:string|null):void;
}
interface Props {
 run:AgentRun;turns:ConversationTurn[];panel:SummaryHost;
 actions:SummaryAction[];handle(action:SummaryAction):void;
 jump(turn:string):void;showError():void;
 openFile?(file:DeliveredFile):void;
 openChanges(changes:TurnFileChanges):void;
 openReference?(href:string):void;
 attach?():Promise<boolean>;quote?(file:DeliveredFile):void;
 earlier?:()=>Promise<void>;loading:boolean;historyError:string;
}
type Tool=AgentRun['tools'][number];
const sourceLabels={upload:'用户上传',project:'项目文件',knowledge:'知识库',web:'网页',business:'业务查询'};
const statusLabels:Record<string,string>={pending:'排队中',running:'进行中',waiting:'等待输入',inProgress:'进行中',completed:'已完成',failed:'失败',interrupted:'已停止'};

function Group({title,extra,children}:{title:string;extra?:ReactNode;children:ReactNode}){
 const [open,setOpen]=useState(true);
 return <section aria-label={title}>
  <div className="summary-label">
   <button aria-expanded={open} onClick={()=>setOpen(!open)}>{title}{open?<ChevronDown/>:<ChevronRight/>}</button>
   {extra}
  </div>
  {open&&children}
 </section>;
}

function Progress({run,turn}:{run:AgentRun;turn?:ConversationTurn}){
 const [expanded,setExpanded]=useState<boolean>();
 const active=isRunning(run),steps=turn?.plan?.steps||[];
 const count=steps.filter(step=>step.status==='completed').length;
 const completed=steps.length>0&&steps.length===count&&run.status==='completed';
 const show=expanded??!completed;
 const currentIndex=steps.findIndex(step=>step.status==='inProgress');
 const start=expanded||steps.length<=5?0:Math.max(0,Math.min(currentIndex-2,steps.length-5));
 const paused=workerStatus(run)||(run.retrying?t('正在重试'):run.status==='waiting'?t('等待操作'):run.status==='stopping'?t('正在停止'):'');
 if(!active&&!steps.length)return null;
 return <Group title={t('本轮进度')} extra={steps.length>0&&<span>{count} / {steps.length}</span>}>
  {active&&(paused||!steps.length||currentIndex<0)&&<div className="summary-step">{paused?<CirclePause/>:<LoaderCircle className="motion-safe:animate-spin"/>}{paused||t(runStatus[run.status])}</div>}
  {completed&&<button className="summary-row" aria-expanded={show} onClick={()=>setExpanded(!show)}><CheckCircle2/><span className="summary-cut">{t('全部完成')}</span>{show?<ChevronDown/>:<ChevronRight/>}</button>}
  {show&&steps.slice(start,expanded?undefined:start+5).map((step,index)=>{
   const done=step.status==='completed',current=step.status==='inProgress';
   const live=current&&active&&!paused;
   const Icon=done?CheckCircle2:live?LoaderCircle:current?(run.status==='failed'?CircleAlert:CirclePause):Circle;
   const label=done?'已完成':live?'进行中':current?(active?'已暂停':'未确认完成'):'待处理';
   return <div className={'summary-step '+(done?'done':current?'current':'')} key={start+index}>
    <Icon aria-label={t(label)} role="img" className={live?'motion-safe:animate-spin':''}/>
    <span>{step.step}</span>
   </div>;
  })}
  {!completed&&steps.length>5&&<button className="summary-row secondary" aria-expanded={!!expanded} onClick={()=>setExpanded(!expanded)}>{expanded?t('收起显示'):t('展开全部')+' ('+steps.length+')'}</button>}
 </Group>;
}

function Avatar({tool}:{tool:Tool}){
 const agent=agentIdentity(tool);
 return <AgentAvatar name={agent.name} variant={agent.avatar}/>;
}
function AgentDetails({tool,jump}:{tool:Tool;jump():void}){
 const detail=useToolText({toolId:tool.historyItemKey??tool.id,text:tool.detail,preview:tool.detailPreview,version:tool.detailVersion},true);
 return <section>
  <div className="summary-row"><Avatar tool={tool}/><strong className="summary-cut">{agentIdentity(tool).name}</strong><small>{t(statusLabels[tool.status]||tool.status)}</small></div>
  {tool.analysisTask&&<p>{tool.analysisTask}</p>}
  {tool.historyCleared?<p>{t('过程记录已清理')}</p>:<><p className="whitespace-pre-wrap">{detail.text}</p>{detail.controls}</>}
  <button className="summary-row secondary" onClick={jump}><MessageSquare/>{t('定位到对话')}</button>
 </section>;
}
function agentCounts(agents:Tool[]){
 const counts=new Map<string,number>();
 for(const tool of agents){
  const label=t(statusLabels[tool.status]||tool.status);
  counts.set(label,(counts.get(label)||0)+1);
 }
 return [...counts].sort(([a],[b])=>Number(a===t('已完成'))-Number(b===t('已完成'))).map(([label,n])=>n+' '+label).join(' · ');
}
function SourceRow({source,jump,openReference}:{source:SummarySource;jump():void;openReference?:Props['openReference']}){
 const {name,path,kind}=source;
 const Icon=kind==='knowledge'?BookOpen:kind==='business'?Database:null;
 const preview=kind==='upload'&&/\.(pdf|xlsx?|png|jpe?g|gif|webp|avif|bmp|ico)$/i.test(path);
 const button=<button className="summary-row" title={path} onClick={preview?undefined:kind==='project'&&openReference?()=>openReference(encodeURIComponent(path)):jump}>
  {Icon?<Icon/>:<FileTypeIcon name={name}/>}<span className="summary-cut">{name}</span>
 </button>;
 return <div className="summary-file">
  {kind==='web'?<a className="summary-row" title={path} href={path} target="_blank" rel="noopener noreferrer"
   onClick={e=>{if(window.desktop?.openLink){e.preventDefault();void window.desktop.openLink(path).catch(jump);}}}>
   <Globe/><span className="summary-cut">{name}</span><ArrowUpRight/>
  </a>:preview?<AttachmentPreview file={{name,path}} trigger={button}/>:button}
  {(preview||kind==='web'||kind==='project'&&openReference)&&<button className="icon-button" title={t('定位到对话')} aria-label={t('定位到对话')+' '+name} onClick={jump}><MessageSquare size={15}/></button>}
 </div>;
}
const widthKey='ambleloft.summary.width';
function savedWidth(){
 try{return Math.max(300,Math.min(440,Number(localStorage.getItem(widthKey))||340));}catch{return 340;}
}

export default function SummaryPanel({run,turns,panel,actions,handle,jump,showError,openFile,openChanges,openReference,attach,quote,earlier,loading,historyError}:Props){
 const [width,setWidth]=useState(savedWidth);
 const [page,setPage]=useState<'home'|'agents'|'sources'|'files'>('home');
 const [selected,setSelected]=useState('');
 const [query,setQuery]=useState('');
 const [expanded,setExpanded]=useState(false);
 const [error,setError]=useState('');
 const [picking,setPicking]=useState(false);
 const root=useRef<HTMLDivElement>(null),body=useRef<HTMLDivElement>(null);
 const previous=useRef<{el:HTMLElement;top:number}[]>([]);
 const restore=useRef<HTMLElement|null>(null);
 const [overlay,setOverlay]=useState(false);
 const latest=turns.at(-1);
 const turnKey=latest?.user.historyItemKey??latest?.user.id;
 const agents=useMemo(()=>summaryAgents(latest),[latest]);
 const agent=agents.find(a=>a.id===selected);
 const changes=useMemo(()=>summaryChanges(run,latest),[run.fileChanges,run.cwd,latest]);
 const files=useMemo(()=>summaryFiles(run,turns),[run.cwd,turns]);
 const sources=useMemo(()=>summarySources(run,turns,files),[run.cwd,run.remote,run.projectId,turns,files]);
 const home=page==='home';
 useLayoutEffect(()=>{
  const parent=root.current?.parentElement?.closest('.workspace-content');
  if(!parent)return;
  const check=()=>setOverlay(parent.clientWidth<width+500);
  const observer=new ResizeObserver(check);observer.observe(parent);check();
  return ()=>observer.disconnect();
 },[width]);
 useLayoutEffect(()=>{
  if(!panel.visible)return;
  const focus=restore.current;
  if(focus?.isConnected)focus.focus({preventScroll:true});
  else root.current?.querySelector<HTMLElement>('header button')?.focus({preventScroll:true});
 },[panel.visible]);
 useEffect(()=>{
  setExpanded(false);
  if(page==='agents'){setSelected('');setPage('home');previous.current=[];}
 },[turnKey]);
 const leaveOverlay=()=>{if(overlay)panel.close(false);};
 const locate=(turn:string)=>{leaveOverlay();jump(turn);};
 const enter=(next:typeof page,tool?:Tool)=>{
  previous.current.push({el:document.activeElement as HTMLElement,top:body.current?.scrollTop||0});
  setPage(next);setSelected(tool?.id||'');setQuery('');
  if(body.current)body.current.scrollTop=0;
  requestAnimationFrame(()=>root.current?.querySelector<HTMLElement>(next==='sources'?'input':'header button')?.focus());
 };
 const back=()=>{
  if(home){panel.close();return;}
  if(selected)setSelected('');else setPage('home');
  const item=previous.current.pop();
  requestAnimationFrame(()=>{
   if(body.current)body.current.scrollTop=item?.top||0;
   if(item?.el.isConnected&&item.el.getClientRects().length)item.el.focus({preventScroll:true});
   else root.current?.querySelector<HTMLElement>('header button')?.focus({preventScroll:true});
  });
 };
 const failed=run.status==='failed'||run.status==='interrupted';
 const pending=actions.length>0&&<section className="summary-notice">
  <strong><CircleHelp/>{t('待你处理')}</strong>
  {actions.slice(0,expanded?undefined:1).map(item=><div key={item.kind+':'+item.id}>
   <p>{item.label}</p>
   <Button size="sm" onClick={()=>{leaveOverlay();handle(item);}}>{item.action}<ArrowUpRight/></Button>
  </div>)}
  {actions.length>1&&<button className="summary-row secondary" onClick={()=>setExpanded(!expanded)}>{expanded?t('收起显示'):t('查看全部')+' ('+actions.length+')'}</button>}
 </section>;
 const history=earlier&&<div className="summary-history">
  <small>{t('仅显示已加载的记录')}</small>
  <Button size="sm" variant="ghost" disabled={loading} onClick={()=>void earlier()}>{t(loading?'正在加载…':'加载更早的对话')}</Button>
  {historyError&&<p role="alert">{historyError}</p>}
 </div>;
 const fileList=(list:DeliveredFile[])=><DeliveredFiles runId={run.id} files={list} openFile={openFile} summary={{
  jump:file=>{const turn=turns.find(item=>item.user.id===file.turnKey);if(turn)locate(turn.user.historyItemKey??turn.user.id);},
  quote:quote?file=>{leaveOverlay();quote(file);}:undefined,
 }}/>;
 const sourceRow=(source:SummarySource)=><SourceRow key={source.key} source={source} jump={()=>locate(source.turn)} openReference={openReference}/>;
 const progress=<Progress key={turnKey} run={run} turn={latest}/>;
 const empty=!pending&&!failed&&!isRunning(run)&&!latest?.plan?.steps.length&&!files.length&&!changes.length&&!sources.length&&!agents.length;
 const matching=page!=='sources'?[]:sources.filter(s=>[s.name,s.path,t(sourceLabels[s.kind])].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const add=attach&&<button className="icon-button" title={t('添加资料到输入框')} aria-label={t('添加资料到输入框')} disabled={picking} onClick={async()=>{
  setPicking(true);setError('');
  try{if(await attach())leaveOverlay();}catch(e){setError(composerError(e));}finally{setPicking(false);}
 }}><Plus size={18}/></button>;
 const title=t(home?'摘要':page==='sources'?'全部来源':page==='files'?'输出内容':agent?'子代理详情':'子代理');
 return <>
  {overlay&&<button className="summary-shade" aria-label={t('收起摘要')} onClick={()=>panel.close()} tabIndex={-1}/>}
  <div ref={root} className={'summary-slot'+(overlay?' overlay':'')} style={{'--file-panel-width':width+'px'} as CSSProperties}
   onFocusCapture={e=>{if(root.current?.contains(e.target))restore.current=e.target;}}
   onKeyDown={e=>{if(e.key==='Escape'&&!e.defaultPrevented&&e.target instanceof Node&&root.current?.contains(e.target)){e.stopPropagation();back();}}}>
   <FileResizer kind="summary" value={width} change={value=>{setWidth(value);try{localStorage.setItem(widthKey,String(value));}catch{/* Session-only width. */}}}/>
   <aside id="conversation-summary" aria-label={t('摘要')}>
    <header>
     {!home&&<button className="icon-button" onClick={back} aria-label={t('返回')}><ArrowLeft size={18}/></button>}
     <strong>{title}</strong>
     <button className="icon-button" aria-label={t('关闭摘要')} title={t('关闭摘要')} onClick={()=>panel.close()}><PanelRightClose size={18}/></button>
    </header>
    <div className="summary-body" ref={body}>
     <div hidden={!home}>
      {pending}
      {failed&&<section className="summary-notice">
       <strong><CircleAlert/>{t(runStatus[run.status])}</strong>
       {run.error&&<p>{composerError(run.error).slice(0,180)}</p>}
       <Button size="sm" variant="outline" onClick={()=>{leaveOverlay();showError();}}>{t('查看对话')}<ArrowUpRight/></Button>
      </section>}
      {empty&&<div className="summary-empty"><ListTodo/><strong>{t('暂无摘要')}</strong><p>{t('有任务进度、输出内容或来源时，会显示在这里。')}</p>{add}</div>}
      {(isRunning(run)||failed)&&progress}
      {files.length>0&&<Group title={t('输出内容')}>{fileList(files.slice(0,3))}
       {files.length>3&&<button className="summary-row secondary" onClick={()=>enter('files')}>{t('查看全部')} ({files.length})<ChevronRight/></button>}
      </Group>}
      {changes.length>0&&<Group title={t('本轮变更')}>{changes.map(batch=>
       <button key={batch.turnKey} className="summary-row" onClick={()=>openChanges(batch)}><FileDiff/><span className="summary-cut">{batch.files.length} {t('个文件')}</span>
        {batch.files.every(f=>f.additions!=null&&f.deletions!=null)&&<><span className="diff-added">+{batch.files.reduce((n,f)=>n+f.additions!,0)}</span><span className="diff-deleted">−{batch.files.reduce((n,f)=>n+f.deletions!,0)}</span></>}<ChevronRight/>
       </button>)}</Group>}
      {agents.length>0&&<Group title={t('子代理')}>
       <button className="summary-row" onClick={()=>enter('agents')}><span className="summary-avatars">{agents.slice(0,4).map(a=><Avatar key={a.id} tool={a}/>)}</span>
        <span className="grow">{agentCounts(agents)}</span><ChevronRight/></button>
      </Group>}
      {!isRunning(run)&&!failed&&progress}
      {sources.length>0&&<Group title={t('来源')} extra={add}>
       {sources.slice(0,2).map(sourceRow)}
       {(sources.length>2||sources.some(source=>source.excerpt))&&<button className="summary-row secondary" onClick={()=>enter('sources')}><Link2/>{t('查看全部来源')} ({sources.length})</button>}
      </Group>}

     </div>
     {page==='agents'&&(agent?<AgentDetails tool={agent} jump={()=>{if(turnKey)locate(turnKey);}}/>:agents.map(tool=>
      <button className="summary-row" key={tool.id} onClick={()=>enter('agents',tool)}><Avatar tool={tool}/><span className="summary-cut">{agentIdentity(tool).name}</span><small>{t(statusLabels[tool.status]||tool.status)}</small><ChevronRight/></button>))}
     {page==='sources'&&<>
      <label className="summary-search"><Search size={16}/><input type="search" aria-label={t('搜索来源')} placeholder={t('搜索来源')} value={query} onChange={e=>setQuery(e.target.value)}/></label>
      {!matching.length&&<p>{t('没有匹配的来源')}</p>}
      {Object.entries(sourceLabels).map(([key,label])=>{
       const rows=matching.filter(s=>s.kind===key);
       return rows.length?<Group title={t(label)} key={key}>{rows.map(source=><div key={source.key}>{sourceRow(source)}
        {source.excerpt&&<p className="summary-excerpt">{source.excerpt}</p>}

       </div>)}</Group>:null;
      })}
     </>}
     {page==='files'&&fileList(files)}
     {error&&<p role="alert">{error}</p>}
     {page!=='agents'&&history}
    </div>
   </aside>
  </div>
 </>;
}
