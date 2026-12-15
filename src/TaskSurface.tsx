import {useEffect,useRef,useState} from 'react';
import {ChevronDown,ChevronUp,ExternalLink,RefreshCw,ChartLine} from 'lucide-react';
import {Card,CardHeader,CardContent,CardTitle} from './components/ui/card';
import {Button} from './components/ui/button';
import {Alert,AlertDescription} from './components/ui/alert';
import {Field,FieldGroup,FieldLabel} from './components/ui/field';
import {Collapsible,CollapsibleContent,CollapsibleTrigger} from './components/ui/collapsible';
import {Spinner} from './components/ui/spinner';
import {Input} from './components/ui/input';
import {Item,ItemContent,ItemDescription,ItemTitle} from './components/ui/item';
import {Skeleton} from './components/ui/skeleton';
import {Badge} from './components/ui/badge';
import {NativeSelect,NativeSelectOption} from './components/ui/native-select';
import {Table,TableBody,TableCell,TableHead,TableHeader,TableRow} from './components/ui/table';
import {t} from './i18n';
import type {TaskApp} from './types';

type Binding={'@path':string};
type Field={name:string;label:string;unit:string;min:number;max:number;options?:number[]};
type Item={id:string;component:string;visible?:Binding;watch:Binding;text:string|Binding;label:string|Binding;fields:Field[];
  items:Binding;columns:string[];rows:Binding;variant:'default'|'secondary'|'outline'|'ghost';title:string;series:Binding;
  name:string;placeholder:string;options:Binding;
  xLabel:string;yLabel:string;value:Binding;field:string;action:{event:{name:string;context:Record<string,Binding>}}};
type Model={draft:Record<string,number|string>;view:Record<string,unknown>};
type Wire={version:'1.0';createSurface?:{surfaceId:string};updateComponents?:{components:Item[]};updateDataModel?:{path:'/draft'|'/view';value:Record<string,unknown>}};
const empty=():Model=>({draft:{},view:{}});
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
function LineChart({data,item}:{data:unknown;item:Item}){
 const palette=['var(--blue-text)','var(--green-text)','var(--orange-text)','var(--text)'];
 const series=arr(data).slice(0,4).map(x=>x as {name:string;points:number[][]}).filter(s=>s&&Array.isArray(s.points)&&s.points.length>1&&s.points.length<=512&&s.points.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)));
 if(!series.length)return null;
 const points=series.flatMap(s=>s.points),xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
 const xmin=Math.min(...xs),xmax=Math.max(...xs),ymin=Math.min(...ys),ymax=Math.max(...ys);
 const x=(v:number)=>54+478*(v-xmin)/(xmax-xmin||1),y=(v:number)=>156-138*(v-ymin)/(ymax-ymin||1);
 const tick=(n:number)=>Number(n.toPrecision(4)).toString();
 return <Collapsible className="w-full rounded-lg border">
  <CollapsibleTrigger render={<Button type="button" variant="ghost" className="group w-full justify-start"/>}>
   <ChartLine data-icon="inline-start"/>{item.title}<ChevronDown data-icon="inline-end" className="ml-auto group-aria-expanded:rotate-180"/>
  </CollapsibleTrigger>
  <CollapsibleContent className="px-3 pb-2">
  <div className="flex flex-wrap gap-4 pt-2 text-xs">{series.map((s,i)=><Badge key={i} variant="outline"><span aria-hidden style={{color:palette[i]}}>●</span>{str(s.name)}</Badge>)}</div>
  <svg className="block w-full max-h-64" viewBox="0 0 590 194" role="img" aria-label={item.title}>
   {[0,.25,.5,.75,1].map(f=><g key={f} fontSize="12" fill="currentColor">
    <line x1="54" x2="532" y1={156-f*138} y2={156-f*138} stroke="var(--border)"/>
    <text x="48" y={160-f*138} textAnchor="end">{tick(ymin+f*(ymax-ymin))}</text>
    <text x={54+478*f} y="177" textAnchor="middle">{tick(xmin+f*(xmax-xmin))}</text>
   </g>)}
   <g fontSize="12" fill="currentColor"><text x="3" y="12">{item.yLabel}</text><text x="580" y="155" textAnchor="end">{item.xLabel}</text></g>
   {series.map((s,i)=><polyline key={i} points={s.points.map(p=>x(p[0])+','+y(p[1])).join(' ')} fill="none" stroke={palette[i]} strokeWidth="2.2"/>)}
  </svg></CollapsibleContent></Collapsible>;
}

