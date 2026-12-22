import ChatFileMenu from './ChatFileMenu';
import ComposerErrorNotice from './ComposerErrorNotice';
import {Attachment,AttachmentMedia,AttachmentContent,AttachmentTitle,AttachmentDescription,AttachmentActions,AttachmentAction,AttachmentTrigger} from './components/ui/attachment';
import {Badge} from './components/ui/badge';
import previewPolicy from '../electron/artifact-preview.json';
import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import {DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuTrigger} from './components/ui/dropdown-menu';
import {FolderOpen,Eye,FileDiff,RefreshCw,Ellipsis,MessageSquare,Quote} from 'lucide-react';
import type {DeliveredFile} from './types';
import FileTypeIcon from './FileTypeIcon';
import ArtifactPreview from './ArtifactPreview';
import {t} from './i18n';

const OfficeArtifact=lazy(()=>import('./OfficeArtifactPreview'));
type Availability=Record<string,'available'|'missing'|'unavailable'>;

export default function DeliveredFiles({runId,files,openFile,reviewFile,summary}:{summary?:{jump(file:DeliveredFile):void;quote?:(file:DeliveredFile)=>void};runId:string;files:DeliveredFile[];reviewFile?(file:DeliveredFile):(()=>void)|undefined;openFile?(file:DeliveredFile):void}) {
 const [preview,setPreview]=useState<{name:string;text:string}|null>(null);
 const [office,setOffice]=useState<DeliveredFile|null>(null);
 const [error,setError]=useState(''),[busy,setBusy]=useState('');
 const root=useRef<HTMLDivElement>(null);
 const [status,setStatus]=useState<Availability>({}),[revision,setRevision]=useState(0);
 const refresh=()=>setRevision(value=>value+1);
 // Streamed run updates replace arrays even when their delivery IDs stay the same.
 const ids=JSON.stringify(files.map(f=>f.id));
 useEffect(()=>{
  const element=root.current,api=window.desktop;
  if(!element||!api?.artifactAvailability)return;
  let visible=false,sequence=0;
  const check=async()=>{
   if(!visible||document.hidden)return;
   const request=++sequence;
   try{
    const result=await api.artifactAvailability({runId,ids:JSON.parse(ids)});
    if(request===sequence)setStatus(result);
   }catch{if(request===sequence)setStatus({});}
  };
  const observer=new IntersectionObserver(entries=>{visible=entries.some(entry=>entry.isIntersecting);if(visible)void check();});
  observer.observe(element);
  window.addEventListener('focus',check);document.addEventListener('visibilitychange',check);
  return ()=>{sequence++;observer.disconnect();window.removeEventListener('focus',check);document.removeEventListener('visibilitychange',check);};
 },[runId,ids,revision]);
 const access=async(file:DeliveredFile,showPreview=false)=>{
  setBusy(file.id);setError('');
  try{
   if(!window.desktop?.accessArtifact)throw new Error(t('请在桌面应用中查看文件'));
   const result=await window.desktop.accessArtifact({runId,id:file.id,preview:showPreview});
   if(showPreview&&result)setPreview(result);
  }catch(e){setError((e as Error).message);refresh();}
  finally{setBusy('');}
 };
 if(!files.length)return null;
 return <div ref={root} className="delivered-files" aria-label={t('交付文件')}>{files.map(file=>{
  const missing=status[file.id]==='missing',unavailable=missing||status[file.id]==='unavailable';
  const canOffice=/\.(xlsx?|pptx?)$/i.test(file.name)&&file.size<=32*1024*1024;
  const canText=previewPolicy.extensions.includes(file.name.split('.').pop()?.toLowerCase()||'')&&file.size<=previewPolicy.maxBytes;
  const open=()=>{
   if(openFile)openFile(file);
   else if(canOffice||summary&&/\.(pdf|png|jpe?g|webp|gif)$/i.test(file.name)&&file.size<=32*1024*1024)setOffice(file);
   // The chat filename reveals the file. In the summary the whole row previews it.
   else void access(file,!!summary&&canText);
  };
  const review=reviewFile?.(file);
  if(summary)return <div className="summary-file" key={file.id}>
    <ChatFileMenu path={file.path} preview={open}>
     <button className="summary-row" title={file.path} onClick={open} disabled={unavailable||!!busy}>
      <FileTypeIcon name={file.name}/><span className="summary-cut">{file.title||file.name}</span>
      {unavailable&&<small>{t(missing?'文件已缺失':'文件不可访问')}</small>}
     </button>
    </ChatFileMenu>
    <DropdownMenu>
     <DropdownMenuTrigger className="icon-button" aria-label={t('更多文件操作')+' '+file.name}><Ellipsis size={16}/></DropdownMenuTrigger>
     <DropdownMenuContent align="end">
      {unavailable?<DropdownMenuItem onClick={refresh}><RefreshCw/>{t('重新检查文件')}</DropdownMenuItem>:<>
       {summary.quote&&<DropdownMenuItem onClick={()=>summary.quote?.(file)}><Quote/>{t('引用到输入框')}</DropdownMenuItem>}
       <DropdownMenuItem onClick={()=>void access(file)}><FolderOpen/>{t('在文件夹中显示')}</DropdownMenuItem>
      </>}
      <DropdownMenuItem onClick={()=>summary.jump(file)}><MessageSquare/>{t('定位到对话')}</DropdownMenuItem>
     </DropdownMenuContent>
    </DropdownMenu>
   </div>;
  return <Attachment key={file.id} state={busy===file.id?'processing':'done'}>
   <AttachmentMedia variant="icon"><FileTypeIcon name={file.name}/></AttachmentMedia>
   <AttachmentContent title={file.path}>
    <ChatFileMenu path={file.path} preview={openFile||canText||canOffice?open:undefined}><AttachmentTrigger aria-label={file.title||file.name} disabled={unavailable||!!busy} onClick={open}/></ChatFileMenu>
    <AttachmentTitle>{file.title||file.name}</AttachmentTitle>
    <AttachmentDescription>{unavailable&&<Badge variant="outline">{t(missing?'文件已缺失':'文件不可访问')}</Badge>} {file.name} · {file.size<1024?`${file.size} B`:`${(file.size/1024).toFixed(1)} KB`}</AttachmentDescription>
   </AttachmentContent>
   <AttachmentActions>
    {unavailable?<AttachmentAction aria-label={t('重新检查文件')+' '+file.name} title={t('重新检查文件')} onClick={refresh}><RefreshCw/></AttachmentAction>:<>
     {(canOffice||canText)&&<AttachmentAction aria-label={t('预览')+' '+file.name} disabled={!!busy} onClick={canText?()=>void access(file,true):open}><Eye/></AttachmentAction>}
     <AttachmentAction aria-label={t(window.desktop?.platform==='win32'?'在文件资源管理器中显示':window.desktop?.platform==='linux'?'在文件管理器中显示':'在访达中显示')+' '+file.name} disabled={!!busy} onClick={()=>void access(file)}><FolderOpen/></AttachmentAction>
    </>}
    {review&&<AttachmentAction aria-label={t('查看本轮变更')+' '+file.name} onClick={review}><FileDiff/></AttachmentAction>}
   </AttachmentActions>
  </Attachment>;
 })}{error&&<ComposerErrorNotice message={error} dismiss={()=>setError('')}/>}
 {office&&<Suspense fallback={null}><OfficeArtifact artifactId={office.id} runId={runId} name={office.name} close={()=>{setOffice(null);refresh();}}/></Suspense>}
 {preview&&<ArtifactPreview name={preview.name} text={preview.text} close={()=>setPreview(null)}/>}</div>;
}
