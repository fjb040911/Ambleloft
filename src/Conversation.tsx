import {WorkspaceSelections,WorkspaceEvidence} from './WorkspaceComposer';
import {WorkspaceRecommendation} from './WorkspaceRecommendation';
import {useWorkspaceExperts} from './WorkspaceExpertPicker';
import {Badge as EventBadge} from './components/ui/badge';
import SummaryPanel,{type SummaryHost} from './SummaryPanel';
import {summaryActions} from './conversation-summary';
import {blocksImageSend,mergeAttachments} from './message-attachments';
import {useConfirm} from './Confirmation';
import {composerError,modelServiceConfirmation} from './model-service-feedback';
import ComposerErrorNotice from './ComposerErrorNotice';
import {readReading,saveReading} from './conversation-view-state';
import {useComposerReceipt} from './useComposerReceipt';
import {useDraftState,restoreComposerOptions} from './useDraftState';
import MessageBody from './MessageBody';
import WeKnoraAnswer,{isWeKnoraCitationEnvelope,WeKnoraEvidenceUnavailable} from './WeKnoraAnswer';
import {ProcessDisclosureScope} from './process-disclosure';
import {ChatFileProvider} from './ChatFileMenu';
import {RunDetailsContext} from './ToolText';
import {InvestigationDetails} from './Investigation';
import {useExpertChat,ExpertRecipient,ExpertTranscript} from './ExpertChat';
import {isConversationMessage,isCompletedPlan} from './conversation-message';
import RunDiagnosticsButton from './RunDiagnosticsButton';
import RenderErrorBoundary from './RenderErrorBoundary';
import UserMessage from './UserMessage';
import TaskRequestSurface from './TaskRequestSurface';
import ComposerAttachments from './ComposerAttachments';
import {TraceDescription} from './components/ui/trace';
import {Message,MessageContent} from './components/ui/message';
import {answerScrollMotion,streamAnswerMotion} from './answer-scroll-motion';
import {beginSendScroll,beginWindowedSendScroll,rememberSendOrigin} from './send-scroll';
import PendingMessage from './PendingMessage';
import {unwrapInputResult} from './input-action-result';
import {Button} from './components/ui/button';
import ApprovalCard from './ApprovalCard';
import ConversationViewport from './ConversationViewport';
import {MessageScrollerProvider,MessageScrollerItem,MessageScrollerButton,useMessageScroller,useMessageScrollerVisibility} from './components/ui/message-scroller';
import {createPortal,flushSync} from 'react-dom';
import {turnGap,turnOverscan,useTurnWindow} from './useTurnWindow';
import {captureTurnScrollAnchor,restoreTurnScrollAnchor} from './turn-scroll-anchor';
import SupplementalInputDock from './SupplementalInputDock';
import {PersistentInputRecord} from './InputProcessRecord';
import {workerStatus} from './worker-status';
import { t, useLanguage } from './i18n';
import { Component, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode, type RefObject } from 'react';
import { ChevronUp } from 'lucide-react';
import SkillTags from './SkillTags';
import ModelStatus from './ModelStatus';
import PermissionStatus from './PermissionStatus';
import {WorkspaceExpertLabel} from './WorkspaceExpertPicker';
import ComposerControls, {type ComposerOptions} from './ComposerControls';
import type { ProviderCatalog, AgentRun, TurnTiming } from './types';
import Markdown from './Markdown';
import TurnActions from './TurnActions';
import { conversationTurns, type ConversationTurn } from './conversation-turns';
import {TurnProgress} from './ProcessPanel';
import TurnFiles from './TurnFiles';
import TurnNavigation from './TurnNavigation';
import TaskForms, {useTaskForms} from './TaskForms';
import {mergeHistory,groupByTurn,retainRunHistory} from './conversation-data';
import ChatComposer from './ChatComposer';
import {CreationGuide} from './CreationGuide';
import InputDeliveryPanel,{useInputDeliveries} from './InputDeliveryPanel';
import {interruptedQuestion} from '../core/inputs/interrupted-question.mjs';
import TaskAppCard from './TaskAppCard';
import OfficeSession from './OfficeSession';

