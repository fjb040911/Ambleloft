import {useEffect,useRef,useState} from 'react';
import {PlugZap, RefreshCw} from 'lucide-react';
import {Tabs, TabsContent, TabsList, TabsTrigger} from './components/ui/tabs';
import {Button} from './components/ui/button';
import {Input} from './components/ui/input';
import {Alert, AlertDescription} from './components/ui/alert';
import {CardContent} from './components/ui/card';
import CatalogListingCard from './CatalogListingCard';
import CatalogDetailsButton from './CatalogDetailsButton';
import ContentSourceInfo from './ContentSourceInfo';
import EasyedaSetup from './EasyedaSetup';
import ExtensionsPage from './ExtensionsPage';
import StoreInstallErrorDialog, {type StoreInstallFailure} from './StoreInstallErrorDialog';
import CatalogDetailDialog from './CatalogDetailDialog';
import {IntegrationEmpty} from './IntegrationPage';
import {useStoreCatalog} from './useStoreCatalog';
import {extensionsChanged,useExtensions} from './extensions';
import {storeErrorText} from './store-error-text';
import {t,useLanguage} from './i18n';
import type {ConnectorLaunch,StoreListing,StoreText} from './types';

export default function ConnectorMarket({launch,consume}:{launch?:ConnectorLaunch;consume():void}) {
 const [installFailure,setInstallFailure]=useState<StoreInstallFailure|null>(null);
 const [tab,setTab]=useState('market'),[query,setQuery]=useState(''),[selected,setSelected]=useState<string>(),[installing,setInstalling]=useState<string>();
 const busy=!!installing;
 const detailTrigger=useRef<HTMLButtonElement|null>(null);
 const [managed,setManaged]=useState<string>(),[linked,setLinked]=useState<ConnectorLaunch>();
 useEffect(()=>{
  if(launch){detailTrigger.current=null;setLinked(launch);setSelected(launch.item.id);setTab('market');setManaged(undefined);consume();}
 },[launch,consume]);
 const lang=useLanguage(),local=(text:StoreText)=>lang==='en'?text.en:text.zh;
 const api=window.desktop?.store;
 const {catalog,loading,loadingMore,pageError,error,setError,reload,loadMore}=useStoreCatalog(api,{kind:'connector',query:tab==='market'?query:''},tab==='market');
 const {snapshot,error:installedError,loaded}=useExtensions();
 const mappings=new Map(catalog.installed.filter(row=>row.kind==='connector').map(row=>[row.entityId,row]));
 const installed=snapshot.installed.filter(ext=>mappings.has(ext.manifest.id));
 const shown=installed.filter(ext=>(ext.manifest.name+' '+ext.manifest.description).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
 const detail=(linked?.item.id===selected?linked?.item:undefined)||catalog.items.find(item=>item.id===selected);
 const findInstalled=(item:StoreListing)=>snapshot.installed.find(ext=>ext.manifest.id===item.entityName);
 const upgradeDigest=(item:StoreListing)=>{
  const active=findInstalled(item)?.active;
  return active&&item.upgradeFromDigests?.includes(active)?active:undefined;
 };
 const problem=error||pageError||installedError||catalog.error;
 const problemText=problem?.includes('STORE_INVALID_PAGE')?t('请重新启动 Ambleloft 以加载连接市场。'):problem&&storeErrorText(problem);
 async function install(item:StoreListing){
  if(busy||!api||!catalog.source)return;
  setInstalling(item.id);setError('');
  try{
   const launchTarget=linked?.item.id===item.id?linked:undefined;
   const result=await api.install({listingId:item.id,sourceId:launchTarget?.sourceId||catalog.source.id,upgradeFromDigest:upgradeDigest(item),...(launchTarget?.updateEntityId?{updateEntityId:launchTarget.updateEntityId,targetDigest:item.release.artifactSha256}:{})});
   if(!result.cancelled){extensionsChanged();setLinked(undefined);setSelected(undefined);setQuery('');setTab('installed');if(item.entityName==='amble.easyeda')setManaged(item.entityName);await reload();}
  }catch(error){setInstallFailure({item,error});}finally{setInstalling(undefined);}
 }
 function manage(id:string){
  setLinked(undefined);setSelected(undefined);setManaged(id);
 }
 function marketCard(item:StoreListing){
  const title=local(item.title);
  const open=(event:React.MouseEvent<HTMLButtonElement>)=>{
   detailTrigger.current=event.currentTarget;
   setSelected(item.id);
  };
  const upgrade=upgradeDigest(item);
  const installed=!!findInstalled(item);
  const status=item.release.status==='revoked'?'风险公告':item.release.status==='yanked'?'已停止分发':installed?'已安装':undefined;
  return <CatalogListingCard key={item.id} Icon={PlugZap} kind={t('连接器')}
   title={title} description={local(item.summary)} status={status&&t(status)} onOpen={open}
   source={<ContentSourceInfo compact contentSource={item.contentSource} repository={item.repository} publisher={item.publisher} packageDigest={item.release.packageDigest}/>}
   actions={<>
    <CatalogDetailsButton title={title} onClick={open}/>
    {installed&&!upgrade
     ? <Button variant="outline" size="sm" onClick={()=>manage(item.entityName)}>{t('管理')}</Button>
     : <Button variant="outline" size="sm" disabled={busy||!api||!catalog.source||catalog.stale||item.release.status!=='published'}
        onClick={()=>void install(item)}>{t(installing===item.id?'添加中':upgrade?'更新':'安装')}</Button>}
   </>}>
   <CardContent className="text-xs text-muted-foreground">{t('版本')} {item.release.version}</CardContent>
  </CatalogListingCard>;
 }
 const managedItem=installed.find(ext=>ext.manifest.id===managed);
 if(managed)return <ExtensionsPage connectionSetup={managedItem?.manifest.id==='amble.easyeda'&&managedItem.enabled&&managedItem.trusted&&managedItem.generation!==undefined?<EasyedaSetup key={managedItem.generation} generation={managedItem.generation}/>:undefined} key={managed} initialId={managed} initialTab="details" mode="detail" backLabel="返回连接列表" onClose={()=>{setManaged(undefined);setTab('installed');}}/>;
 return <section className="integration-page connector-catalog">
  <header className="integration-heading"><div><h1>{t('连接')}</h1><p>{t('安装连接器，在聊天中使用其他应用。')}</p></div></header>
  <Tabs value={tab} onValueChange={value=>{setTab(String(value));setQuery('');setSelected(undefined);}} className="gap-5">
   <TabsList variant="line" aria-label={t('连接')}><TabsTrigger value="installed">{t('已安装')}</TabsTrigger><TabsTrigger value="market">{t('连接市场')}</TabsTrigger></TabsList>
   <div className="flex gap-2"><Input type="search" aria-label={t('搜索连接')} placeholder={t('搜索名称或描述')} value={query} onChange={e=>setQuery(e.target.value)}/><Button variant="outline" size="icon" disabled={loading} aria-label={t('刷新目录')} onClick={()=>void reload(true)}><RefreshCw/></Button></div>
   {!!problemText&&<Alert><AlertDescription>{problemText}</AlertDescription></Alert>}
   <TabsContent value="market" className="space-y-4">
    {catalog.stale&&catalog.items.length>0&&<p role="status">{t('正在显示上次保存的目录。刷新并验证后才能安装。')}</p>}
    {loading&&!catalog.items.length?<p role="status">{t('正在加载…')}</p>:catalog.items.length?<div className="store-grid">{catalog.items.map(marketCard)}</div>:problem?null:<IntegrationEmpty title={query?'没有匹配的内容':'暂无可用连接器'} description={query?'试试其他关键词，或清除筛选条件。':'刷新目录以检查可用连接器。'}/>}
    {catalog.pagination?.nextCursor&&<Button disabled={loadingMore} onClick={()=>void loadMore()}>{t('加载更多')}</Button>}
   </TabsContent>
   <TabsContent value="installed">{!loaded||loading?<p role="status">{t('正在加载…')}</p>:shown.length?<div className="store-grid">{shown.map(ext=>{
    const {id,name,description,version}=ext.manifest;
    const mapping=mappings.get(id)!;
    const open=()=>manage(id);
    const source=catalog.source?.id===mapping.sourceId?catalog.source.title:mapping.sourceId;
    return <CatalogListingCard key={id} Icon={PlugZap} kind={t('连接器')} title={name} description={description}
     status={t(ext.enabled?'已启用':'已停用')} onOpen={open}
     source={<ContentSourceInfo compact {...mapping.origin} fallback={source}/>}
     actions={<Button size="sm" variant="outline" onClick={open}>{t('管理')}</Button>}>
     {version&&<CardContent className="text-xs text-muted-foreground">{t('版本')} {version}</CardContent>}
    </CatalogListingCard>;
   })}</div>:<IntegrationEmpty title={query?'没有匹配的内容':'尚未安装连接器'} description="在连接市场选择连接器，可查看用途、安装条件和试用示例。"/>}</TabsContent>
  </Tabs>
  {detail&&<CatalogDetailDialog returnFocus={detailTrigger.current} title={local(detail.title)} description={local(detail.summary)} pending={busy} onClose={()=>{setLinked(undefined);setSelected(undefined);}} actions={findInstalled(detail)&&!upgradeDigest(detail)?<Button onClick={()=>manage(detail.entityName)}>{t('管理已安装内容')}</Button>:<Button disabled={busy||catalog.stale||detail.release.status!=='published'} onClick={()=>void install(detail)}>{t(busy?'添加中':upgradeDigest(detail)?'更新':'安装')}</Button>}>
    {error&&<Alert variant="destructive"><AlertDescription>{storeErrorText(error)}</AlertDescription></Alert>}
    <dl className="wf-role-definition">{([['用途',detail.description],['运行环境与要求',detail.runtime],['使用前准备',detail.setup],['从这句话开始',detail.trialPrompt]] as const).map(([key,value])=><div key={key}><dt>{t(key)}</dt><dd>{detail.entityName==='amble.easyeda'&&key==='使用前准备'?(lang==='en'?'Install this connector, then follow the setup in Connections. Ambleloft starts the local bridge.':'安装后按连接设置引导操作，Ambleloft 会启动本机桥接服务。'):local(value)}</dd></div>)}</dl>
  </CatalogDetailDialog>}
  {installFailure&&<StoreInstallErrorDialog failure={installFailure} onClose={()=>setInstallFailure(null)}/>}
 </section>;
}
