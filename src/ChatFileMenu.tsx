import {createContext,useContext,useEffect,useMemo,useState,type ReactElement,type ReactNode} from 'react';
import {AppWindow,Copy,FileText,FolderOpen,Save,Terminal} from 'lucide-react';
import {ContextMenu,ContextMenuContent,ContextMenuGroup,ContextMenuItem,ContextMenuSeparator,ContextMenuSub,ContextMenuSubContent,ContextMenuSubTrigger,ContextMenuTrigger} from './components/ui/context-menu';
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from './components/ui/dialog';
import {copyText} from './clipboard';
import {composerError} from './model-service-feedback';
import {t} from './i18n';
import {chatFilePath} from './chat-file-path';
import type {AgentRun,FileApplication} from './types';

// App discovery can replace labels while either menu is visible.
const fileMenuWidth='w-52 min-w-0 max-w-[calc(100vw-1rem)]';

type Scope={runId:string;projectId?:string;root:string;remote:boolean;report:(error:string)=>void};
export const ChatTerminalRun=createContext<string|undefined>(undefined);
export const ChatFileScope=createContext<Scope|null>(null);

export function ChatFileProvider({run,visible,children}:{run:AgentRun;visible:boolean;children:ReactNode}){
 const [error,report]=useState('');
 const root=run.remote?.path||run.cwd,remote=!!run.remote;
 const scope=useMemo(()=>({runId:run.id,projectId:run.projectId||undefined,root,remote,report}),[run.id,run.projectId,root,remote]);
 return <ChatFileScope.Provider value={scope}>{children}
  {visible&&error&&<Dialog open onOpenChange={open=>{if(!open)report('');}}><DialogContent><DialogHeader><DialogTitle>{t('文件操作失败')}</DialogTitle><DialogDescription>{error}</DialogDescription></DialogHeader></DialogContent></Dialog>}
 </ChatFileScope.Provider>;
}

export default function ChatFileMenu({path,preview,children}:{path:string;preview?:()=>void;children:ReactElement}){
 const scope=useContext(ChatFileScope),api=window.desktop?.projectFiles;
 const [open,setOpen]=useState(false),[apps,setApps]=useState<FileApplication[]>([]);
 const terminalRun=useContext(ChatTerminalRun);
 const terminal=!!window.desktop?.terminal&&!!scope&&terminalRun===scope.runId;
 const platform=window.desktop?.platform||'';
 const location=scope&&chatFilePath(scope.root,path,platform,scope.remote);
 const relative=location?.relative;
 const target=useMemo(()=>scope&&relative?{projectId:scope.projectId,runId:scope.runId,path:relative,...(!scope.projectId?{deliveryReference:true}:{})}:null,[scope,relative]);
 useEffect(()=>{
  if(!open||!api||!target||scope?.remote)return;
  let current=true;
  api.apps(target).then(result=>{if(current)setApps(result);}).catch(()=>{if(current)setApps([]);});
  return ()=>{current=false;};
 },[open,api,target,scope?.remote]);
 if(!scope||!location||!api)return children;
 function perform(action:()=>Promise<unknown>|void){
  void Promise.resolve().then(action).catch(error=>scope?.report(composerError(error)));
 }
 const reveal=t(platform==='darwin'?'在访达中显示':platform==='win32'?'在文件资源管理器中显示':'在文件管理器中显示');
 const openApp=(id:string)=>target&&perform(()=>api.open({...target,application:id}));
 const textCandidate=!/\.(?:pdf|png|jpe?g|gif|webp|avif|bmp|ico|xlsx?|pptx?|docx?|zip|gz|exe|dmg|mp[34]|mov)$/i.test(path);
 const preferred=apps.find(app=>/^(visual studio code|vs code|cursor)$/i.test(app.name))||apps.find(app=>app.id==='default')||{id:'default',name:'系统默认应用'};
 const preferredLabel=preferred.name==='系统默认应用'?t('使用系统默认应用打开'):t('在 {app} 中打开').replace('{app}',preferred.name);
 const icon=(app:FileApplication)=>app.icon?.startsWith('data:image/')?<img className="size-4 shrink-0" src={app.icon} alt=""/>:<AppWindow/>;
 const showFolder=()=>target&&perform(()=>api.open({...target,action:'reveal'}));
 return <ContextMenu open={open} onOpenChange={setOpen}>
  <ContextMenuTrigger className="select-text" render={children} onKeyDown={event=>{
   if(event.key!=='ContextMenu'&&!(event.key==='F10'&&event.shiftKey))return;
   event.preventDefault();
   const el=event.currentTarget,box=el.getBoundingClientRect();
   el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:box.left,clientY:box.bottom}));
  }}/>
  <ContextMenuContent className={fileMenuWidth}><ContextMenuGroup>
   <ContextMenuItem disabled={!target} onClick={()=>{if(preview)perform(preview);else openApp('default');}}><FileText/>{t('打开文件')}</ContextMenuItem>
   {!scope.remote&&<ContextMenuItem disabled={!target} title={preferredLabel} onClick={()=>openApp(preferred.id)}>{icon(preferred)}<span className="truncate">{preferredLabel}</span></ContextMenuItem>}
   {target&&(!scope.remote||terminal)&&<ContextMenuSub><ContextMenuSubTrigger>{t('打开方式')}</ContextMenuSubTrigger><ContextMenuSubContent className={fileMenuWidth}><ContextMenuGroup>
    {!scope.remote&&<>{apps.filter(app=>app.id!=='default').map(app=><ContextMenuItem key={app.id} title={app.name} onClick={()=>openApp(app.id)}>{icon(app)}<span className="truncate">{app.name}</span></ContextMenuItem>)}
     <ContextMenuItem onClick={()=>openApp('default')}><AppWindow/>{t('系统默认应用')}</ContextMenuItem>
     {(platform==='darwin'||platform==='win32')&&<ContextMenuItem onClick={()=>openApp('choose')}>{t('选择其他应用…')}</ContextMenuItem>}
     <ContextMenuItem onClick={showFolder}><FolderOpen/>{t(platform==='darwin'?'访达':platform==='win32'?'文件资源管理器':'文件管理器')}</ContextMenuItem></>}
    {terminal&&<ContextMenuItem onClick={()=>window.dispatchEvent(new CustomEvent('terminal:open',{detail:{directory:target.path.split('/').slice(0,-1).join('/'),runId:scope.runId}}))}><Terminal/>{t('在此处打开终端')}</ContextMenuItem>}
   </ContextMenuGroup></ContextMenuSubContent></ContextMenuSub>}
  </ContextMenuGroup><ContextMenuSeparator/><ContextMenuGroup>
   <ContextMenuItem disabled={!target} onClick={()=>target&&perform(()=>api.open({...target,action:'saveAs'}))}><Save/>{t('另存为…')}</ContextMenuItem>
   <ContextMenuItem onClick={()=>perform(()=>copyText(location.full))}><Copy/>{t('复制路径')}</ContextMenuItem>
   <ContextMenuItem disabled={!target||!textCandidate} onClick={()=>target&&perform(async()=>{
    const file=await api.read(target);
    if(file.unchanged||typeof file.text!=='string'||file.truncated)throw Error(t('只能复制可完整读取的文本文件，请使用另存为保存此文件。'));
    await copyText(file.text);
   })}><Copy/>{t('复制文件内容')}</ContextMenuItem>
   {!scope.remote&&<ContextMenuItem disabled={!target} onClick={showFolder}><FolderOpen/>{reveal}</ContextMenuItem>}
  </ContextMenuGroup></ContextMenuContent>
 </ContextMenu>;
}