import {isRunning,runStatus} from './run-status';
export {isRunning,runStatus} from './run-status';
function Duration({ timing }: { timing: TurnTiming }) {
  if (!timing.outcome) return null;
  const seconds = typeof timing.durationMs === 'number' && Number.isFinite(timing.durationMs) ? Math.max(0, Math.floor(timing.durationMs / 1000)) : null;
  return <TraceDescription className="trace-duration inline-flex items-center gap-2"><span>{seconds === null ? t("用时未完整记录") : <>{t("用时")} {Math.floor(seconds / 60)} {t("分")} {seconds % 60} {t("秒")}</>}{timing.outcome === 'failed' ? t(" · 执行失败") : timing.outcome === 'interrupted' ? t(" · 已中断") : ''}</span></TraceDescription>;
}
const previousTurnPeek=14;
const windowThreshold=24;
function ConversationBody({ summary,onNewProjectTask,composerView,providerEntry,providerProject,workspaceExpertNotice,onOptionsChange,autoOpenPending=true,inputsInPanel=false,reworkMode=false,onFollowingChange, visible = true, floatingHost, run, send, stop, approve, submitting, catalog, openSettings, openFile, openReference, openChanges, embedded = false, embeddedPrompt, actionsOnly = false, hidePendingActions = false, refreshRun, selectedInput, onOpenInput }: {
  summary?:SummaryHost;
  onNewProjectTask?:()=>void;
  composerView?:import('./WorkspaceComposer').WorkspaceMenu['view'];
  providerEntry?:import('./types').ExtensionSnapshot['installed'][number];
  providerProject?:import('./types').Project;
  workspaceExpertNotice?:string;
  onOptionsChange?(options:ComposerOptions):void;
  autoOpenPending?:boolean;
  // Form placement varies by host; approval review always uses the shared surface.
  inputsInPanel?:boolean;
  reworkMode?:boolean;
  onFollowingChange(following:boolean):void;
  embedded?:boolean;
  actionsOnly?:boolean;
  hidePendingActions?:boolean;
  refreshRun?():void;
  selectedInput?:{id:string;key:number};
  onOpenInput?(id:string):void;
  embeddedPrompt?:string;
  openChanges(changes:import('./types').TurnFileChanges):void;
  visible?:boolean;
  floatingHost?:HTMLElement|null;
  openReference?(path:string):void;
  openFile?(file: import('./types').DeliveredFile): void;
  run: AgentRun; send(prompt: string,options:ComposerOptions): Promise<void>; catalog:ProviderCatalog;openSettings(section:string):void; stop(): void;
  approve(id: string, decision: 'accept' | 'decline',remember?:boolean): Promise<void>; submitting: boolean;
}) {
  const language=useLanguage();
  const confirm=useConfirm();
  const [savedOptions,setOptions,optionsStorageError]=useDraftState<ComposerOptions>('run:'+run.id+':options',{providerId:run.providerId||catalog.providers.find(p=>p.baseUrl===run.baseUrl)?.id,model:run.model,permission:run.permission||'default'},restoreComposerOptions);
  const defaultService=catalog.providers.find(p=>p.id===catalog.defaultId);
  const legacyFallback=!run.providerId && !!catalog.legacyDefaultRuns?.includes(run.id);
  const followsDefault=savedOptions.followDefaultProvider ?? (run.followDefaultProvider || legacyFallback || !!(run.providerId && catalog.removedIds?.includes(run.providerId)));
  const inheritModel=followsDefault || !!(savedOptions.providerId && catalog.removedIds?.includes(savedOptions.providerId));
  const options=useMemo(()=>inheritModel?{...savedOptions,providerId:defaultService?.id,model:defaultService?.model,followDefaultProvider:true}:savedOptions,
    [inheritModel,savedOptions,defaultService?.id,defaultService?.model]);
  useEffect(()=>{onOptionsChange?.(options);},[options,onOptionsChange]);
  const [prompt, setPrompt, draftStorageError] = useDraftState('run:'+run.id+':text',''); const [pending,setPending]=useState<{id:string;decision:'accept'|'decline'}|null>(null);
  const receipt=useComposerReceipt('run:'+run.id,r=>{setPrompt(current=>current===r.text?current:[r.text,current].filter(Boolean).join('\n\n'));setOptions(current=>({...current,workspaceInput:current.workspaceInput??r.options.workspaceInput,attachments:[...(r.options.attachments||[]),...(current.attachments||[])].filter((f,i,a)=>a.findIndex(x=>x.path===f.path)===i),selectedSkillIds:[...new Set([...(r.options.selectedSkillIds||[]),...(current.selectedSkillIds||[])])]}));},(_,r)=>{if(r)setOptions(current=>({...current,workspaceInput:undefined,attachments:current.attachments?.filter(f=>!r.options.attachments?.some(sent=>sent.path===f.path)),selectedSkillIds:current.selectedSkillIds?.filter(id=>!r.options.selectedSkillIds?.includes(id))}));});
  const approvalLock=useRef(false);const [approvalError,setApprovalError]=useState<{id:string;message:string}|null>(null);
  const [officeRun,setOfficeRun]=useState<string|null>(null);
  const [recentOpen,setRecentOpen]=useState(false),[pendingOpen,setPendingOpen]=useState(false);
  const [modelBusy,setModelBusy]=useState(false);
  useEffect(()=>{setOptions(current=>({...current,model:run.model,providerId:run.providerId||current.providerId,followDefaultProvider:undefined,confirmProviderChange:false,confirmedProviderBaseUrl:undefined}));},[run.id,run.model,run.providerId,run.followDefaultProvider]);
  const changeModel=async(next:ComposerOptions)=>{if(modelBusy)return;setModelBusy(true);try{const result=await window.desktop!.switchRunModel!({runId:run.id,providerId:next.providerId!,model:next.model!,confirmProviderChange:next.confirmProviderChange,confirmedProviderBaseUrl:next.confirmedProviderBaseUrl});if(result.state==='failed')return;if(!['applied','configured'].includes(result.state))throw Error(result.error||'模型未确认生效');setOptions(current=>({...current,model:next.model,providerId:next.providerId}));}finally{setModelBusy(false);}};
  const [permissionBusy,setPermissionBusy]=useState(false);
  useEffect(()=>{setOptions(current=>({...current,permission:run.permission||'default'}));},[run.id,run.permission]);
  const changePermission=async(permission:'default'|'full')=>{if(permissionBusy)return;setPermissionBusy(true);try{const result=await window.desktop!.switchRunPermission!({runId:run.id,permission,confirmed:permission==='full'});if(!['applied','configured'].includes(result.state))throw Error(result.error||'权限未确认生效');setOptions(current=>({...current,permission}));}finally{setPermissionBusy(false);}};
  const [sendError,setSendError]=useState('');
  const sendNotice=sendError&&<ComposerErrorNotice message={sendError} dismiss={()=>setSendError('')}/>;
  const [referenceError,setReferenceError]=useState('');
  const openReferenceFile=useCallback((href:string)=>{
    setReferenceError('');
    if(openReference){openReference(href);return;}
    let path=href.split('#')[0];try{path=decodeURIComponent(path);}catch{}
    const desktop=window.desktop;
    if(!run.projectId && desktop?.downloadArtifact){
      void desktop.downloadArtifact({runId:run.id,path}).catch(error=>setReferenceError(composerError(error)));
    }else if(run.projectId && desktop?.projectFiles){
      const root=(run.remote?.path||run.cwd||'').replace(/\\/g,'/').replace(/\/$/,'')+'/';
      const normalized=path.replace(/\\/g,'/');
      void desktop.projectFiles.open({projectId:run.projectId,runId:run.id,path:normalized.startsWith(root)?normalized.slice(root.length):normalized}).catch(error=>setReferenceError(composerError(error)));
    }else setReferenceError(t('请在桌面应用中查看文件'));
  },[openReference,run.id,run.projectId,run.cwd,run.remote?.path]);
  const scroll = useRef<HTMLDivElement>(null);
  const {scrollToEnd,scrollToMessage,scrollToStart}=useMessageScroller();
  const readingRecovery=useRef(readReading(run.id));
  const following=useRef(readingRecovery.current?.following!==false);
  const returnToLatestUntil=useRef(0);
  const sendScroll=useRef<ReturnType<typeof beginSendScroll | typeof beginWindowedSendScroll>>(undefined);
  useLayoutEffect(()=>()=>sendScroll.current?.cancel(),[visible,run.id]);
  const answerAnchor=useRef<{id:string;offset:number|null;motion?:ReturnType<typeof answerScrollMotion>;stream?:ReturnType<typeof streamAnswerMotion>}|null>(null);
  const cancelReturnToLatest=()=>{
    if(sendScroll.current?.active()){
      sendScroll.current.cancel();
      following.current=false;onFollowingChange(false);
    }
    returnToLatestUntil.current=0;answerAnchor.current=null;
  };
  const visibleRef=useRef(visible);visibleRef.current=visible;
  useLayoutEffect(()=>{visibleRef.current=visible;return()=>{visibleRef.current=false;};},[visible]);
  const savedTop=useRef(readingRecovery.current?.top||0);
  const active = !run.saveIssue && isRunning(run);
  const currentProviderId=run.providerId||catalog.providers.find(p=>p.baseUrl===run.baseUrl)?.id;
  const officeProvider=catalog.providers.find(p=>p.id===(options.providerId||currentProviderId));
  const officeModel=options.model||run.model;
  const modelPending=active&&!window.desktop?.switchRunModel&&(options.model!==run.model||options.providerId!==currentProviderId);
  const [olderPage,setOlder]=useState<AgentRun|null>(null);
  const older=olderPage?.id===run.id&&olderPage.historyGeneration===run.historyGeneration?olderPage:null;
  const historyKey=JSON.stringify([run.id,run.historyGeneration]);
  const historyKeyRef=useRef(historyKey);historyKeyRef.current=historyKey;
  useEffect(()=>{setOlder(null);setHistoryError('');setLoadingHistory(false);},[historyKey]);
  const [loadingHistory,setLoadingHistory]=useState(false);
  const [historyError,setHistoryError]=useState('');
  const merged=useMemo(()=>older?{...run,
    taskApps:mergeHistory(older.taskApps,run.taskApps,a=>a.id),
    fileChanges:mergeHistory(older.fileChanges,run.fileChanges,a=>a.turnKey),
    messages:mergeHistory(older.messages,run.messages,a=>a.historyItemKey??a.id),
    tools:mergeHistory(older.tools,run.tools,a=>a.historyItemKey??a.id),
    plans:mergeHistory(older.plans,run.plans,a=>a.turnKey),
    artifacts:mergeHistory(older.artifacts,run.artifacts,a=>a.id),
  }:run,[run,older]);
  const previousTurns=useRef(new Map<string,ConversationTurn>());
  const turns = useMemo(()=>{
   const next=actionsOnly?[]:conversationTurns(merged);
   const retained=next.map(turn=>{const previous=previousTurns.current.get(turn.user.historyItemKey??turn.user.id);return previous&&sameTurn(previous,turn)?previous:turn;});
   previousTurns.current=new Map(retained.map(turn=>[turn.user.historyItemKey??turn.user.id,turn]));return retained;
  },[merged,actionsOnly]);
  const turnIds=useMemo(()=>turns.map(turn=>turn.user.historyItemKey??turn.user.id),[turns]);
  const [pendingMessage,setPendingMessage]=useState<{id:string;text:string;attachments?:ComposerOptions["attachments"];ids:Set<string>;newTurn:boolean}|null>(null);
  const sentMessage=pendingMessage&&run.messages.find(message=>{
    if(message.role!=='user'||pendingMessage.ids.has(message.id))return false;
    if(message.composerRequest)return message.composerRequest.id===pendingMessage.id;
    // Older projections only identify newly appended user turns by message ID.
    return !message.formSubmissionId&&!message.userInputId;
  });
  const initialWindowHeights=useRef<Map<string,number>|undefined>(undefined);
  const windowed=!floatingHost&&turns.length+(pendingMessage?.newTurn&&!sentMessage?1:0)>windowThreshold;
  const windowRef=useRef<TurnWindowHandle|null>(null);
  const [selection]=useState(createTurnSelection);
  const forms=useTaskForms(run.id);
  const formsByTurn=useMemo(()=>groupByTurn(forms),[forms]);
  const latestTurnId=turns.at(-1)?.user.id;
  const dockedForms=useMemo(()=>{
    if(!latestTurnId||embedded||run.archivedAt)return [];
    return (formsByTurn.get(latestTurnId)||[]).filter(flow=>flow.status==='editing' && 'steps' in flow.template);
  },[latestTurnId,embedded,run.archivedAt,formsByTurn]);
  const appsByTurn=useMemo(()=>{
    // Live snapshots can retain an older immutable history page. Derive the
    // active group from the merged timeline, including any loaded prefix.
    const apps=merged.taskApps||[],latest=new Map<string,string>();
    for(const app of apps)if(app.surfaceGroup)latest.set(app.surfaceGroup,app.id);
    const moved=new Map<string,string>();
    for(const message of merged.messages)if(message.taskEvent?.appId)moved.set(message.taskEvent.appId,message.id);
    return groupByTurn(apps.map(app=>{
      const item=!app.resourceUri.startsWith('a2ui:')&&moved.has(app.id)?{...app,turnKey:moved.get(app.id)!}:app;
      return app.surfaceGroup&&latest.get(app.surfaceGroup)!==app.id?{...item,superseded:true}:item;
    }));
  },[merged.taskApps,merged.messages]);
  const before=older?older.historyBefore:run.historyBefore;
  const loadOlder=async()=>{
   if(!before||!window.desktop?.getRunPage||loadingHistory)return;
   setLoadingHistory(true);setHistoryError('');
   try{const page=await window.desktop.getRunPage({id:run.id,before});
    if(historyKey!==historyKeyRef.current||run.historyGeneration!==page.historyGeneration)return;
    if(!following.current&&!readingRecovery.current){
     const anchor=windowed?windowRef.current?.read():undefined;
     readingRecovery.current=anchor?{...anchor,top:scroll.current?.scrollTop||0,following:false}:readReading(run.id);
    }
    setOlder(previous=>previous&&previous.id===page.id&&previous.historyGeneration===page.historyGeneration?{...page,taskApps:[...(page.taskApps||[]),...(previous.taskApps||[])],fileChanges:[...(page.fileChanges||[]),...(previous.fileChanges||[])],messages:[...page.messages,...previous.messages],tools:[...page.tools,...previous.tools],plans:[...(page.plans||[]),...(previous.plans||[])],artifacts:[...(page.artifacts||[]),...(previous.artifacts||[])]}:page);}catch(e){if(historyKey===historyKeyRef.current)setHistoryError((e as Error).message);}finally{if(historyKey===historyKeyRef.current)setLoadingHistory(false);}
  };
  const trackScroll = (fromScroll=false) => {
    const el=scroll.current;
    if(!visibleRef.current||!el?.clientHeight)return;
    const sending=windowed&&sendScroll.current?.active();
    // sync can mount older rows synchronously. Release following first so the
    // very first upward scroll gets a reading anchor. Ignore page shrinkage
    // during a send and delayed scroll events after streamed content grows.
    if(!readingRecovery.current&&!sending){
      if(answerAnchor.current?.offset==null&&el.scrollHeight-el.scrollTop-el.clientHeight<60)following.current=true;
      else if(performance.now()>=returnToLatestUntil.current&&el.scrollTop<savedTop.current)following.current=false;
    }
    if(windowed)windowRef.current?.sync(fromScroll);
    if(readingRecovery.current)return;
    savedTop.current=el.scrollTop;
    if(sending)return;
    onFollowingChange(following.current);
    if(following.current){
      const turnId=turns.at(-1)?.user.id;
      if(turnId)saveReading(run.id,{turnId,offset:0,top:el.scrollTop,following:true});
      return;
    }
    if(windowed){
      const anchor=windowRef.current?.read();
      if(anchor)saveReading(run.id,{...anchor,top:el.scrollTop,following:false});
      return;
    }
    const top=el.getBoundingClientRect().top,anchor=[...el.querySelectorAll<HTMLElement>('[data-turn-id]')].find(node=>node.getBoundingClientRect().bottom>top);
    if(anchor)saveReading(run.id,{turnId:anchor.dataset.turnId!,offset:anchor.getBoundingClientRect().top-top,top:el.scrollTop,following:false});
  };
  const trackScrollRef=useRef(trackScroll);trackScrollRef.current=trackScroll;
  const windowChanged=useCallback(()=>trackScrollRef.current(),[]);
  const jumpTurn=(id:string)=>{
    cancelReturnToLatest();
    readingRecovery.current=null;following.current=false;onFollowingChange(false);
    if(windowed){
      scrollToStart({behavior:'instant'});
      windowRef.current?.goTo(id,14);
    }else scrollToMessage(id,{align:'start',scrollMargin:0,behavior:'instant'});
  };
  const jump=()=>{if(visibleRef.current)scrollToEnd({behavior:'instant'});};
  useLayoutEffect(()=>{
    if(!visible)return;
    if(following.current){
      scrollToEnd({behavior:'instant'});
      savedTop.current=scroll.current?.scrollTop??0;
    }
    else if(scroll.current)scroll.current.scrollTop=savedTop.current;
  },[visible,floatingHost,recentOpen,scrollToEnd]);
  useLayoutEffect(()=>{
    const saved=readingRecovery.current;if(!visible||!saved)return;
    if(saved.following){readingRecovery.current=null;return;}
    following.current=false;onFollowingChange(false);
    const element=scroll.current;if(!element)return;
    const anchor=windowed?null:[...element.querySelectorAll<HTMLElement>('[data-turn-id]')].find(node=>node.dataset.turnId===saved.turnId);
    const hasTurn=windowed?turnIds.includes(saved.turnId):!!anchor;
    if(!hasTurn&&before&&!historyError){if(!loadingHistory)void loadOlder();return;}
    let frame=0,cancelled=false,attempts=0;
    const restore=()=>{if(cancelled||readingRecovery.current!==saved)return;if(element.hasAttribute('data-pending-scroll')&&attempts++<60){frame=requestAnimationFrame(restore);return;}
      if(!windowed||!windowRef.current?.goTo(saved.turnId,saved.offset)){
        element.scrollTop=anchor?element.scrollTop+anchor.getBoundingClientRect().top-element.getBoundingClientRect().top-saved.offset:saved.top;
      }
      savedTop.current=element.scrollTop;frame=requestAnimationFrame(()=>{
        if(!cancelled){readingRecovery.current=null;savedTop.current=element.scrollTop;}
      });
    };frame=requestAnimationFrame(restore);return()=>{cancelled=true;cancelAnimationFrame(frame);};
  },[visible,turnIds,before,loadingHistory,historyError,onFollowingChange,windowed]);
  // Hand over the outgoing position before a fast reply measures its opening.
  const sentTurnId=sentMessage?.historyItemKey??sentMessage?.id;
  useLayoutEffect(()=>{
    const viewport=scroll.current;
    if(!visible||!viewport)return;
    const motion=sendScroll.current;
    if(!pendingMessage||sentTurnId){
      if(motion?.active()&&'accept' in motion&&motion.waiting()){
        const row=sentTurnId&&viewport.querySelector<HTMLElement>(`[data-turn-id="${CSS.escape(sentTurnId)}"]`);
        if(row){motion.accept(row);savedTop.current=viewport.scrollTop;}
        else motion.cancel();
      }
      return;
    }
    motion?.cancel();
    answerAnchor.current=null;readingRecovery.current=null;following.current=true;onFollowingChange(true);
    const pending=viewport.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(pendingMessage.id)}"]`);
    if(windowed&&pending){
      // Release the primitive's bottom follower at the current position. Only
      // the outgoing turn should drive scrolling while the page is changing.
      const content=pending.closest('[data-slot=message-scroller-content]')!;
      const padding=parseFloat(getComputedStyle(content).paddingBlockStart)||0;
      const margin=pending.getBoundingClientRect().top-viewport.getBoundingClientRect().top-padding;
      scrollToMessage(pendingMessage.id,{align:'start',scrollMargin:margin,behavior:'instant'});
      const mountedTail=!!viewport.querySelector(`[data-turn-id="${CSS.escape(turnIds.at(-1)||'')}"]`);
      sendScroll.current=beginWindowedSendScroll(viewport,pending,padding+previousTurnPeek,mountedTail?turnOverscan:0,
        ()=>scrollToEnd({behavior:'instant'}));
      if(!mountedTail)windowRef.current?.sync();
      return;
    }
    sendScroll.current=beginSendScroll(viewport,()=>{following.current=false;onFollowingChange(false);});
    if(!scrollToMessage(pendingMessage.id,{align:'start',scrollMargin:previousTurnPeek,behavior:'auto'})){
      scrollToEnd({behavior:'auto'});
    }
  },[pendingMessage,sentTurnId,onFollowingChange,scrollToEnd,scrollToMessage,windowed,visible]);
  // A complete reply can arrive in one update. Pin its beginning before
  // the scroller follows the new bottom, including during trace/Markdown reflow.
  const latestTurn=turns.at(-1);
  const latestMessage=latestTurn?.messages.at(-1);
  const answer=latestTurn?.final ?? (latestMessage?.role==='assistant'&&!latestMessage.kind&&!latestMessage.inputRecord?latestMessage:undefined);
  const answerId=answer?.id;
  const previousAnswer=useRef({answerId,turnId:latestTurnId});
  useLayoutEffect(()=>{
    // Loading a page of completed history also changes the last answer ID.
    // Only the turn already on screen, or a live turn, can start this motion.
    const previous=previousAnswer.current;
    const fresh=previous.answerId!==answerId&&(previous.turnId===latestTurnId||latestTurn?.active);
    previousAnswer.current={answerId,turnId:latestTurnId};
    if(answerAnchor.current?.id!==answerId||!visible)answerAnchor.current=null;
    const viewport=scroll.current;
    if(!answerId||!visible||!viewport?.clientHeight)return;
    if(fresh&&following.current)answerAnchor.current={id:answerId,offset:null};
    const anchor=answerAnchor.current;
    if(!anchor)return;
    const article=viewport.querySelector<HTMLElement>(`[data-answer-id="${CSS.escape(answerId)}"]`);
    const content=article?.closest('[data-slot="message-scroller-content"]');
    if(!article||!content)return;
    let frameId=0,finishingSend=false;
    const align=()=>{
      if(answerAnchor.current!==anchor||!article.isConnected)return;
      const bounds=article.getBoundingClientRect(),frame=viewport.getBoundingClientRect();
      const offset=bounds.top-frame.top;
      let currentOffset=offset;
      if(anchor.offset===null){
        if(!following.current)return;
        const selection=window.getSelection();
        if(selection&&!selection.isCollapsed&&viewport.contains(selection.anchorNode))return;
        const distanceToEnd=viewport.scrollHeight-viewport.scrollTop-viewport.clientHeight;
        const longTrace=article.classList.contains('process-milestone')&&
          bounds.height>=viewport.clientHeight/3&&offset-distanceToEnd<=previousTurnPeek;
        const completed=!!latestTurn?.final&&!latestTurn.active;
        // A short first chunk can already be readable. Pin it before the
        // next chunk grows the scroll range and pulls the opening upwards.
        const finalStarted=latestTurn?.final?.id===answerId&&bounds.height>0;
        if(!completed&&bounds.height<viewport.clientHeight&&!longTrace&&!finalStarted){
          // A short unphased reply can become the final answer before the
          // scroller's next resize callback. Finish following it before paint
          // so promotion captures the settled position, not a partial scroll.
          if(fresh&&!answer.phase&&article.classList.contains('process-milestone')&&
             !sendScroll.current?.active()&&distanceToEnd>1&&offset-distanceToEnd>=previousTurnPeek){
            viewport.scrollTop=viewport.scrollHeight;
          }
          return;
        }
        finishingSend=!!sendScroll.current?.active()&&offset>=0;
        sendScroll.current?.cancel();
        // Release the scroller's sticky user-message anchor at the current
        // position, or its next resize will pull the answer back to the prompt.
        const row=article.closest<HTMLElement>('[data-turn-id]');
        if(row?.dataset.turnId){
          const inset=parseFloat(getComputedStyle(content).paddingBlockStart)||0;
          scrollToMessage(row.dataset.turnId,{align:'start',scrollMargin:row.getBoundingClientRect().top-frame.top-inset,behavior:'instant'});
        }
        // Releasing the prompt spacer can clamp scrollTop in a short frame.
        // Apply the correction from the new geometry, using the pre-release
        // opening as the reading target.
        currentOffset=article.getBoundingClientRect().top-frame.top;
        // Keep an already readable opening exactly where it appeared. Only
        // bring it into view when the reader is still following the answer.
        // A preceding turn can shrink as Markdown replaces plain text.
        // Restore a clipped live opening before paint so the reader never
        // travels backwards through an answer that has just appeared.
        if(latestTurn?.plainReply&&offset>=0){
          anchor.offset=offset;
          anchor.stream=streamAnswerMotion(offset);
        }else if(latestTurn?.active&&offset<0){
          anchor.offset=previousTurnPeek;
        }else{
          const remaining=viewport.scrollHeight-viewport.scrollTop-viewport.clientHeight;
          anchor.motion=answerScrollMotion(offset,bounds.height,viewport.clientHeight,currentOffset-remaining);
          anchor.offset=offset;
        }
        following.current=false;onFollowingChange(false);
      }
      let target=anchor.offset;
      if(anchor.stream){
        const remaining=viewport.scrollHeight-viewport.scrollTop-viewport.clientHeight;
        const sample=anchor.stream(currentOffset,remaining);
        anchor.offset=target=sample.offset;
        if(sample.moving&&!frameId)frameId=requestAnimationFrame(()=>{frameId=0;align();});
        if(!sample.moving&&!latestTurn?.active)delete anchor.stream;
      }else if(anchor.motion){
        const sample=anchor.motion(performance.now());
        // Chromium may deliver one more compositor scroll after cancellation.
        // Keep that forward movement when the reply takes over.
        target=finishingSend?Math.min(sample.offset,currentOffset,anchor.offset):sample.offset;
        anchor.offset=target;
        if(!sample.moving)delete anchor.motion;
        else if(!frameId)frameId=requestAnimationFrame(()=>{frameId=0;align();});
      }
      const delta=currentOffset-target;
      if(Math.abs(delta)>0.5)viewport.scrollTo({top:viewport.scrollTop+delta,behavior:'instant'});
      savedTop.current=viewport.scrollTop;
    };
    align();
    const observer=new ResizeObserver(align);
    observer.observe(content);
    observer.observe(article);
    observer.observe(viewport);
    // Markdown can replace the plain-text layout of an earlier turn without
    // changing this article. Correct that displacement in the same DOM commit.
    const mutations=new MutationObserver(align);
    mutations.observe(content,{childList:true,subtree:true});
    return ()=>{mutations.disconnect();observer.disconnect();cancelAnimationFrame(frameId);};
  },[answerId,latestTurnId,latestTurn?.final?.id,latestTurn?.active,latestTurn?.plainReply,windowed,floatingHost,visible,onFollowingChange,scrollToMessage]);
  const deliveries=useInputDeliveries(run.id);
  const [inputSelection,setInputSelection]=useState<{id:string;key:number}>();
  const openInput=useCallback((id:string)=>{setInputSelection({id,key:Date.now()});onOpenInput?.(id);},[onOpenInput]);
  const [selectedInputs,setSelectedInputs]=useState<string[]>([]),[inputSending,setInputSending]=useState(false);
  const draftVersion=useRef(0),mutation=useRef<{text:string;id:string}|null>(null);
  const changePrompt=(value:string)=>{draftVersion.current++;setPrompt(value);};
  const inputAPI=window.desktop?.inputs;
  const resumeInputs=async(deliveryIds=selectedInputs)=>{
    if(!inputAPI||!deliveries.snapshot)throw Error(t('暂时无法读取补充消息，请重试'));
    unwrapInputResult(await inputAPI.action({action:'resume',runId:run.id,clientMutationId:crypto.randomUUID(),expectedPolicyGeneration:deliveries.snapshot.policy.generation,deliveryIds}));
    setSelectedInputs([]);await deliveries.refresh();
  };
  const sending=useRef(false);
  const composerInput=useRef<HTMLTextAreaElement>(null);
  const desk=visible&&providerEntry?.workspace?.composer&&providerProject?.provider?.extensionId===providerEntry.manifest.id?providerEntry:undefined;
  useEffect(()=>{
    const insert=(event:Event)=>{
      const d=(event as CustomEvent).detail;
      if(!visible||run.archivedAt||d?.runId!==run.id||typeof d.text!=='string'||!d.text||d.text.length>2000||sending.current||reworkMode)return;
      event.preventDefault();
      draftVersion.current++;
      setPrompt(current=>current.includes(d.text)?current:[current,d.text].filter(Boolean).join('\n\n'));
    };
    window.addEventListener('artifact:compose',insert);
    return ()=>window.removeEventListener('artifact:compose',insert);
  },[visible,run.id,run.archivedAt,reworkMode,setPrompt]);
  const [dismissedRun,setDismissedRun]=useState('');
  const matching=useWorkspaceExperts(desk,providerProject,run.workspaceExpert);
  const composerMenu=desk&&run.projectId?{view:composerView,entry:desk,projectId:run.projectId,choice:run.workspaceExpert,data:matching.data,locked:run.expertActivity,refresh:matching.refresh}:undefined;
  const managedProject=run.projectId?.startsWith('ext-project-');
  const expertChat=useExpertChat(run.conversationId,run.projectId,visible&&!embedded&&!run.collaboration&&!managedProject);
  // The send receipt may arrive before the accepted turn is published to the chat.
  const composerSending=submitting||inputSending||expertChat.busy||(!active&&!!pendingMessage&&!sentMessage);
  useEffect(()=>{if(sentMessage)setPendingMessage(null);},[sentMessage]);
  const continueSelected=async()=>{if(sending.current||submitting||!selectedInputs.length)return;sending.current=true;setInputSending(true);setSendError('');try{await resumeInputs();}catch(error){setSendError((error as Error).message);await deliveries.refresh();}finally{sending.current=false;setInputSending(false);}};
  const modelButtonRef=useRef<HTMLButtonElement>(null);
  const imageTarget=active?{providerId:currentProviderId,model:run.model}:options;
  const imageFailure=run.status==='failed'?run.imageInputFailure:undefined;
  const [restoredImage,setRestoredImage]=useDraftState('run:'+run.id+':restored-image','');
  useEffect(()=>{
    if(!visible||!imageFailure||imageFailure.id===restoredImage||submitting||inputSending||receipt.pending)return;
    setRestoredImage(imageFailure.id);
    setPrompt(current=>current===imageFailure.text?current:[imageFailure.text,current].filter(Boolean).join('\n\n'));
    setOptions(current=>({...current,attachments:[...imageFailure.attachments,...(current.attachments||[])].filter((file,i,all)=>all.findIndex(f=>f.path===file.path)===i)}));
  },[visible,imageFailure,restoredImage,submitting,inputSending,receipt.pending,setRestoredImage,setPrompt,setOptions]);
  const imageCatalog=useMemo(()=>imageFailure?{...catalog,providers:catalog.providers.map(p=>
    p.id===imageFailure.providerId&&p.baseUrl===imageFailure.baseUrl
      ?{...p,modelImageInputs:{...p.modelImageInputs,[imageFailure.model]:'unsupported' as const}}:p)}:catalog,[catalog,imageFailure]);
  const attachmentsBlocked=expertChat.selected?!!options.attachments?.length:blocksImageSend(imageCatalog,imageTarget,options.attachments);
  const submit = async () => {
    if(run.recordSaving||workspaceExpertNotice)return;
    if(expertChat.busy||attachmentsBlocked)return;
    if(expertChat.selected){if(active||run.archivedAt)return;if(options.attachments?.length||options.selectedSkillIds?.length){setSendError('专家讨论暂只支持文字，请移除附件和技能');return;}const sentText=prompt;const result=await expertChat.submit(sentText);if(result)setPrompt(current=>current===sentText?'':current);return;}
    if((!prompt.trim()&&!options.selectedSkillIds?.length&&!options.attachments?.length)||submitting||sending.current||receipt.pending||run.status==='stopping'||run.archivedAt)return;
    if(active&&!inputAPI)return;
    const supplemental=!!inputAPI&&(active||mutation.current?.text===prompt);
    if(supplemental&&(options.workspaceInput||options.selectedSkillIds?.length)){setSendError(t('技能在新一轮开始时加载，请移除技能后发送补充消息'));return;}
    if(inputAPI&&(!deliveries.snapshot||deliveries.error)){setSendError(t('暂时无法读取补充消息，请重试'));return;}
    const text=prompt.trim()?prompt:(!options.selectedSkillIds?.length&&options.attachments?.length?t('请查看所附文件。'):prompt);
    const version=draftVersion.current;
    let sendOptions=options;
    let requestId:string|undefined;
    sending.current=true;setInputSending(true);setSendError('');
    try{
      if(!supplemental && inheritModel && !options.providerId)throw Error('请先添加模型服务，再继续对话。');
      if(!supplemental&&(!reworkMode||inheritModel)&&options.providerId){
        // Settings can change the address of an existing provider between turns.
        const providers=window.desktop?.listProviders?await window.desktop.listProviders():catalog;
        const target=providers.providers.find(p=>p.id===options.providerId);
        if(!target || options.followDefaultProvider && providers.defaultId!==target.id)throw Error('默认服务已变更，请重新确认后发送。');
        const crossing=target&&(legacyFallback||run.baseUrl!==target.baseUrl||!!run.providerId&&run.providerId!==target.id);
        if(crossing&&!(options.confirmProviderChange&&options.confirmedProviderBaseUrl===target.baseUrl)){
          if(!visibleRef.current||!await confirm(modelServiceConfirmation(target)))return;
        }
        sendOptions={...options,confirmProviderChange:!!crossing,confirmedProviderBaseUrl:crossing?target.baseUrl:undefined};
      }
      if(!visibleRef.current||version!==draftVersion.current)return;
      try{requestId=receipt.begin(text,sendOptions,supplemental?'append':'start',run.id);}
      catch{setSendError(t('草稿暂时无法保存，刷新前请先复制输入内容。'));return;}
      // Switch at send time, before the bubble starts moving. Use the measured
      // tail so replacing older rows with spacers preserves the scroll range.
      if(!supplemental&&!floatingHost&&turns.length===windowThreshold&&scroll.current){
        initialWindowHeights.current=new Map(Array.from(scroll.current.querySelectorAll<HTMLElement>('[data-turn-id]'),
          row=>[row.dataset.turnId!,row.getBoundingClientRect().height+turnGap]));
      }
      rememberSendOrigin(requestId,composerInput.current);
      setPendingMessage({id:requestId,text,newTurn:!supplemental,attachments:options.attachments,ids:new Set(run.messages.map(message=>message.id))});
      setPrompt('');
      if(supplemental){
        if(deliveries.snapshot?.policy.paused)await resumeInputs();
        mutation.current={text,id:requestId};
        await inputAPI!.append({runId:run.id,clientMutationId:mutation.current.id,text,...(options.attachments?.length?{attachments:options.attachments}:{})});mutation.current=null;setPendingMessage(null);
      }else {
        // Stop ends the old turn. A new prompt must carry the selected model and
        // provider through startRun, not restart the old model via the input outbox.
        if(deliveries.snapshot?.policy.paused)await resumeInputs([]);
        await send(text,{...sendOptions,clientMutationId:requestId});
        if(reworkMode)setPendingMessage(null);
      }
      receipt.accepted();
      // The submitted draft was cleared immediately; preserve any new typing.
      if(supplemental)setOptions(current=>({...current,attachments:current.attachments?.filter(f=>!sendOptions.attachments?.some(sent=>sent.path===f.path))}));
      else setOptions(current=>({...current,attachments:[],workspaceInput:undefined,workspaceRouting:undefined,selectedSkillIds:[],confirmProviderChange:false,confirmedProviderBaseUrl:undefined}));
    }catch(error){setPendingMessage(null);if(requestId)await receipt.uncertain();setSendError(composerError(error));}finally{sending.current=false;setInputSending(false);void deliveries.refresh();}
  };
  // Briefly disarm the replacement card so a double click cannot approve two commands.
  const [lastDecision,setLastDecision]=useState<{id:string}|null>(null);
  useEffect(()=>{
    if(!lastDecision)return;
    const timer=setTimeout(()=>setLastDecision(null),500);
    return ()=>clearTimeout(timer);
  },[lastDecision]);
  const decide = async (id:string,decision:'accept'|'decline',remember?:boolean)=>{if(approvalLock.current||!visibleRef.current||run.archivedAt||!isRunning(run)||run.status==='stopping'||!run.approvals.some(a=>a.id===id))return;approvalLock.current=true;setLastDecision({id});setPending({id,decision});setApprovalError(null);try{await approve(id,decision,remember);}catch(e){setApprovalError({id,message:(e as Error).message});}finally{approvalLock.current=false;setPending(null);}};
  // Temporary status belongs inside a turn, not in the scroller's direct-child
  // anchor list. Replacing a pending item with a real turn at the same count
  // makes the scroller rediscover a historical anchor and jump backwards.
  // Older installations persisted switch feedback across subsequent turns.
  const latestUser=turns.at(-1)?.user;
  const change=run.modelChange;
  const fromOlderTurn=change?.turnKey ? !!latestUser && change.turnKey!==latestUser.id
    : !!(change?.startedAt && latestUser?.timing?.startedAt && Date.parse(change.startedAt)<Date.parse(latestUser.timing.startedAt));
  const modelChange=fromOlderTurn ? undefined : change;
  const [savingRecord,setSavingRecord]=useState(false);
  const [retryFailed,setRetryFailed]=useState(false);
  const [collapsedSave,setCollapsedSave]=useState<string>();
  const saveKey=run.id+'-'+(latestUser?.id||'');
  const saveLabels={space:'磁盘空间不足。请释放空间，再保存本轮记录。',permission:'无法写入数据目录。请检查写入权限后重试。',queue:'保存队列已满，请稍后重试保存。',write:'本轮记录未保存，请检查数据目录后重试。'};
  const saveNotice=run.saveIssue&&(collapsedSave===saveKey
    ? <Button variant="ghost" onClick={()=>setCollapsedSave(undefined)}>{t('记录待保存')}</Button>
    : <ComposerErrorNotice dismiss={()=>setCollapsedSave(saveKey)} message={t(saveLabels[run.saveIssue.kind])+' '+t('关闭应用前请重试保存。')}>
    {run.saveIssue.code&&<code>{run.saveIssue.code}</code>}
    {retryFailed&&<p>{t('仍未保存，请处理后重试。')}</p>}
    <div className="settings-actions"><Button variant="outline" disabled={savingRecord} onClick={async()=>{
      setRetryFailed(false);setSavingRecord(true);
      try{await window.desktop!.retrySave!(run.id);}catch{setRetryFailed(true);}finally{setSavingRecord(false);}
    }}>{t(savingRecord?'正在保存…':'重试保存记录')}</Button>
    <RunDiagnosticsButton runId={run.id}/>
    <Button variant="ghost" onClick={()=>openSettings('storage')}>{t('管理存储空间')}</Button></div>
  </ComposerErrorNotice>);
  const historicalSaveError=['执行已结束，但记录保存失败。','对话保存失败，请检查磁盘空间。','记录写入失败，执行已中断。请核对已完成的操作。'].includes(run.error||'');
  const pendingTurn=pendingMessage&&!sentMessage&&(
    <MessageScrollerItem messageId={pendingMessage.id} className="[content-visibility:visible]">
      <PendingMessage motionId={pendingMessage.id} attachments={pendingMessage.attachments} text={pendingMessage.text}/>
    </MessageScrollerItem>
  );
  const statusContent=<>
          {active&&(run.storageBackpressure||run.queued||run.observing)&&<p role="status" className="text-sm text-muted-foreground">{workerStatus(run)}</p>}
          {(deliveries.snapshot?.requests||[]).filter(r=>!r.turnKey&&turns.length>1&&!turns.some(candidate=>candidate.user.timing?.startedAt&&candidate.user.timing.startedAt<=r.createdAt)).map(r=><div key={r.id}><p className="text-xs text-muted-foreground">{t('早期补充记录')}</p><PersistentInputRecord request={r} deliveries={deliveries.snapshot?.deliveries||[]} onOpen={openInput}/></div>)}
          {referenceError&&<ComposerErrorNotice message={referenceError} dismiss={()=>setReferenceError('')}/>}
          {saveNotice}
          {!run.saveIssue && historicalSaveError && <ComposerErrorNotice message={t('这次执行遇到了保存问题。请核对当前可见的记录和交付文件。')}><Button variant="ghost" onClick={()=>openSettings('storage')}>{t('管理存储空间')}</Button></ComposerErrorNotice>}
          {!run.saveIssue && !historicalSaveError && !imageFailure && run.error && <ComposerErrorNotice key={latestUser?.id} message={(run.retrying?t('连接出现问题，正在重试')+' · ':'')+composerError(run.error)}>{['failed','interrupted'].includes(run.status)&&<div className="settings-actions">{run.status==='failed'&&<Button type="button" variant="outline" onClick={()=>openSettings('providers')}>{t('检查模型服务')}</Button>}<RunDiagnosticsButton runId={run.id}/><Button type="button" variant="outline" onClick={()=>{setPrompt(t('请核实当前任务已完成的操作，并从未完成的步骤继续。'));jump();}}>{t('准备继续任务')}</Button></div>}</ComposerErrorNotice>}
          {!windowed&&pendingTurn&&<div className={turns.length?'conversation-pending-turn':undefined}>{pendingTurn}</div>}
  </>;
  // Draft edits must not rebuild rich history or retained tool panels.
  // The enclosing discussion already renders its prompt. Omit only the matching
  // first prompt; later turns and paged history must retain their user messages.
  const toggleProcess=useCallback(()=>{following.current=false;onFollowingChange(false);},[onFollowingChange]);
  const fileActions=useRef({openFile,openReference:openReference||window.desktop?.downloadArtifact||window.desktop?.projectFiles?openReferenceFile:undefined,openChanges});
  fileActions.current={openFile,openReference:openReference||window.desktop?.downloadArtifact||window.desktop?.projectFiles?openReferenceFile:undefined,openChanges};
  const stableFiles=useMemo(()=>({openFile:(file:import('./types').DeliveredFile)=>fileActions.current.openFile?.(file),openReference:(path:string)=>fileActions.current.openReference?.(path),openChanges:(changes:import('./types').TurnFileChanges)=>fileActions.current.openChanges(changes)}),[]);
  const renderTurn=(turn:ConversationTurn)=>{
   const requests=(deliveries.snapshot?.requests||[]).filter(r=>r.turnKey?r.turnKey===turn.user.id:turns.length===1||turn===turns.filter(candidate=>candidate.user.timing?.startedAt&&candidate.user.timing.startedAt<=r.createdAt).at(-1));
   const flows=formsByTurn.get(turn.user.id)||[],apps=appsByTurn.get(turn.user.id)||[];
   // WindowedTurns already bounds the mounted history. Render each mounted
   // transcript immediately so scrolling into the overscan never reveals a blank row.
   return <ProcessDisclosureScope storageKey={'run:'+run.id +':turn:'+(turn.user.historyItemKey??turn.user.id)}>
    <TurnTranscript surfaceVisible={visible&&!floatingHost} turn={turn} run={{...merged,taskApps:apps,messages:[],tools:turn.tools,artifacts:turn.artifacts,fileChanges:merged.fileChanges?.filter(batch=>batch.turnKey===turn.user.id)}} requests={requests} allRequests={deliveries.snapshot?.requests||[]} deliveries={deliveries.snapshot?.deliveries||[]} nativePending={(run.questions||[]).map(q=>q.id)} onOpenInput={openInput} onToggle={toggleProcess} paused={turn.active&&(run.status==='waiting'||run.status==='stopping'||!!run.queued||!!run.storageBackpressure||!!run.retrying)} status={turn.active?runStatus[run.status]:''} hidePrompt={!!(embedded&&!before&&turn===turns[0]&&turn.user.text===embeddedPrompt)} language={language} {...stableFiles} openFile={openFile?stableFiles.openFile:undefined} openReference={openReference||window.desktop?.downloadArtifact||window.desktop?.projectFiles?stableFiles.openReference:undefined}/>
   <TaskForms flows={dockedForms.length && turn.user.id===latestTurnId ? flows.filter(flow=>!dockedForms.includes(flow)) : flows} archived={!!run.archivedAt}/>{apps.filter(app=>!app.resourceUri.startsWith('a2ui:')).map(app=><TaskAppCard key={app.id} app={app} runId={run.id} visible={visible&&!floatingHost} archived={!!run.archivedAt}/>)}</ProcessDisclosureScope>;
  };
  const actionableApprovals=active&&run.status!=='stopping'&&!run.archivedAt?[...new Map(run.approvals.map(a=>[a.id,a])).values()]:[];
  const summaryItems=summary?summaryActions(run,actionableApprovals,deliveries.snapshot?.requests||[],dockedForms):[];
  const reportPending=summary?.pending;
  const pendingRun=summaryItems.length?run.id:null;
  useEffect(()=>{if(visible)reportPending?.(pendingRun);},[visible,reportPending,pendingRun]);
  const formPanel=useRef<HTMLDivElement>(null);
  const requestKeys=[...actionableApprovals.map(r=>'approval:'+r.id),...(inputsInPanel?(run.questions||[]).map(r=>'question:'+r.id):[]),...(inputsInPanel?(deliveries.snapshot?.requests||[]).filter(r=>r.state==='pending').map(r=>'input:'+r.id):[])];
  const pendingCount=requestKeys.length;
  const [selectedRequest,setSelectedRequest]=useState<string|null>(null);
  const dismissedRequests=useRef(false);
  const currentRequest=selectedRequest && requestKeys.includes(selectedRequest)?selectedRequest:requestKeys[0];
  const requestActive=requestKeys.includes(currentRequest);
  const selectedApproval=actionableApprovals.find(r=>'approval:'+r.id===currentRequest);
  const requestRun={...run,questions:(run.questions||[]).filter(r=>'question:'+r.id===currentRequest)};
  const selectedRequests=(deliveries.snapshot?.requests||[]).filter(r=>'input:'+r.id===currentRequest);
  const previousRequests=useRef(new Set<string>());
  const requestSignature=JSON.stringify(requestKeys);
  useEffect(()=>{
    const keys=JSON.parse(requestSignature) as string[];
    const newBatch=keys.length>0&&!keys.some(key=>previousRequests.current.has(key));
    previousRequests.current=new Set(keys);
    if(!keys.length){setSelectedRequest(null);setPendingOpen(false);dismissedRequests.current=false;return;}
    // A genuinely new batch must not inherit the completed request or dismissal.
    if(newBatch){setSelectedRequest(keys[0]);dismissedRequests.current=false;}
    if(autoOpenPending&&visible&&!hidePendingActions&&!run.archivedAt&&!dismissedRequests.current)setPendingOpen(true);
  },[autoOpenPending,visible,hidePendingActions,run.archivedAt,requestSignature]);
  const toggleRequests=(open:boolean)=>{setPendingOpen(open);if(!open)dismissedRequests.current=true;};
  const outboxPanel=<InputDeliveryPanel snapshot={deliveries.snapshot} hasUnansweredQuestion={!!run.questions?.length||!!interruptedQuestion(run.messages)} error={deliveries.error} selected={selectedInputs} onSelected={setSelectedInputs} onContinue={()=>void continueSelected()} busy={inputSending||submitting||run.status==='stopping'} onRefresh={()=>void deliveries.refresh()}/>;
  const inlineInputs=!inputsInPanel&&<SupplementalInputDock run={run} requests={deliveries.snapshot?.requests||[]} policy={deliveries.snapshot?.policy} refresh={deliveries.refresh} selection={selectedInput||inputSelection}/>;
  const pendingActions=<>
    {inputsInPanel&&<SupplementalInputDock compact run={requestRun} requests={selectedRequests} policy={deliveries.snapshot?.policy} refresh={deliveries.refresh} selection={selectedInput||inputSelection}/>}
    {selectedApproval&&<ApprovalCard key={selectedApproval.id} approval={selectedApproval} disabled={!!pending||(!!lastDecision&&lastDecision.id!==selectedApproval.id)||!visible||run.status==='stopping'||!!run.archivedAt} pending={pending?.id===selectedApproval.id?pending.decision:undefined} error={approvalError?.id===selectedApproval.id?approvalError.message:undefined} decide={(decision,remember)=>void decide(selectedApproval.id,decision,remember)}/>}
  </>;
  const pendingSurface=<TaskRequestSurface title={requestActive?(currentRequest?.startsWith('approval:')?t('待处理授权'):t('待补充信息')):undefined} open={pendingOpen} onOpenChange={toggleRequests} count={pendingCount} floating={!actionsOnly&&!embedded} visible={visible&&!hidePendingActions&&(!floatingHost||recentOpen)}>
    {pendingActions}
    {requestActive&&pendingCount>1&&<div className="flex justify-end p-2"><Button variant="outline" onClick={()=>{const next=requestKeys[(requestKeys.indexOf(currentRequest)+1)%requestKeys.length];setSelectedRequest(next);}}>{t('查看下一项')} ({pendingCount})</Button></div>}
  </TaskRequestSurface>;
  if(actionsOnly){
    const hasRequest=!!run.approvals.length||!!run.questions?.length||!!deliveries.snapshot?.requests?.some(r=>r.state==='pending');
    return <section className="wf-run-actions" aria-label={t('需要你处理')}>
      {saveNotice}{hasRequest&&<h3>{t(run.approvals.length?'请处理下方授权，任务将继续':'请在下方补充信息')}</h3>}
      {inlineInputs}{outboxPanel}{pendingSurface}
      {(draftStorageError||optionsStorageError)&&<ComposerErrorNotice message={draftStorageError||optionsStorageError}/>}
      {active&&run.desktopActivity&&run.desktopActivity.turn===latestUser?.id&&<p role="status" className="m-0 px-3.5 text-xs text-muted-foreground">{t('正在操作')} {run.desktopActivity.app}</p>}
      {receipt.reconciling&&<p role="status">{t('正在确认发送结果…')}</p>}
      {sendNotice}
      {inheritModel&&!defaultService&&<Button variant="outline" onClick={()=>openSettings('providers')}>{t('添加模型服务')}</Button>}
      {run.status==='waiting'&&!hasRequest&&!deliveries.error&&<div role="status"><p>{t('正在等待操作，但尚未读取到具体请求。可以刷新或打开完整任务查看。')}</p><div className="settings-actions"><Button variant="outline" onClick={()=>{void deliveries.refresh();refreshRun?.();}}>{t('刷新待处理请求')}</Button><Button variant="ghost" onClick={()=>openSettings('task')}>{t('打开完整任务')}</Button></div></div>}
    </section>;
  }
  if(embedded)return <div className="discussion-expert-transcript" data-run-id={run.id}>
    <PermissionStatus value={run.permissionChange}/><ModelStatus value={modelChange}/>
    {before&&<Button variant="outline" disabled={loadingHistory} onClick={()=>void loadOlder()}>{t(loadingHistory?'正在加载…':'加载更早的对话')}</Button>}{historyError&&<ComposerErrorNotice message={historyError} dismiss={()=>setHistoryError('')}/>}
    {turns.map(turn=><div className="conversation-turn" key={turn.user.historyItemKey??turn.user.id}>{renderTurn(turn)}{turn===turns.at(-1)&&statusContent}</div>)}
    {!turns.length&&statusContent}

    {!hidePendingActions&&<>{inlineInputs}{outboxPanel}{pendingSurface}</>}
  </div>;
  const historyNavigation={loadEarlier:before?loadOlder:undefined,loadingEarlier:loadingHistory};
  const historyButton=before&&<div><Button variant="outline" disabled={loadingHistory} onClick={()=>void loadOlder()}>{t(loadingHistory?'正在加载…':'加载更早的对话')}</Button></div>;
  const view=<div data-trace-scope="" className={`conversation-page${floatingHost?' file-chat-floating':''}${recentOpen?' recent-open':''}`}>
    {floatingHost&&<Button variant="ghost" className="file-chat-toggle" aria-label={t(recentOpen?'收起最近对话':'展开最近对话')} title={t(recentOpen?'收起最近对话':'展开最近对话')} aria-expanded={recentOpen} onClick={()=>{setRecentOpen(value=>!value);following.current=true;}}><span>{t(active?'进行中的对话':'最近对话')} · {run.title}</span><ChevronUp data-icon="inline-end" aria-hidden="true"/></Button>}
    <ConversationViewport inert={!!floatingHost&&!recentOpen} busy={active} ref={scroll} onScroll={()=>trackScroll(true)}
      onWheel={cancelReturnToLatest} onTouchStart={cancelReturnToLatest} onTouchMove={cancelReturnToLatest} onPointerDown={cancelReturnToLatest}
      onKeyDown={event=>{if(["ArrowDown","ArrowUp","End","Home","PageDown","PageUp"," "].includes(event.key))cancelReturnToLatest();}}
      preserveScrollOnPrepend={!windowed} data-turn-window={windowed?'':undefined} style={windowed?{overflowAnchor:'none'}:undefined}
      navigation={<><TurnRail {...historyNavigation} offset={older?.turnOffset??run.turnOffset??0} turns={turns} selection={selection} jump={jumpTurn}/>{!windowed&&<ScrollerSelection selection={selection}/>}</>}
      beforeViewport={((!windowed&&before)||historyError)&&<div className="conversation-content w-full shrink-0 py-2 my-0">
          {!windowed&&historyButton}{historyError&&<ComposerErrorNotice message={historyError} dismiss={()=>setHistoryError('')}/>}
        </div>}
      scrollButton={<MessageScrollerButton aria-label={t("回到最新消息")} behavior="instant" onClick={()=>{
        // Enable following before the primitive handles this click. Waiting for
        // the resulting scroll event can miss the next streamed content resize.
        sendScroll.current?.cancel();answerAnchor.current=null;returnToLatestUntil.current=performance.now()+250;
        readingRecovery.current=null;following.current=true;flushSync(()=>onFollowingChange(true));
      }}/>}>
          {/* A new paging cursor must not shrink the viewport during a send. */}
          {windowed&&historyButton}
          {windowed?<WindowedTurns initialHeights={initialWindowHeights.current} handle={windowRef} viewport={scroll} returnToLatestUntil={returnToLatestUntil} ids={turnIds} turns={turns} visible={visible} selection={selection} onRangeChange={windowChanged} renderTurn={renderTurn} status={statusContent} following={following} pending={pendingTurn}/>:(floatingHost?turns.slice(-3):turns).map(turn => <ConversationScrollItem following={following.current} messageId={turn.user.historyItemKey??turn.user.id} className="conversation-turn [content-visibility:visible]" key={turn.user.historyItemKey??turn.user.id} data-turn-id={turn.user.historyItemKey??turn.user.id} aria-label={`对话：${turn.user.text.slice(0,60)}`}>
            {renderTurn(turn)}
            {turn===turns.at(-1)&&statusContent}
          </ConversationScrollItem>)}
          {!turns.length&&<MessageScrollerItem messageId="conversation-status" className="[content-visibility:visible]">{statusContent}</MessageScrollerItem>}
          {(!!expertChat.state?.turns.length||!!expertChat.error)&&<MessageScrollerItem messageId="expert-discussion"><ExpertTranscript chat={expertChat}/></MessageScrollerItem>}
    </ConversationViewport>
    {dockedForms.length>0&&<div className="conversation-form-panel" ref={formPanel} hidden={!!floatingHost&&!recentOpen}>
      <TaskForms flows={dockedForms} archived={false}/>
    </div>}
    <div className="conversation-dock">
      {active&&run.desktopActivity&&run.desktopActivity.turn===latestUser?.id&&<p role="status" className="m-0 px-3.5 text-xs text-muted-foreground">{t('正在操作')} {run.desktopActivity.app}</p>}
      {receipt.reconciling&&<p role="status">{t('正在确认发送结果…')}</p>}
      <CreationGuide hasPendingInput={!!run.questions?.length||!!deliveries.snapshot?.requests?.some(r=>r.state==='pending')} run={run} active={active||submitting} openSettings={openSettings} onPrompt={(text,skillId)=>{changePrompt(prompt.trim()?prompt+'\n\n'+text:text);setOptions(current=>({...current,selectedSkillIds:skillId?[skillId]:[]}));}}/>
      {inlineInputs}{outboxPanel}{pendingSurface}
      {(draftStorageError||optionsStorageError)&&<ComposerErrorNotice message={draftStorageError||optionsStorageError}/>}
      {workspaceExpertNotice&&<ComposerErrorNotice message={workspaceExpertNotice}/>}
      {sendNotice}
      {inheritModel&&!defaultService&&<Button variant="outline" onClick={()=>openSettings('providers')}>{t('添加模型服务')}</Button>}

      {modelPending&&<p className="m-0 px-3.5 text-xs text-muted-foreground" role="status">{t('所选模型将在下一轮生效；本轮及补充消息仍使用：')}{run.model}</p>}
      {officeRun===run.id&&<OfficeSession onClose={()=>setOfficeRun(null)} recipient={{baseUrl:officeProvider?.baseUrl||run.baseUrl,model:officeModel}} vision={officeProvider?.modelImageInputs?.[officeModel]==='supported'} visible={visible} key={run.id} runId={run.id} active={active||submitting} archived={!!run.archivedAt} onPrompt={text=>changePrompt(prompt.trim()?prompt+'\n\n'+text:text)}/>}
      <ExpertRecipient chat={expertChat}/>
      <ChatComposer inputRef={composerInput} expertMentions={managedProject?undefined:expertChat.mentions} attachmentsUnavailable={expertChat.selected?t('专家讨论仅支持文字，请移除附件。'):undefined} onPasteAttachments={files=>setOptions(current=>({...current,attachments:mergeAttachments(current.attachments,files)}))} attachments={<ComposerAttachments blocked={attachmentsBlocked} chooseModel={expertChat.selected?undefined:()=>modelButtonRef.current?.click()} value={options} onChange={setOptions} disabled={submitting||inputSending}/>} selectedSkillIds={options.selectedSkillIds} onSelectSkill={managedProject?undefined:id=>setOptions(current=>({...current,selectedSkillIds:[...new Set([...(current.selectedSkillIds||[]),id])].slice(0,20)}))} followup keepEditable allowActiveSend={!!inputAPI} showSendLabel={!!deliveries.snapshot?.policy.paused} value={prompt} onChange={changePrompt} onSubmit={()=>void submit()} disabled={composerSending} sending={composerSending}
        label={reworkMode?t('修改要求'):t('继续对话')} placeholder={reworkMode?t('说明需要修改的内容，提交后重新执行并验收'):run.approvals.length?t('请先处理上方授权…'):t('继续这个任务…')}
        active={active} stopping={run.status==='stopping'} onStop={stop}
        canSend={!workspaceExpertNotice&&!attachmentsBlocked&&!run.recordSaving&&run.status!=='stopping'&&!run.archivedAt&&(!!prompt.trim()||!!options.selectedSkillIds?.length||!!options.attachments?.length)} sendLabel={expertChat.selected?'发送给专家':reworkMode?t('提交修改要求'):t(deliveries.snapshot?.policy.paused?'发送并继续':active?'发送补充':'发送后续消息')}
        skills={<>{composerMenu&&options.workspaceRouting!=='off'&&dismissedRun!==run.id&&!active&&!composerSending&&!run.archivedAt&&!options.workspaceInput&&!options.attachments?.length&&!options.selectedSkillIds?.length&&
         <WorkspaceRecommendation key={run.id} entry={composerMenu.entry} projectId={composerMenu.projectId} data={matching.data} prompt={prompt} run={run}
           choose={(_,input)=>{if(input)setOptions(current=>current.workspaceInput?current:{...current,workspaceInput:input});else setDismissedRun(run.id);composerInput.current?.focus();}}/>}
        {(composerMenu||run.workspaceExpert)&&<WorkspaceSelections expert={run.workspaceExpert&&<WorkspaceExpertLabel title={run.workspaceExpert.title} activity={run.expertActivity} newTask={onNewProjectTask}/>} menu={composerMenu} input={options.workspaceInput} change={workspaceInput=>setOptions(o=>({...o,workspaceInput,workspaceRouting:workspaceInput?o.workspaceRouting:'off'}))} disabled={submitting||inputSending}/>}<SkillTags ids={options.selectedSkillIds} disabled={submitting||inputSending} onRemove={id=>setOptions(current=>({...current,selectedSkillIds:current.selectedSkillIds?.filter(value=>value!==id)}))}/></>}
        controls={expertChat.selected?<span className="px-2 text-xs text-muted-foreground">{t('使用专家默认模型 · 仅文字')}</span>:<ComposerControls key={visible?"visible":"hidden"} ordinaryRoles={managedProject||active?undefined:expertChat.mentions} workspaceMenu={composerMenu} workspaceControl={managedProject?false:undefined} modelButtonRef={modelButtonRef} onOpenOffice={!run.projectId?.startsWith('ext-project-')&&window.desktop?.computerUse&&!run.remote&&!run.collaboration&&!run.employee&&!run.archivedAt?()=>setOfficeRun(run.id):undefined} permissionChange={run.permissionChange} modelChange={modelChange} catalog={imageCatalog} permissionDisabled={run.projectId?.startsWith('ext-project-')||modelBusy||run.modelChange?.state==='switching'||reworkMode||submitting||inputSending||!!run.archivedAt||permissionBusy||run.permissionChange?.state==='switching'||run.status==='stopping'||active&&!window.desktop?.switchRunPermission} onPermissionChange={active?changePermission:undefined} value={active?{...options,permission:run.permission||'default'}:options} onChange={setOptions} skillsDisabled={active||!!managedProject&&!composerMenu} disabled={reworkMode||active&&!inputAPI||submitting||inputSending||!!run.archivedAt} onModelChange={active&&window.desktop?.switchRunModel?changeModel:undefined} modelDisabled={run.workspaceExpert?.source==='workforce'||modelBusy||permissionBusy||run.modelChange?.state==='switching'||run.permissionChange?.state==='switching'||submitting||inputSending||run.status==='stopping'||!!run.archivedAt} modelPending={modelPending} previousBaseUrl={run.baseUrl} previousProviderId={run.providerId||catalog.providers.find(p=>p.baseUrl===run.baseUrl)?.id} openSettings={openSettings}/>}/>

    </div>
  </div>;
  const allowDraft=!composerSending&&!run.archivedAt&&!reworkMode&&run.status!=='stopping'&&(!active||!!inputAPI);
  const summaryPanel=summary?.host&&visible&&createPortal(<SummaryPanel run={merged} turns={turns} panel={summary}
    actions={summaryItems} earlier={before?loadOlder:undefined} loading={loadingHistory} historyError={historyError}
    jump={jumpTurn} showError={jump} openChanges={openChanges} openFile={summary.canBrowseFiles?openFile:undefined}
    openReference={summary.canBrowseFiles?openReference:undefined}
    handle={item=>{
      if(item.kind==='approval'){
        setSelectedRequest('approval:'+item.id);toggleRequests(true);
        requestAnimationFrame(()=>document.querySelector<HTMLElement>('.wf-request-surface:not([hidden]) button')?.focus());
      }else if(item.kind==='form'){
        const form=Array.from(formPanel.current?.querySelectorAll<HTMLElement>('[data-task-form]')||[]).find(el=>el.dataset.taskForm===item.id);
        form?.focus();form?.scrollIntoView({block:'nearest'});
      }else openInput(item.id);
    }}
    quote={allowDraft?file=>{
      changePrompt([prompt,file.path].filter(Boolean).join('\n'));
      requestAnimationFrame(()=>composerInput.current?.focus());
    }:undefined}
    attach={allowDraft&&!expertChat.selected&&window.desktop?.selectAttachments?async()=>{
      const files=await window.desktop!.selectAttachments('file');
      if(!files.length||!visibleRef.current||sending.current)return false;
      setOptions(current=>({...current,attachments:mergeAttachments(current.attachments,files)}));
      requestAnimationFrame(()=>composerInput.current?.focus());
      return true;
    }:undefined}
  />,summary.host);
  return <>{floatingHost?createPortal(view,floatingHost):view}{summaryPanel}</>;
}

