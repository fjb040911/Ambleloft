import {useEffect,useRef,useState} from 'react';
import {ChevronDown,ChevronUp,ExternalLink,RefreshCw,ChartLine} from 'lucide-react';
import ArtifactGallery from './ArtifactGallery';
import {Card,CardHeader,CardContent,CardTitle} from './components/ui/card';
import {Button} from './components/ui/button';
import {Alert,AlertDescription} from './components/ui/alert';
import {Field,FieldGroup,FieldLabel} from './components/ui/field';
import {Collapsible,CollapsibleContent,CollapsibleTrigger} from './components/ui/collapsible';
import {Spinner} from './components/ui/spinner';
import {Input} from './components/ui/input';
import ExtensionMetrics from './ExtensionMetrics';
import {Skeleton} from './components/ui/skeleton';
import {Badge} from './components/ui/badge';
import {NativeSelect,NativeSelectOption} from './components/ui/native-select';
import {Table,TableBody,TableCell,TableHead,TableHeader,TableRow} from './components/ui/table';
import {t} from './i18n';
import type {TaskApp} from './types';

type Binding={'@path':string};
type Field={name:string;label:string;unit:string;min:number;max:number;options?:number[]};
type Item={operation:string;destination?:string;scope?:string;target?:string;id:string;component:string;visible?:Binding;watch:Binding;text:string|Binding;label:string|Binding;fields:Field[];
  png:Binding;items:Binding;columns:string[];rows:Binding;variant:'default'|'secondary'|'outline'|'ghost';title:string;series:Binding;
  name:string;placeholder:string;options:Binding;
  xLabel:string;yLabel:string;value:Binding;field:string;action:{event:{name:string;context:Record<string,Binding>}}};
type Model={edited:string[];draft:Record<string,number|string>;view:Record<string,unknown>};
type Wire={version:'1.0';createSurface?:{surfaceId:string};updateComponents?:{components:Item[]};updateDataModel?:{path:'/draft'|'/view';value:Record<string,unknown>}};
const empty=():Model=>({edited:[],draft:{},view:{}});
const str=(v:unknown)=>typeof v==='string'||typeof v==='number'?String(v):'';
const arr=(v:unknown):unknown[]=>Array.isArray(v)?v:[];
function resolve(model:Model,value:Binding|string){
 if(typeof value==='string')return value;
 return value['@path'].slice(1).split('/').reduce<unknown>((o,k)=>o&&typeof o==='object'&&Object.hasOwn(o,k)?(o as Record<string,unknown>)[k]:undefined,model);
}
function apply(model:Model,messages:Wire[]){
 const next={...model};
 for(const m of messages){
   const patch=m.updateDataModel;
   if(patch?.path==='/view')next.view=patch.value;
   if(patch?.path==='/draft')next.draft=patch.value as Model['draft'];
 }
 return next;
}
function choicesFor(model:Model,item:Item){
 return [...new Set(arr(resolve(model,item.options)).filter((x):x is string=>typeof x==='string'&&!!x&&x.length<=200))].slice(0,100);
}

// Merge each response with the current form, including edits made while a
// background read was in flight. Only an action can commit local changes.
function reconcile(old:Model,patches:Wire[],items:Item[],action:boolean,initial:boolean){
 const next=apply(old,patches);
 const hasDraft=patches.some(m=>m.updateDataModel?.path==='/draft');
 const edited=new Set(action&&hasDraft?[]:old.edited);
 next.draft={...next.draft};
 if(!action&&hasDraft){
   const same=old.view.draftRevision===next.view.draftRevision;
   for(const [key,value] of Object.entries(old.draft)){
     if(initial&&same&&value!==next.draft[key])edited.add(key);
     if(same||edited.has(key))next.draft[key]=value;
   }
 }
 for(const field of items){
   if(field.component!=='Choice')continue;
   // Never reactivate a target that disappeared or lost authorization.
   if((field.visible&&resolve(next,field.visible)!==true)||!choicesFor(next,field).includes(str(next.draft[field.name]))){
     delete next.draft[field.name];
     edited.delete(field.name);
   }
 }
 next.edited=[...edited];
 return next;
}

