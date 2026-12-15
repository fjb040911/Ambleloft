import {useEffect, useState} from 'react';
import {Globe, Monitor, Plus, ShieldCheck, Trash2} from 'lucide-react';
import {Button} from './components/ui/button';
import {composerError} from './model-service-feedback';
import type {ComputerUseAPI} from './OfficeSession';

const screenLabels: Record<string,string> = {
  granted:'已授权', denied:'未授权', restricted:'受限制', 'not-determined':'尚未询问', unknown:'未知',
};

export default function ComputerUseSettings(){
  const api = window.desktop?.computerUse;
  const [drivers,setDrivers] = useState<Awaited<ReturnType<ComputerUseAPI['capabilities']>>>();
  const [shareWindow,setShareWindow] = useState(false);
  const [shareCandidateImages,setShareCandidateImages] = useState(false);
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  const [result,setResult] = useState('');

  useEffect(()=>{
    let live = true;
    if(api) api.capabilities().then(value=>{if(live)setDrivers(value);}).catch(e=>{if(live)setError(composerError(e));});
    return ()=>{live=false;};
  },[api]);

  async function act(action:()=>Promise<void>){
    setPending(true);
    setError('');
    try{await action();}catch(e){setError(composerError(e));}finally{setPending(false);}
  }

  async function changeGrant(key?:string){
    if(!api)return;
    if(!key && drivers?.appGrantScope!=='application'){
      throw new Error('请退出并重新打开 Ambleloft，以加载新版应用授权。');
    }
    const appGrants = key ? await api.revokeApp(key) : await api.allowApp(drivers?.platform==='win32' && shareCandidateImages,shareWindow);
    if(!key){setShareCandidateImages(false);setShareWindow(false);}
    setDrivers(current=>current && {...current,appGrants});
  }

  async function checkPermissions(){
    if(!api)return;
    setResult('');
    const current = await api.capabilities();
    setDrivers(current);
    const probe = await api.probe();
    setResult('语义读取 · '+probe.accessibility+'，窗口截图 · '+probe.capture);
  }

  return <div className="space-y-9">
    <header>
      <h1>电脑操控</h1>
      <p className="mt-1 text-sm text-muted-foreground">管理 Ambleloft 可以操作的应用和浏览器。</p>
    </header>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!drivers && !error && <p role="status" className="text-sm text-muted-foreground">{api?'正在读取权限…':'桌面驱动不可用'}</p>}
    {drivers && <>
      {(drivers.appSettingsAvailable || !!drivers.appGrants?.length) && <section aria-labelledby="allowed-apps-title">
        <div className="flex items-center justify-between gap-3 pb-3">
          <h2 id="allowed-apps-title" className="font-semibold">允许自动使用的应用</h2>
          {drivers.appSettingsAvailable && <Button size="sm" variant="secondary" disabled={pending} onClick={()=>void act(()=>changeGrant())}><Plus aria-hidden="true"/>添加应用</Button>}
        </div>
        {drivers.platform==='win32' && drivers.appSettingsAvailable && <label className="mb-3 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={shareCandidateImages} disabled={pending} onChange={event=>setShareCandidateImages(event.target.checked)}/>
          添加应用时，允许向支持图片的模型发送候选控件的局部截图
        </label>}
        {drivers.appSettingsAvailable && <label className="mb-3 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={shareWindow} disabled={pending} onChange={e=>setShareWindow(e.target.checked)}/>
          添加应用时，允许按需向当前视觉模型发送整个目标窗口截图，可能包含敏感信息
        </label>}
        <ul className="m-0 list-none divide-y border-t p-0">
          {drivers.appGrants?.map(grant=><li key={grant.key} className="flex items-center gap-3 py-4">
            {grant.icon ? <img className="size-9 shrink-0 object-contain" src={grant.icon} alt=""/> : <Monitor className="size-9 shrink-0 text-muted-foreground" aria-hidden="true"/>}
            <div className="min-w-0 flex-1">
              <p className="break-words font-medium">{grant.name}</p>
              <p className="mt-0.5 text-sm text-muted-foreground">{grant.scope==='本地聊天'?'本地聊天可以直接使用':grant.scope?.startsWith('本地聊天 ·')?'使用旧版授权范围':'在已授权的项目中使用'}{grant.windowImages?' · 可按需发送窗口截图':drivers.platform==='win32' && (grant.candidateImages?' · 可发送候选控件截图':' · 仅发送文字')}</p>
            </div>
            <Button variant="destructive" size="icon" disabled={pending} title={'撤销 '+grant.name+' 的授权'} aria-label={'撤销 '+grant.name+' 的授权'} onClick={()=>void act(()=>changeGrant(grant.key))}><Trash2/></Button>
          </li>)}
        </ul>
        {!drivers.appGrants?.length && <p className="py-4 text-sm text-muted-foreground">尚未添加应用。</p>}
        <p className="pt-2 text-sm text-muted-foreground">任务需要时，Ambleloft 可直接使用列表中的应用。窗口文字会发送给当前聊天使用的模型。{drivers.platform==='win32'?'':'新添加的应用遇到目标歧义时，也会向支持图片的模型提供候选控件的局部截图。'}发送、删除等操作仍需确认。</p>
      </section>}
      <section aria-labelledby="computer-controls-title">
        <h2 id="computer-controls-title" className="pb-3 font-semibold">控制</h2>
        <div className="divide-y border-t">
          <div className="flex items-center gap-3 py-4">
            <Globe aria-hidden="true" className="size-9 shrink-0 rounded-lg bg-muted p-2"/>
            <div><p className="font-medium">浏览器</p><p className="mt-0.5 text-sm text-muted-foreground">{drivers.browser}</p></div>
          </div>
          <div className="flex flex-wrap items-center gap-3 py-4">
            <ShieldCheck aria-hidden="true" className="size-9 shrink-0 rounded-lg bg-muted p-2"/>
            <div className="min-w-36 flex-1"><p className="font-medium">系统权限</p>
              <p className="mt-0.5 text-sm text-muted-foreground">{drivers.platform==='darwin'?'辅助功能'+drivers.accessibility+'，屏幕录制'+(screenLabels[drivers.screen]||drivers.screen):drivers.platform==='win32'?'通过 Windows UI Automation 操作已授权的窗口。':'此平台暂不支持原生桌面操作。'}</p>
            </div>
            {['darwin','win32'].includes(drivers.platform) && <Button size="sm" variant="secondary" disabled={pending} onClick={()=>void act(checkPermissions)}>检查窗口权限</Button>}
          </div>
        </div>
        {result && <p role="status" className="text-sm text-muted-foreground">{result}</p>}
      </section>
    </>}
  </div>;
}