type TurnWindowHandle=Pick<ReturnType<typeof useTurnWindow>,'sync'|'read'|'goTo'>;
function createTurnSelection(){
 let selected='';
 const listeners=new Set<()=>void>();
 return {
  get:()=>selected,
  set(id:string){if(id!==selected){selected=id;for(const listener of listeners)listener();}},
  subscribe(listener:()=>void){listeners.add(listener);return()=>listeners.delete(listener);},
 };
}
type TurnSelection=ReturnType<typeof createTurnSelection>;
function TurnRail({selection,...props}:Omit<ComponentProps<typeof TurnNavigation>,'selected'>&{selection:TurnSelection}){
 const selected=useSyncExternalStore(selection.subscribe,selection.get);
 return <TurnNavigation {...props} selected={selected||props.turns[0]?.user.id||''}/>;
}
function WindowedTurns({initialHeights,handle,viewport,returnToLatestUntil,ids,turns,visible,selection,onRangeChange,renderTurn,status,following,pending}:{
 initialHeights?:Map<string,number>;handle:RefObject<TurnWindowHandle|null>;viewport:RefObject<HTMLDivElement|null>;returnToLatestUntil:RefObject<number>;
 ids:string[];turns:ConversationTurn[];visible:boolean;selection:TurnSelection;onRangeChange():void;
 renderTurn(turn:ConversationTurn):ReactNode;status:ReactNode;following:RefObject<boolean>;pending:ReactNode;
}){
 const window=useTurnWindow(ids,viewport,true,visible,initialHeights);
 useImperativeHandle(handle,()=>window,[window]);
 useLayoutEffect(()=>{
  if(visible){selection.set(window.selected);onRangeChange();}
 },[visible,window.start,window.end,window.selected,selection,onRangeChange]);
 return <AnchoredTurnRange viewport={viewport} following={following} returnToLatestUntil={returnToLatestUntil} firstId={ids[window.start]} lastId={ids[window.end-1]} before={window.before}>
  <div aria-hidden="true" style={{height:window.before,overflowAnchor:'none'}}/>
  {turns.slice(window.start,window.end).map(turn=><WindowTurn key={turn.user.historyItemKey??turn.user.id} id={turn.user.historyItemKey??turn.user.id} prompt={turn.user.text} observe={window.observe}>
   {renderTurn(turn)}
   {turn===turns.at(-1)&&status}
  </WindowTurn>)}
  <div aria-hidden="true" style={{height:window.after,overflowAnchor:'none'}}/>
  {/* Keep the outgoing turn visible and out of the preceding historical row's measured height. */}
  {pending}
 </AnchoredTurnRange>;
}
type AnchoredRangeProps={following:RefObject<boolean>;viewport:RefObject<HTMLDivElement|null>;returnToLatestUntil:RefObject<number>;firstId?:string;lastId?:string;before:number;children:ReactNode};
class AnchoredTurnRange extends Component<AnchoredRangeProps>{
 getSnapshotBeforeUpdate(previous:AnchoredRangeProps){
  const {viewport,returnToLatestUntil,firstId,lastId,before}=this.props;
  // Replacing the virtualized rows during an explicit jump must not restore the old reading anchor.
  if(this.props.following.current||!viewport.current||viewport.current.scrollTop<=0||performance.now()<returnToLatestUntil.current||(previous.firstId===firstId&&previous.lastId===lastId&&previous.before===before))return null;
  return captureTurnScrollAnchor(viewport.current);
 }
 componentDidUpdate(_previous:AnchoredRangeProps,_state:unknown,anchor:ReturnType<typeof captureTurnScrollAnchor>){
  if(performance.now()>=this.props.returnToLatestUntil.current)restoreTurnScrollAnchor(anchor);
 }
 render(){return <div className="flex flex-col">{this.props.children}</div>;}
}
function WindowTurn({id,prompt,observe,children}:{id:string;prompt:string;observe(id:string,node:HTMLElement|null):void;children:React.ReactNode}){
 const ref=useCallback((node:HTMLDivElement|null)=>observe(id,node),[id,observe]);
 return <MessageScrollerItem ref={ref} messageId={id} data-turn-id={id} className="conversation-turn [content-visibility:visible]" style={{marginBottom:turnGap}} aria-label={`对话：${prompt.slice(0,60)}`}>{children}</MessageScrollerItem>;
}
function ConversationScrollItem({following,...props}:ComponentProps<typeof MessageScrollerItem>&{following:boolean}){
 // The primitive anchors newly appended items even when autoScroll is false.
 // Defer that anchor while reading history; keep existing anchors for navigation.
 const [anchor,setAnchor]=useState(following);
 if(following&&!anchor)setAnchor(true);
 return <MessageScrollerItem {...props} scrollAnchor={anchor||following}/>;
}
function ScrollerSelection({selection}:{selection:TurnSelection}){
 const {currentAnchorId}=useMessageScrollerVisibility();
 useLayoutEffect(()=>selection.set(currentAnchorId||''),[currentAnchorId,selection]);
 return null;
}
function RetainedConversation(props:Omit<ComponentProps<typeof ConversationBody>,'onFollowingChange'>){
 const [following,setFollowing]=useState(()=>readReading(props.run.id)?.following!==false);
 const [initialPosition]=useState<'start'|'end'>(following?'end':'start');
 const [history,setHistory]=useState({input:props.run,value:props.run});
 let run=history.value;
 // Adjust before committing children so a rolling page never removes mounted
 // history for one frame. All transcript hosts share this boundary.
 if(history.input!==props.run){run=props.actionsOnly?props.run:retainRunHistory(history.value,props.run);setHistory({input:props.run,value:run});}
 if(run.originHandoff)return <InvestigationDetails id={run.originHandoff.id}/>;
 return <RunDetailsContext.Provider value={props.run.id}><RenderErrorBoundary key={props.run.id} runId={props.run.id}><ProcessDisclosureScope storageKey={'run:'+props.run.id}><MessageScrollerProvider autoScroll={props.visible!==false&&following} defaultScrollPosition={initialPosition} scrollEdgeThreshold={60} scrollPreviousItemPeek={previousTurnPeek}><ChatFileProvider run={run} visible={props.visible!==false}><FrozenConversationBody {...props} run={run} onFollowingChange={setFollowing}/></ChatFileProvider></MessageScrollerProvider></ProcessDisclosureScope></RenderErrorBoundary></RunDetailsContext.Provider>;
}

