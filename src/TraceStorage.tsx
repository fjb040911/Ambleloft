import {useEffect,useState} from 'react';
import {Button} from './components/ui/button';
import {SettingsCard} from './SettingsPrimitives';
import ManagementDialog from './ManagementDialog';
import {t} from './i18n';

export interface TraceJob {token:string;status:"running"|"paused"|"complete";sequence:number;position:number;total:number;turns:number;count:number;bytes:number;skipped:number}
export interface TracePreview {token:string;cutoff:string;retentionDays:number;excluded:number;reasons:{protected:number;ambiguous:number;incomplete:number};projects:(string|null)[];turns:number;count:number;bytes:number}
export default function TraceStorage({formatSize,projects}:{formatSize:(n:number)=>string;projects:{id:string;name:string}[]}){
 const api=window.desktop?.storage;
 const [preview,setPreview]=useState<TracePreview>(),[project,setProject]=useState<string|null>();
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('');
 const [days,setDays]=useState('');
 useEffect(()=>{let live=true;api?.traceRetention?.().then(n=>{if(live)setDays(String(n));}).catch(e=>{if(live)setError(e.message);});return ()=>{live=false;};},[api]);
 const [reminders,setReminders]=useState<boolean>();
 useEffect(()=>{let live=true;api?.traceReminders?.().then(value=>{if(live)setReminders(value);}).catch(e=>{if(live)setError(e.message);});return ()=>{live=false;};},[api]);
 const [job,setJob]=useState<TraceJob|null>(null);
 const active=job&&job.status!=='complete';
 useEffect(()=>{
  if(!api?.traceStatus)return;
  let live=true,timer:ReturnType<typeof setTimeout>;
  async function poll(){
   try{
    const next=await api!.traceStatus!(active?job!.token:undefined);
    if(live&&next)setJob(old=>old?.token===next.token&&old.sequence>next.sequence?old:next);
   }catch(e){if(live)setError((e as Error).message);}
   if(live)timer=setTimeout(poll,active?350:2000);
  }
  void poll();
  return ()=>{live=false;clearTimeout(timer);};
 },[api,active,job?.token]);
 async function control(){
  if(!active||!api?.traceControl)return;
  setBusy(true);setError('');
  try{setJob(await api.traceControl(job.token,job.status==='paused'?'resume':'pause'));}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 if(!api?.tracePreview||!api.cleanTrace)return null;
 async function review(projectId?:string|null){
  setBusy(true);setError('');setNotice('');setProject(projectId);
  try{setPreview(await api!.tracePreview!(projectId));}
  catch(e){setPreview(undefined);setError((e as Error).message);}finally{setBusy(false);}
 }
 async function clean(){
  if(!preview?.count||busy)return;
  setBusy(true);setError('');
  try{const r=await api!.cleanTrace!(preview.token);setPreview(undefined);setJob(r);}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 return <SettingsCard title={t('历史执行过程')}>
  <p>{t('可以清理已归档聊天中的旧思考过程和命令输出。你的提问和最终答复会保留。')}</p>
  {api.traceRetention&&<label>{t('保留天数')} <input type="number" min="1" max="36500" className="w-24 rounded border px-2" value={days} onChange={e=>setDays(e.target.value)}/> <Button size="sm" variant="outline" onClick={async()=>{try{await api.traceRetention!(Number(days));setError('');setNotice(t('配置已保存'));}catch(e){setError((e as Error).message);}}}>{t('保存')}</Button></label>}
  {reminders!==undefined&&<label><input type="checkbox" checked={reminders} onChange={e=>{api.traceReminders!(e.target.checked).then(setReminders).catch(e=>setError(e.message));}}/> {t('每周提醒可清理的历史过程')}</label>}
  <Button variant="outline" disabled={busy||!!active} onClick={()=>void review()}>{t('预览清理')}</Button>
  {job&&<p role="status">{t(job.status==='complete'?'已清理过程记录':job.status==='paused'?'清理已暂停':'正在清理')} · {job.position}/{job.total} {t('轮次')} · {job.count} {t('条过程记录')} · {formatSize(job.bytes)} · {t('跳过轮次')} {job.skipped}</p>}
  {active&&<Button variant="outline" disabled={busy} onClick={()=>void control()}>{t(job.status==='paused'?'继续清理':'暂停清理')}</Button>}
  {notice&&<p role="status">{notice}</p>}{error&&!preview&&<p role="alert">{error}</p>}
  {preview&&<ManagementDialog title={preview.count?t('清理旧的执行记录？'):t('目前没有可清理的记录')} busy={busy} close={()=>setPreview(undefined)}>
   {(preview.projects.length>0||project!==undefined)&&<label className="grid gap-1.5 text-sm">{t('项目范围')}
    <select className="w-full rounded-md border bg-background px-2 py-1.5" disabled={busy} value={JSON.stringify(project)??'all'} onChange={e=>void review(e.target.value==='all'?undefined:JSON.parse(e.target.value))}>
     <option value="all">{t('全部项目')}</option>{preview.projects.map(id=><option key={JSON.stringify(id)} value={JSON.stringify(id)}>{id===null?t('无项目'):projects.find(p=>p.id===id)?.name||id}</option>)}
    </select>
   </label>}
   <div className="grid gap-2 text-sm leading-relaxed" aria-live="polite">
    {preview.count>0&&<p className="font-medium">{t('可清理 {count} 条执行记录，约 {size}。').replace('{count}',String(preview.count)).replace('{size}',formatSize(preview.bytes))}</p>}
    <p>{t('只清理已归档聊天中超过 {days} 天的思考过程和命令输出。').replace('{days}',String(preview.retentionDays))}</p>
    {preview.count>0&&<p>{t('你的提问和最终答复会保留。清理后无法撤销。')}</p>}
   </div>
   {project===undefined&&preview.excluded>0&&<details className="text-sm leading-relaxed">
    <summary className="cursor-pointer">{t('为什么有些记录会保留？')}</summary>
    <ul className="mt-2 grid gap-1">
     {preview.reasons.protected>0&&<li>{t('有 {n} 轮聊天受保护，例如仍有任务需要其中的记录。').replace('{n}',String(preview.reasons.protected))}</li>}
     {preview.reasons.ambiguous+preview.reasons.incomplete>0&&<li>{t('有 {n} 轮聊天缺少足够信息来确认哪些内容可以删除。').replace('{n}',String(preview.reasons.ambiguous+preview.reasons.incomplete))}</li>}
    </ul>
   </details>}
   {error&&<p role="alert">{error}</p>}
   <div className="flex flex-wrap justify-end gap-2">
    {preview.count>0?<><Button variant="outline" disabled={busy} onClick={()=>setPreview(undefined)}>{t('取消')}</Button>
     <Button variant="destructive" disabled={busy} onClick={()=>void clean()}>{t('清理 {count} 条记录').replace('{count}',String(preview.count))}</Button></>:
     <Button variant="outline" disabled={busy} onClick={()=>setPreview(undefined)}>{t('完成')}</Button>}
   </div>
  </ManagementDialog>}
 </SettingsCard>;
}