export default function TaskSurface({app,runId,visible,archived}:{app:TaskApp;runId:string;visible:boolean;archived:boolean}){
 const [expanded,setExpanded]=useState(true),[attempt,restart]=useState(0);
 const [items,setItems]=useState<Item[]>([]),[model,setModel]=useState<Model>(empty);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[dirty,setDirty]=useState(false);
 const session=useRef(''),surface=useRef(''),inFlight=useRef(false),timer=useRef<number>(0);
 const form=useRef<HTMLFormElement>(null);
 const api=window.desktop?.taskApps;
 const watch=items.find(i=>i.component==='Refresh');
 const watching=!!watch&&resolve(model,watch.watch)===true;
 const [synced,setSynced]=useState(false);
 const send=async(item?:Item,initial?:Model)=>{
   const sessionId=session.current;
   if(!api||!sessionId||inFlight.current)return;
   const home=item?.component==='Home',event=item?.action?.event;
   if(event&&Object.values(event.context).some(b=>b['@path'].startsWith('/draft/'))&&!form.current?.reportValidity())return;
   const action=event?{name:event.name,sourceComponentId:item?.id,surfaceId:surface.current,timestamp:new Date().toISOString(),
     context:Object.fromEntries(Object.entries(event.context).map(([k,v])=>[k,resolve(model,v)]))}:null;
   const interactive=!!item;
   inFlight.current=true;if(interactive)setBusy(true);setError('');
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
     const saved=patches.find(m=>m.updateDataModel?.path==='/draft')?.updateDataModel?.value;
     if(saved&&initial&&initial.view.draftRevision===patches.find(m=>m.updateDataModel?.path==='/view')?.updateDataModel?.value.draftRevision
       &&Object.keys(initial.draft).some(k=>initial.draft[k]!==saved[k]))setDirty(true);
     setModel(old=>{
       const next=apply(old,patches);
       // A read can restore a newer snapshot. Preserve unsent edits and prefills.
       if(!action&&(dirty||old.view.draftRevision===next.view.draftRevision))next.draft=old.draft;
       // A hidden picker must not silently preselect a previous target when
       // a user later opens a new action. Preserve other unsent form values.
       for(const field of items){
         if(field.component!=='Choice'||!field.visible||resolve(next,field.visible)===true||
           !Object.hasOwn(next.draft,field.name))continue;
         next.draft={...next.draft};
         delete next.draft[field.name];
       }
       return next;
     });setSynced(true);
     // Other visible cards in this conversation may depend on the same
     // extension state. Refresh in place without resetting local edits.
     if(action)window.dispatchEvent(new CustomEvent('task-surface:changed',{detail:{runId,extensionId:app.extensionId,sessionId}}));
     if(action&&patches.some(m=>m.updateDataModel?.path==='/draft'))setDirty(false);
   }catch(e){
     if(session.current!==sessionId)return;
     const code=(e as Error).message;
     setError(code==='CANCELLED'?t('操作已取消。'):t('未能确认操作结果，请刷新状态后再继续。'));
     if(code!=='CANCELLED')setSynced(false);
   }finally{
     if(session.current===sessionId){inFlight.current=false;if(interactive)setBusy(false);}
   }
 };
 useEffect(()=>{
   if(!api||!expanded||!visible||archived)return;
   let disposed=false,opened='';
   const invalidate=()=>{session.current='';inFlight.current=false;setItems([]);setModel(empty());setBusy(false);setSynced(false);setDirty(false);};
   invalidate();setError('');
   const off=api.onClosed(v=>{if(v.sessionId===opened){invalidate();setError(t('扩展已变更，请重新打开。'));}});
   // Defer the IPC until the mount is committed. Development StrictMode
   // tears down its first effect synchronously, before this microtask.
   void Promise.resolve().then(()=>disposed?undefined:api.open({runId,appId:app.id})).then(res=>{
     if(!res)return;
     opened=res.sessionId;
     if(disposed){void api.close({sessionId:opened});return;}
     const messages=res.surface as Wire[];
     session.current=opened;surface.current=messages[0].createSurface!.surfaceId;
     setItems(messages[1].updateComponents!.components.slice(1));const initial=apply(empty(),messages);setModel(initial);
     void send(undefined,initial);
   }).catch(()=>{if(!disposed){invalidate();setError(t('交互内容暂时无法使用，请检查项目和扩展授权。'));}});
   return ()=>{disposed=true;off();session.current='';window.clearTimeout(timer.current);if(opened)void api.close({sessionId:opened}).catch(()=>{});};
 },[app.id,runId,expanded,visible,archived,attempt]);
 useEffect(()=>{
   if(!expanded||archived||!visible)return;
   const refresh=(event:Event)=>{
     const source=(event as CustomEvent).detail;
     if(source?.runId===runId&&source.extensionId===app.extensionId&&source.sessionId!==session.current)void send();
   };
   window.addEventListener('task-surface:changed',refresh);
   return ()=>window.removeEventListener('task-surface:changed',refresh);
 },[expanded,archived,visible,runId,app.extensionId,dirty]);
 useEffect(()=>{
   if(!expanded||archived||!visible||!watching||!synced||busy)return;
   timer.current=window.setTimeout(()=>void send(),1250);
   return ()=>window.clearTimeout(timer.current);
 },[expanded,visible,archived,model,watching,synced,busy]);
 const edit=(key:string,value:string|number)=>{setModel(m=>({...m,draft:{...m.draft,[key]:value}}));setDirty(true);};
 const block=(item:Item)=>{
   if(item.visible&&resolve(model,item.visible)!==true)return null;
   const label=item.label?str(resolve(model,item.label)):'';
   switch(item.component){
    case 'Text':return <div className="w-full text-sm leading-relaxed text-muted-foreground whitespace-pre-wrap" role="status">{str(resolve(model,item.text))}</div>;
    case 'Choice':{
     const id=app.id+'-'+item.id;
     const choices=arr(resolve(model,item.options)).filter((x):x is string=>typeof x==='string'&&!!x&&x.length<=200).slice(0,100);
     const selected=str(model.draft[item.name]);
     return <Field className="min-w-0 gap-1.5"><FieldLabel htmlFor={id}>{label}</FieldLabel>
       <NativeSelect id={id} aria-label={label} className="w-full" required disabled={busy||!synced}
         value={choices.includes(selected)?selected:''} onChange={e=>{
           const value=e.target.value;
           setModel(current=>({...current,draft:{...current.draft,[item.name]:value}}));
         }}>
         <NativeSelectOption value="" disabled>{item.placeholder}</NativeSelectOption>
         {choices.map(choice=><NativeSelectOption key={choice} value={choice}>{choice}</NativeSelectOption>)}
       </NativeSelect></Field>;
    }
    case 'Fields':return <FieldGroup className="grid grid-cols-[repeat(auto-fit,minmax(112px,1fr))] gap-3">{item.fields.map(f=>{
     const id=[app.id,item.id,f.name].join('-'),disabled=busy||watching||!synced;
     const n=model.draft[f.name],invalid=n===''||!Number.isInteger(n)||Number(n)<f.min||Number(n)>f.max;
     const control={id,disabled,'aria-label':f.label,'aria-invalid':invalid,'aria-describedby':invalid?id+'-error':undefined,value:str(n)};
     return <Field key={f.name} className="min-w-0 gap-1.5" data-disabled={disabled} data-invalid={invalid}>
     <FieldLabel htmlFor={id}>{f.label} <span className="font-normal text-muted-foreground">{f.unit}</span></FieldLabel>
      {f.options?<NativeSelect className="w-full" {...control} onChange={e=>edit(f.name,Number(e.target.value))}>{f.options.map(n=><NativeSelectOption key={n} value={n}>{n}</NativeSelectOption>)}</NativeSelect>:
       <Input type="number" {...control} required min={f.min} max={f.max} step={1} onChange={e=>edit(f.name,e.target.value===''?'':Number(e.target.value))}/>}
     {invalid&&<span id={id+'-error'} className="text-xs text-destructive">{t('请输入整数')} {f.min} ~ {f.max} {f.unit}</span>}
     </Field>;})}</FieldGroup>;
    case 'Metrics':return <div className="grid w-full grid-cols-[repeat(auto-fit,minmax(108px,1fr))] gap-2">{arr(resolve(model,item.items)).slice(0,8).map((entry,k)=>{
      const [title,value,tone]=arr(entry);
      return <Item size="sm" variant="muted" key={k}><ItemContent>
       <ItemDescription>{str(title)}</ItemDescription>
       <ItemTitle className="text-base font-semibold tabular-nums">{tone==='good'||tone==='warn'?
        <Badge className="text-sm tabular-nums" variant={tone==='good'?'success':'warning'}>{str(value)}</Badge>:str(value)}</ItemTitle>
      </ItemContent></Item>;
    })}</div>;
    case 'Table':return <div className="w-full min-w-0"><Table><TableHeader><TableRow>{item.columns.map((s,i)=><TableHead key={i} className={i?'text-right':''}>{s}</TableHead>)}</TableRow></TableHeader><TableBody>
     {arr(resolve(model,item.rows)).slice(0,50).map((r,k)=><TableRow key={k}>{arr(r).slice(0,item.columns.length).map((v,i)=><TableCell key={i} className={i?'text-right tabular-nums':''}>{str(v)}</TableCell>)}</TableRow>)}
    </TableBody></Table></div>;
    case 'LineChart':return <LineChart data={resolve(model,item.series)} item={item}/>;
    case 'Refresh':return <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={()=>void send(item)}>{watching?<Spinner data-icon="inline-start"/>:<RefreshCw data-icon="inline-start"/>}{t('刷新状态')}</Button>;
    case 'SetValue':return <Button type="button" variant="secondary" size="sm" disabled={busy||watching||!synced} onClick={()=>{const v=resolve(model,item.value);if(typeof v==='number')edit(item.field,v);}}>{label}</Button>;
    case 'Button':case 'Home':{
     const missingChoice=Object.values(item.action?.event.context||{}).some(binding=>{
       const choice=items.find(c=>c.component==='Choice'&&binding['@path']==='/draft/'+c.name);
       return choice&&!arr(resolve(model,choice.options)).includes(resolve(model,binding));
     });
     return <Button type="button" variant={item.variant||'outline'} size="sm" disabled={busy||!synced||missingChoice} onClick={()=>void send(item)}>{item.component==='Home'&&<ExternalLink data-icon="inline-start"/>}{label}</Button>;
    }
   }
 };
 return <Card size="sm" className="my-3 w-full min-w-0" data-task-surface={app.id}>
   <CardHeader><div className="flex flex-wrap items-center gap-2"><CardTitle className="mr-auto">{app.title}</CardTitle>
    {dirty&&<Badge variant="warning">{t('参数已修改，尚未提交')}</Badge>}
    <Badge variant="secondary">{app.extensionName}</Badge>
    <Button size="icon-sm" variant="ghost" aria-expanded={expanded} aria-label={expanded?t('收起交互内容'):t('打开交互内容')} onClick={()=>setExpanded(!expanded)}>{expanded?<ChevronUp/>:<ChevronDown/>}</Button>
   </div></CardHeader>
   {archived?<CardContent>{t('还原此任务后可继续操作。')}</CardContent>:expanded&&visible&&<CardContent>
    <form ref={form} onSubmit={e=>e.preventDefault()} className="flex flex-wrap items-center gap-x-2 gap-y-3">
     {items.map(i=><SurfaceSlot key={i.id}>{block(i)}</SurfaceSlot>)}
     {!items.length&&!error&&<div role="status" className="w-full"><span className="sr-only">{t('正在打开交互内容…')}</span><Skeleton className="h-16 w-full"/></div>}
     {error&&<Alert variant={error===t('操作已取消。')?'default':'destructive'}><AlertDescription>{error} {!items.length&&<Button type="button" variant="outline" size="sm" onClick={()=>restart(n=>n+1)}>{t('重新打开')}</Button>}</AlertDescription></Alert>}
    </form>
   </CardContent>}
  </Card>;
}
function SurfaceSlot({children}:{children:React.ReactNode}){return <>{children}</>;}