// Keep history accumulation outside this boundary so background pagination cannot
// drop turns. Local draft and scroll state stay mounted while text updates pause.
const FrozenConversationBody=memo(ConversationBody,(previous,next)=>previous.run.id===next.run.id&&previous.visible===false&&next.visible===false);

function sameItems(a:readonly unknown[]|undefined,b:readonly unknown[]|undefined){return a===b||(a?.length||0)===(b?.length||0)&&(a||[]).every((item,index)=>item===b?.[index]);}
function sameTurn(a:ConversationTurn,b:ConversationTurn){return a.user===b.user&&a.final===b.final&&a.active===b.active&&a.hasSurface===b.hasSurface&&a.plainReply===b.plainReply&&a.startingSubagents===b.startingSubagents&&a.outcome===b.outcome&&a.plan===b.plan&&a.model===b.model&&sameItems(a.messages,b.messages)&&sameItems(a.tools,b.tools)&&sameItems(a.artifacts,b.artifacts);}
// React can move a keyed article when its process folds. Chromium clears the
// selection on a DOM move, even when both text nodes keep their identity.
function captureAnswerSelection(article:HTMLElement){
 const body=article.querySelector<HTMLElement>('.markdown,.trace-markdown')||article;
 const selection=window.getSelection();
 if(!selection||selection.isCollapsed||!body.contains(selection.anchorNode)||!body.contains(selection.focusNode))return;
 function endpoint(node:Node,offset:number){
  const range=document.createRange();
  range.selectNodeContents(body);
  range.setEnd(node,offset);
  return {node,offset,textOffset:range.toString().length};
 }
 return {anchor:endpoint(selection.anchorNode!,selection.anchorOffset),focus:endpoint(selection.focusNode!,selection.focusOffset)};
}