// Only accept bounded, inline PNGs. No URL, SVG, or active content.
export function inlinePreview(raw:unknown){
 if(typeof raw!=='string'||raw.length<44||raw.length>46000||raw.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(raw))return;
 const bytes=Uint8Array.from(atob(raw.slice(0,32)),c=>c.charCodeAt(0));
 const header=new DataView(bytes.buffer);
 if(header.getUint32(0)!==0x89504e47||header.getUint32(4)!==0x0d0a1a0a||
    header.getUint32(8)!==13||header.getUint32(12)!==0x49484452)return;
 const width=header.getUint32(16),height=header.getUint32(20);
 if(width&&height&&width<=2048&&height<=2048)return 'data:image/png;base64,'+raw;
}

function LineChart({data,item}:{data:unknown;item:Item}){
 const palette=['var(--blue-text)','var(--green-text)','var(--orange-text)','var(--text)'];
 const series=arr(data).slice(0,4).map(x=>x as {name:string;points:number[][]}).filter(s=>s&&Array.isArray(s.points)&&s.points.length>1&&s.points.length<=512&&s.points.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)));
 if(!series.length)return null;
 const points=series.flatMap(s=>s.points),xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
 const xmin=Math.min(...xs),xmax=Math.max(...xs),ymin=Math.min(...ys),ymax=Math.max(...ys);
 return <Collapsible className="w-full min-w-0 rounded-lg border">
  <CollapsibleTrigger render={<Button type="button" variant="ghost" className="group h-auto min-h-8 w-full justify-start whitespace-normal py-1 text-left"/>}>
   <ChartLine data-icon="inline-start"/><span className="min-w-0">{item.title}</span><ChevronDown data-icon="inline-end" className="ml-auto group-aria-expanded:rotate-180"/>
  </CollapsibleTrigger>
  <CollapsibleContent className="min-w-0 px-3 pb-2">
   <div className="flex flex-wrap gap-2 py-2 text-xs">{series.map((s,i)=>
    <Badge key={i} variant="outline" className="h-auto min-h-5 max-w-full whitespace-normal">
     <span aria-hidden style={{color:palette[i]}}>●</span><span className="min-w-0">{str(s.name)}</span>
    </Badge>)}</div>
   <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
    <span>Y · {item.yLabel}</span><span>X · {item.xLabel}</span>
   </div>
   <Plot {...{xmin,xmax,ymin,ymax,series,palette,title:item.title}}/>
  </CollapsibleContent>
 </Collapsible>;
}

function Plot({xmin,xmax,ymin,ymax,series,palette,title}:{
 xmin:number;xmax:number;ymin:number;ymax:number;series:{points:number[][]}[];palette:string[];title:string;
}){
 const ref=useRef<SVGSVGElement>(null);
 const [width,resize]=useState(590);
 useEffect(()=>{
   const observer=new ResizeObserver(([e])=>resize(Math.max(240,Math.floor(e.contentRect.width))));
   observer.observe(ref.current!);
   return ()=>observer.disconnect();
 },[]);
 // Keep ticks inside the plot even for negative exponents and constant series.
 const ticks=(min:number,max:number,count:number)=>{
   if(min===max)return [{f:.5,text:String(Number(min.toPrecision(5)))}];
   const positions=Array.from({length:count},(_,i)=>i/(count-1));
   for(let digits=4;;digits++){
     const labels=positions.map(f=>({f,text:String(Number((min*(1-f)+max*f).toPrecision(digits)))}));
     if(digits===8||new Set(labels.map(t=>t.text)).size===count)return labels;
   }
 };
 const yt=ticks(ymin,ymax,5);
 const margin=(labels:typeof yt)=>Math.max(...labels.map(t=>t.text.length))*8+8;
 let xt=ticks(xmin,xmax,5);
 const left=margin(yt),right=width-6;
 const available=right-left;
 if(available<5*margin(xt))xt=ticks(xmin,xmax,available>=3*margin(xt)?3:2);
 const ratio=(v:number,min:number,max:number)=>min===max ? .5 :
   Number.isFinite(max-min)?(v-min)/(max-min):(v/2-min/2)/(max/2-min/2);
 const x=(f:number)=>left+(right-left)*f,y=(f:number)=>156-f*140;
 return <svg ref={ref} className="block h-48 w-full tabular-nums" viewBox={'0 0 '+width+' 192'} role="img" aria-label={title}>
  <g fontSize="12" fill="currentColor">
   {yt.map(({f,text})=><g key={f}>
    <line x1={left} x2={right} y1={y(f)} y2={y(f)} stroke="var(--border)"/>
    <text x={left-6} y={y(f)+4} textAnchor="end">{text}</text>
   </g>)}
   {xt.map(({f,text})=><text key={f} x={x(f)} y="180" textAnchor={f===0?'start':f===1?'end':'middle'}>{text}</text>)}
  </g>
  {series.map((s,i)=><polyline key={i} points={s.points.map(([a,b])=>x(ratio(a,xmin,xmax))+','+y(ratio(b,ymin,ymax))).join(' ')} fill="none" stroke={palette[i]} strokeWidth="2.2"/>)}
 </svg>;
}

