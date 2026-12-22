import type {ReactNode} from 'react';
import {Activity, Bell, Blocks, BookOpen, Boxes, ChartNoAxesColumn, Cpu, Database, Files, Folder, History, LayoutDashboard, List, Plus, RefreshCw, Server, Settings, Upload, type LucideIcon} from 'lucide-react';
import type {WorkspaceContribution,WorkspaceMenuItem,WorkspaceSidebar as SidebarSpec,WorkspaceSidebarIcon,WorkspaceView} from '../packages/extension-sdk/contracts';
import type {ProviderDirectory} from './types';
import {SidebarMenu,SidebarMenuButton,SidebarMenuItem} from './components/ui/sidebar';
import {Button} from './components/ui/button';

const icons:Record<WorkspaceSidebarIcon,LucideIcon>={
  'layout-dashboard':LayoutDashboard,activity:Activity,folder:Folder,upload:Upload,database:Database,
  cpu:Cpu,boxes:Boxes,chart:ChartNoAxesColumn,blocks:Blocks,server:Server,files:Files,
  'book-open':BookOpen,history:History,settings:Settings,list:List,bell:Bell,plus:Plus
};

// Existing providers use the same renderer and actions as declarative providers.
const defaultViews:WorkspaceView[]=[{id:'overview',type:'overview'},{id:'activity',type:'activity'}];
const defaultSidebar:SidebarSpec={
  sections:[
    {type:'navigation',items:[
      {view:'overview',icon:'layout-dashboard'},
      {view:'activity',icon:'activity',badge:'running'},
      {action:'browse',icon:'folder'},
      {action:'import',icon:'upload'}
    ]},
    {type:'projectTree'}
  ],
  footer:{type:'connectionStatus'}
};

type Props={
  spec:WorkspaceContribution; directory?:ProviderDirectory; busy:boolean;
  active?:string; pending:number; running:number; health:ReactNode;
  refresh:()=>void; create:()=>void; catalog?:()=>void; browse:(mode:'browse'|'import')=>void;
  select:(view:WorkspaceView)=>void; projects:(title:string)=>ReactNode;
};

export function WorkspaceSidebar({spec,directory,busy,active,pending,running,health,refresh,create,catalog,browse,select,projects}:Props){
  const sidebar=spec.sidebar??defaultSidebar;
  const views=spec.views??defaultViews;
  const canCreate=!!(directory?.canCreate&&spec.create);
  const resources=directory?.resources?spec.resources:undefined;
  const conditions={ready:directory?.state==='ready',canCreate,resources:!!resources,hasProjects:!!directory?.projects.length};
  const createTitle=spec.createTitle||'新建项目';
  const badges={pending,running};
  function menuItem(item:WorkspaceMenuItem,index:number){
    if(item.when&&!conditions[item.when])return null;
    const view=views.find(v=>v.id===item.view);
    const action=item.action;
    if(action==='create'&&!canCreate&&!catalog||action&&action!=='create'&&!resources)return null;
    const label=item.title??(view?.type==='page'?view.title:view?.type==='overview'?spec.overview:
      view?.type==='activity'?spec.activity:action==='create'?createTitle:action==='browse'?resources?.title:resources?.importTitle);
    const Icon=icons[item.icon];
    const count=item.badge?badges[item.badge]:0;
    return <SidebarMenuItem key={index}>
      <SidebarMenuButton variant="navigation" isActive={!!view&&view.id===active} disabled={!!action&&busy}
        onClick={()=>{if(view)select(view);else if(action==='create')(catalog??create)();else if(action)browse(action)}}>
        <Icon/><span className="truncate">{label}</span>{count>0&&<span className="ml-auto">{count}</span>}
      </SidebarMenuButton>
    </SidebarMenuItem>;
  }
  const tree=sidebar.sections.some(section=>section.type==='projectTree');
  return <div className="provider-nav">
    {sidebar.sections.map((section,index)=>{
      if(section.type==='projectTree')return <ProjectSection key="tree" title={section.title??spec.projects}
        createTitle={createTitle} busy={busy} create={canCreate?create:undefined} projects={projects}/>;
      const items=section.items.map(menuItem).filter(Boolean);
      if(!items.length)return null;
      return <NavigationSection key={index} title={section.title}>{items}</NavigationSection>;
    })}
    {!tree&&<div className="flex-1"/>}
    {sidebar.footer&&<button className="provider-connection" title="刷新连接" onClick={refresh}>
      <span>{health}{directory?.account&&<small className="block text-left pl-6 mt-1">{directory.account}</small>}</span><RefreshCw/>
    </button>}
  </div>;
}

function NavigationSection({title,children}:{title?:string;children:ReactNode}){
  return <>
    {title&&<div className="provider-caption"><span className="truncate">{title}</span></div>}
    <SidebarMenu aria-label={title}>{children}</SidebarMenu>
  </>;
}

function ProjectSection({title,createTitle,busy,create,projects}:Pick<Props,'projects'|'busy'>&{title:string;createTitle:string;create?:()=>void}){
  return <>
    <div className="provider-caption">
      <span className="truncate">{title}</span>
      {create&&<Button type="button" variant="ghost" size="icon-sm" disabled={busy}
        title={createTitle} aria-label={createTitle} onClick={create}><Plus aria-hidden="true"/></Button>}
    </div>
    {projects(title)}
  </>;
}