function restoreAnswerSelection(article:HTMLElement,saved:ReturnType<typeof captureAnswerSelection>){
 if(!saved)return;
 const body=article.querySelector<HTMLElement>('.markdown,.trace-markdown')||article;
 function resolve(point:NonNullable<typeof saved>['anchor']):[Node,number]{
  if(body.contains(point.node)){
   const length=point.node.nodeType===Node.TEXT_NODE?point.node.textContent!.length:point.node.childNodes.length;
   if(point.offset<=length)return [point.node,point.offset];
  }
  let remaining=point.textOffset;
  const walker=document.createTreeWalker(body,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()){
   const length=walker.currentNode.textContent!.length;
   if(remaining<=length)return [walker.currentNode,remaining];
   remaining-=length;
  }
  return [body,body.childNodes.length];
 }
 window.getSelection()?.setBaseAndExtent(...resolve(saved.anchor),...resolve(saved.focus));
}

type AnswerLayoutProps={turn:ConversationTurn;children:ReactNode};
class AnswerLayout extends Component<AnswerLayoutProps>{
 private element:HTMLDivElement|null=null;
 private foldMotion?:Animation;
 componentWillUnmount(){this.foldMotion?.cancel();}
 private setElement=(element:HTMLDivElement|null)=>{this.element=element;};
 getSnapshotBeforeUpdate(previous:AnswerLayoutProps){
  const {turn}=this.props,answer=turn.final;
  if(!answer||(previous.turn.final?.id===answer.id&&previous.turn.active===turn.active))return null;
  const viewport=this.element?.closest<HTMLElement>('.conversation-scroll');
  const selector=`[data-answer-id="${CSS.escape(answer.id)}"]`;
  const old=this.element?.querySelector<HTMLElement>(selector);
  if(!old||!viewport?.clientHeight)return null;
  const bounds=old.getBoundingClientRect(),view=viewport.getBoundingClientRect();
  if(bounds.bottom<=view.top||bounds.top>=view.bottom)return null;
  // The legacy process renderer may hand this message to the final renderer.
  // Match the visible paragraph when wrapping differs between the two layouts.
  const blocks=Array.from(old.querySelectorAll<HTMLElement>(':is(.markdown,.trace-markdown) > *'));
  const index=blocks.findIndex(block=>block.getBoundingClientRect().bottom>view.top);
  const anchor=blocks[index]||old;
  return {viewport,selector,index,offset:anchor.getBoundingClientRect().top-view.top,selection:captureAnswerSelection(old)};
 }
 componentDidUpdate(_previous:AnswerLayoutProps,_state:unknown,saved:ReturnType<AnswerLayout['getSnapshotBeforeUpdate']>){
  // A final message and its action bar can arrive in separate commits.
  // Release the temporary end inset as soon as the actual footer takes over.
  if(this.element&&(!this.props.turn.active||!this.props.turn.final))this.element.style.paddingBlockEnd='';
  if(!saved)return;
  const answer=this.element?.querySelector<HTMLElement>(saved.selector);
  if(!answer)return;
  this.foldMotion?.cancel();
  restoreAnswerSelection(answer,saved.selection);
  const anchor=answer.querySelectorAll<HTMLElement>(':is(.markdown,.trace-markdown) > *')[saved.index]||answer;
  const delta=anchor.getBoundingClientRect().top-saved.viewport.getBoundingClientRect().top-saved.offset;
  // Preserve the reading position within the available scroll range as the trace folds.
  if(Math.abs(delta)<=.5)return;
  const top=saved.viewport.scrollTop;
  saved.viewport.scrollTo({top:top+delta,behavior:'instant'});
  // At the bottom, the browser can clamp the correction before the footer
  // exists. Reserve only the missing range and retry before the next paint.
  const remaining=saved.viewport.scrollTop-top-delta;
  if(remaining < -1&&this.props.turn.active&&this.element){
   this.element.style.paddingBlockEnd=Math.ceil(-remaining)+'px';
   saved.viewport.scrollTo({top:top+delta,behavior:'instant'});
  }
  // At the start of a short chat there is no scroll range left to absorb a
  // folding trace. Close the remaining space in flow, moving the footer with
  // the text and leaving no permanent spacer or competing scroll animation.
  if(remaining>1&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
   this.foldMotion=answer.animate([{paddingBlockStart:remaining+'px'},{paddingBlockStart:'0px'}],{
    duration:220,easing:'cubic-bezier(0.2, 0, 0.2, 1)',
   });
  }
 }
 render(){return <div className="turn-response" ref={this.setElement}>{this.props.children}</div>;}
}

