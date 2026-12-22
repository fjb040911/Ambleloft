import {useEffect,useRef,useState} from 'react';
import {Button} from './components/ui/button';
import {ArrowLeft,MessageSquarePlus} from 'lucide-react';
import {t} from './i18n';

type Link={label:string;key:string;active?:boolean};
type Region=Link&{rect:number[]};
export type Selection={field:string;value:string;label:string};
type Detail={selection?:Selection;title:string;subtitle:string;summary:string;images:Link[];options:Link[];prompt:string;
 tables:{title:string;columns:string[];rows:string[][]}[]};
type Fetch=(key:string,variant:string)=>Promise<string>;
const str=(v:unknown):v is string=>typeof v==='string'&&v.length<=2000;
const link=(v:Link)=>v&&str(v.label)&&str(v.key)&&/^[a-zA-Z0-9_-]{1,96}$/.test(v.key);
function valid(d:Detail){
 return d&&(!d.selection||[d.selection.field,d.selection.value,d.selection.label].every(str))&&[d.title,d.subtitle,d.summary,d.prompt].every(str)&&Array.isArray(d.images)&&d.images.length<=6&&d.images.every(link)&&
   Array.isArray(d.options)&&d.options.length<=16&&d.options.every(link)&&Array.isArray(d.tables)&&d.tables.length<=6&&
   d.tables.every(a=>a&&str(a.title)&&Array.isArray(a.columns)&&a.columns.length<=12&&a.columns.every(str)&&
    Array.isArray(a.rows)&&a.rows.length<=100&&a.rows.every(r=>Array.isArray(r)&&r.length===a.columns.length&&r.every(str)));
}

