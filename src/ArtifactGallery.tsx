import {ImageRegions,Inspection,type Selection} from './ArtifactInspection';
import {useEffect,useRef,useState,useCallback} from 'react';
import {Download,ZoomIn,ZoomOut,Maximize2,RefreshCw} from 'lucide-react';
import {Dialog,DialogTitle,DialogContent,DialogDescription} from './components/ui/dialog';
import {Button} from './components/ui/button';
import {Skeleton} from './components/ui/skeleton';
import {t} from './i18n';

type Asset={interactive?:boolean;key:string;title:string;caption:string};
type Props={apply?:(s:Selection)=>boolean;runId:string;sessionId:string;componentId:string;label:string;items:unknown[]};
export default function ArtifactGallery({runId,sessionId,componentId,label,items,apply}:Props){
 const assets=items.slice(0,12).filter((v):v is Asset=>!!v&&typeof v==='object'&&'key' in v&&'title' in v&&'caption' in v&&typeof v.key==='string'&&/^[a-zA-Z0-9_-]{1,96}$/.test(v.key)&&
   typeof v.title==='string'&&typeof v.caption==='string');
 const list=JSON.stringify(assets);
 const [thumbs,setThumbs]=useState<Record<string,string>>({});
 const [selected,select]=useState<Asset|null>(null),[image,setImage]=useState('');
 const [zoom,scale]=useState(0),[retry,reload]=useState(0);
 const queue=useRef(Promise.resolve());
 const [width,setWidth]=useState(0);
 const [point,openPoint]=useState('');
 const fetchPart=useCallback((key:string,variant:string)=>{
   const result=queue.current.then(async()=>{
     const resp=await window.desktop?.taskApps?.rpc({sessionId,message:{jsonrpc:'2.0',id:crypto.randomUUID(),
       method:'a2ui/artifact',params:{componentId,key,variant}}});
     const data=variant==='inspect'?resp?.result?.inspection:resp?.result?.png;
     if(typeof data!=='string'||!data)throw Error('Unavailable');
     return data;
   });
   queue.current=result.then(()=>{},()=>{});
   return result;
 },[sessionId,componentId]);
 useEffect(()=>{openPoint('');select(null)},[sessionId,list]);
 const read=(asset:Asset,variant:string,disposed:()=>boolean,show:(src:string)=>void)=>{
   queue.current=queue.current.then(async()=>{
     if(disposed())return;
     try{
       const resp=await window.desktop?.taskApps?.rpc({sessionId,message:{jsonrpc:'2.0',id:crypto.randomUUID(),
         method:'a2ui/artifact',params:{componentId,key:asset.key,variant}}});
       if(!resp?.result?.png)throw Error('Unavailable');
       if(!disposed())show('data:image/png;base64,'+resp.result.png);
     }catch{if(!disposed())show('failed')}
   });
 };
 useEffect(()=>{
   let disposed=false;
   setThumbs({});
   for(const a of assets)read(a,'thumbnail',()=>disposed,src=>setThumbs(v=>({...v,[a.key]:src})));
   return ()=>{disposed=true};
 },[sessionId,componentId,list,retry]);
 useEffect(()=>{
   let disposed=false;
   setImage('');scale(0);setWidth(0);
   if(selected)read(selected,'original',()=>disposed,setImage);
   return ()=>{disposed=true};
 },[selected,sessionId,retry]);
 if(!assets.length)return null;
 const failed=Object.values(thumbs).includes('failed');
 return <div className="w-full min-w-0 space-y-2">
  <div className="flex items-center justify-between text-sm font-medium"><span>{label} · {assets.length}</span>
    {failed&&<Button type="button" size="sm" variant="ghost" onClick={()=>reload(x=>x+1)}><RefreshCw/>{t('重试')}</Button>}</div>
  <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,max(11rem,30%)),1fr))]">
   {assets.map(a=><button key={a.key} type="button" aria-label={a.title} onClick={()=>select(a)}
     className="group overflow-hidden rounded-lg border border-border bg-card text-left hover:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring">
    <div className="relative aspect-[16/10] bg-muted/40">
     {thumbs[a.key]&&thumbs[a.key]!=='failed'?<img className="size-full object-contain" alt={a.title} src={thumbs[a.key]}/>:
       thumbs[a.key]==='failed'?<span className="grid h-full place-items-center text-xs">{t('预览不可用')}</span>:<Skeleton className="size-full"/>}
     <Maximize2 className="absolute top-1.5 right-1.5 size-6 rounded bg-background/90 p-1 opacity-0 group-hover:opacity-100"/>
    </div>
    <div className="truncate px-2.5 py-2 text-xs font-medium" title={a.title}>{a.title}</div>
   </button>)}
  </div>
  <Dialog open={!!selected} onOpenChange={v=>{if(!v){openPoint('');select(null)}}}>
   <DialogContent className="h-[86vh] w-[92vw] sm:max-w-[92vw] grid-rows-[auto_minmax(0,1fr)_auto]">
    <div className="pr-10"><DialogTitle>{selected?.title}</DialogTitle>
     <DialogDescription className="mt-1 break-words">{selected?.caption}</DialogDescription></div>
    {point?<Inspection apply={apply} key={point} id={point} runId={runId} read={fetchPart} open={openPoint} back={()=>openPoint('')} close={()=>{openPoint('');select(null)}}/>:<>
    <div className="min-h-0 min-w-0 overflow-auto rounded-md bg-muted/40"
      onPointerDown={e=>{if(zoom&&e.button===0)e.currentTarget.setPointerCapture(e.pointerId)}}
      onPointerMove={e=>{if(zoom&&e.currentTarget.hasPointerCapture(e.pointerId)){e.currentTarget.scrollLeft-=e.movementX;e.currentTarget.scrollTop-=e.movementY}}}>
     {image==='failed'?<div className="grid h-full place-content-center gap-2">{t('原图不可用，请检查访问权限。')}<Button type="button" variant="outline" onClick={()=>reload(v=>v+1)}>{t('重试')}</Button></div>:
      image&&selected?.interactive===true?<ImageRegions asset={selected.key} read={fetchPart} open={openPoint} zoom={zoom} src={image} title={selected.title}/>:
      image?<img draggable={false} src={image} alt={selected?.title} className={zoom?'mx-auto max-w-none cursor-grab active:cursor-grabbing':'size-full object-contain'}
        onLoad={e=>setWidth(e.currentTarget.naturalWidth)} style={zoom&&width?{width:width*zoom}:undefined}/>:<Skeleton className="size-full"/>}
    </div>
    <div className="flex flex-wrap items-center justify-center gap-2">
     <Button type="button" size="sm" variant="outline" onClick={()=>scale(0)}>{t('适应窗口')}</Button>
     <Button type="button" size="icon-sm" variant="ghost" aria-label={t('缩小')} onClick={()=>scale(z=>Math.max(.25,(z||1)-.25))}><ZoomOut/></Button>
     <Button type="button" size="sm" variant="ghost" onClick={()=>scale(1)}>{zoom?zoom*100+'%':t('原始尺寸')}</Button>
     <Button type="button" size="icon-sm" variant="ghost" aria-label={t('放大')} onClick={()=>scale(z=>Math.min(4,(z||1)+.25))}><ZoomIn/></Button>
     {image.startsWith('data:')&&<a className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-sm !text-foreground !no-underline hover:bg-muted" download={selected?.key+'.png'} href={image}><Download className="size-4"/>{t('下载原图')}</a>}
    </div>
    </>}
   </DialogContent>
  </Dialog>
 </div>;
}