type TurnTranscriptProps={surfaceVisible:boolean;turn:ConversationTurn;run:AgentRun;requests:import('./types').PersistentInputRequest[];allRequests:import('./types').PersistentInputRequest[];deliveries:import('./types').InputDelivery[];nativePending:string[];onOpenInput(id:string):void;onToggle():void;paused:boolean;status:string;hidePrompt:boolean;language:string;openFile?(file:import('./types').DeliveredFile):void;openReference?(path:string):void;openChanges(changes:import('./types').TurnFileChanges):void};
const TurnTranscript=memo(function TurnTranscript({surfaceVisible,turn,run,requests,allRequests,deliveries,nativePending,onOpenInput,onToggle,paused,status,hidePrompt,openFile,openReference,openChanges}:TurnTranscriptProps){
 const response=(message:ConversationTurn['user'],final:boolean)=>{
  const citationOnly=final&&isWeKnoraCitationEnvelope(message.text,turn.tools);
  return <Message key={message.historyItemKey??message.id} data-answer-id={message.id} role="article" aria-label={t('助手消息')}><MessageContent>
   {!citationOnly&&<MessageBody message={message} onFileLink={openReference}/>}
   {final&&<RenderErrorBoundary fallback={<WeKnoraEvidenceUnavailable/>}>
    <WeKnoraAnswer tools={turn.tools} runId={run.id} answer={message.text}/>
   </RenderErrorBoundary>}
  </MessageContent></Message>;
 };
 return <>
  {turn.user.modelChange&&<div className="turn-duration">{t('已切换模型：')}{turn.user.modelChange}</div>}
  {!hidePrompt&&turn.user.taskEvent&&<div role="status" data-task-event={turn.user.id} className="my-3 flex flex-wrap items-center gap-2 text-sm">
    <EventBadge variant="secondary">{turn.user.taskEvent.source}</EventBadge>{turn.user.text}
  </div>}
  {!hidePrompt&&turn.user.taskEvent&&<WorkspaceEvidence activity={turn.user.workspaceActivity}/>}
  {!hidePrompt&&!turn.user.taskEvent&&<UserMessage message={turn.user.formSubmissionId?undefined:turn.user} context={<><SkillTags snapshots={turn.user.skills}/><WorkspaceEvidence activity={turn.user.workspaceActivity}/></>} text={allRequests.some(r=>r.deliveryId&&r.deliveryId===turn.user.formSubmissionId)?t('已提交补充信息'):turn.user.text}/>}
  <AnswerLayout turn={turn}>
   {[
    ...turn.messages.filter(message=>isConversationMessage(message)&&!isCompletedPlan(message,turn)&&message.id!==turn.final?.id).map(message=>message.role==='user'?<UserMessage key={message.historyItemKey??message.id} message={message} text={message.text}/>:response(message,false)),
    <TurnProgress key="turn-progress" allRequests={allRequests} requests={requests} deliveries={deliveries} nativePending={nativePending} onOpenInput={onOpenInput} paused={paused} onToggle={onToggle} turn={turn} status={status} duration={turn.user.timing?.outcome&&!turn.active?<Duration timing={turn.user.timing}/>:null}/>,
    ...(run.taskApps||[]).filter(app=>app.resourceUri.startsWith('a2ui:')).map(app=>
      <TaskAppCard key={app.id} app={app} runId={run.id} visible={surfaceVisible} archived={!!run.archivedAt}/>),
    turn.final&&response(turn.final,true),
   ]}
   <TurnFiles run={run} turnKey={turn.user.id} openFile={openFile} openReference={openReference} openChanges={openChanges}/>{!turn.active&&<TurnActions turn={turn} runId={run.id}/>}
  </AnswerLayout>
 </>;
},(a,b)=>a.turn===b.turn&&a.surfaceVisible===b.surfaceVisible&&sameItems(a.run.taskApps,b.run.taskApps)&&a.paused===b.paused&&a.status===b.status&&a.hidePrompt===b.hidePrompt&&a.language===b.language&&a.run.id===b.run.id&&a.run.cwd===b.run.cwd&&a.run.archivedAt===b.run.archivedAt&&sameItems(a.run.fileChanges,b.run.fileChanges)&&sameItems(a.requests,b.requests)&&sameItems(a.allRequests,b.allRequests)&&sameItems(a.deliveries,b.deliveries)&&sameItems(a.nativePending,b.nativePending)&&a.onOpenInput===b.onOpenInput&&a.onToggle===b.onToggle&&a.openFile===b.openFile&&a.openReference===b.openReference&&a.openChanges===b.openChanges);

const MemoConversation=memo(RetainedConversation);
export default function Conversation(props:ComponentProps<typeof RetainedConversation>){
 const latest=useRef(props);latest.current=props;
 const handlers=useRef<Record<string,(...args:any[])=>any>>({});
 const forwarded={...props};
 for(const key of ['send','stop','approve','openSettings','openFile','openReference','openChanges','onOpenInput','onOptionsChange'] as const){
  if(typeof props[key]!=='function')continue;
  handlers.current[key]??=(...args:any[])=>(latest.current[key] as ((...values:any[])=>any)|undefined)?.(...args);
  (forwarded as Record<string,unknown>)[key]=handlers.current[key];
 }
 return <MemoConversation {...forwarded}/>;
}