export function ImageRegions({asset,read,open,zoom,src,title}:{asset:string;read:Fetch;open:(v:string)=>void;zoom:number;src:string;title:string}){
 const frame=useRef<HTMLDivElement>(null);
 const [size,resize]=useState([0,0]),[regions,set]=useState<Region[]|null>(null);
 useEffect(()=>{
   const node=frame.current!;
   const observer=new ResizeObserver(()=>resize([node.clientWidth,node.clientHeight]));
   observer.observe(node);
   let disposed=false;
   read(asset,'inspect').then(raw=>{
     if(disposed)return;
     const {regions,width,height}=JSON.parse(raw);
     if(![width,height].every(n=>Number.isInteger(n)&&n>0&&n<=4096)||!Array.isArray(regions)||regions.length>128)throw Error();
     set(regions.map((v:Region)=>{
       if(!link(v)||!Array.isArray(v.rect)||v.rect.length!==4||!v.rect.every(Number.isFinite))throw Error();
       const [x,y,w,h]=v.rect;
       if(x<0||y<0||w<=0||h<=0||x+w>width||y+h>height)throw Error();
       return {...v,rect:[x/width,y/height,w/width,h/height]};
     }));
   }).catch(()=>{if(!disposed)set([])});
   return ()=>{disposed=true;observer.disconnect()};
 },[asset,read]);
 const [natural,measure]=useState([1,1]);
 const ratio=zoom||Math.min(size[0]/natural[0],size[1]/natural[1]);
 return <div ref={frame} className="relative size-full overflow-auto">
   <div className="flex min-h-full min-w-full w-max items-center justify-center">
     <div className="relative shrink-0" style={{width:natural[0]*ratio,height:natural[1]*ratio}}>
       <img src={src} alt={title} draggable={false} className="size-full" onLoad={e=>measure([e.currentTarget.naturalWidth,e.currentTarget.naturalHeight])}/>
       {regions?.map(({key,label,rect:[x,y,w,h]},i)=><button key={i} type="button" title={label} aria-label={label}
         style={{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%'}}
         onPointerDown={e=>e.stopPropagation()} onClick={()=>open(key)}
         className="absolute cursor-pointer hover:ring-2 hover:ring-inset hover:ring-black focus-visible:outline-2 focus-visible:outline-black"/>)}
     </div>
   </div>
   {regions?.length===0&&<div role="status" className="absolute bottom-1 left-1 rounded bg-background p-2 text-xs">{t('详情不可用，请重新打开')}</div>}
 </div>;
}

export function Inspection({id,runId,read,back,open,close,apply}:{apply?:(s:Selection)=>boolean;id:string;runId:string;read:Fetch;back:()=>void;open:(id:string)=>void;close:()=>void}){
 const [detail,set]=useState<Detail>(),[failed,fail]=useState(false),[message,notify]=useState('');
 const [tab,choose]=useState(0),[src,show]=useState('');
 useEffect(()=>{
   let disposed=false;
   read(id,'inspect').then(raw=>{
     const d=JSON.parse(raw);if(!valid(d))throw Error();
     if(!disposed)set(d);
   }).catch(()=>{if(!disposed)fail(true)});
   return ()=>{disposed=true};
 },[id,read]);
 const picture=detail?.images[tab];
 useEffect(()=>{
   if(!picture)return;
   let disposed=false;
   read(picture.key,'original').then(data=>{if(!disposed)show('data:image/png;base64,'+data)}).catch(()=>{if(!disposed)show('failed')});
   return ()=>{disposed=true};
 },[picture,read]);
 function compose(){
   const event=new CustomEvent('artifact:compose',{cancelable:true,detail:{runId,text:detail?.prompt}});
   if(!window.dispatchEvent(event))close();
   else notify(t('当前无法填入，请稍后重试'));
 }
 return <div className="row-span-2 flex min-h-0 flex-col gap-3">
   <div className="flex flex-wrap items-center gap-2">
    <Button size="sm" variant="outline" onClick={back}><ArrowLeft/>{t('返回原图')}</Button>
    <strong className="text-base">{detail?.title}</strong>
    <span className="text-xs text-muted-foreground">{detail?.subtitle}</span>
    <span className="ml-auto text-xs">{message}</span>
    {detail?.selection&&apply&&<Button size="sm" variant="outline" onClick={()=>{
      if(apply(detail.selection!))close();
      else notify(t('选项已变化，请刷新后重试'));
    }}>{detail.selection.label}</Button>}
    {detail?.prompt&&<Button size="sm" onClick={compose}><MessageSquarePlus/>{t('带入聊天')}</Button>}
   </div>
   {!detail?<div role="status">{failed?t('详情不可用，请重新打开'):t('加载中…')}</div>:
   <div className="min-h-0 overflow-auto grid content-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
    <div className="min-w-0 space-y-3 lg:sticky lg:top-0 self-start">
     <div className="flex flex-wrap gap-1">{detail.images.map((v,i)=><Button key={v.key} size="sm" variant={tab===i?'secondary':'ghost'} aria-pressed={tab===i}
       onClick={()=>{if(tab!==i){show('');choose(i)}}}>{v.label}</Button>)}</div>
     {picture&&<div className="aspect-[16/10] overflow-hidden rounded-lg border bg-muted/30">
       {src&&src!=='failed'?<img className="size-full object-contain" alt={picture.label} src={src}/>:<div className="p-4 text-xs">{src?t('原图不可用，请检查访问权限。'):t('加载中…')}</div>}
     </div>}
     <p className="text-sm leading-relaxed">{detail.summary}</p>
    </div>
    <div className="min-w-0 space-y-4">
     {!!detail.options.length&&<div className="flex flex-wrap gap-1">{detail.options.map(v=><Button key={v.key} size="sm" variant={v.active?'secondary':'ghost'} aria-pressed={!!v.active} onClick={()=>open(v.key)}>{v.label}</Button>)}</div>}
     {detail.tables.map((v,i)=><section key={i}><h3 className="mb-2 text-sm font-medium">{v.title}</h3>
       <div className="overflow-x-auto rounded-lg border"><table className="w-full whitespace-nowrap text-xs tabular-nums">
        <thead className="bg-muted/60 text-muted-foreground"><tr>{v.columns.map((c,j)=><th className="p-2 text-right font-medium first:text-left" key={j}>{c}</th>)}</tr></thead>
        <tbody>{v.rows.map((row,j)=><tr className="border-t hover:bg-muted/40" key={j}>{row.map((c,k)=><td key={k} className="p-2 text-right first:text-left">{c}</td>)}</tr>)}</tbody>
       </table></div></section>)}
    </div>
   </div>}
 </div>;
}
