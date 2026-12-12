import {useEffect,useState} from 'react';
import {Button} from './components/ui/button';
import {SettingsCard} from './SettingsPrimitives';
import ManagementDialog from './ManagementDialog';
import {t} from './i18n';

export interface TraceJob {token:string;status:"running"|"paused"|"complete";sequence:number;position:number;total:number;turns:number;count:number;bytes:number;skipped:number}
export interface TracePreview {token:string;cutoff:string;excluded:number;reasons:{protected:number;ambiguous:number;incomplete:number};projects:(string|null)[];turns:number;count:number;bytes:number}
export default function TraceStorage({formatSize}:{formatSize:(n:number)=>string}){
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
  if(!preview||busy)return;
  setBusy(true);setError('');
  try{const r=await api!.cleanTrace!(preview.token);setPreview(undefined);setJob(r);}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 return <SettingsCard title={t('历史执行过程')}>
  <p>{t('已归档会话中，超过保留期限且已有最终答复的轮次可预览清理。业务凭证、恢复依赖及快照引用受保护。')}</p>
  {api.traceRetention&&<label>{t('保留天数')} <input type="number" min="1" max="36500" className="w-24 rounded border px-2" value={days} onChange={e=>setDays(e.target.value)}/> <Button size="sm" variant="outline" onClick={async()=>{try{await api.traceRetention!(Number(days));setError('');setNotice(t('配置已保存'));}catch(e){setError((e as Error).message);}}}>{t('保存')}</Button></label>}
  {reminders!==undefined&&<label><input type="checkbox" checked={reminders} onChange={e=>{api.traceReminders!(e.target.checked).then(setReminders).catch(e=>setError(e.message));}}/> {t('每周提醒可清理的历史过程')}</label>}
  <Button variant="outline" disabled={busy||!!active} onClick={()=>void review()}>{t('预览清理')}</Button>
  {job&&<p role="status">{t(job.status==='complete'?'已清理过程记录':job.status==='paused'?'清理已暂停':'正在清理')} · {job.position}/{job.total} {t('轮次')} · {job.count} {t('条过程记录')} · {formatSize(job.bytes)} · {t('跳过轮次')} {job.skipped}</p>}
  {active&&<Button variant="outline" disabled={busy} onClick={()=>void control()}>{t(job.status==='paused'?'继续清理':'暂停清理')}</Button>}
  {notice&&<p role="status">{notice}</p>}{error&&!preview&&<p role="alert">{error}</p>}
  {preview&&<ManagementDialog title={t('确认历史过程清理范围')} busy={busy} close={()=>setPreview(undefined)}>
   <label>{t('项目')} <select disabled={busy} value={JSON.stringify(project)??'all'} onChange={e=>void review(e.target.value==='all'?undefined:JSON.parse(e.target.value))}>
    <option value="all">{t('全部项目')}</option>{preview.projects.map(p=><option key={JSON.stringify(p)} value={JSON.stringify(p)}>{p??t('无项目')}</option>)}
   </select></label>
   <p>{new Date(preview.cutoff).toLocaleString()} · {t('符合条件的轮次')} {preview.turns} · {t('过程记录')} {preview.count} · {formatSize(preview.bytes)}</p>
   <p>{t('排除轮次')} {preview.excluded}（{t('受保护')} {preview.reasons.protected} · {t('缺少历史依据')} {preview.reasons.ambiguous+preview.reasons.incomplete}）。{t('仅移除所选过程正文，界面无法撤销。释放的逻辑空间可由数据库复用。')}</p>
   {error&&<p role="alert">{error}</p>}
   <div className="settings-actions"><Button variant="outline" disabled={busy} onClick={()=>setPreview(undefined)}>{t('取消')}</Button>
    <Button variant="destructive" disabled={busy||!preview.count} onClick={()=>void clean()}>{t('确认清理')} {preview.count}</Button></div>
  </ManagementDialog>}
 </SettingsCard>;
}
