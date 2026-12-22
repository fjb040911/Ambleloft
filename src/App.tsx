import {WorkspaceSelections} from './WorkspaceComposer';
import {WorkspaceRecommendation} from './WorkspaceRecommendation';
import type {WorkspaceExpertChoice} from './types';
import {WorkspaceExpertPicker,workspaceExpertNotice,useWorkspaceExperts} from './WorkspaceExpertPicker';
import {useProviderWorkspace,icons as workspaceIcons} from './ProviderWorkspace';
import {blocksImageSend} from './message-attachments';
import {useComposerReceipt} from './useComposerReceipt';
import {useDraftState,restoreComposerOptions,restoreTaskDraft} from './useDraftState';
import {subscribeRuns,watchRunDetails} from './run-events';
import {useExpertChat,ExpertRecipient,ExpertTranscript} from './ExpertChat';
import {UpdateButton} from './Updates';
import {collaborationDestination,type CollaborationTarget} from './collaboration-navigation';
import ComposerAttachments from './ComposerAttachments';
import {saveReading} from './conversation-view-state';
import {captureTurnScrollAnchor} from './turn-scroll-anchor';
import ConversationViewport from './ConversationViewport';
import {MessageScrollerProvider,MessageScrollerItem} from './components/ui/message-scroller';
import PendingMessage from './PendingMessage';
import type {CenterRequest} from './SkillExtensionCenter';
import AboutDialog from './AboutDialog';
import ProjectContextBar from './ProjectContextBar';
import {useSshConnections} from './ssh-state';
import ProjectEditor from './ProjectEditor';
import './new-chat.css';
import SidebarResizeHandle from './SidebarResizeHandle';
import { searchableRunText } from './searchable-run-text';
import {Tooltip,TooltipTrigger,TooltipContent} from './components/ui/tooltip';
import ExtensionCategoryIcon from './ExtensionCategoryIcon';
import ExtensionIcon from './ExtensionIcon';
import {rememberSendOrigin,connectSentMessage} from './send-scroll';
import ChatComposer from './ChatComposer';
import {SidebarProvider,SidebarTrigger,useSidebar,Sidebar,SidebarHeader,SidebarFooter,SidebarMenu,SidebarMenuItem,SidebarMenuButton} from './components/ui/sidebar';
import ManagementDialog from './ManagementDialog';
import {Button} from './components/ui/button';
import {Input} from './components/ui/input';
import {Field,FieldLabel,FieldSet,FieldGroup,FieldDescription} from './components/ui/field';
import {NativeSelect,NativeSelectOption} from './components/ui/native-select';
import {TaskProjectInfo} from './ProjectInfo';
import WindowsChrome from './WindowsChrome';
import {GlobalActionsProvider,GlobalSidebarActions} from './GlobalActions';
import {draftForSend} from './draft-send';
import MessageDrawer from './MessageDrawer';
import type {MessagePosition} from './MessageCenter';
import WorkspaceSearch from './WorkspaceSearch';
import ProjectPicker from './ProjectPicker';
import FileChangesPanel from './FileChangesPanel';
import {useExtensions} from './extensions';
import {ArrowLeft,BriefcaseBusiness} from 'lucide-react';
import type {WorkforceHandle} from './Workforce';
import {workspaceGroups,workforcePages,WorkforceNavigation,type WorkspaceGroup,type WorkforceView} from './WorkspaceNavigationItems';
import ExtensionWorkbench,{ExtensionNavigation,businessEntries,businessTitle} from './ExtensionWorkbench';
import ExtensionInteraction from './ExtensionInteraction';
import {AccountMenu, EnterpriseShortcuts, ServiceAccess} from './EnterpriseAccount';
import { t, setLanguage, useLanguage } from './i18n';
import { lazy, Suspense, startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
const SkillExtensionCenter=lazy(()=>import('./SkillExtensionCenter'));
const Workforce=lazy(()=>import('./Workforce'));
const SettingsWorkspace=lazy(()=>import('./SettingsWorkspace'));
const Conversation=lazy(()=>import('./Conversation'));
import {ChatTerminalRun} from './ChatFileMenu';
import TerminalDock from './TerminalDock';
import { ArrowRight, Check, ChevronDown, ChevronRight, Info, Cloud, Cpu, FileText, Folder, FolderPlus, HardDrive, Laptop, LayoutGrid, Monitor, Moon, ListTodo, FolderOpen, PanelLeft, Plus, Puzzle, Settings, ShieldCheck, Sun, Trash2, X } from 'lucide-react';
import Modal from './Modal';
import { bridge, emptyWorkspace } from './storage';
import WorkspaceNavigation, { workspaceTasks, type NavTask } from './WorkspaceNavigation';

import ProjectFilePanel, {useFilePanelOpen} from './ProjectFilePanel';
import SkillTags from './SkillTags';
import ComposerErrorNotice from './ComposerErrorNotice';
import {composerError} from './model-service-feedback';
import ComposerControls, {type ComposerOptions} from './ComposerControls';
import {isRunning,runStatus} from './run-status';
import type { ConnectorLaunch, AgentRun, ProviderConfig, ProviderCatalog, Device, Page, Project, Task, Theme, Workspace } from './types';

const pages = [{ id: 'plugins', label: '技能与扩展', icon: Puzzle }] as const;


function runSummary(run:AgentRun):AgentRun{
 if(run.summaryOnly)return run;
 const {messages,tools,plans,artifacts,taskApps,fileChanges,historyBefore,turnOffset,totalTurns,...status}=run;
 const lastTurnStartedAt=run.lastTurnStartedAt||messages.findLast(message=>message.role==='user'&&!message.turnKey)?.timing?.startedAt||run.createdAt;
 return {...status,lastTurnStartedAt,messages:[],tools:[],summaryOnly:true};
}

function withRunPage(summary:AgentRun,page:AgentRun):AgentRun{
 if(summary.historyGeneration&&summary.historyGeneration!==page.historyGeneration)return summary;
 const {messages,tools,plans,artifacts,fileChanges,taskApps,historyGeneration,historyBefore,turnOffset,totalTurns}=page;
 return {...summary,messages,tools,plans,artifacts,fileChanges,taskApps,historyGeneration,historyBefore,turnOffset,totalTurns,summaryOnly:false};
}

export default function App() { return <SidebarProvider className="contents" keyboardShortcut={false}><Suspense fallback={<p role="status">{t('正在加载…')}</p>}><WorkspaceApp/></Suspense></SidebarProvider>; }

function WorkspaceApp() {
  // Vite full reloads must not discard the current task while opening local files.
  const sshState=useSshConnections();
  const [resumeView]=useState(()=>{try{const value=JSON.parse(sessionStorage.getItem('atelier.active-view.v1')||'null');return value&&typeof value==='object'?value:{};}catch{return {};}});
  const activeLocale=useLanguage();
  const {snapshot:extensions,loaded:extensionsLoaded,error:extensionsError}=useExtensions();
  const providers=extensions.installed.filter(i=>i.workspace&&i.enabled&&i.trusted);
  const business=businessEntries(extensions).filter(i=>!i.workspace);
  const [extensionToolbar,setExtensionToolbar]=useState<HTMLDivElement|null>(null);
  const [advancedEntry,setAdvancedEntry]=useState(false);
  const [extensionViewId,setExtensionViewId]=useState<string|null>(typeof resumeView.extensionViewId==='string'?resumeView.extensionViewId:null);
  const extensionViews=extensions.installed.filter(item=>item.enabled).flatMap(item=>item.manifest.contributes.views||[]);
  const nativeExtension=extensions.installed.find(item=>item.manifest.id===extensionViewId);
  const extensionView=extensionViews.find(view=>view.id===extensionViewId);
  useEffect(()=>{const open=(event:Event)=>{const target=(event as CustomEvent<string|{taskHome:string}>).detail;setAdvancedEntry(typeof target!=='string');setExtensionViewId(typeof target==='string'?target:target.taskHome);setSettingsOpen(false);messageTrigger.current=null;setMessagesOpen(false);setActiveGroup('extensions');setPage('extension-view');};window.addEventListener('extensions:open',open);return()=>window.removeEventListener('extensions:open',open);},[]);
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [connectorLaunch,setConnectorLaunch]=useState<ConnectorLaunch>();
  const [settingsSection,setSettingsSection]=useState('general');
  const [centerVisited,setCenterVisited]=useState(resumeView.page==='plugins');
  const [workforceVisited,setWorkforceVisited]=useState(resumeView.page==='workforce');
  const lastExtensionPage=useRef<'plugins'|'extension-view'>(resumeView.page==='plugins'?'plugins':'extension-view');
  const [centerRequest,setCenterRequest]=useState<CenterRequest>({serial:0});
  useEffect(()=>{const settings=(event:Event)=>{openCenter({tab:'installed',kind:'extension',entityId:(event as CustomEvent<string>).detail,manage:true});};window.addEventListener('extensions:settings',settings);return()=>window.removeEventListener('extensions:settings',settings);},[]);
  const openCenter=(request:Omit<CenterRequest,'serial'>={})=>{setCenterRequest(previous=>({...request,serial:previous.serial+1}));setSettingsOpen(false);setMessagesOpen(false);setActiveGroup('extensions');setCenterVisited(true);setPage('plugins');};
  useEffect(()=>{const store=window.desktop?.store;const open=(value:{sourceId:string;listingId:string;updateEntityId?:string}|null)=>{if(value)openCenter({...value,tab:value.updateEntityId?'installed':'discover'});};const failed=(value:{code:'STORE_UNTRUSTED_SOURCE'}|null)=>{if(value?.code==='STORE_UNTRUSTED_SOURCE')openCenter({openError:value.code});};const off=store?.onOpen(open),offError=store?.onOpenError?.(failed);void store?.pendingOpen().then(open).catch(()=>{});void store?.pendingOpenError?.().then(failed).catch(()=>{});return()=>{off?.();offError?.();};},[]);
  const [catalog,setCatalog]=useState<ProviderCatalog>({defaultId:null,providers:[]});
  const [composerOptions,setComposerOptions,optionsStorageError]=useDraftState<ComposerOptions>('new-chat:options',{permission:'default'},restoreComposerOptions);
  const [choice,setChoice]=useState<{providerId:string;model:string}|null>(null);
  const settingsFocus=useRef<HTMLElement|null>(null),restoreSettingsFocus=useRef(false);
  useLayoutEffect(()=>{
    if(settingsOpen||!restoreSettingsFocus.current)return;
    restoreSettingsFocus.current=false;
    const target=settingsFocus.current;
    if(!target?.isConnected)return;
    let frame=0;
    const deadline=performance.now()+500;
    const restore=()=>{
      if(document.activeElement!==document.body||!target.isConnected)return;
      target.focus({preventScroll:true});
      // Chromium can briefly reject focus while removing the settings view.
      if(document.activeElement===document.body&&performance.now()<deadline)frame=requestAnimationFrame(restore);
    };
    restore();
    return()=>cancelAnimationFrame(frame);
  },[settingsOpen]);
  const [provider, setProvider] = useState<ProviderConfig | null>(null);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [runsLoaded,setRunsLoaded]=useState(false);
  const [runId, setRunId] = useState<string | null>(typeof resumeView.runId==='string'?resumeView.runId:null);
  const [recentRunIds,setRecentRunIds]=useState<string[]>([]);
  const residentRunsRef=useRef(new Set<string>());
  const canReloadRun=!!window.desktop?.setRunDetails&&!!window.desktop.getRunPage;
  const [workforceConversation,setWorkforceConversation]=useState<string|null>(null);
  const [workforceTarget,setWorkforceTarget]=useState<CollaborationTarget>();
  const [submitting, setSubmitting] = useState(false);
  const launchLock=useRef(false);
  // Only the latest navigation intent may select the visible conversation after an await.
  const navigationVersion=useRef(0);
  const launchVersion=useRef(0);
  const launchViewport=useRef<HTMLDivElement>(null);
  const [launchError,setLaunchError]=useState('');
  const [pendingLaunch,setPendingLaunch]=useState<{text:string;id:string}|null>(null);
  const currentRun = runs.find(run => run.id === runId && (!run.archivedAt||!!run.collaboration&&workforceConversation===run.id));
  const restoringRun=!!window.desktop?.listRuns&&!!runId&&!currentRun&&!runsLoaded;
  const activeRun = runs.find(isRunning);
  useEffect(()=>{
   if(!currentRun?.summaryOnly||!window.desktop?.getRunPage)return;
   let cancelled=false;
   window.desktop.getRunPage({id:currentRun.id}).then(run=>{if(!cancelled)setRuns(current=>current.map(item=>item.id===run.id&&item.summaryOnly?run:item));}).catch(e=>{if(!cancelled)setError(e.message);});
   return()=>{cancelled=true;};
  },[runId,currentRun?.summaryOnly]);
  useEffect(()=>{
   // A retained workspace view may cache history, but must never rewrite a new task's target.
   if(!workforceConversation||runId!==workforceConversation||currentRun||!window.desktop?.getRunPage)return;
   let cancelled=false;
   window.desktop.getRunPage({id:workforceConversation}).then(run=>{if(!cancelled){setRuns(items=>items.some(item=>item.id===run.id)?items:[run,...items]);}}).catch(e=>{if(!cancelled)setError(e.message);});
   return()=>{cancelled=true;};
  },[workforceConversation,runId,currentRun?.id]);

  const selectedRunRef=useRef(runId);selectedRunRef.current=runId;
  const [unread,setUnread]=useState<Set<string>>(new Set());
  useEffect(()=>{if(runId)setUnread(old=>{const next=new Set(old);next.delete(runId);return next;});},[runId]);
  const acceptRun = (incoming: AgentRun) => {
    const run=canReloadRun&&!residentRunsRef.current.has(incoming.id)?runSummary(incoming):incoming;
    if(run.id!==selectedRunRef.current&&['completed','failed'].includes(run.status))setUnread(old=>new Set([...old,run.id]));
    setRuns(current => current.some(item=>item.id===run.id)?current.map(item=>{
      if(item.id!==run.id)return item;
      if(!run.summaryOnly||item.summaryOnly)return run;
      return withRunPage(run,item);
    }):[run,...current]);
  };
  const [selectedEmployeeName,setSelectedEmployeeName]=useState('');
  const [employeeModel,setEmployeeModel]=useState<{id:string;choice?:{providerId:string;model:string}}|null>(null);
  const expertChoice=employeeModel?.id===composerOptions.employeeId&&catalog.providers.some(p=>p.id===employeeModel?.choice?.providerId)?employeeModel?.choice:undefined;
  useEffect(()=>{let live=true;const id=composerOptions.employeeId;if(id)void window.desktop?.workforce?.snapshot().then(s=>{if(!live)return;const employee=s.employees.find(e=>e.id===id);setSelectedEmployeeName(employee?.name||t('AI 专家'));setEmployeeModel({id,choice:employee?.modelChoice});}).catch(()=>{});return()=>{live=false;};},[composerOptions.employeeId]);
  const [page, setPage] = useState<Page>(['home','projects','plugins','devices','extension-view','workforce'].includes(resumeView.page)?resumeView.page:'home');
  const visibleRunId=page==='home'?runId:page==='workforce'?workforceConversation:null;
  const residentRunIds=useMemo(()=>new Set([...(visibleRunId?[visibleRunId]:[]),...recentRunIds.filter(id=>id!==visibleRunId)].slice(0,3)),[visibleRunId,recentRunIds]);
  residentRunsRef.current=residentRunIds;
  useEffect(()=>{
    if(!canReloadRun)return;
    setRuns(previous=>previous.some(run=>!run.summaryOnly&&!residentRunIds.has(run.id))
      ?previous.map(run=>residentRunIds.has(run.id)?run:runSummary(run)):previous);
  },[canReloadRun,residentRunIds]);
  useEffect(()=>{
    if(visibleRunId)setRecentRunIds(previous=>previous[0]===visibleRunId?previous:[visibleRunId,...previous.filter(id=>id!==visibleRunId)].slice(0,3));
  },[visibleRunId]);
  const detailRunId=settingsOpen?null:visibleRunId;
  useEffect(()=>{if(detailRunId)return watchRunDetails([detailRunId]);},[detailRunId]);
  const [workspace, setWorkspace] = useState<Workspace>(emptyWorkspace);
  const [ready, setReady] = useState(false);
  const [device, setDevice] = useState<Device | null>(null);
  const [error, setError] = useState('');
  const [managementError, setManagementError] = useState('');
  const [saving, setSaving] = useState(false);
  const [prompt, setPrompt,draftStorageError] = useDraftState('new-chat:text','');
  const [projectId, setProjectId] = useState(typeof resumeView.projectId==='string'?resumeView.projectId:'');
  const [activeGroup,setActiveGroup]=useState<WorkspaceGroup>(workspaceGroups.some(group=>group.id===resumeView.activeGroup)?resumeView.activeGroup:resumeView.page==='workforce'?'workforce':['plugins','extension-view'].includes(resumeView.page)?'extensions':resumeView.runId&&!resumeView.projectId?'chats':'projects');
  const activityLayout=true;
  const {open:sidebarOpen,setOpen,isMobile,openMobile,setOpenMobile,toggleSidebar}=useSidebar();
  const sidebar=isMobile?openMobile:sidebarOpen;
  const workforceRef=useRef<WorkforceHandle>(null);
  const [workforceView,setWorkforceView]=useState<WorkforceView>(workforcePages.some(item=>item.id===resumeView.workforceView)?resumeView.workforceView:'spaces');
  const [workforceBusy,setWorkforceBusy]=useState(false);
  useEffect(()=>{try{sessionStorage.setItem('atelier.active-view.v1',JSON.stringify({page,runId,projectId,extensionViewId,activeGroup,workforceView}));}catch{}},[page,runId,projectId,extensionViewId,activeGroup,workforceView]);
  const setSidebar=(value:boolean)=>isMobile?setOpenMobile(value):setOpen(value);
  const closeNarrowSidebar=()=>{if(isMobile)setOpenMobile(false);};
  useEffect(()=>{if(page==='plugins'||page==='extension-view')lastExtensionPage.current=page;},[page]);
  const showProvider=(id:string,project='')=>{
    navigationVersion.current++;setExtensionViewId(id);setActiveGroup('extensions');setProjectId(project);setRunId(null);
    setSettingsOpen(false);setMessagesOpen(false);setError('');setPage('extension-view');closeNarrowSidebar();
  };
  const openBusiness=(id:string)=>{setAdvancedEntry(false);setExtensionViewId(id);setActiveGroup('extensions');setSettingsOpen(false);setMessagesOpen(false);setPage('extension-view');closeNarrowSidebar();};
  const enterExtensions=()=>{
    setAdvancedEntry(false);
    setActiveGroup('extensions');
    if(nativeExtension?.workspace){setExtensionViewId(null);openCenter({tab:'installed'});return;}
    if(page==='plugins'||page==='extension-view')return;
    if(lastExtensionPage.current==='plugins'){setCenterVisited(true);setPage('plugins');return;}
    setSettingsOpen(false);setMessagesOpen(false);setPage('extension-view');
  };
  const firstBusinessId=(business.find(item=>item.home?.available!==false)||business[0])?.manifest.id;
  useLayoutEffect(()=>{
    if(page!=='extension-view'||extensionViewId||!extensionsLoaded||extensionsError)return;
    if(firstBusinessId){
      setExtensionViewId(firstBusinessId);
    }else{
      openCenter({tab:'discover'});
      closeNarrowSidebar();
    }
  },[page,extensionViewId,extensionsLoaded,extensionsError,firstBusinessId]);

  useEffect(()=>{if(settingsOpen)setOpenMobile(false);},[settingsOpen,setOpenMobile]);
  const [searchSkillId,setSearchSkillId]=useState<string>();
  const [searchOpen,setSearchOpen]=useState(false);
  const [messagesOpen,setMessagesOpen]=useState(false);
  const messageTrigger=useRef<HTMLElement|null>(null);
  const messagePosition=useRef<MessagePosition|null>(null);
  const openMessages=()=>{messagePosition.current=null;messageTrigger.current=document.activeElement as HTMLElement;setMessagesOpen(true);};
  const [modal, setModal] = useState<'help' | 'delete' | null>(null);
  const [taskDetail, setTaskDetail] = useState<Task | null>(null);
  const [continuingDraft,setContinuingDraft,originStorageError]=useDraftState<Task|null>('new-chat:origin',null,value=>{
    const draft=restoreTaskDraft(value);
    return draft&&(draft.projectId||null)===(resumeView.projectId||null)?draft:null;
  });
  const composerTarget=JSON.stringify([projectId||null,continuingDraft?.id||null]);
  const composerReceipt=useComposerReceipt('new-chat',receipt=>{
    setPrompt(current=>current===receipt.text?current:[receipt.text,current].filter(Boolean).join('\n\n'));
    setComposerOptions(current=>({...current,
      workspaceInput:current.workspaceInput??receipt.options.workspaceInput,attachments:[...(receipt.options.attachments||[]),...(current.attachments||[])].filter((file,index,all)=>all.findIndex(other=>other.path===file.path)===index),
      selectedSkillIds:[...new Set([...(receipt.options.selectedSkillIds||[]),...(current.selectedSkillIds||[])])],
    }));
  },async(id,receipt)=>{
    if(!id||page!=='home'||runId||launchVersion.current!==navigationVersion.current)return;
    if(receipt?.targetKey&&receipt.targetKey!==composerTarget)return;
    const version=navigationVersion.current;
    // Older receipts carry only a run ID. Verify its owner before selecting it.
    let target=runs.find(run=>run.id===id);
    if(!target){
      try{target=await window.desktop?.getRunPage?.({id});}catch{return;}
    }
    if(!target||target.archivedAt||version!==navigationVersion.current)return;
    if((target.projectId||null)!==(projectId||null)||(target.draftId||null)!==(continuingDraft?.id||null))return;
    const acceptedRun=target;
    setRuns(items=>items.some(run=>run.id===id)?items:[acceptedRun,...items]);
    setRunId(id);
    setContinuingDraft(null);
    setComposerOptions(current=>({...current,
      workspaceInput:undefined,attachments:current.attachments?.filter(file=>!receipt?.options.attachments?.some(sent=>sent.path===file.path)),
      selectedSkillIds:current.selectedSkillIds?.filter(skill=>!receipt?.options.selectedSkillIds?.includes(skill)),
    }));
  },composerTarget);
  const afterCreate=useRef<{id:string;created(id:string):void}|null>(null);
  const createForExtension=(name:string,created:(id:string)=>void)=>{
    const id=crypto.randomUUID();
    afterCreate.current={id,created};
    setManagementError('');
    setProjectEditor({id,name,path:'',description:'',createdAt:new Date().toISOString()});
  };
  const [projectEditor, setProjectEditor] = useState<Project | null>(null);
  useEffect(()=>setManagementError(''),[projectEditor?.id]);
  const [taskEditor, setTaskEditor] = useState<NavTask | null>(null);
  const [deleteTask, setDeleteTask] = useState(false);
  const [managing, setManaging] = useState(false);
  const [notice, setNotice] = useState('');
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const workspaceRef = useRef(workspace);
  const visibleTaskRef = useRef({page,runId,draftId:continuingDraft?.id});
  visibleTaskRef.current={page,runId,draftId:continuingDraft?.id};
  useEffect(()=>setLaunchError(''),[page,runId,projectId,continuingDraft?.id]);
  const writeQueue = useRef(Promise.resolve());

  useEffect(() => {
    bridge.load().then(state => { workspaceRef.current = state; setWorkspace(state); setReady(true); }).catch(() => setError('无法读取工作台数据。为避免覆盖已有内容，保存已暂停。请重启应用重试。'));
    bridge.device().then(setDevice).catch(() => setError('无法读取设备信息，请重新打开设备页面或重启应用。'));
  }, []);
  useEffect(()=>window.desktop?.onWorkspace?.(state=>{if((state.revision??0)>=(workspaceRef.current.revision??0)){workspaceRef.current=state;setWorkspace(state);}}),[]);
  const refreshProviders=async()=>{
    if(!window.desktop)return;
    if(window.desktop.listProviders){
      const next=await window.desktop.listProviders();
      setCatalog(next);setProvider(next.providers.find(p=>p.id===next.defaultId)||null);
      setChoice(old=>old && next.providers.some(p=>p.id===old.providerId)?old:null);
      setComposerOptions(old=>{
        if(!old.providerId||next.providers.some(p=>p.id===old.providerId))return old;
        const {providerId,model,confirmProviderChange,confirmedProviderBaseUrl,...rest}=old;
        return rest;
      });
    }else setProvider(await window.desktop.getProvider());
  };
  useEffect(() => {
    if (!window.desktop?.getProvider) return;
    refreshProviders().catch(error => setError(error.message));
    const offProviders=window.desktop.onProvidersChanged?.(()=>{void refreshProviders().catch(error=>setError(error.message));});
    const off = subscribeRuns(acceptRun);
    window.desktop.listRuns().then(list=>{
      setRuns(current=>[...current,...list.filter(item=>!current.some(run=>run.id===item.id))]);
      setRunsLoaded(true);
    }).catch(error=>setError(error.message));
    return ()=>{off();offProviders?.();};
  }, []);
  useEffect(()=>{const scale=[90,100,110,120,130].includes(workspace.fontScale||100)?(workspace.fontScale||100)/100:1;document.documentElement.style.setProperty('--font-scale',String(scale));document.documentElement.style.fontSize=`${16*scale}px`;},[workspace.fontScale]);
  useEffect(()=>{const update=()=>setLanguage(workspace.language||'zh-CN');update();window.addEventListener('languagechange',update);return()=>window.removeEventListener('languagechange',update);},[workspace.language]);
  useEffect(() => { document.documentElement.dataset.theme = workspace.theme; }, [workspace.theme]);
  useEffect(() => { if (notice) { const timer = setTimeout(() => setNotice(''), 4000); return () => clearTimeout(timer); } }, [notice]);

  // State setters are batched: callers opening a task must pass its destination project.
  const navigate = (next: Page, destinationProjectId = projectId, settingsTrigger?: HTMLElement) => { navigationVersion.current++; if(next==='messages'){openMessages();return;}messageTrigger.current=null;setMessagesOpen(false); if(next==='settings'){settingsFocus.current=settingsTrigger??(document.activeElement instanceof HTMLElement?document.activeElement:null);setSettingsOpen(true);return;}setSettingsOpen(false);if(next!=='workforce')setWorkforceConversation(null);if(next==='workforce'){setWorkforceVisited(true);setActiveGroup('workforce');}if(next==='home'||next==='projects'){
    const ext=workspaceRef.current.projects.find(p=>p.id===destinationProjectId)?.provider?.extensionId;
    if(ext){setExtensionViewId(ext);setActiveGroup('extensions')}else setActiveGroup(next==='projects'||destinationProjectId?'projects':'chats');
  }setPage(next); };
  useEffect(()=>{
    const open=()=>{settingsFocus.current=document.activeElement instanceof HTMLElement?document.activeElement:null;setSettingsSection('storage');setSettingsOpen(true);};
    window.addEventListener('ambleloft:storage',open);
    return ()=>window.removeEventListener('ambleloft:storage',open);
  },[]);
  const enterGroup=(group:WorkspaceGroup)=>{
    const nextOpen=!!activeDesk||activeGroup!==group||!sidebar;
    if(group==='workforce')navigate('workforce');
    else if(group==='extensions')enterExtensions();
    else {if(activeDesk){setProjectId('');setRunId(null);setContinuingDraft(null);navigate('home','')}else if(page==='plugins'||page==='extension-view'||page==='workforce')navigate('home');setActiveGroup(group);}
    setSidebar(nextOpen);
  };
  const openWorkforceView=async(view:WorkforceView)=>{
    if(workforceRef.current&&!await workforceRef.current.selectView(view))return;
    setWorkforceConversation(null);setWorkforceView(view);navigate('workforce');closeNarrowSidebar();
  };
  const persist = (update: (current: Workspace) => Workspace): Promise<void> => {
    setSaving(true);
    const operation = writeQueue.current.then(async () => {
      const before=workspaceRef.current;
      const next = await bridge.update(before,update(before));
      workspaceRef.current = next;
      setWorkspace(next);
    });
    writeQueue.current = operation.catch(() => {});
    return operation.catch(async(error) => {try{const fresh=await bridge.load();workspaceRef.current=fresh;setWorkspace(fresh);}catch{}setError(String(error.message).includes('CONFLICT')?'内容已在其他位置更新，请核对后重试。':'保存失败，数据未更新。请检查可用磁盘空间后重试。');throw error;}).finally(() => setSaving(false));
  };
  const addProject = async () => { if(ready) {setProjectEditor({id:crypto.randomUUID(),name:'',path:'',description:'',createdAt:new Date().toISOString()});} };
  const newTask = (project = '') => { setPendingLaunch(null);setLaunchError('');setError(''); setContinuingDraft(null); setChoice(null); setComposerOptions({permission:'default'}); setProjectId(project); setRunId(null); navigate('home',project); setTaskDetail(null); setPrompt(''); setTimeout(() => promptRef.current?.focus(), 0); };
  const openProject = (id:string) => {
    const providerId=workspace.projects.find(p=>p.id===id)?.provider?.extensionId;
    if(providerId){showProvider(providerId,id);return}
    void window.desktop?.touchSearchItem?.({kind:'project',id}).catch(()=>{});setContinuingDraft(null);setProjectId(id);setRunId(null);navigate('projects');};
  const openExecution = async(id:string,full=false) => {
    const version=++navigationVersion.current;
    try{
      const cached=runs.find(r=>r.id===id),run=cached||await window.desktop?.getRunPage?.({id});
      if(version!==navigationVersion.current)return;
      if(!run)throw Error(t('任务不存在'));
      setError('');setContinuingDraft(null);setTaskDetail(null);setProjectId(run.projectId||'');
      setRuns(items=>items.some(r=>r.id===run.id)?items:[run,...items]);
      if(run.collaboration){
        const snapshot=await window.desktop!.spaces!.snapshot(),destination=collaborationDestination(run,snapshot);
        if(version!==navigationVersion.current)return;
        if(destination)setWorkforceTarget(previous=>({...destination,serial:(previous?.serial||0)+1}));
        setRunId(full||!destination?id:null);setWorkforceConversation(full||!destination?id:null);navigate('workforce');
      }else if(full){setRunId(id);setWorkforceConversation(id);navigate('workforce');}
      else{setRunId(id);navigate('home',run.projectId||'');}
      closeNarrowSidebar();
    }catch(e){if(version===navigationVersion.current)setError((e as Error).message);}
  };
  const openTask = (task:NavTask) => {void window.desktop?.touchSearchItem?.({kind:'task',id:task.id}).catch(()=>{});setContinuingDraft(null);setProjectId(task.projectId||'');if(task.draft){const draft=workspace.tasks.find(t=>t.id===task.id);if(!draft)return;if(draft.archivedAt){setTaskDetail(draft);return;}setContinuingDraft(draft);setChoice(null);setRunId(null);setPrompt(draft.prompt);setComposerOptions({permission:'default',attachments:draft.attachments,selectedSkillIds:draft.selectedSkillIds,employeeId:draft.employeeId,workspaceInput:draft.workspaceInput,workspaceExpert:draft.workspaceExpert});setTaskDetail(null);setError('');navigate('home',task.projectId||'');setTimeout(()=>promptRef.current?.focus(),0);}else{void openExecution(task.id);}};
  const manage = async (operation:()=>Promise<void>) => {setManaging(true);setManagementError('');try{await operation();}catch(error){setManagementError((error as Error).message);setError((error as Error).message);}finally{setManaging(false);}};
  const moveProject = (id:string,targetId:string,side:'before'|'after') => persist(state=>{
    const project=state.projects.find(item=>item.id===id);
    if(!project||id===targetId)return state;
    const projects=state.projects.filter(item=>item.id!==id);
    const target=projects.findIndex(item=>item.id===targetId);
    if(target<0)return state;
    projects.splice(target+(side==='after'?1:0),0,project);
    return {...state,projects};
  });
  const saveProject = () => manage(async()=>{
    if(!projectEditor?.name.trim()||!projectEditor.path.trim())throw new Error('请填写项目名称并选择工作目录');
    const project={...projectEditor,name:projectEditor.name.trim(),path:projectEditor.path.trim()};
    if(project.type==='ssh'){if(!window.desktop?.ssh||!project.connectionId)throw new Error('请先配置 SSH 连接');project.path=(await window.desktop.ssh.validate({id:project.connectionId,path:project.path,environment:project.environment})).path;}
    await persist(state=>{if(state.projects.find(p=>p.id===project.id)?.revision!==project.revision)throw new Error('CONFLICT: 项目已更新，请重新打开编辑');return {...state,projects:state.projects.some(p=>p.id===project.id)?state.projects.map(p=>p.id===project.id?project:p):[project,...state.projects]};});
    setProjectEditor(null);
    const pending=afterCreate.current;afterCreate.current=null;
    if(pending?.id===project.id)pending.created(project.id);
    else openProject(project.id);
  });
  const removeProject = () => manage(async()=>{
    if(!projectEditor)return;
    if(activeRun)throw new Error('请先等待当前任务结束，再删除项目');
    // Project tasks are archived when their project is removed.
    await persist(state=>({...state,projects:state.projects.filter(p=>p.id!==projectEditor.id),tasks:state.tasks.map(t=>t.projectId===projectEditor.id?{...t,projectId:null,archivedAt:t.archivedAt||new Date().toISOString()}:t)}));
    if(projectId===projectEditor.id)newTask();setProjectEditor(null);
  });
  const editRunMetadata = async(input:Parameters<NonNullable<typeof window.desktop>['editRun']>[0])=>{
    const result=await window.desktop!.editRun(input);
    const saved=result.find(run=>run.id===input.id);
    if(!input.remove&&!saved)throw new Error('任务更新结果缺失，请重新打开任务确认');
    // IPC returns summaries for every run. Applying that list would unmount other
    // open conversations and overwrite events received while the edit was pending.
    setRuns(current=>input.remove?current.filter(run=>run.id!==input.id):current.map(run=>
      run.id===input.id&&saved?{...run,title:saved.title,projectId:saved.projectId,archivedAt:saved.archivedAt}:run));
    return saved;
  };
  const afterTaskArchived=(task:{id:string;projectId?:string|null},draft=false)=>{
    const view=visibleTaskRef.current;
    if(view.page!=='home'||(draft?view.draftId:view.runId)!==task.id)return;
    if(task.projectId&&workspaceRef.current.projects.some(project=>project.id===task.projectId)){
      setPrompt('');setChoice(null);setComposerOptions({permission:'default'});setTaskDetail(null);setError('');
      openProject(task.projectId);
    }else newTask();
  };
  const saveTaskEdit = (remove=false) => manage(async()=>{
    if(!taskEditor)return;
    if(taskEditor.draft)await persist(state=>{if(state.tasks.find(t=>t.id===taskEditor.id)?.revision!==taskEditor.revision)throw new Error('CONFLICT: 草稿已更新，请重新打开编辑');return {...state,tasks:remove?state.tasks.map(t=>t.id===taskEditor.id?{...t,archivedAt:new Date().toISOString()}:t):state.tasks.map(t=>t.id===taskEditor.id?{...t,title:taskEditor.title.trim(),projectId:taskEditor.projectId}:t)};});
    if(taskEditor.draft){
      const saved=workspaceRef.current.tasks.find(task=>task.id===taskEditor.id);
      if(remove&&saved)afterTaskArchived(saved,true);
    }else if(window.desktop){
      const saved=await editRunMetadata({id:taskEditor.id,...(remove?{archived:true}:{title:taskEditor.title,projectId:taskEditor.projectId})});
      if(remove&&saved)afterTaskArchived(saved);
    }
    setTaskEditor(null);setDeleteTask(false);
  });
  const providerId=page==='home'?workspace.projects.find(p=>p.id===(currentRun?.projectId||projectId))?.provider?.extensionId:page==='extension-view'?extensionViewId:null;
  const activeDesk=providers.find(entry=>entry.manifest.id===providerId);
  const newToolbarTask=()=>{if(!activeDesk||projectId)newTask(activeDesk?projectId:'');};
  const taskProject=activeDesk?projectId:activeGroup==='projects'&&(page==='projects'||page==='home')?(currentRun?currentRun.projectId:projectId):'';
  useEffect(() => window.desktop?.onCommand(command => {
    if(command.startsWith('task-notice:')){window.dispatchEvent(new CustomEvent('workspace-notice',{detail:command.slice(12)}));return;}
    if (command === 'terminal') window.dispatchEvent(new CustomEvent('terminal:open'));
    if (command === 'new-task'&&(!activeDesk||taskProject)) newTask(taskProject);
    if (command === 'settings') navigate('settings');
    if (command === 'sidebar') toggleSidebar();
    if (command === 'add-project') void addProject();
    if (command === 'messages') { navigate('messages'); return; }
    if (command === 'search' && document.activeElement?.closest('.terminal-panel')) { window.dispatchEvent(new Event('terminal:search')); return; }
    if (command === 'search' && document.querySelector('.app-shell:not([inert]) .file-panel-slot.is-open .file-code')) { window.dispatchEvent(new Event('file-code-find')); return; }
    if (command === 'search') document.querySelector<HTMLInputElement>('.settings-workspace input[type=search], .app-shell:not([inert]) input[type=search]')?.focus();
  }), [ready,taskProject,activeDesk]);

  useEffect(()=>window.desktop?.onOpenConversation?.(ref=>{void (async()=>{try{if(ref.kind==='draft'){const version=++navigationVersion.current;const state=await window.desktop!.readWorkspace();if(version!==navigationVersion.current)return;const draft=state.tasks.find(d=>d.id===ref.recordId);if(!draft)return;if((state.revision??0)>=(workspaceRef.current.revision??0)){workspaceRef.current=state;setWorkspace(state);}if(draft.archivedAt){setTaskDetail(draft);setModal(null);setError('');return;}setError('');setComposerOptions({permission:'default',attachments:draft.attachments,selectedSkillIds:draft.selectedSkillIds,employeeId:draft.employeeId,workspaceInput:draft.workspaceInput,workspaceExpert:draft.workspaceExpert});setContinuingDraft(draft);setChoice(null);setRunId(null);setPrompt(draft.prompt);setProjectId(draft.projectId||'');navigate('home',draft.projectId||'');}else{await openExecution(ref.recordId);}}catch(error){setError((error as Error).message);}})();}),[]);
  const isWorkspaceProject=!!providerId&&page==='home';
  const expertSelection=composerOptions.workspaceExpert?.projectId===projectId ? composerOptions.workspaceExpert : null;
  const expertProject=workspace.projects.find(p=>p.id===projectId);
  const [expertReturn,setExpertReturn]=useState('');
  useEffect(()=>{if(page!=='workforce')setExpertReturn('');},[page]);
  const returning=page==='workforce'&&!!expertReturn&&expertReturn===projectId&&!workforceConversation;
  const returnDesk=returning?providers.find(e=>e.manifest.id===expertProject?.provider?.extensionId):undefined;
  const matches=useWorkspaceExperts(!currentRun&&isWorkspaceProject?activeDesk:returnDesk,expertProject,expertSelection);
  const composerMenu=isWorkspaceProject&&activeDesk?.workspace?.composer&&activeDesk.manifest.id===expertProject?.provider?.extensionId
   ? {entry:activeDesk,data:matches.data,projectId,choice:expertSelection,refresh:matches.refresh}:undefined;
  const expertNotice=extensionsLoaded&&isWorkspaceProject&&expertSelection
    ?workspaceExpertNotice(expertSelection,extensions.installed,true)||matches.notice:undefined;
  const expertHint=composerOptions.workspaceRouting!=='off'&&page==='home'&&isWorkspaceProject&&!currentRun&&!continuingDraft&&(activeDesk?.workspace?.expertRecommendations||activeDesk?.workspace?.composer)&&
    activeDesk.manifest.id===expertProject?.provider?.extensionId&&composerOptions.workspaceExpert===undefined&&
    !composerOptions.workspaceInput&&!composerOptions.employeeId&&!composerOptions.selectedSkillIds?.length&&!composerOptions.attachments?.length&&
    !matches.busy&&!submitting&&!saving&&!pendingLaunch&&!composerReceipt.pending&&
    <WorkspaceRecommendation key={projectId} entry={activeDesk} data={matches.data} projectId={projectId} prompt={prompt}
      choose={(workspaceExpert,input)=>{
        setComposerOptions(current=>current.workspaceExpert===undefined&&!current.workspaceInput?
          input?{...current,workspaceInput:input}:{...current,workspaceExpert,workspaceRouting:workspaceExpert===null?'off':undefined}:current);
        promptRef.current?.focus();
      }}/>;
  const expertProps={
    entry:activeDesk,projectId,value:expertSelection,matches,
    onManage:(view:'employees'|'store')=>{setExpertReturn(projectId);void openWorkforceView(view);},
    disabled:submitting||saving||!!pendingLaunch||composerReceipt.pending,
    onChange:(workspaceExpert:WorkspaceExpertChoice|null,removed=false)=>{
      setComposerOptions(current=>({...current,workspaceExpert,workspaceRouting:removed?'off':undefined}));
      promptRef.current?.focus();
    }
  };
  const legacyPicker=isWorkspaceProject&&!composerMenu&&(expertSelection||activeDesk?.active&&(activeDesk.workspace?.experts?.length||activeDesk.workspace?.capabilityProtocol))
    ? <WorkspaceExpertPicker key={projectId} {...expertProps}/> : undefined;
  const preferred=matches.selected?.modelChoice||expertChoice;
  const composerTargetModel={providerId:choice?.providerId||preferred?.providerId||provider?.id,model:choice?.model||preferred?.model||provider?.model,...composerOptions};
  const startAgent = async (text: string, previousId?: string, options?:ComposerOptions) => {
    if (!window.desktop) return;
    const version=navigationVersion.current;
    setSubmitting(true); setError('');
    try {
      let draft=continuingDraft;
      if(!previousId&&draft){const state=await window.desktop.readWorkspace();draft=draftForSend(draft,state.tasks);if(version===navigationVersion.current)setContinuingDraft(draft);if((state.revision??0)>=(workspaceRef.current.revision??0)){workspaceRef.current=state;setWorkspace(state);}}
      const run = await window.desktop.startRun({ ...(!previousId?composerTargetModel:{}), ...options, workspaceRouting:composerMenu&&!options?.workspaceInput&&!options?.attachments?.length&&!(previousId?currentRun?.workspaceExpert:expertSelection)?options?.workspaceRouting??'semantic':undefined, workspaceExpert:previousId||!isWorkspaceProject?undefined:expertSelection, prompt: text, projectId: projectId || null, runId: previousId,...(!previousId&&draft?{draftId:draft.id,draftRevision:draft.revision}:{} ) });
      // Older projections omit composerRequest. Bind their returned turn to the
      // local animation before the acknowledged transcript replaces the preview.
      if(options?.clientMutationId){
        const outgoingMessage=run.messages.filter(message=>message.role==='user').at(-1);
        if(outgoingMessage&&!outgoingMessage.composerRequest)connectSentMessage(options.clientMutationId,outgoingMessage.id);
      }
      if(previousId){
        setRuns(current=>current.some(item=>item.id===run.id)?current:[run,...current]);
        return;
      }
      const anchor=captureTurnScrollAnchor(launchViewport.current);
      const firstMessage=run.messages.find(message=>message.role==='user'&&!message.turnKey);
      if(anchor&&firstMessage){
        saveReading(run.id,{turnId:firstMessage.id,offset:anchor.offset,top:anchor.viewport.scrollTop,following:false});
      }
      startTransition(()=>{
        // A sidebar summary can arrive before the reply containing the first turn.
        setRuns(current=>{
          const existing=current.find(item=>item.id===run.id);
          if(!existing)return [run,...current];
          if(!existing.summaryOnly)return current;
          return current.map(item=>item.id===run.id?withRunPage(item,run):item);
        });
        composerReceipt.accepted();setPendingLaunch(null);
        if(version!==navigationVersion.current)return;
        setComposerOptions({permission:'default'});setRunId(run.id);setTaskDetail(null);setContinuingDraft(null);setProjectId(run.projectId||'');navigate('home',run.projectId||'');
      });
    } finally { setSubmitting(false); }
  };
  const stopAgent = async (id: string) => { try { await window.desktop?.stopRun(id); } catch (error) { setError((error as Error).message); } };
  const approveAgent = async (id:string,approvalId:string,decision:'accept'|'decline',remember?:boolean)=>{await window.desktop?.approveRun({runId:id,approvalId,decision,remember});};
  const expertChat=useExpertChat(continuingDraft?.conversationId,projectId,page==='home'&&!currentRun&&!isWorkspaceProject);
  const modelButtonRef=useRef<HTMLButtonElement>(null);
  const attachmentsBlocked=expertChat.selected?!!composerOptions.attachments?.length:!!provider?.configured&&blocksImageSend(catalog,composerTargetModel,composerOptions.attachments);
  const saveTask = async (event?: FormEvent) => {
    event?.preventDefault();
    if(expertNotice||expertChat.busy||attachmentsBlocked)return;
    const version=navigationVersion.current;
    if(expertChat.selected){
      if(composerOptions.attachments?.length||composerOptions.selectedSkillIds?.length){expertChat.setError('专家讨论暂只支持文字，请移除附件和技能');return;}
      const sentText=prompt;const result=await expertChat.submit(sentText);if(result&&window.desktop){const state=await window.desktop.readWorkspace();if(version!==navigationVersion.current)return;workspaceRef.current=state;setWorkspace(state);setContinuingDraft(state.tasks.find(t=>t.conversationId===result.conversationId)||null);setPrompt(current=>current===sentText?'':current);}return;
    }
    if (!ready || saving || submitting || composerReceipt.pending || (!prompt.trim()&&!composerOptions.selectedSkillIds?.length&&!composerOptions.attachments?.length)) return;
    if (provider?.configured && window.desktop) {
      if(launchLock.current||pendingLaunch!==null)return;
      setLaunchError('');
      const text=!prompt.trim()&&!composerOptions.selectedSkillIds?.length&&composerOptions.attachments?.length?t('请查看所附文件。'):prompt;
      let requestId:string;
      try{requestId=composerReceipt.begin(text,composerOptions,'start');}
      catch{setLaunchError(t('草稿暂时无法保存，刷新前请先复制输入内容。'));return;}
      launchVersion.current=++navigationVersion.current;
      launchLock.current=true;
      rememberSendOrigin(requestId,promptRef.current);
      setPendingLaunch({text,id:requestId});setPrompt('');
      try { await startAgent(text,undefined,{...composerOptions,clientMutationId:requestId}); }
      catch (error) { const message=composerError(error);setLaunchError(/CONFLICT:.*(草稿|Draft)/.test(message)?t('发送前草稿发生了变化。你的输入仍保留，请重新打开聊天后再试。'):message);await composerReceipt.uncertain();setPendingLaunch(null); }
      finally {launchLock.current=false;}return;
    }
    const taskPrompt=prompt.trim()||(composerOptions.selectedSkillIds?.length?'请执行所选技能的工作流程。':t('请查看所附文件。'));
    const task: Task = { ...continuingDraft, workspaceInput:composerOptions.workspaceInput, workspaceExpert:isWorkspaceProject?expertSelection??undefined:undefined, selectedSkillIds:composerOptions.selectedSkillIds, employeeId:composerOptions.employeeId, employeeName:composerOptions.employeeId?selectedEmployeeName||undefined:undefined, id: continuingDraft?.id||crypto.randomUUID(), title: taskPrompt.slice(0,34), prompt: taskPrompt, attachments:composerOptions.attachments, modelId: choice?.model||preferred?.model||provider?.model||'', projectId: projectId || null, status: 'draft', createdAt: new Date().toISOString() };
    try { await persist(state => {if(continuingDraft&&state.tasks.find(t=>t.id===task.id)?.revision!==continuingDraft.revision)throw new Error('CONFLICT: 草稿已更新');return { ...state, tasks: [task, ...state.tasks.filter(t=>t.id!==task.id)] };}); if(version!==navigationVersion.current)return;const saved=workspaceRef.current.tasks.find(t=>t.id===task.id)||task;setContinuingDraft(saved);setPrompt(saved.prompt);setComposerOptions({permission:'default',attachments:saved.attachments,selectedSkillIds:saved.selectedSkillIds,employeeId:saved.employeeId,workspaceExpert:saved.workspaceExpert});setNotice(t('草稿已保存'));setTaskDetail(null); } catch { /* Persistent error is visible. */ }
  };
  const pageLabel = page==='workforce'?t('协作工作平台'):page==='messages' ? t('消息中心') : page==='extension-view' ? (nativeExtension?businessTitle(nativeExtension):extensionView?.title||t('扩展')) : page === 'settings' ? t("设置") : page==='home' ? (currentRun?currentRun.title:continuingDraft?.title||t("新建任务")) : page==='projects'?t("我的项目"):page==='devices'?t("我的设备"):pages.find(item => item.id === page)?.label;
  const navTasks=workspaceTasks(runs.filter(r=>!r.archivedAt),workspace.tasks.filter(t=>!t.archivedAt),workspace.projects);
  const archived=workspaceTasks(runs.filter(r=>r.archivedAt),workspace.tasks.filter(t=>t.archivedAt),workspace.projects);
  const selectedProvider=choice ? catalog.providers.find(p=>p.id===choice.providerId) : provider;
  const changeArchive=async(task:NavTask,remove=false)=>{
    if(task.draft)await persist(state=>({...state,tasks:remove?state.tasks.filter(t=>t.id!==task.id):state.tasks.map(t=>t.id===task.id?{...t,archivedAt:null,projectId:state.projects.some(p=>p.id===t.projectId)?t.projectId:null}:t)}));
    else if(window.desktop)await editRunMetadata({id:task.id,...(remove?{remove:true}:{archived:false})});
  };
  useEffect(()=>{
    const system=window.matchMedia('(prefers-color-scheme: dark)');
    const publish=()=>{
      const theme=getComputedStyle(document.documentElement).colorScheme==='dark'?'dark':'light';
      void window.desktop?.extensionPage?.context({projectId:projectId||null,locale:activeLocale,theme}).catch(()=>{});
    };
    publish();
    system.addEventListener('change',publish);
    return ()=>system.removeEventListener('change',publish);
  },[projectId,activeLocale,workspace.revision,workspace.theme]);
  const currentProject=workspace.projects.find(p=>p.id===projectId);
  const fileProject=workspace.projects.find(p=>p.id===(currentRun?currentRun.projectId:projectId));
  // A retained project selection must not leak connection controls into other categories or pages.
  const ordinary=workspace.projects.filter(p=>p.type!=='extension');
  const ordinaryTasks=navTasks.filter(task=>!workspace.projects.some(p=>p.type==='extension'&&p.id===task.projectId));
  const editTask=(task:NavTask)=>{setManagementError('');setDeleteTask(false);setTaskEditor({...task});};
  const managedProvider=taskEditor&&workspace.projects.find(p=>p.id===taskEditor.projectId&&p.type==='extension');
  const accessChoice=currentRun?currentRun.workspaceExpert:expertSelection;
  const desk=useProviderWorkspace({entry:activeDesk,expert:accessChoice?{
    choice:accessChoice,locked:currentRun?.expertActivity,
    title:currentRun?.workspaceExpert?.title||matches.selected?.title||activeDesk?.workspace?.experts?.find(e=>e.id===accessChoice.id)?.title,
  }:undefined,showChatPage:open=>{
      if(!activeDesk||!projectId)return;
      navigationVersion.current++;setExtensionViewId(activeDesk.manifest.id);setPage(open?'extension-view':'home');
    },locale:activeLocale,visible:!settingsOpen&&!messagesOpen,tasks:navTasks.map(task=>({...task,unread:unread.has(task.id)})),editTask,projectId,runId:runId||continuingDraft?.id,origin:currentRun?.projectEvent,chat:page==='home',
    show:showProvider,openTask:task=>{openTask(task);closeNarrowSidebar();},newTask:(id,starter)=>{
      newTask(id);
      if(starter){
        setPrompt(starter.prompt);
        if(starter.expert&&!activeDesk?.workspace?.composer&&activeDesk?.active&&activeDesk.workspace?.experts?.some(e=>e.id===starter.expert))
          setComposerOptions({permission:'default',workspaceExpert:{id:starter.expert,extensionId:activeDesk.manifest.id,revision:activeDesk.active,projectId:id}});
      }
      closeNarrowSidebar();
    },settings:()=>openCenter({tab:'installed',entityId:activeDesk?.manifest.id,manage:true})});
  useEffect(()=>{
    const open=async(e:Event)=>{
      const id=(e as CustomEvent<string>).detail,api=window.desktop?.messages;
      if(!api)return;
      try{
        const message=(await api.list()).items.find(m=>m.id===id&&m.validity==='active');
        const target=message?.taskTarget;
        if(!target)throw Error();
        const item=providers.find(p=>p.manifest.id===target.extensionId);
        const project=workspace.projects.find(p=>p.id===target.projectId&&p.provider?.extensionId===target.extensionId);
        if(!item?.active||!project?.provider)throw Error();
        const directory=await window.desktop?.extensionPage?.workspace?.({extensionId:target.extensionId,revision:item.active,action:'directory'});
        if(!directory?.projects.some(p=>p.hostId===target.projectId))throw Error();
        const run=await window.desktop?.getRunPage?.({id:target.runId});
        if(!run||run.archivedAt||run.projectId!==target.projectId)throw Error();
        await openExecution(target.runId);await api.markRead({id});
        if(target.appId){
          const selector='[data-task-surface="'+CSS.escape(target.appId)+'"]';
          const focus=()=>{const el=document.querySelector(selector);if(!el)return false;el.scrollIntoView({block:'nearest'});return true};
          if(!focus()){
            const watch=new MutationObserver(()=>{if(focus())watch.disconnect()});
            watch.observe(document.body,{childList:true,subtree:true});setTimeout(()=>watch.disconnect(),3000);
          }
        }
      }catch{setMessagesOpen(false);setError('无法打开原任务，请检查连接、扩展、账号及访问权限。')}
    };
    window.addEventListener('workspace-notice',open);return()=>window.removeEventListener('workspace-notice',open);
  });
  const statusProject=!activeDesk&&fileProject?.type!=='extension'&&(!activityLayout||activeGroup==='projects')
    ? page==='home'?fileProject:page==='projects'?currentProject:undefined
    : undefined;
  const taskTerminal = page==='home'||(page==='workforce'&&!!workforceConversation);
  const terminalRunId = taskTerminal ? currentRun?.id : undefined;
  const terminalViewId = (terminalRunId||page==='projects') ? undefined
    : page==='home' ? (continuingDraft ? 'draft:'+continuingDraft.id : 'new-task') : page;
  const fileRoot=currentRun?.remote?.path||currentRun?.cwd||fileProject?.path||'';
  const fileScope=JSON.stringify([currentRun?.id||'new',fileProject?.id||'',fileRoot]);
  const [changeView,setChangeView]=useState<{scope:string;changes:import('./types').TurnFileChanges}|null>(null);
  const activeChanges=changeView?.scope===fileScope&&taskTerminal?changeView.changes:null;
  const [filesOpen,setFilesOpen]=useFilePanelOpen(fileScope);
  const [expandedFileScope,setExpandedFileScope]=useState<string|null>(null);
  const [fileChatHost,setFileChatHost]=useState<HTMLDivElement|null>(null);
  const canBrowseFiles=(page==='home'||page==='projects'||page==='workforce'&&!!workforceConversation)&&!!fileProject&&fileProject.type!=='extension';
  const [fileRequest,setFileRequest]=useState<{scope:string;path:string;id:number;artifactId?:string}|null>(null);
  const [summaryHost,setSummaryHost]=useState<HTMLDivElement|null>(null);
  const [summaryOpen,setSummaryOpen]=useFilePanelOpen('summary:'+fileScope);
  const [summaryPending,setSummaryPending]=useState<string|null>(null);
  const canSummarize=taskTerminal&&currentRun&&!currentRun.summaryOnly&&!currentRun.originHandoff;
  const summaryTrigger=useRef<HTMLButtonElement>(null);
  const filesTrigger=useRef<HTMLButtonElement>(null);
  const showSummary=()=>{
    setExpandedFileScope(null);
    setFilesOpen(false);
    setChangeView(null);
    setSummaryOpen(true);
  };
  const closeSummary=(restoreFocus=true)=>{
    setSummaryOpen(false);
    if(restoreFocus)summaryTrigger.current?.focus({preventScroll:true});
  };
  const filesVisible=canBrowseFiles&&filesOpen&&!activeChanges;
  const summaryVisible=!!canSummarize&&summaryOpen&&!activeChanges&&!filesVisible;
  const closeFiles=()=>{
    setFilesOpen(false);
    if(!summaryOpen||!canSummarize)filesTrigger.current?.focus({preventScroll:true});
  };
  const openDeliveredFile=(file:import('./types').DeliveredFile)=>{setFileRequest(previous=>({scope:fileScope,path:file.path,artifactId:file.id,id:(previous?.id||0)+1}));setChangeView(null);setFilesOpen(true);};

  const windowsDesktop=!!window.desktop&&(window.desktop.platform??device?.platform)==='win32';
  const windowToolbar=(<header className="toolbar"><div className="toolbar-left">{!windowsDesktop&&<><SidebarTrigger aria-controls="workspace-sidebar" aria-expanded={sidebar} aria-label={sidebar ? t("隐藏侧栏") : t("显示侧栏")}/><span className="toolbar-divider" /></>}{page==='home'&&!activeDesk&&fileProject?.type!=='extension'&&currentRun&&currentRun.collaboration?.mode!=='discussion'&&<TaskProjectInfo connection={sshState.connections.find(c=>c.id===workspace.projects.find(p=>p.id===currentRun.projectId)?.connectionId)} loading={sshState.loading} unavailable={!!sshState.error} key={currentRun.id} project={workspace.projects.find(p=>p.id===currentRun.projectId)} cwd={currentRun.remote?.path||currentRun.cwd||''} permission={currentRun.permission||'default'} count={navTasks.filter(task=>task.projectId===currentRun.projectId).length} edit={project=>{setProjectEditor({...project});}}/>}<span className="toolbar-title" title={pageLabel}>{page==='home'&&currentRun?currentRun.title:t(pageLabel||'')}</span>{page==='extension-view'&&nativeExtension?.home&&<div ref={setExtensionToolbar} className="extension-workbench-actions"/>}</div>
    <div className="toolbar-right workspace-actions">
      {!windowsDesktop&&(activityLayout||!sidebar)&&<>
        <button className="icon-button" aria-label={t("新建任务")} title={t("新建任务")} disabled={!!activeDesk&&!taskProject} onClick={newToolbarTask}><Plus size={18}/></button>
        <GlobalSidebarActions/>
      </>}
      {(canSummarize||canBrowseFiles)&&<div className="panel-actions">
        {canSummarize&&<button ref={summaryTrigger} className="icon-button summary-trigger" aria-label={t('摘要')}
          title={t(summaryVisible?'关闭摘要':'摘要')} aria-pressed={summaryVisible} aria-controls={summaryVisible?'conversation-summary':undefined}
          onClick={()=>summaryVisible?closeSummary():showSummary()}>
          <ListTodo size={18}/>{summaryPending===currentRun.id&&<span aria-label={t('待你处理')}/>}
        </button>}
        {canBrowseFiles&&<button ref={filesTrigger} className="icon-button" aria-label={t(filesVisible?'隐藏侧边面板':'显示侧边面板')}
          title={t(filesVisible?'关闭文件面板':'项目文件')} aria-pressed={filesVisible} aria-controls={activeChanges?undefined:'project-file-panel'}
          onClick={()=>{if(filesVisible)closeFiles();else{setChangeView(null);setFilesOpen(true);}}}>
          <FolderOpen size={18}/>
        </button>}
      </div>}
    </div>
  </header>);
  return <GlobalActionsProvider value={{openSearch:()=>{setMessagesOpen(false);setSearchOpen(true);},openMessages,messagesActive:messagesOpen}}>{searchOpen&&<WorkspaceSearch recentTasks={navTasks.map(task=>({id:task.id,kind:'task' as const,title:task.title,projectId:task.projectId,draft:task.draft,snippet:'',date:task.updatedAt||task.createdAt}))} onAction={action=>{setSearchOpen(false);if(action==='new-task')newTask(taskProject);else if(action==='new-project')void addProject();else if(action==='extensions')openCenter();else{setSettingsSection('general');navigate('settings');}}} close={()=>setSearchOpen(false)} fallback={[...runs.filter(r=>!r.archivedAt).map(r=>({id:r.id,kind:'task' as const,title:r.title,projectId:r.projectId,snippet:searchableRunText(r),date:r.updatedAt||r.createdAt})),...workspace.tasks.filter(r=>!r.archivedAt).map(r=>({id:r.id,kind:'task' as const,draft:true,title:r.title,projectId:r.projectId,snippet:r.prompt,date:r.createdAt})),...workspace.projects.map(p=>({id:p.id,kind:'project' as const,title:p.name,snippet:p.description||'',date:p.createdAt})),...extensions.installed.filter(e=>e.enabled).map(e=>({id:e.manifest.id,kind:'extension' as const,title:e.manifest.name,snippet:e.manifest.description||''}))]} open={item=>{setSearchOpen(false);if(item.kind==='skill'){openCenter({tab:'installed',kind:'skill',entityId:item.id,manage:true});}else if(item.kind==='project')openProject(item.id);else if(item.kind==='extension'){void window.desktop?.touchSearchItem?.({kind:'extension',id:item.id}).catch(()=>{});if(providers.some(entry=>entry.manifest.id===item.id))showProvider(item.id);else if(business.some(entry=>entry.manifest.id===item.id))openBusiness(item.id);else openCenter({tab:'installed',kind:'extension',entityId:item.id,manage:true});}else {const task=navTasks.find(t=>t.id===item.id);if(task)openTask(task);else{void openExecution(item.id);}}}}/>}<ExtensionInteraction/>{windowsDesktop&&<WindowsChrome settings={settingsOpen} collapsedActions={!settingsOpen&&!sidebar} onNewTask={newToolbarTask}/>}<div inert={settingsOpen} aria-hidden={settingsOpen} style={{'--sidebar-width':activityLayout?'var(--resizable-sidebar-width, 256px)':'var(--resizable-sidebar-width, 224px)',...(settingsOpen?{visibility:'hidden',pointerEvents:'none'}:{})} as React.CSSProperties} className={`app-shell ${windowsDesktop?'windows-desktop':''} ${activityLayout?'activity-layout':''} ${sidebar ? '' : 'sidebar-hidden'} ${window.desktop ? 'desktop' : 'browser'}`}>

    {activityLayout&&!windowsDesktop&&windowToolbar}
    {activityLayout&&<nav className="activity-rail" aria-label={t('分组导航')}><Button variant="ghost" size="icon" className="activity-brand" aria-label={t('Ambleloft 工作台')} onClick={()=>navigate('home')}><img src="./brand/icon-128.png" alt=""/></Button><SidebarMenu className="activity-groups gap-1">{workspaceGroups.map(({id,label,Icon})=><SidebarMenuItem key={id}><Tooltip><TooltipTrigger render={<SidebarMenuButton isActive={!activeDesk&&activeGroup===id} className="activity-group rounded-(--radius-activity) mx-auto size-10 justify-center [&>svg]:size-5 data-active:bg-[var(--navigation-selected)] data-active:text-[var(--navigation-foreground)] data-active:hover:bg-[var(--navigation-selected)] data-active:hover:text-[var(--navigation-foreground)]"/>} aria-label={t(label)} aria-pressed={!activeDesk&&activeGroup===id} aria-expanded={activeGroup===id&&sidebar} aria-controls="workspace-sidebar" onClick={()=>enterGroup(id)}><Icon/></TooltipTrigger><TooltipContent side="right">{t(label)}</TooltipContent></Tooltip></SidebarMenuItem>)}
      {providers.map(entry=>{
        const spec=entry.workspace!,Icon=workspaceIcons[spec.icon],id=entry.manifest.id,active=activeDesk===entry,n=desk.count(id);
        return <SidebarMenuItem key={id}><Tooltip><TooltipTrigger render={<SidebarMenuButton className="activity-group relative mx-auto size-10 justify-center rounded-(--radius-activity) [&>svg]:size-5" isActive={active}/>}
          aria-label={spec.title} aria-pressed={active} onClick={()=>{if(active){toggleSidebar();return}showProvider(id);setSidebar(true)}}>
          <Icon/>{n>0&&<span className="provider-count">{n}</span>}</TooltipTrigger><TooltipContent side="right">{entry.manifest.name}</TooltipContent></Tooltip></SidebarMenuItem>
      })}
     </SidebarMenu><div className="activity-footer"><UpdateButton open={()=>setModal('help')}/><Tooltip><TooltipTrigger render={<Button variant="ghost" size="icon" className="size-10 rounded-(--radius-activity) text-muted-foreground"/>} aria-label={t('设置')} onClick={event=>navigate('settings',undefined,event.currentTarget)}><Settings className="size-5"/></TooltipTrigger><TooltipContent side="right">{t('设置')}</TooltipContent></Tooltip><AccountMenu about={()=>setModal('help')} manage={()=>{setSettingsSection('accounts');setSettingsOpen(true);setMessagesOpen(false);setOpenMobile(false)}}/></div></nav>}
    <Sidebar contentClassName="sidebar" collapsible="offcanvas" role="complementary" id="workspace-sidebar" aria-label={t("主导航")} className={`workspace-sidebar-container group-data-[side=left]:border-r-0 ${activityLayout?'data-[side=left]:left-[60px]':''} ${windowsDesktop?'top-[var(--windows-chrome-height)] h-[calc(100svh-var(--windows-chrome-height)-6px)]':activityLayout?'top-[59px] h-[calc(100svh-65px)]':''}`} style={{'--sidebar-width':activityLayout?'var(--resizable-sidebar-width, 256px)':'var(--resizable-sidebar-width, 224px)'} as React.CSSProperties}>

      {windowsDesktop&&<div className="windows-sidebar-heading"><span>{t(activityLayout?(activeDesk?.manifest.name||workspaceGroups.find(group=>group.id===activeGroup)!.label):'Ambleloft')}</span><GlobalSidebarActions/></div>}
      <SidebarHeader className={activityLayout?(windowsDesktop?"p-0":"px-0 pb-0 pt-3"):"p-0"}>{!activityLayout&&!windowsDesktop&&<GlobalSidebarActions/>}
      <button style={activityLayout?{display:'none'}:undefined} className="brand" onClick={() => navigate('home')} aria-label={t("Ambleloft 工作台")}><img className="brand-symbol" src="./brand/icon-128.png" alt="" /><span>Ambleloft<span className="brand-subtitle">{t("你的个人 AI 工作台")}</span></span></button>
      {activityLayout&&!windowsDesktop&&<h2 className={activeDesk?'sr-only':'workspace-group-title'}>{activeDesk?.manifest.name||t(workspaceGroups.find(group=>group.id===activeGroup)!.label)}</h2>}
      {(!activityLayout||activeGroup==='projects'||activeGroup==='chats')&&!activeDesk&&<SidebarMenu className={activityLayout?"px-2":"px-4"}><SidebarMenuItem><SidebarMenuButton className="mx-0 mb-1 min-h-9 w-full border-0 bg-transparent shadow-none focus-visible:bg-sidebar-accent" onClick={()=>{if(activityLayout&&activeGroup==='projects'){void addProject();}else{newTask();closeNarrowSidebar();}}}><Plus/> {t(activityLayout&&activeGroup==='projects'?'新建项目':'新建任务')}{(!activityLayout||activeGroup==='chats')&&<span className="ml-auto text-[length:calc(10px*var(--font-scale,1))] font-normal text-muted-foreground">{(device?.platform==='darwin'||(!device?.platform&&/Mac/.test(navigator.platform)))?'⌘ N':'Ctrl N'}</span>}</SidebarMenuButton></SidebarMenuItem></SidebarMenu>}</SidebarHeader>

      {desk.sidebar??<WorkspaceNavigation moveProject={(id,target,side)=>moveProject(id,target,side).catch(()=>{})} workforceContent={<WorkforceNavigation current={page==='workforce'?workforceView:null} disabled={workforceBusy} onSelect={view=>void openWorkforceView(view)}/>} extensionsContent={<ExtensionNavigation entries={business} selected={page==='extension-view'?extensionViewId:null} open={openBusiness} loading={!extensionsLoaded} error={extensionsError}/>} sshConnections={sshState.connections} sshLoading={sshState.loading} sshError={!!sshState.error} activeGroup={activityLayout?activeGroup:undefined} projects={ordinary} tasks={ordinaryTasks.map(task=>({...task,unread:unread.has(task.id)}))} selected={page==='home'?(runId||continuingDraft?.id||null):null} projectId={page==='projects'?projectId:''} open={task=>{openTask(task);closeNarrowSidebar();}} newTask={project=>{newTask(project);closeNarrowSidebar();}} openProject={id=>{openProject(id);closeNarrowSidebar();}} addProject={()=>void addProject()} editProject={project=>{setProjectEditor({...project});}} editTask={editTask} />}
      {!activeDesk&&(!activityLayout||activeGroup==='extensions')&&<SidebarFooter className="extension-management-link"><SidebarMenu><SidebarMenuItem><SidebarMenuButton isActive={page==='plugins'} onClick={()=>{openCenter();closeNarrowSidebar();}}><ExtensionCategoryIcon/><span>{t('技能与扩展')}</span><ChevronRight className="ml-auto"/></SidebarMenuButton></SidebarMenuItem></SidebarMenu></SidebarFooter>}
      <SidebarFooter className={activityLayout?"sidebar-bottom p-3 hidden":"sidebar-bottom p-3"}><SidebarMenu><SidebarMenuItem className="sidebar-footer"><SidebarMenuButton isActive={page==='settings'} className={`nav-item ${page === 'settings' ? 'active' : ''}`} onClick={event=>navigate('settings',undefined,event.currentTarget)}><Settings size={17} />{t("设置")}</SidebarMenuButton><button className="icon-button" onClick={() => setModal('help')} aria-label={t("关于 Ambleloft")}><Info size={17} /></button></SidebarMenuItem></SidebarMenu></SidebarFooter>
      {!isMobile&&<SidebarResizeHandle scope="home" defaultWidth={activityLayout?256:224} offset={activityLayout?60:0} controls="workspace-sidebar"/>}
    </Sidebar>

    <div className="main-shell">
      {windowsDesktop&&windowToolbar}
      <div className="workspace-content"><div className="conversation-shell">
      {!activityLayout&&!windowsDesktop&&windowToolbar}
      {desk.dialog}{page==='home'&&desk.bar}
      {returning&&expertProject&&
       <div className="flex items-center border-b px-3 py-1"><Button variant="ghost" size="sm" disabled={workforceBusy} onClick={()=>navigate('home',expertReturn)}>
         <ArrowLeft/>{t('返回工程聊天')} · {expertProject.name}</Button></div>}
      {statusProject&&<ProjectContextBar entries={business} open={openBusiness} newTask={newTask} run={page==='home'?currentRun:undefined} collapsible={page==='home'} key={statusProject.id} project={statusProject} connection={sshState.connections.find(c=>c.id===statusProject.connectionId)} loading={sshState.loading} error={sshState.error} edit={()=>setProjectEditor({...statusProject})} openTerminal={()=>window.dispatchEvent(new Event('terminal:open'))}/>}
      {error && <ComposerErrorNotice message={error} dismiss={()=>setError('')}/>}
      <ChatTerminalRun.Provider value={terminalRunId}><main id="main-content" className={(page === 'home' && (currentRun||pendingLaunch!==null)||page==='workforce'&&!!workforceConversation) ? 'chat-main' : undefined}>
        {((page==='home'&&currentRun?.employee)||(page==='workforce'&&workforceConversation))&&<div className="wf-conversation-context">{page==='workforce'&&<Button variant="ghost" size="sm" onClick={()=>setWorkforceConversation(null)}><ArrowLeft data-icon="inline-start"/>{t('返回协作工作')}</Button>}{currentRun?.collaboration&&<span>{t('协作工作')} / {currentRun.collaboration.spaceName} / {t(currentRun.collaboration.mode==='work'?'协作任务':'空间讨论')}</span>}{currentRun?.employee&&<span><BriefcaseBusiness size={15}/>{currentRun.employee.name}</span>}{currentRun?.collaboration?.mode==='work'&&<span>{workspace.projects.find(p=>p.id===currentRun.projectId)?.name||t('项目不可用')}</span>}{page==='home'&&currentRun?.collaboration&&<Button variant="ghost" size="sm" onClick={()=>void openExecution(currentRun.id)}>{t('返回协作工作平台')}</Button>}</div>}
        <Suspense fallback={<p role="status">{t('正在加载任务…')}</p>}>
        {runs.filter(run=>residentRunIds.has(run.id)&&!run.summaryOnly&&(!run.archivedAt||!!run.collaboration&&workforceConversation===run.id)).map(viewRun=><div key={viewRun.id} style={{display:(page==='home'&&runId===viewRun.id||page==='workforce'&&workforceConversation===viewRun.id)?'contents':'none'}}><Conversation summary={canSummarize&&viewRun.id===currentRun.id?{
          host:summaryOpen?summaryHost:null,visible:summaryVisible,close:closeSummary,
          canBrowseFiles,
          pending:setSummaryPending,
        }:undefined} onNewProjectTask={activeDesk&&viewRun.projectId===projectId?()=>newTask(projectId):undefined} composerView={desk.composerView} providerEntry={activeDesk} providerProject={workspace.projects.find(p=>p.id===viewRun.projectId)} workspaceExpertNotice={extensionsLoaded&&viewRun.workspaceExpert?workspaceExpertNotice(viewRun.workspaceExpert,extensions.installed):undefined} openReference={fileProject?(path=>{let decoded=path.split('#')[0];try{decoded=decodeURIComponent(decoded);}catch{}setFileRequest(previous=>({scope:fileScope,path:decoded,id:(previous?.id||0)+1}));setChangeView(null);setFilesOpen(true);}):undefined} openChanges={changes=>{setFilesOpen(false);setChangeView({scope:fileScope,changes});}} floatingHost={page==='home'&&runId===viewRun.id&&filesOpen&&expandedFileScope===fileScope&&!settingsOpen?fileChatHost:null} visible={(page==='home'&&runId===viewRun.id||page==='workforce'&&workforceConversation===viewRun.id)&&!settingsOpen} openFile={fileProject?openDeliveredFile:undefined} key={viewRun.id} run={viewRun} catalog={catalog} openSettings={section=>{setSettingsSection(section);navigate('settings');}} send={(text,options) => startAgent(text, viewRun.id,options)} stop={() => void stopAgent(viewRun.id)} approve={(id, decision, remember) => approveAgent(viewRun.id, id, decision, remember)} submitting={submitting} /></div>)}
        {(page === 'home'||page==='workforce'&&!!workforceConversation) && (currentRun?.summaryOnly||restoringRun&&!error||page==='workforce'&&!!workforceConversation&&!currentRun&&!error) && <p role="status">{t('正在加载任务…')}</p>}
        {page === 'home' && !currentRun && !restoringRun && <div className={pendingLaunch!==null?'conversation-page':'home-page home-start'}>
          {pendingLaunch!==null?<MessageScrollerProvider defaultScrollPosition="start">
            <ConversationViewport busy ref={launchViewport}>
              <MessageScrollerItem messageId="first-outgoing" data-turn-id="first-outgoing" className="[content-visibility:visible]">
                <PendingMessage attachments={composerOptions.attachments} text={pendingLaunch.text} motionId={pendingLaunch.id}/>
              </MessageScrollerItem>
            </ConversationViewport>
          </MessageScrollerProvider>:<header className="home-start-heading"><img className="home-start-mark" src="./brand/icon-128.png" alt="" aria-hidden="true"/><h1>{t(continuingDraft?"继续你的任务":"今天，想完成什么？")}</h1></header>}
          <div className={pendingLaunch!==null?'conversation-dock':'new-task-composer'}>
          {continuingDraft&&<div className="draft-context-bar"><span>{t(workspace.tasks.find(task=>task.id===continuingDraft.id)?.archivedAt?'当前打开的是已归档草稿':expertChat.state?.turns.length?'专家聊天':'正在继续已有草稿')} · {continuingDraft.title}</span><Button type="button" variant="ghost" size="sm" disabled={submitting||saving} onClick={()=>{setContinuingDraft(null);setRunId(null);setError('');}}>{t('以当前内容新建聊天')}</Button>{workspace.tasks.find(task=>task.id===continuingDraft.id)?.archivedAt&&<Button type="button" variant="ghost" size="sm" onClick={()=>{setTaskDetail(workspace.tasks.find(task=>task.id===continuingDraft.id)||continuingDraft);setModal(null);}}>{t('查看归档草稿')}</Button>}</div>}
          {composerOptions.employeeId&&!expertChat.selected&&<div className="wf-role-chip"><BriefcaseBusiness size={16}/><strong>{selectedEmployeeName}</strong><span>{t('发送时自动准备角色技能')}</span><Button variant="ghost" size="sm" onClick={()=>setComposerOptions(v=>({...v,employeeId:undefined}))}>{t('移除角色')}</Button></div>}
          <ExpertTranscript chat={expertChat} standalone/><ExpertRecipient chat={expertChat}/>
          {(draftStorageError||optionsStorageError||originStorageError)&&<ComposerErrorNotice message={draftStorageError||optionsStorageError||originStorageError}/>}
          {expertNotice&&<ComposerErrorNotice message={expertNotice}/>}
          {launchError&&<ComposerErrorNotice message={launchError} dismiss={()=>setLaunchError('')}/>}
          {composerReceipt.reconciling&&<p role="status">{t('正在确认发送结果…')}</p>}
          <ChatComposer followup={pendingLaunch!==null} keepEditable={!!expertChat.selected||composerReceipt.pending||!!pendingLaunch} expertMentions={isWorkspaceProject?undefined:expertChat.mentions} attachmentsUnavailable={expertChat.selected?t('专家讨论仅支持文字，请移除附件。'):undefined} onPasteAttachments={files=>setComposerOptions(current=>({...current,attachments:[...(current.attachments||[]),...files].filter((file,index,all)=>all.findIndex(other=>other.path===file.path)===index)}))} attachments={<ComposerAttachments blocked={attachmentsBlocked} chooseModel={expertChat.selected?undefined:()=>modelButtonRef.current?.click()} value={composerOptions} onChange={setComposerOptions} disabled={submitting||saving}/>} selectedSkillIds={composerOptions.selectedSkillIds} onSelectSkill={isWorkspaceProject?undefined:id=>setComposerOptions(current=>({...current,selectedSkillIds:[...new Set([...(current.selectedSkillIds||[]),id])].slice(0,20)}))} value={prompt} onChange={setPrompt} onSubmit={()=>void saveTask()} disabled={submitting||saving||composerReceipt.pending||!!pendingLaunch||expertChat.busy} sending={submitting||composerReceipt.pending||!!pendingLaunch||expertChat.busy} inputRef={promptRef}
            footer={pendingLaunch===null&&<div className="home-project-context">{fileProject?.type==='extension'?<span>{fileProject.name}</span>:<ProjectPicker projects={ordinary} value={projectId} onChange={id=>{if(id!==projectId){navigationVersion.current++;setProjectId(id);}}} disabled={submitting||saving||!!continuingDraft}/>}</div>}
            label={t('任务内容')} placeholder={t(pendingLaunch!==null?'继续这个任务…':'描述你想完成的事，或添加文件作为参考…')} canSend={!expertNotice&&!attachmentsBlocked&&!!ready&&(!!prompt.trim()||!!composerOptions.selectedSkillIds?.length||!!composerOptions.attachments?.length)} saveDraft={!expertChat.selected&&!provider?.configured} sendLabel={expertChat.selected?'发送给专家':provider?.configured?t('发送任务'):t('保存任务草稿')}
            skills={<>{expertHint}{composerMenu&&<WorkspaceSelections menu={composerMenu} expert={expertSelection&&<WorkspaceExpertPicker key={projectId} mode="chip" {...expertProps}/>} input={composerOptions.workspaceInput} change={workspaceInput=>setComposerOptions(v=>({...v,workspaceInput,workspaceRouting:workspaceInput?v.workspaceRouting:'off'}))} disabled={submitting||saving}/>}<SkillTags ids={composerOptions.selectedSkillIds} disabled={submitting||saving} onRemove={id=>setComposerOptions(current=>({...current,selectedSkillIds:current.selectedSkillIds?.filter(value=>value!==id)}))}/></>}
            controls={expertChat.selected?<span className="px-2 text-xs text-muted-foreground">{t('使用专家默认模型 · 仅文字')}</span>:<ComposerControls workspaceMenu={composerMenu?{...composerMenu,view:desk.composerView}:undefined} ordinaryRoles={isWorkspaceProject?undefined:expertChat.mentions} expertMenu={composerMenu&&<WorkspaceExpertPicker key={projectId} mode="submenu" {...expertProps}/>} workspaceControl={isWorkspaceProject?legacyPicker??false:undefined} modelButtonRef={modelButtonRef} catalog={catalog} permissionDisabled={isWorkspaceProject||submitting||saving} skillsDisabled={isWorkspaceProject&&!composerMenu} value={composerTargetModel} onChange={next=>{setComposerOptions(next);if(next.providerId&&next.model)setChoice({providerId:next.providerId,model:next.model});}} disabled={submitting||saving} openSettings={section=>{setSettingsSection(section);navigate('settings');}}/>}/>

          </div>
          {pendingLaunch===null&&<EnterpriseShortcuts open={openBusiness}/>}
        </div>}

        </Suspense>
        {centerVisited&&<div style={{display:page==='plugins'?'contents':'none'}}><Suspense fallback={<p role="status">{t('正在加载…')}</p>}><SkillExtensionCenter onConnector={value=>{setConnectorLaunch(value);setSettingsSection('apps');setSettingsOpen(true);setMessagesOpen(false);}} onReturnToMessages={()=>setMessagesOpen(true)} draftContext={!runId?{projectId,prompt}:undefined} projects={workspace.projects} runs={runs} request={centerRequest} onUse={(id,text,skillId)=>{if(!runId&&projectId===id){navigate('home');setComposerOptions(current=>({...current,selectedSkillIds:[...new Set([...(current.selectedSkillIds||[]),...(skillId?[skillId]:[])])].slice(0,20)}));}else{newTask(id);setComposerOptions({permission:'default',selectedSkillIds:skillId?[skillId]:[]});}setPrompt(text);closeNarrowSidebar();requestAnimationFrame(()=>promptRef.current?.focus());}} onOpenTask={id=>{void openExecution(id);}} onAddProject={()=>void addProject()}/></Suspense></div>}

        {workforceVisited&&<div style={{display:page==='workforce'&&!workforceConversation?'contents':'none'}}><Suspense fallback={<p role="status">{t('正在加载…')}</p>}><Workforce target={workforceTarget} active={page==='workforce'&&!workforceConversation&&!settingsOpen} ref={workforceRef} view={workforceView} onViewChange={setWorkforceView} onBusyChange={setWorkforceBusy} projects={workspace.projects} catalog={catalog} onAddProject={()=>void addProject()} onManageSkills={()=>openCenter({tab:'installed',kind:'skill'})} onOpenTask={id=>void openExecution(id,true)} projectProvider={returnDesk} projectCapabilities={returning?matches.data?.available||[]:undefined} projectExpertReason={returning?matches.reasonFor:undefined} onUse={employee=>{
          if(returning){
            if(!returnDesk?.active||matches.reasonFor(employee.id,employee.revision))return;
            const workspaceExpert:WorkspaceExpertChoice={source:'workforce',id:employee.id,expertRevision:employee.revision,
              extensionId:returnDesk.manifest.id,revision:returnDesk.active,projectId};
            setComposerOptions(current=>({...current,workspaceExpert}));
            navigate('home',projectId);
            return;
          }
          newTask();setEmployeeModel({id:employee.id,choice:employee.modelChoice});setChoice(employee.modelChoice?.providerId && catalog.providers.some(p=>p.id===employee.modelChoice?.providerId)?employee.modelChoice:null);setComposerOptions({permission:'default',employeeId:employee.id});setSelectedEmployeeName(employee.name);}}/></Suspense></div>}
        {page==='extension-view'&&desk.main}
        {page==='extension-view'&&!activeDesk&&<ServiceAccess id={extensionViewId}><ExtensionWorkbench toolbar={extensionToolbar} initialAdvanced={advancedEntry} tasks={navTasks} openTask={openTask} openProject={openProject} newTask={newTask} createProject={createForExtension} key={extensionViewId+'-'+advancedEntry+'-'+nativeExtension?.active} item={nativeExtension} selected={extensionViewId} loading={!extensionsLoaded} error={extensionsError} visible={!settingsOpen} projects={workspace.projects} projectId={projectId} setProject={setProjectId} discover={()=>openCenter({tab:'discover'})} manage={()=>openCenter({tab:'installed'})}/></ServiceAccess>}


        {page === 'projects' && currentProject && <div className="content-page"><div className="page-heading"><div><div className="eyebrow">PROJECT</div><h1>{currentProject.name}</h1><p className="page-description">{currentProject.description||t('为这个项目添加说明，让相关任务共享背景。')}</p></div><Button variant="outline" onClick={()=>{setProjectEditor({...currentProject});}}>{t("编辑项目")}</Button></div><p className="project-path">{currentProject.path}</p><Button variant="default" onClick={()=>newTask(currentProject.id)}><Plus size={16}/>{t("新建项目任务")}</Button><div className="task-list project-task-list">{navTasks.filter(t=>t.projectId===currentProject.id).map(task=><button className="task-row" key={task.id} onClick={()=>openTask(task)}><FileText size={17}/><span>{task.title}</span><small>{task.draft?t("草稿"):task.queued?t('排队中'):t(runStatus[task.status as AgentRun['status']])}</small><ChevronRight size={15}/></button>)}</div>{!navTasks.some(t=>t.projectId===currentProject.id)&&<Empty title={t("还没有任务")} description={t("从这个项目的第一个问题开始。")}/>}</div>}

        {page === 'devices' && <div className="content-page"><div className="eyebrow">PERSONAL COMPUTE</div><h1>{t("工作台运行环境")}</h1><p className="page-description">{t("连接可用模型服务，在这台电脑上完成任务。")}</p><div className="device-card"><div className="device-art"><Laptop size={92} strokeWidth={0.85} /><span /></div><span className="badge green">{device?.mode === 'desktop' ? t("本机 · 已连接") : t("浏览器 · 预览模式")}</span><h2>{device?.name || t('正在读取设备…')}</h2><p>{device?.chip || t('等待设备信息')}</p><div className="device-stats"><div><Cpu size={17} /><strong>{device?.arch || '—'}</strong><span>{t("处理器架构")}</span></div><div><HardDrive size={17} /><strong>{device?.memoryGB ? `${device.memoryGB} GB` : '—'}</strong><span>{t("物理内存")}</span></div><div><Monitor size={17} /><strong>{device?.platform || '—'}</strong><span>{t("运行平台")}</span></div></div><div className="device-runtime"><span className="status-dot muted" />{provider?.configured ? t("模型服务已配置 · 服务按需启动") : t("模型服务尚未配置")}<span className="badge neutral">{provider?.configured ? t("就绪") : t("待配置")}</span></div></div></div>}


      </main></ChatTerminalRun.Provider></div>
      <div className="file-chat-host" ref={setFileChatHost}/>
      <div ref={setSummaryHost} style={{display:summaryVisible?'contents':'none'}}/>
      {activeChanges&&<FileChangesPanel key={activeChanges.turnKey} changes={activeChanges} close={()=>setChangeView(null)}/>}
      {canBrowseFiles&&fileProject&&!activeChanges&&<ProjectFilePanel full={expandedFileScope===fileScope} setFull={value=>setExpandedFileScope(value?fileScope:null)} request={fileRequest?.scope===fileScope?fileRequest:null} key={fileScope} scope={fileScope} context={{projectId:fileProject.id,runId:currentRun?.id}} rootHint={fileRoot} open={filesOpen} close={closeFiles} paused={settingsOpen}/>}
      </div>
      {fileProject?.type!=='extension'&&<TerminalDock projectId={taskTerminal ? fileProject?.id||'' : page==='projects' ? currentProject?.id||'' : ''}
        runId={terminalRunId} viewId={terminalViewId} setSettingsOpen={setSettingsOpen}/>}
    </div>
    {notice && <div className="toast" role="status"><Info size={16} />{notice}</div>}
    {projectEditor && <ProjectEditor key={projectEditor.id} project={projectEditor} change={project=>{setManagementError('');setProjectEditor(project);}} existing={workspace.projects.some(p=>p.id===projectEditor.id)} busy={managing} error={managementError} close={()=>{afterCreate.current=null;setProjectEditor(null)}} createWorktree={window.desktop?.createProjectWorktree?()=>void manage(async()=>{
      const id=await window.desktop!.createProjectWorktree!(projectEditor.id);
      const fresh=await bridge.load();if((fresh.revision??0)>=(workspaceRef.current.revision??0)){workspaceRef.current=fresh;setWorkspace(fresh);}
      setProjectEditor(null);newTask(id);
    }):undefined} save={()=>void saveProject()} remove={()=>void removeProject()} newTask={()=>{newTask(projectEditor.id);setProjectEditor(null);}}/>}
    {taskEditor && <ManagementDialog busy={managing} title={t("管理任务")} close={()=>{if(!managing)setTaskEditor(null);}}><form className="flex flex-col gap-4" onSubmit={e=>{e.preventDefault();void saveTaskEdit();}}><FieldSet disabled={managing}><FieldGroup>{managementError&&<p className="error-banner" role="alert">{managementError}</p>}<Field><FieldLabel htmlFor="project-2535">{t("任务名称")}</FieldLabel><Input id="project-2535" aria-label={t("任务名称")} required maxLength={120} value={taskEditor.title} onChange={e=>setTaskEditor({...taskEditor,title:e.target.value})}/></Field><Field><FieldLabel htmlFor="project-2708">{t("所属项目")}</FieldLabel><NativeSelect disabled={!!managedProvider} id="project-2708" aria-label={t("所属项目")} value={taskEditor.projectId||''} onChange={e=>setTaskEditor({...taskEditor,projectId:e.target.value||null})}><NativeSelectOption value="">{t("未关联项目（任务）")}</NativeSelectOption>{(managedProvider?[managedProvider]:ordinary).map(p=><NativeSelectOption key={p.id} value={p.id}>{p.name}</NativeSelectOption>)}</NativeSelect></Field>{!managedProvider&&<FieldDescription>{t("移动后，下一次执行使用目标项目目录。已有对话内容仍保留。")}</FieldDescription>}{deleteTask?<div key="archive-confirmation" className="flex flex-col gap-3"><p>{t("归档这条任务？可在设置的任务页面中还原。")}</p><Button type="button" variant="outline" onClick={()=>setDeleteTask(false)}>{t("保留任务")}</Button><Button type="button" variant="destructive" onClick={()=>void saveTaskEdit(true)}>{t("确认归档任务")}</Button></div>:<div key="task-actions" className="flex flex-wrap justify-end gap-2"><Button type="button" variant="destructive" onClick={()=>setDeleteTask(true)}>{t("归档任务")}</Button><Button  disabled={!taskEditor.title.trim()} type="submit">{t("保存修改")}</Button></div>}</FieldGroup></FieldSet></form></ManagementDialog>}
    {modal === 'help' && <AboutDialog close={() => setModal(null)}/>}
    {taskDetail && <Modal title={t(taskDetail.archivedAt?"已归档的任务草稿":"任务草稿")} close={() => { setTaskDetail(null); setModal(null); }} wide><span className="badge neutral"><FileText size={12} />{t("已保存到本地")}</span><h3 className="task-detail-title">{taskDetail.title}</h3><div className="task-prompt">{taskDetail.prompt}</div><div className="detail-row"><span>{t("模型偏好")}</span><strong>{taskDetail.modelId || t('发送时选择模型服务')}</strong></div><div className="detail-row"><span>{t("项目")}</span><strong>{workspace.projects.find(project => project.id === taskDetail.projectId)?.name || t('未关联项目')}</strong></div><div className="info-box">{t(taskDetail.archivedAt?"这份草稿已归档。还原后可继续，也可以复制为新聊天。":"草稿尚未执行。")}{provider?.configured ? t("可以继续此任务，或复制为新任务后发送。") : t("请先在设置中配置模型服务。")}</div>{modal === 'delete' ? <div className="delete-confirm"><p>{t("归档这条任务草稿？可在设置中还原。")}</p><Button variant="outline" onClick={() => setModal(null)}>{t("保留")}</Button><Button variant="destructive" disabled={saving} onClick={async () => { try { await persist(state => ({ ...state, tasks: state.tasks.map(task => task.id === taskDetail.id ? {...task,archivedAt:new Date().toISOString()} : task) })); const saved=workspaceRef.current.tasks.find(task=>task.id===taskDetail.id); if(saved)afterTaskArchived(saved,true); setTaskDetail(null); setModal(null); } catch { /* Shown by persist. */ } }}>{t("归档草稿")}</Button></div> : <div className="modal-actions"><Button variant="destructive" size="sm" onClick={() => setModal('delete')}><Trash2 size={14} />{t("归档草稿")}</Button>{taskDetail.archivedAt&&<Button variant="default" disabled={saving} onClick={async()=>{try{const id=taskDetail.id;await persist(state=>({...state,tasks:state.tasks.map(task=>task.id===id?{...task,archivedAt:null}:task)}));const restored=workspaceRef.current.tasks.find(task=>task.id===id);if(restored){setContinuingDraft(restored);setPrompt(restored.prompt);setComposerOptions({permission:'default',attachments:restored.attachments,selectedSkillIds:restored.selectedSkillIds,employeeId:restored.employeeId,workspaceExpert:restored.workspaceExpert});setProjectId(restored.projectId||'');setRunId(null);setTaskDetail(null);setError('');navigate('home',restored.projectId||'');}}catch{}}}>{t('还原并继续')}</Button>}<Button variant="default" disabled={!window.desktop?.patchWorkspace||!!taskDetail.archivedAt} onClick={()=>{setError('');setContinuingDraft(taskDetail);setRunId(null);setPrompt(taskDetail.prompt);setComposerOptions({permission:'default',attachments:taskDetail.attachments,selectedSkillIds:taskDetail.selectedSkillIds,employeeId:taskDetail.employeeId,workspaceExpert:taskDetail.workspaceExpert});setProjectId(taskDetail.projectId||'');setTaskDetail(null);navigate('home',taskDetail.projectId||'');}}>{t("继续此任务")}</Button><Button variant="outline" onClick={() => { setContinuingDraft(null); setRunId(null); setPrompt(taskDetail.prompt); setComposerOptions({permission:'default',attachments:taskDetail.attachments,selectedSkillIds:taskDetail.selectedSkillIds,employeeId:taskDetail.employeeId,workspaceExpert:taskDetail.workspaceExpert}); setProjectId(taskDetail.projectId || ''); setTaskDetail(null); navigate('home',taskDetail.projectId||''); }}>{t("复制到新任务")}</Button></div>}</Modal>}
  </div>{settingsOpen&&<Suspense fallback={<p role="status">{t('正在加载…')}</p>}><SettingsWorkspace connectorLaunch={connectorLaunch} consumeConnector={()=>setConnectorLaunch(undefined)} openLibrary={(kind,entityId)=>{setSettingsSection('general');openCenter({tab:'installed',kind,entityId,manage:true});}} windowsDesktop={windowsDesktop} initialSkillId={searchSkillId} section={settingsSection} setSection={setSettingsSection} workspace={workspace} save={update=>persist(state=>({...state,...update}))} back={()=>{restoreSettingsFocus.current=true;setSettingsOpen(false);}} archived={archived} restore={task=>changeArchive(task)} remove={task=>changeArchive(task,true)} catalog={catalog} refresh={refreshProviders} busy={saving||!ready}/></Suspense>}<MessageDrawer position={messagePosition} windowsDesktop={windowsDesktop} open={messagesOpen} onOpenChange={setMessagesOpen} trigger={messageTrigger}/></GlobalActionsProvider>;
}

function Empty({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className="empty-state"><Folder size={35} strokeWidth={1.1} /><h2>{title}</h2><p>{description}</p>{action}</div>;
}