export default function TaskSurface({app,runId,visible,archived}:{app:TaskApp;runId:string;visible:boolean;archived:boolean}){
 const [mode,setMode]=useState<'original'|'snapshot'|'restored'|undefined>();
 const [expanded,setExpanded]=useState(true),[attempt,restart]=useState(0);
 const [items,setItems]=useState<Item[]>([]),[model,setModel]=useState<Model>(empty);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const dirty=model.edited.length>0;
 const session=useRef(''),surface=useRef(''),inFlight=useRef(false),timer=useRef<number>(0);
 // Only a background read may defer one user action. Never replay a failed RPC.
 const reading=useRef(false);
 const waiting=useRef<((patches:Wire[])=>void)|null>(null);
 const form=useRef<HTMLFormElement>(null);
 const api=window.desktop?.taskApps;
 const watch=items.find(i=>i.component==='Refresh');
 const watching=!!watch&&resolve(model,watch.watch)===true;
 const [synced,setSynced]=useState(false);
 const send=async(item?:Item,initialItems?:Item[])=>{
   const sessionId=session.current;
   if(!api||!sessionId)return;
   const home=item?.component==='Home',event=item?.action?.event;
   // Actions such as switching versions depend on just one field.
   if(event)for(const binding of Object.values(event.context)){
     const path=binding['@path'];
     if(!path.startsWith('/draft/'))continue;
     const input=form.current?.elements.namedItem(path.split('/')[2]);
     if((input instanceof HTMLInputElement||input instanceof HTMLSelectElement)&&!input.reportValidity())return;
   }
   const action=event?{name:event.name,sourceComponentId:item?.id,surfaceId:surface.current,timestamp:new Date().toISOString(),
     context:Object.fromEntries(Object.entries(event.context).map(([k,v])=>[k,resolve(model,v)]))}:null;
   const interactive=!!item;
   if(inFlight.current){
     if(!interactive||!reading.current||waiting.current)return;
     setBusy(true);
     waiting.current=patches=>{
       const next=reconcile(model,patches,items,false,false);
       const changed=Object.values(event?.context??{}).some(binding=>
         JSON.stringify(resolve(model,binding))!==JSON.stringify(resolve(next,binding)));
       if(changed||model.view.draftRevision!==next.view.draftRevision||(item.visible&&resolve(next,item.visible)!==true)){
         setBusy(false);
         setError(t('操作对象已变化，请检查后重新选择。'));
         return;
       }
       void send(item);
     };
     return;
   }
   let refreshed:Wire[]|undefined;
   inFlight.current=true;reading.current=!interactive;if(interactive)setBusy(true);setError('');
   try{
     const reply=await api.rpc({sessionId,message:{jsonrpc:'2.0',id:crypto.randomUUID(),method:home?'a2ui/home':action?'a2ui/action':'a2ui/read',
       ...(action?{params:{version:'1.0',action}}:{})}});
     if(session.current!==sessionId)return;
     if(reply.error)throw Error(reply.error.message);
     if(home){
       if(reply.result.extensionId===app.extensionId)window.dispatchEvent(new CustomEvent('extensions:open',{detail:{taskHome:app.extensionId}}));
       return;
     }
     const patches=reply.result as Wire[];
     if(!interactive)refreshed=patches;
     setModel(old=>reconcile(old,patches,initialItems??items,!!action,!!initialItems));
     setSynced(true);
     // Other visible cards in this conversation may depend on the same
     // extension state. Refresh in place without resetting local edits.
     if(action)window.dispatchEvent(new CustomEvent('task-surface:changed',{detail:{runId,extensionId:app.extensionId,sessionId}}));
   }catch(e){
     if(session.current!==sessionId)return;
     const code=(e as Error).message;
     setError(code==='CANCELLED'?t('操作已取消。'):/FORBIDDEN|GRANT_REQUIRED/.test(code)?
       t('当前无法访问这张卡片。请检查工程权限和扩展授权。'):t('未能确认操作结果，请刷新状态后再继续。'));
     if(code!=='CANCELLED')setSynced(false);
   }finally{
     if(session.current===sessionId){
       const resume=waiting.current;
       inFlight.current=false;reading.current=false;waiting.current=null;
       if(resume&&refreshed)resume(refreshed);
       else if(interactive||resume)setBusy(false);
     }
   }
 };
 useEffect(()=>{
   if(!api||!expanded||!visible||archived)return;
   let disposed=false,opened='';
   const invalidate=()=>{setMode(undefined);session.current='';inFlight.current=false;reading.current=false;waiting.current=null;setItems([]);setModel(empty());setBusy(false);setSynced(false);};
   invalidate();setError('');
   const off=api.onClosed(v=>{if(opened&&v.sessionId===opened){invalidate();restart(n=>n+1);}});
   // Defer the IPC until the mount is committed. Development StrictMode
   // tears down its first effect synchronously, before this microtask.
   void Promise.resolve().then(()=>disposed?undefined:api.open({runId,appId:app.id})).then(res=>{
     if(!res)return;
     opened=res.sessionId;
     if(disposed){void api.close({sessionId:opened});return;}
     const messages=res.surface as Wire[];
     setMode(res.mode);
     const readOnly=res.mode==='snapshot'||res.mode==='original';
     surface.current=messages[0].createSurface!.surfaceId;
     const components=messages[1].updateComponents!.components.slice(1);
     setItems(components);setModel(apply(empty(),messages));
     if(!readOnly){session.current=opened;void send(undefined,components);}
   }).catch(e=>{
     if(disposed)return;
     invalidate();
     const reason=String(e);
     setError(reason.includes('SURFACE_UNINSTALLED')?t('扩展已卸载。请重新安装后查看，历史消息仍保留。'):
       reason.includes('SURFACE_DISABLED')?t('扩展已停用或尚未受信任。请在扩展管理中检查。'):
       reason.includes('SURFACE_RETIRED')?t('新版扩展已不支持这张卡片。请在聊天中重新发起请求。'):
       /FORBIDDEN|GRANT_REQUIRED/.test(reason)?t('当前无法访问这张卡片。请检查工程权限和扩展授权。'):
       reason.includes('NOT_FOUND')?t('这张卡片已被替换，请查看本任务中的最新卡片。'):
       t('暂时无法读取卡片，请稍后重试。'));
   });
   return ()=>{disposed=true;off();session.current='';waiting.current=null;window.clearTimeout(timer.current);if(opened)void api.close({sessionId:opened}).catch(()=>{});};
 },[app.id,runId,expanded,visible,archived,attempt]);
 useEffect(()=>{
   if(!expanded||archived||!visible)return;
   const refresh=(event:Event)=>{
     const source=(event as CustomEvent).detail;
     if(source?.runId===runId&&source.extensionId===app.extensionId&&source.sessionId!==session.current)void send();
   };
   window.addEventListener('task-surface:changed',refresh);
   return ()=>window.removeEventListener('task-surface:changed',refresh);
 },[expanded,archived,visible,runId,app.extensionId,items]);
 useEffect(()=>{
   if(!expanded||archived||!visible||!watching||!synced||busy)return;
   timer.current=window.setTimeout(()=>void send(),1250);
   return ()=>window.clearTimeout(timer.current);
 },[expanded,visible,archived,model,watching,synced,busy]);
 const edit=(key:string,value:string|number)=>setModel(m=>({...m,
   draft:{...m.draft,[key]:value},edited:m.edited.includes(key)?m.edited:[...m.edited,key]}));
 const block=(item:Item)=>{
   if(item.visible&&resolve(model,item.visible)!==true)return null;
   const label=item.label?str(resolve(model,item.label)):'';
   switch(item.component){
    case 'Text':return <div className="w-full text-sm leading-relaxed text-muted-foreground whitespace-pre-wrap" role="status">{str(resolve(model,item.text))}</div>;
    case 'Choice':{
     const id=app.id+'-'+item.id;
     const choices=choicesFor(model,item);
     const selected=str(model.draft[item.name]);
     return <Field className="min-w-0 gap-1.5"><FieldLabel htmlFor={id}>{label}</FieldLabel>
       <NativeSelect id={id} name={item.name} title={choices.includes(selected)?selected:item.placeholder} aria-label={label} className="w-full" required disabled={busy||!synced}
         value={choices.includes(selected)?selected:''} onChange={e=>edit(item.name,e.target.value)}>
         <NativeSelectOption value="" disabled>{item.placeholder}</NativeSelectOption>
         {choices.map(choice=><NativeSelectOption key={choice} value={choice}>{choice}</NativeSelectOption>)}
       </NativeSelect></Field>;
    }
    case 'Fields':return <FieldGroup className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3">{item.fields.map(f=>{
     const id=[app.id,item.id,f.name].join('-'),disabled=busy||watching||!synced;
     const options=f.options&&[...new Set(f.options.filter(n=>n>=f.min&&n<=f.max))];
     const n=model.draft[f.name],invalid=typeof n!=='number'||!Number.isInteger(n)||n<f.min||n>f.max||!!options&&!options.includes(n);
     const control={id,name:f.name,disabled,'aria-label':f.label,'aria-invalid':invalid,'aria-describedby':invalid?id+'-error':undefined,value:str(n)};
     return <Field key={f.name} className="min-w-0 gap-1.5" data-disabled={disabled} data-invalid={invalid}>
     <FieldLabel className="flex-wrap gap-x-1 gap-y-0" htmlFor={id}>{f.label} <span className="font-normal text-muted-foreground">{f.unit}</span></FieldLabel>
      {options?<NativeSelect className="w-full" {...control} required value={invalid?'':str(n)} onChange={e=>edit(f.name,Number(e.target.value))}>
        <NativeSelectOption value="" disabled>{t('请选择')}</NativeSelectOption>
        {options.map(v=><NativeSelectOption key={v} value={v}>{v}</NativeSelectOption>)}
      </NativeSelect>:
       <Input type="number" {...control} required min={f.min} max={f.max} step={1} onChange={e=>edit(f.name,e.target.value===''?'':Number(e.target.value))}/>}
     {invalid&&<span id={id+'-error'} className="text-xs text-destructive">{options?t('请选择有效选项'):<>{t('请输入整数')} {f.min} ~ {f.max} {f.unit}</>}</span>}
     </Field>;})}</FieldGroup>;
    case 'Metrics':return <ExtensionMetrics entries={arr(resolve(model,item.items)).map(entry=>{
      const [title,value,tone]=arr(entry);
      return {label:str(title),value:str(value),tone:str(tone)};
    })}/>;
    case 'Table':return <div className="w-full min-w-0"><Table><TableHeader><TableRow>
      {item.columns.map((s,i)=><TableHead key={i} className={i?'text-right':''}><span className="block min-w-16 max-w-64 whitespace-normal [th.text-right_&]:ml-auto">{s}</span></TableHead>)}
    </TableRow></TableHeader><TableBody>
     {arr(resolve(model,item.rows)).slice(0,50).map((row,k)=><TableRow key={k}>
       {item.columns.map((_,i)=><TableCell key={i} className={i?'text-right tabular-nums':''}>
         <span className="block min-w-16 max-w-64 whitespace-normal [td.text-right_&]:ml-auto">{str(arr(row)[i])}</span>
       </TableCell>)}
     </TableRow>)}
    </TableBody></Table></div>;
    case 'ArtifactGallery':return synced&&session.current?<ArtifactGallery runId={runId} sessionId={session.current} componentId={item.id} label={label} items={arr(resolve(model,item.items))}
      apply={({field,value})=>{
        // A drill-down can prefill one existing visible choice. Never invoke an action.
        const choice=items.find(c=>c.component==='Choice'&&c.name===field&&(!c.visible||resolve(model,c.visible)===true));
        if(!choice||busy||watching||!synced||!session.current||!choicesFor(model,choice).includes(value))return false;
        edit(field,value);
        const control=document.getElementById(app.id+'-'+choice.id);
        requestAnimationFrame(()=>{if(control?.isConnected){control.focus({preventScroll:true});control.scrollIntoView({block:'center'})}});
        return true;
      }}/>:null;
    case 'RasterPreview':{
     const src=inlinePreview(resolve(model,item.png));
     return src?<img className="block max-w-full max-h-[32rem] rounded-md border object-contain mx-auto" alt={label} src={src}/>:null;
    }
    case 'LineChart':return <LineChart data={resolve(model,item.series)} item={item}/>;
    case 'WorkspaceLink':return <Button type="button" variant="outline" size="sm" disabled={busy||!synced}
     onClick={()=>{
       const event=new CustomEvent('workspace:navigate',{cancelable:true,detail:{extensionId:app.extensionId,runId,
         destination:item.destination,scope:item.scope,target:item.target}});
       if(window.dispatchEvent(event))setError(t('入口已变化，请从侧边栏重新打开。'));
     }}>{label}</Button>;
    case 'Refresh':return <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={()=>void send(item)}>{watching?<Spinner data-icon="inline-start"/>:<RefreshCw data-icon="inline-start"/>}{t('刷新状态')}</Button>;
    case 'SetValue':return <Button type="button" variant="secondary" size="sm" disabled={busy||watching||!synced} onClick={()=>{const v=resolve(model,item.value);if(typeof v==='number')edit(item.field,v);}}>{label}</Button>;
    case 'Button':case 'Home':{
     const missingChoice=Object.values(item.action?.event.context||{}).some(binding=>{
       const choice=items.find(c=>c.component==='Choice'&&binding['@path']==='/draft/'+c.name);
       return choice&&!choicesFor(model,choice).includes(str(resolve(model,binding)));
     });
     return <Button type="button" variant={item.variant||'outline'} size="sm" disabled={busy||!synced||missingChoice} onClick={()=>void send(item)}>{item.component==='Home'&&<ExternalLink data-icon="inline-start"/>}{label}</Button>;
    }
   }
 };
 return <Card size="sm" className="my-3 w-full min-w-0 [overflow-wrap:anywhere]" data-task-surface={app.id}>
   <CardHeader className="min-w-0 grid-cols-1"><div className="flex min-w-0 flex-wrap items-center gap-2"><CardTitle className="mr-auto min-w-0">{app.title}</CardTitle>
    {mode&&<Badge variant="outline">{mode==='snapshot'?t('只读结果'):mode==='original'?t('历史快照'):t('新版交互')}</Badge>}
    {dirty&&<Badge variant="warning" className="h-auto min-h-5 max-w-full whitespace-normal">{t('参数已修改，尚未提交')}</Badge>}
    <Badge variant="secondary" className="h-auto min-h-5 max-w-full whitespace-normal">{app.extensionName}</Badge>
    <Button size="icon-sm" variant="ghost" aria-expanded={expanded} aria-label={expanded?t('收起交互内容'):t('打开交互内容')} onClick={()=>setExpanded(!expanded)}>{expanded?<ChevronUp/>:<ChevronDown/>}</Button>
   </div></CardHeader>
   {archived?<CardContent>{t('还原此任务后可继续操作。')}</CardContent>:expanded&&visible&&<CardContent className="min-w-0">
    <form ref={form} onSubmit={e=>e.preventDefault()} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-3 [&>button]:h-auto [&>button]:min-h-7 [&>button]:max-w-full [&>button]:whitespace-normal [&>button]:py-1">
     {mode==='original'&&<p className="w-full text-sm text-muted-foreground">{t('仅显示卡片创建时的内容。旧操作已失效，如需继续请在聊天中重新发起。')}</p>}
     {mode==='snapshot'&&<div className="w-full"><Button type="button" size="sm" variant="outline" onClick={()=>restart(n=>n+1)}>{t('刷新结果')}</Button></div>}
     {items.map(i=><SurfaceSlot key={i.id}>{block(i)}</SurfaceSlot>)}
     {!items.length&&!mode&&!error&&<div role="status" className="w-full"><span className="sr-only">{t('正在打开交互内容…')}</span><Skeleton className="h-16 w-full"/></div>}
     {error&&<Alert variant={error===t('操作已取消。')?'default':'destructive'}><AlertDescription>{error} {!items.length&&<Button type="button" variant="outline" size="sm" onClick={()=>restart(n=>n+1)}>{t('重新打开')}</Button>}</AlertDescription></Alert>}
    </form>
   </CardContent>}
  </Card>;
}
function SurfaceSlot({children}:{children:React.ReactNode}){return <>{children}</>;}
