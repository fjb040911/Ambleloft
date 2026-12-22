import {useEffect,useRef,useState} from 'react';
import {ArrowLeft,ChevronRight,FileText,Folder,FolderOpen,RefreshCw,Upload} from 'lucide-react';
import ManagementDialog from './ManagementDialog';
import {Button} from './components/ui/button';
import {Input} from './components/ui/input';
import type {WorkspaceListing,WorkspaceResources as Spec,WorkspaceConnectInput} from '../packages/extension-sdk/contracts';
import type {ProviderDirectory} from './types';

type Props={spec:Spec;extensionId:string;revision:string;scope:string;project?:ProviderDirectory['projects'][number];
 mode:'browse'|'import';close:()=>void;opened:(view:ProviderDirectory)=>void};
const message=(e:unknown)=>String((e as Error)?.message||'').split('Error: ').pop()||'操作失败，请重试。';
export default function WorkspaceResources({spec,extensionId,revision,scope,project,mode,close,opened}:Props){
 const [upload,setUpload]=useState(mode==='import'),[name,rename]=useState('');
 const [data,set]=useState<WorkspaceListing>(),[trail,move]=useState<{path:string;name:string}[]>([]);
 const [files,choose]=useState<{name:string;source:File}[]>([]);
 const [error,fail]=useState(''),[busy,wait]=useState(false),[saving,save]=useState(false);
 const [selected,select]=useState('');
 const single=useRef<HTMLInputElement>(null),folder=useRef<HTMLInputElement>(null);
 const seq=useRef(0);
 const api=(action:'browse'|'connect',resource:Partial<WorkspaceConnectInput>&{file?:string})=>
   window.desktop!.extensionPage!.workspace!({extensionId,revision,action,scope,id:project?.id,resource});
 async function read(stack:typeof trail,file?:string){
   const n=++seq.current;
   wait(true);fail('');
   try{
     const result=(await api('browse',{path:file?data?.path:stack.at(-1)?.path,file})).listing!;
     if(n!==seq.current)return;
     if(file&&result.preview===undefined)throw Error('文件已变更或无法预览，请刷新。');
     set(result);move(stack);select(file||'');
     if(!file)rename(result.existing||stack.at(-1)?.name.slice(0,80)||'');
   }catch(e){if(n===seq.current)fail(message(e))}
   finally{if(n===seq.current)wait(false)}
 }
 useEffect(()=>{if(!upload)void read([]);return()=>{seq.current++}},[upload]);
 const count=files.reduce((sum,f)=>sum+f.source.size,0);
 function pick(input:HTMLInputElement){
   const all=Array.from(input.files||[]);input.value='';
   if(!all.length)return;
   const allowed=spec.accept.toLowerCase().split(',');
   const picked=all.filter(f=>allowed.some(ext=>f.name.toLowerCase().endsWith(ext))).map(source=>{
     const path=source.webkitRelativePath;
     return {name:path?path.slice(path.indexOf('/')+1):source.name,source};
   });
   choose([]);fail('');
   if(!picked.length)return fail('没有支持的文件。可选格式为 '+spec.accept);
   if(picked.length>32||picked.reduce((sum,f)=>sum+f.source.size,0)>131072)return fail('请分批选择，每批不超过 32 份文件、128 KiB。');
   if(picked.some(f=>!f.source.size||f.name.length>180||f.name.split('/').some(s=>s.startsWith('.'))||f.name.split('/').length>7))
     return fail('请移除空文件、隐藏文件或路径过长的文件。');
   if(new Set(picked.map(f=>f.name)).size!==picked.length)return fail('文件同名，请按目录导入以保留层级。');
   choose(picked);
   const first=picked[0].source;
   rename((first.webkitRelativePath?.split('/')[0]||first.name.replace(/\.[^.]+$/,'')).slice(0,80));
 }
 async function submit(){
   save(true);fail('');
   try{
     const resource:Partial<WorkspaceConnectInput>={name:name.trim()};
     if(upload){
       resource.files=await Promise.all(files.map(async f=>{
         const bytes=new Uint8Array(await f.source.arrayBuffer());
         // Transfer selected resources byte-for-byte. The provider validates its declared formats.
         let value='';for(const byte of bytes)value+=String.fromCharCode(byte);
         return {name:f.name,data:btoa(value)};
       }));
     }else{resource.path=data?.path;resource.revision=data?.revision}
     const view=await api('connect',resource);
     if(view.scope!==scope||!view.opened)throw Error('账号或项目已变更，请刷新。');
     if(project){choose([]);set(undefined);setUpload(false)}
     else opened(view);
   }catch(e){fail(e instanceof TypeError?'文件读取失败，请检查文件和连接。':message(e))}
   finally{save(false)}
 }
 if(saving)return null;
 const title=upload?spec.importTitle:project?spec.filesTitle:spec.title;
 const canConnect=!project&&!!data?.revision&&!selected;
 return <ManagementDialog title={title+(project?' · '+project.name:'')} wide close={close} busy={false}>
  {upload?<div className="grid gap-3 text-sm">
   <p className="text-muted-foreground">{spec.hint}</p>
   <input ref={single} hidden type="file" multiple accept={spec.accept} onChange={e=>pick(e.target)}/>
   <input ref={folder} hidden type="file" multiple {...{webkitdirectory:'webkitdirectory'}} onChange={e=>pick(e.target)}/>
   <div className="flex gap-2"><Button variant="outline" onClick={()=>single.current?.click()}><FileText/>选择文件</Button>
    <Button variant="outline" onClick={()=>folder.current?.click()}><FolderOpen/>选择文件夹</Button></div>
   {!!files.length&&<><p>将上传以下 {files.length} 份文件，共 {count} B。其他文件不会上传。</p>
   <ul className="max-h-52 overflow-auto rounded-md border border-[var(--border)] divide-y divide-[var(--border)]">{files.map(f=><li key={f.name} className="flex items-center justify-between gap-2 px-3 py-2"><span className="truncate">{f.name}</span><small>{f.source.size} B</small></li>)}</ul></>}
  </div>:<>
   <div className="flex items-center gap-2 text-sm">
    {(selected||!!trail.length)&&<Button aria-label="返回上一级" variant="ghost" size="icon-sm" disabled={busy} onClick={()=>selected?select(''):void read(trail.slice(0,-1))}><ArrowLeft/></Button>}
    <span className="truncate flex-1">{[...trail.map(t=>t.name),selected].filter(Boolean).join(' / ')||project?.name||'可访问的目录'}</span>
    <Button aria-label="刷新目录" size="icon-sm" variant="ghost" disabled={busy} onClick={()=>void read(trail,selected||undefined)}><RefreshCw className={busy?'animate-spin':''}/></Button>
    <Button variant="outline" size="sm" disabled={busy} onClick={()=>{setUpload(true);choose([]);rename('');fail('')}}><Upload/>{spec.importTitle}</Button>
   </div>
   {selected?<pre className="min-w-0 max-h-[48vh] overflow-auto bg-[var(--surface)] rounded-md p-3 text-xs leading-5" dir="ltr">{data?.preview}</pre>:<>
    {data?.summary&&<p className="text-sm font-medium break-words">{data.summary}</p>}
    <div className="max-h-[36vh] overflow-auto rounded-md border border-[var(--border)] divide-y divide-[var(--border)]" aria-busy={busy}>
     {data?.folders.map(f=><button key={f.path} className="provider-file-row" disabled={busy} onClick={()=>void read([...trail,f])}><Folder/><span>{f.name}</span><ChevronRight/></button>)}
     {data?.files.map(f=><button key={f.name} className="provider-file-row" disabled={busy||!f.readable} onClick={()=>void read(trail,f.name)}><FileText/><span>{f.name}</span><small>{f.detail}</small>{f.readable&&<ChevronRight/>}</button>)}
     {!data?.folders.length&&!data?.files.length&&<p className="p-4 text-sm text-muted-foreground">{busy?'正在读取…':'暂无可查看的内容'}</p>}
    </div>
    {data?.note&&<p className="text-muted-foreground text-sm break-all">{data.note}</p>}
   </>}
  </>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {(upload||canConnect)&&<div className="flex items-end gap-2 border-t border-[var(--border)] pt-4">
   <label className="flex-1 grid gap-2 text-sm">{upload&&project?'批次名称':!upload&&data?.existing?'已接入的项目':'项目名称'}
    <Input value={name} maxLength={80} readOnly={!upload&&!!data?.existing} onChange={e=>rename(e.target.value)}/></label>
   {upload&&mode!=='import'&&<Button variant="outline" onClick={()=>{fail('');setUpload(false)}}>返回</Button>}
   <Button disabled={busy||!name.trim()||upload&&!files.length} onClick={()=>void submit()}>{upload?project?'导入到当前项目':'导入并打开':data?.existing?'打开已有项目':spec.connectTitle}</Button>
  </div>}
 </ManagementDialog>;
}
