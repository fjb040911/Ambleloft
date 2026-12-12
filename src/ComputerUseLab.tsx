import {useEffect,useState} from 'react';
import {Button} from './components/ui/button';
type Session={id:string;state:string;quantity:number;total:number;images:boolean;revision:number;events:{kind:string;at:string;revision:number}[];pending:{id:string;quantity:number;total:number}|null};
type Snapshot={available:boolean;session:Session|null};
type Input={runId:string;action:'status'|'open'|'pause'|'resume'|'end'|'apply'|'reject'|'userEdit';images?:boolean;proposalId?:string;quantity?:number};
export type ComputerUseAPI={lab(input:Input):Promise<Snapshot>};
export default function ComputerUseLab({runId,active,archived,onPrompt}:{runId:string;active:boolean;archived:boolean;onPrompt(text:string):void}){
 const api=(window.desktop as unknown as {computerUse?:ComputerUseAPI})?.computerUse;
 const [value,setValue]=useState<Snapshot|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[images,setImages]=useState(false),[quantity,setQuantity]=useState('2');
 useEffect(()=>{if(!api||archived)return;let live=true;let timer:ReturnType<typeof setTimeout>|undefined;const refresh=()=>void api.lab({runId,action:'status'}).then(next=>{if(!live)return;setValue(next);if(next.available)timer=setTimeout(refresh,1000);}).catch(()=>{});refresh();return()=>{live=false;clearTimeout(timer);};},[api,runId,archived]);
 if(!api||archived||!value?.available)return null;
 const s=value.session;
 const act=async(action:Input['action'],extra:Partial<Input>={})=>{setBusy(true);setError('');try{setValue(await api.lab({runId,action,...extra}));}catch(e){setError(e instanceof Error?e.message:'Computer Use lab operation failed');}finally{setBusy(false);}};
 return <section aria-label="Computer Use Lab" className="rounded-lg border p-3 text-xs space-y-2">
  <div className="flex justify-between gap-2"><strong>Computer Use Lab · 本地合成报价（开发预览）</strong><span>{s?.state||'未启动'}</span></div>
  {!s?<div className="flex items-center gap-2"><label><input type="checkbox" checked={images} onChange={e=>setImages(e.target.checked)}/> 允许传递合成图片</label><Button size="sm" variant="outline" disabled={busy||active} onClick={()=>void act('open',{images})}>启动本地试验</Button></div>:<>
  <p>虚构商品 · 数量 {s.quantity} · 单价 42 · 总额 {s.total}。无外部站点、无提交。</p>
  <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy||active||s.state!=='ready'} onClick={()=>onPrompt('请使用 Computer Use Lab 观察虚构报价草稿，核对数量与总额，把数量改为 5 的建议生成草稿修改预览，不要声称已经应用。')}>填入观察任务</Button>
  <Button size="sm" variant="outline" disabled={busy||s.state!=='ready'} onClick={()=>void act('pause')}>暂停 / 接管草稿</Button>
  <Button size="sm" variant="outline" disabled={busy||s.state!=='paused'} onClick={()=>void act('resume')}>恢复</Button>
  <Button size="sm" variant="outline" disabled={busy} onClick={()=>void act('end')}>结束</Button></div>
  {s.pending&&s.state==='ready'&&<div role="status" className="rounded border p-2"><p>待审核：数量 {s.quantity} → {s.pending.quantity}，总额 {s.total} → {s.pending.total}。</p><Button size="sm" disabled={busy} onClick={()=>void act('apply',{proposalId:s.pending!.id})}>确认应用本地草稿</Button> <Button size="sm" variant="outline" disabled={busy} onClick={()=>void act('reject',{proposalId:s.pending!.id})}>拒绝</Button></div>}
  {s.events?.length>0&&<p className="text-muted-foreground">会话记录：{s.events.slice(-3).map(e=>e.kind).join(' · ')}</p>}
  {s.state==='paused'&&<div className="flex gap-2 items-center"><label>手动数量 <input className="border rounded w-16" type="number" min={1} max={100} value={quantity} onChange={e=>setQuantity(e.target.value)}/></label><Button size="sm" variant="outline" disabled={busy||!Number.isInteger(Number(quantity))||Number(quantity)<1||Number(quantity)>100} onClick={()=>void act('userEdit',{quantity:Number(quantity)})}>手动修改</Button></div>}
  </>}
  {error&&<p role="alert" className="text-destructive">{error}</p>}
 </section>;
}
