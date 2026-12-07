import {composerError} from './model-service-feedback';
import StorageSettings from './StorageSettings';
import GrowthSettings from './GrowthSettings';
import {UpdateCard} from './Updates';
import SidebarResizeHandle from './SidebarResizeHandle';
import {Card,CardHeader,CardTitle,CardDescription,CardContent} from './components/ui/card';
import ManagementDialog from './ManagementDialog';
import {SidebarProvider,Sidebar,SidebarContent,SidebarGroup,SidebarGroupLabel,SidebarMenu,SidebarMenuItem,SidebarMenuButton} from './components/ui/sidebar';
import {Button} from './components/ui/button';
import {Input} from './components/ui/input';
import {Textarea} from './components/ui/textarea';
import {NativeSelect,NativeSelectOption} from './components/ui/native-select';
import {Checkbox} from './components/ui/checkbox';
import {Field,FieldLabel,FieldGroup,FieldSet} from './components/ui/field';
import {Badge} from './components/ui/badge';
import {Alert,AlertDescription} from './components/ui/alert';
import {SettingsCard,SettingsEmpty} from './SettingsPrimitives';
import {GlobalSidebarActions} from './GlobalActions';
import NotificationSettingsIcon from './NotificationSettingsIcon';
import AccountSettings from './AccountSettings';
import {NotificationSettings} from './MessageCenter';
import ConnectorMarket from './ConnectorMarket';
import ExtensionCategoryIcon from './ExtensionCategoryIcon';
import ArchivedConversations from './ArchivedConversations';
import { t } from './i18n';
import {useEffect,useRef,useState,useCallback} from 'react';
import {ArrowLeft, Settings, MessageCircle, PlugZap, Puzzle, BookOpen, Compass, Database, Box, SlidersHorizontal, Cpu, Cloud, Monitor, Sun, Moon, Type, Languages, ShieldCheck, Plus} from 'lucide-react';
import type {Workspace, ProviderConfig, ProviderCatalog, ConnectorLaunch} from './types';
import type {NavTask} from './WorkspaceNavigation';
import ProviderSettings from './ProviderSettings';
export const settingsGroups=[
 {name:'设置',items:[{id:'general',label:'通用',icon:Settings},{id:'conversations',label:'任务',icon:MessageCircle},{id:'notifications',label:'通知',icon:NotificationSettingsIcon},{id:'accounts',label:'账号',icon:ShieldCheck},{id:'updates',label:'版本与更新',icon:Settings},{id:'storage',label:'存储空间',icon:Database}]},
 {name:'集成',items:[{id:'apps',label:'连接',icon:PlugZap},{id:'computer-use',label:'Computer Use',icon:Monitor}]},
 {name:'模型服务',items:[{id:'providers',label:'模型提供商',icon:Cloud}]},
];
export default function SettingsWorkspace({connectorLaunch,consumeConnector,openLibrary,windowsDesktop=false,initialSkillId,section,setSection,workspace,save,back,archived,restore,remove,catalog,refresh,busy}:{connectorLaunch?:ConnectorLaunch;consumeConnector():void;openLibrary?(kind:'skill'|'extension',entityId?:string):void;windowsDesktop?:boolean;initialSkillId?:string;section:string;setSection(value:string):void;workspace:Workspace;save(update:Partial<Workspace>):Promise<void>;back():void;archived:NavTask[];restore(task:NavTask):Promise<void>;remove(task:NavTask):Promise<void>;catalog:ProviderCatalog;refresh():Promise<void>;busy:boolean}){
 const [nativeResult,setNativeResult]=useState('');
 const [drivers,setDrivers]=useState<Awaited<ReturnType<import('./OfficeSession').ComputerUseAPI['capabilities']>>>();
 useEffect(()=>{if(section==='computer-use')void window.desktop?.computerUse?.capabilities().then(setDrivers).catch(()=>setDrivers(undefined));},[section]);
 const initialExtensionId=section.startsWith('plugins:')?section.slice(8):undefined;
 if(initialExtensionId)section='plugins';
 useEffect(()=>{if(openLibrary&&(section==='plugins'||section==='skills'))openLibrary(section==='skills'?'skill':'extension',section==='skills'?initialSkillId:initialExtensionId);},[section,initialSkillId,initialExtensionId]);
 const backRef=useRef<HTMLButtonElement>(null);
 useEffect(()=>{backRef.current?.focus({preventScroll:true});},[]);
 const [editor,setEditor]=useState<ProviderConfig|null|undefined>();
 const [pending,setPending]=useState(false);const [error,setError]=useState('');const [deleting,setDeleting]=useState<string|null>(null);const [result,setResult]=useState<Record<string,string>>({});
 const act=async(fn:()=>Promise<unknown>)=>{setPending(true);setError('');try{await fn();}catch(e){setError(composerError(e));}finally{setPending(false);}};
 const [impact,setImpact]=useState<{replacementId:string|null;tasks:number;projects:number}|null>(null);
 const replacement=catalog.providers.find(p=>p.id===impact?.replacementId);
 const previewDelete=(id:string)=>void act(async()=>{
   setImpact(null);setDeleting(id);
   const next=catalog.providers.find(p=>p.id!==id&&(catalog.defaultId===id||p.id===catalog.defaultId));
   setImpact(await window.desktop?.providerRemovalImpact?.(id)??{replacementId:next?.id||null,projects:0,tasks:0});
 });
 const dismissDelete=()=>{setDeleting(null);setError('');};
 const [editState,setEditState]=useState({dirty:false,busy:false});
 const onEditorState=useCallback((dirty:boolean,busy:boolean)=>setEditState({dirty,busy}),[]);
 const [leaveAction,setLeaveAction]=useState<(()=>void)|null>(null),[notice,setNotice]=useState('');
 const change=(fn:()=>void)=>{if(editState.busy)return;const proceed=()=>{setEditState({dirty:false,busy:false});setEditor(undefined);setDeleting(null);setError('');setNotice('');fn();};if(editState.dirty){setLeaveAction(()=>proceed);return;}proceed();};
 const settingsToolbar=(<header className={windowsDesktop?"toolbar settings-sidebar-actions":"toolbar settings-window-toolbar"}><div className="toolbar-left"><Button ref={backRef} variant="ghost" size="sm" onClick={()=>change(back)}><ArrowLeft size={16}/>{t("返回应用")}</Button>{windowsDesktop&&<GlobalSidebarActions/>}</div>{!windowsDesktop&&<div className="toolbar-right"><GlobalSidebarActions/></div>}</header>);
 return <div className={`settings-workspace ${windowsDesktop?'windows-desktop':''} ${window.desktop?"desktop":"browser"}`} aria-label={t("设置工作区")}>{!windowsDesktop&&settingsToolbar}<SidebarProvider className="contents" keyboardShortcut={false}><Sidebar collapsible="none" id="settings-sidebar" className="settings-sidebar w-auto bg-[var(--activity-rail)]" role="complementary">{windowsDesktop&&settingsToolbar}<SidebarContent><nav aria-label={t("设置导航")}>{settingsGroups.map(group=><SidebarGroup key={group.name} className="p-0"><SidebarGroupLabel>{t(group.name)}</SidebarGroupLabel><SidebarMenu>{group.items.map(item=><SidebarMenuItem key={item.id}><SidebarMenuButton isActive={section===item.id} className="settings-nav-item h-9 data-active:bg-[var(--selection)] data-active:text-[var(--accent)] data-active:font-semibold data-active:hover:bg-[var(--selection)] data-active:hover:text-[var(--accent)]" aria-current={section===item.id?'page':undefined} onClick={()=>{if(section!==item.id)change(()=>setSection(item.id));}}><item.icon/><span>{t(item.label)}</span></SidebarMenuButton></SidebarMenuItem>)}</SidebarMenu></SidebarGroup>)}</nav></SidebarContent><SidebarResizeHandle scope="settings" defaultWidth={224} minWidth={180} maxWidth={360} controls="settings-sidebar"/></Sidebar></SidebarProvider><div className="settings-main"><main className="settings-content" key={section}>
 {error&&!deleting&&<Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}{notice&&<p role="status">{notice}</p>}
 {section==='general'&&<><h1>{t("舒服地，开始工作")}</h1><p className="page-description">{t("简单的设置，适合你的习惯。")}</p><p role="status" className="text-sm text-muted-foreground">{t(pending?'正在保存…':'更改自动保存并立即生效。')}</p>
 <section className="settings-group"><h2><Languages size={18}/>{t("语言")}</h2><div className="setting-row"><span>{t("界面语言")}<small>{t("不改变任务内容或模型回答语言。")}</small></span><NativeSelect aria-label={t("界面语言")} value={workspace.language||'zh-CN'} disabled={busy||pending} onChange={e=>void act(()=>save({language:e.target.value as Workspace['language']}))}><NativeSelectOption value="system">{t("跟随系统")}</NativeSelectOption><NativeSelectOption value="zh-CN">{t("简体中文")}</NativeSelectOption><NativeSelectOption value="en">English</NativeSelectOption></NativeSelect></div></section>
 <section className="settings-group font-size-setting"><h2><Type size={18}/>{t('字体大小')}</h2><div className="setting-row"><span>{t('调整界面和阅读文字大小')}<small>{t('立即生效，不改变文档本身的格式。')}</small></span><Button variant="ghost" disabled={busy||pending||(workspace.fontScale||100)===100} onClick={()=>void act(()=>save({fontScale:100}))}>{t('恢复默认')}</Button></div><div className="font-size-control"><NativeSelect aria-label={t('字体大小')} value={workspace.fontScale||100} disabled={busy||pending} onChange={event=>void act(()=>save({fontScale:Number(event.target.value)}))}>{[90,100,110,120,130].map(scale=><NativeSelectOption key={scale} value={scale}>{scale}%{scale===100?' · '+t('默认'):''}</NativeSelectOption>)}</NativeSelect></div></section>
 <section className="settings-group"><h2><Monitor size={18}/>{t("外观")}</h2><p>{t("默认跟随系统，也可以选择你喜欢的模式。")}</p><div className="theme-options">{([{id:'system',label:'跟随系统',icon:Monitor},{id:'light',label:'浅色',icon:Sun},{id:'dark',label:'深色',icon:Moon}] as const).map(theme=><Button variant={workspace.theme===theme.id?'secondary':'outline'} key={theme.id} disabled={busy||pending} aria-pressed={workspace.theme===theme.id} className="h-auto min-h-20 flex-1 flex-col gap-2" onClick={()=>void act(()=>save({theme:theme.id}))}><theme.icon/><span>{t(theme.label)}</span></Button>)}</div></section>
 <GrowthSettings/>
 <section className="settings-group"><h2><ShieldCheck size={18}/>{t("数据与隐私")}</h2><div className="setting-row"><span><strong>{t("工作台数据")}</strong><small>{t("任务和设置保存在本机，服务密钥使用系统加密存储。")}</small></span><span className="badge green">{t("本地保存")}</span></div><div className="setting-row"><span><strong>{t("云端与模型调用")}</strong><small>{t("任务上下文发送至该任务绑定的模型服务；自动合作沉淀使用专家配置的模型服务，未配置时使用默认服务。")}</small></span></div></section>
 </>}
 {section==='notifications'&&<NotificationSettings/>}
 {section==='accounts'&&<AccountSettings onStateChange={onEditorState} onCancel={change}/>}
 {section==='conversations'&&<ArchivedConversations tasks={archived} projects={workspace.projects} restore={restore} remove={remove}/>}
 {section==='providers'&&<><div className="section-heading"><h1>{t("模型提供商")}</h1>{(catalog.providers.length>0||editor!==undefined)&&<Button variant="default" disabled={!window.desktop||pending} onClick={()=>change(()=>setEditor(null))}><Plus size={16}/>{t("添加服务")}</Button>}</div><p className="page-description">{t("新任务使用默认服务。删除服务后，关联任务也会跟随默认服务。")}</p>{editor!==undefined?<><Button variant="ghost" onClick={()=>change(()=>{})}>{t("返回服务列表")}</Button><ProviderSettings key={editor?.id||'new'} config={editor} onStateChange={onEditorState} onSaved={()=>{setEditState({dirty:false,busy:false});setNotice(t('配置已保存'));setEditor(undefined);setResult({});void act(refresh);}}/></>:<>{!catalog.providers.length&&<SettingsEmpty spacious icon={<Cloud/>} title={t("尚未配置模型服务。")} description={t(window.desktop?"添加你的模型服务，连接后即可开始对话。请准备好服务地址、模型名称和 API 密钥。":"请在桌面版中添加服务。")} action={<Button disabled={!window.desktop||pending} onClick={()=>change(()=>setEditor(null))}><Plus/>{t("添加服务")}</Button>}/>}{catalog.providers.map(provider=><SettingsCard key={provider.id} title={provider.name||provider.model}><div className="section-heading">{provider.id===catalog.defaultId&&<Badge variant="secondary">{t("默认服务")}</Badge>}</div><p className="provider-url">{provider.baseUrl}</p><p>{(provider.models||[provider.model]).join(' · ')}</p><small>{provider.hasKey?t("密钥已加密保存"):t("未设置密钥")}{t("· 默认模型：")}{provider.model}</small><div className="settings-actions"><Button variant="outline" onClick={()=>setEditor(provider)}>{t("编辑")}</Button><Button variant="outline" disabled={pending} onClick={()=>void act(async()=>{setResult(current=>({...current,[provider.id!]:''}));const response=await window.desktop!.testProvider(provider.id);setResult({...result,[provider.id!]:response.message});})}>{t("测试连接")}</Button>{provider.id!==catalog.defaultId&&<Button variant="ghost" disabled={pending} onClick={()=>void act(async()=>{await window.desktop!.setDefaultProvider(provider.id!);await refresh();})}>{t("设为默认")}</Button>}<Button variant="destructive" disabled={pending} onClick={()=>previewDelete(provider.id!)}>{t("删除服务")}</Button></div>{result[provider.id!]&&<p role="status">{result[provider.id!]}</p>}{deleting===provider.id&&<ManagementDialog title={t('删除服务')+' · '+provider.name} busy={pending} close={dismissDelete}>{impact&&<>
 <p>{replacement?(catalog.defaultId===provider.id?t('新的默认服务：'):t('当前默认服务：'))+replacement.name+' / '+replacement.model:t('删除后将没有模型服务。添加服务后即可继续对话。')}</p>
 {impact.tasks>0&&<p>{t('涉及的任务数：')}{impact.tasks}{impact.projects>0&&' · '+t('所属项目数：')+impact.projects}。{t('下次使用时跟随默认服务。')}</p>}
 <p>{t('将删除服务配置和已保存的密钥。聊天记录、附件和任务产物都会保留。')}</p>
 </>}{error&&<Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}<Button variant="outline" disabled={pending} onClick={dismissDelete}>{t("取消")}</Button><Button variant="destructive" disabled={pending||!impact} onClick={()=>void act(async()=>{await window.desktop!.removeProvider(provider.id!,impact!.replacementId);await refresh();setDeleting(null);})}>{t("确认删除服务")}</Button></ManagementDialog>}</SettingsCard>)}</>}</>}
 {section==='storage'&&<StorageSettings/>}
 {section==='updates'&&<UpdateCard preferences/>}
 {section==='computer-use'&&<><h1>Computer Use</h1><SettingsCard title="浏览器与系统权限"><p>在本地任务对话中输入网页地址并授权。暂停后可直接在浏览器窗口接管操作。</p>{drivers?<><p>浏览器 · {drivers.browser}</p><p>原生桌面操作 · {drivers.platform==='darwin'?'已授权窗口的文本填写与按钮':drivers.platform==='win32'?'已授权窗口的 UIA 文本填写与按钮':'平台不可用'}</p><Button variant="outline" disabled={pending} onClick={()=>void act(async()=>{const result=await window.desktop!.computerUse!.probe();setNativeResult('语义读取 · '+result.accessibility+'　窗口截图 · '+result.capture);})}>检查当前应用窗口权限</Button><p role="status">{nativeResult}</p>{drivers.appGrants?.map(grant=><p key={grant.key}>{grant.name} · 已允许读取窗口 <Button variant="outline" disabled={pending} onClick={()=>void act(async()=>{const appGrants=await window.desktop!.computerUse!.revokeApp(grant.key);setDrivers({...drivers,appGrants});})}>撤销授权</Button></p>)}{drivers.platform==='darwin'&&<p>辅助功能 · {drivers.accessibility}　屏幕录制 · {drivers.screen}</p>}</>:<p>无法读取桌面驱动状态</p>}</SettingsCard></>}
 {section==='apps'&&<ConnectorMarket launch={connectorLaunch} consume={consumeConnector}/>}

 </main></div>{leaveAction&&<ManagementDialog title={t('放弃未保存的修改？')} busy={false} close={()=>setLeaveAction(null)}><p>{t('离开后，本次未保存的修改将丢失。')}</p><div className="flex justify-end gap-2"><Button variant="outline" onClick={()=>setLeaveAction(null)}>{t('继续编辑')}</Button><Button variant="destructive" onClick={()=>{const proceed=leaveAction;setLeaveAction(null);proceed();}}>{t('放弃修改')}</Button></div></ManagementDialog>}</div>;
}
