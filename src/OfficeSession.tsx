import {useEffect,useState} from 'react';
import {Input} from './components/ui/input';
import {Button} from './components/ui/button';
type Recipient={baseUrl:string;model:string};
type Session={id:string;browser?:boolean;native?:boolean;visualInput?:boolean;nativeCapture?:boolean;images?:boolean;state:string;target:string;status:string;canUndo:boolean;pending:{id:string;status:string;value?:string}|null;history:{kind:string;at:string;status:string}[]};
type Frame={id:string;width:number;height:number;url:string};
type WindowInput={observationId:string;action:string;x?:number;y?:number;value?:string};
type Snapshot={frame?:Frame;available:boolean;records?:{id:string;at:string;kind:string}[];session:Session|null};
type Input={action:string;runId:string;target?:string|{kind:'playwright';url:string}|{kind:'native';id:string;name:string;driver?:string};images?:boolean;sessionId?:string;value?:string|WindowInput;recipient?:Recipient};
export type ComputerUseAPI={revokeApp(key:string):Promise<{key:string;name:string}[]>;windows():Promise<{id:string;name:string}[]>;probe():Promise<{accessibility:string;capture:string}>;capabilities():Promise<{appGrants?:{key:string;name:string}[];agentDesktop?:boolean;platform:string;browser:string;accessibility:string;screen:string}>;office(input:Input):Promise<Snapshot>};
export default function OfficeSession({runId,active,archived,visible,vision,recipient,onPrompt}:{runId:string;active:boolean;archived:boolean;visible:boolean;vision:boolean;recipient:Recipient;onPrompt(text:string):void}){
 const api=window.desktop?.computerUse;
 const [snapshot,setSnapshot]=useState<Snapshot>(),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [target,setTarget]=useState('授权网页'),[url,setUrl]=useState(''),[images,setImages]=useState(false),[manual,setManual]=useState('待办');
 const [windows,setWindows]=useState<{id:string;name:string}[]>([]),[selected,setSelected]=useState('');
 const [agentAvailable,setAgentAvailable]=useState(false),[driver,setDriver]=useState('builtin');
 useEffect(()=>{if(api)void api.capabilities().then(c=>setAgentAvailable(c.agentDesktop===true)).catch(()=>setAgentAvailable(false));},[api]);
 const web=target==='授权网页'||target==='本机 Chrome / Edge';
 const native=windows.find(w=>w.id===selected);
 async function chooseWindows(){try{setError('');setWindows(await api!.windows());setSelected('');}catch(e){setError(String(e));}}
 useEffect(()=>{if(!api||archived||!visible)return;let live=true;let timer:ReturnType<typeof setTimeout>;
  async function refresh(){try{const v=await api!.office({action:'status',runId});if(live)setSnapshot(v);}catch(e){if(live)setError(String(e));}finally{if(live)timer=setTimeout(refresh,750);}}
  void refresh();return()=>{live=false;clearTimeout(timer);};
 },[api,runId,archived,visible]);
 if(!api||archived||!snapshot?.available)return null;
 const s=snapshot.session;
 async function act(action:string,value?:string|WindowInput){setBusy(true);setError('');try{const result=await api!.office({action,runId,target:target==='本机 Chrome / Edge'?{kind:'playwright',url}:target==='原生窗口'&&native?{kind:'native',...native,driver}:target==='授权网页'?url:target,images:vision&&images,sessionId:s?.id,value,recipient});setSnapshot(result);return result;}catch(e){setError(String(e));}finally{setBusy(false);}}
 const button=(label:string,action:string,value?:string,disabled=false)=><Button size="sm" variant="outline" disabled={(busy&&action!=='end')||disabled} onClick={()=>void act(action,value)}>{label}</Button>;
 return <section aria-label="Computer Use" className="rounded-lg border p-3 space-y-2 text-sm"><strong>Computer Use</strong>
 {!s?<div className="flex flex-wrap gap-2 items-center"><label>目标 <select aria-label="目标" value={target} onChange={e=>setTarget(e.target.value)}><option>授权网页</option><option>本机 Chrome / Edge</option><option>原生窗口</option><option>任务登记</option><option>交付复核</option></select></label>
 {web&&<label>站点地址 <Input type="url" value={url} placeholder="https://…" onChange={e=>setUrl(e.target.value)}/></label>}
 {target==='原生窗口'&&<>{agentAvailable&&<label>原生驱动 <select value={driver} onChange={e=>setDriver(e.target.value)}><option value="builtin">内置驱动</option><option value="agent-desktop">agent-desktop</option></select></label>}<Button variant="outline" onClick={()=>void chooseWindows()}>列出应用窗口</Button><label>应用窗口 <select aria-label="应用窗口" value={selected} onChange={e=>setSelected(e.target.value)}><option value="">请选择</option>{windows.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label></>}
 {target!=='原生窗口'&&!vision&&<span>当前模型使用页面语义模式</span>}
 {target!=='原生窗口'&&vision&&<label><input type="checkbox" checked={images} onChange={e=>setImages(e.target.checked)}/> 允许模型查看此窗口截图</label>}{button('授权并打开窗口','open',undefined,active||(target==='原生窗口'&&!native)||(web&&!url.trim()))}
 <p>{web?'授权范围为该地址的整个同源站点。每次读取会把当前页面的控件名称和标题发送给当前模型。填写和点击均需逐项确认。':target==='原生窗口'?'每次读取限所选窗口，每项操作需确认。窗口名称变化后需重新授权。':'授权模型读取本地状态表。结束会话将丢弃草稿。'}</p></div>:<>
 <p>{s.target} · {s.status} · {({ready:'就绪',paused:'已暂停',writing:'执行中',opening:'打开中',error:'需核对'} as Record<string,string>)[s.state]||s.state}</p>
 {s.browser&&<p>{s.native?'所选窗口的授权内容':s.images&&vision?'页面语义和截图':'页面语义'}将发送至 {recipient.model} · {recipient.baseUrl}</p>}<div className="flex flex-wrap gap-2">
 {s.state==='ready'&&<>{s.browser&&button('允许读取一次','allowRead')}{s.nativeCapture&&vision&&button('允许读取并截取此窗口一次','allowReadImage')}<Button size="sm" disabled={active} onClick={()=>onPrompt(s.browser?'请观察已授权的窗口，提出下一项操作供我审核。':'请观察当前已授权的办公表单，提出一项状态变更供我审核。')}>填入观察任务</Button>{button('暂停并接管','pause')}</>}
 {s.state==='checking'&&<Button variant="outline" onClick={()=>void act('pause')}>暂停并接管</Button>}{s.state==='paused'&&<>{!s.browser&&<><label>手动状态 <select value={manual} onChange={e=>setManual(e.target.value)}>{['待办','进行中','已完成'].map(v=><option key={v}>{v}</option>)}</select></label>{button('应用手动修改','edit',manual)}</>}{button('恢复','resume')}</>}
 {s.canUndo&&button('撤销上次修改','undo')}{button('结束会话','end')}</div>
 {s.nativeCapture&&s.state==='ready'&&<LocalWindowInput key={s.id} visualInput={s.visualInput!==false} busy={busy} pending={s.pending?.id} act={act}/>}
 {s.pending&&<div role="status">待确认：{s.status} → {s.pending.status} {s.pending.value!==undefined&&<span className="whitespace-pre-wrap">{JSON.stringify(s.pending.value)}</span>} {button('确认此项','apply',s.pending.id)} {button('拒绝','reject',s.pending.id)}</div>}
 <details><summary>会话记录</summary><ul>{s.history.map((e,i)=><li key={i}>{e.at} · {e.kind} · {e.status}</li>)}</ul></details></>}
 {!s&&!!snapshot.records?.length&&<details><summary>最近会话记录</summary>{snapshot.records.some((event,index,records)=>event.kind==='结果未知'||(event.kind==='开始执行'&&!records.slice(index+1).some(next=>next.id===event.id&&['已执行','需重新核对'].includes(next.kind))))&&<p role="alert">历史记录中有结果未知的操作，请手工核对。</p>}<ul>{snapshot.records.map((r,i)=><li key={i}>{r.at} · {r.kind}</li>)}</ul></details>}
 {error&&<p role="alert">{error}</p>}</section>;
}

function LocalWindowInput({visualInput,busy,pending,act}:{visualInput:boolean;busy:boolean;pending?:string;act(action:string,value?:WindowInput):Promise<Snapshot|undefined>}){
 const [frame,setFrame]=useState<Frame>(),[text,setText]=useState(''),[double,setDouble]=useState(false);
 const [point,setPoint]=useState<{x:number;y:number}>();
 const [submitted,setSubmitted]=useState(false);
 useEffect(()=>{if(submitted&&!pending&&!busy){setFrame(undefined);setPoint(undefined);setSubmitted(false);setText('');}},[submitted,pending,busy]);
 async function preview(input:Omit<WindowInput,'observationId'>){
   if(!frame||busy||pending)return;
   const result=await act('localPreview',{...input,observationId:frame.id});
   if(result?.session?.pending)setSubmitted(true);
 }
 return <div className="space-y-2">
 <Button size="sm" variant="outline" disabled={busy||!!pending} onClick={async()=>{setPoint(undefined);setFrame((await act('localCapture'))?.frame);}}>{visualInput?'截取窗口并定位（仅本机）':'截取授权窗口（仅本机）'}</Button>
 {frame&&<><div className="relative w-fit max-w-full"><img src={frame.url} alt="授权窗口截图" className="block max-h-64 max-w-full cursor-crosshair" onClick={e=>{
   if(!visualInput||busy||pending)return;const r=e.currentTarget.getBoundingClientRect();
   setPoint({x:Math.floor((e.clientX-r.left)*frame.width/r.width),y:Math.floor((e.clientY-r.top)*frame.height/r.height)});
 }}/>{point&&<span aria-hidden className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-red-600 pointer-events-none" style={{left:((point.x+.5)/frame.width*100)+'%',top:((point.y+.5)/frame.height*100)+'%'}}/>}</div>
 {visualInput&&<div className="flex flex-wrap items-center gap-2"><label><input type="checkbox" checked={double} disabled={!!pending} onChange={e=>setDouble(e.target.checked)}/> 双击</label>
 <Button size="sm" disabled={!point||busy||!!pending} onClick={()=>point&&void preview({action:double?'doublePoint':'point',...point})}>预览点击</Button>
 <Input aria-label="要键入的单行文本" placeholder="要键入的单行文本" value={text} maxLength={256} disabled={!!pending} onChange={e=>setText(e.target.value)}/>
 <Button size="sm" disabled={!text||busy||!!pending} onClick={()=>void preview({action:'typeText',value:text})}>预览键入</Button>
 <Button size="sm" variant="outline" disabled={!text||busy||!!pending} onClick={()=>void act('verifyExisting',{action:'verifyExisting',observationId:frame.id,value:text})}>只核对窗口已有文本</Button>
 </div>}</>}
 </div>;
}
