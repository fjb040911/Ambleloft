import {Button} from './components/ui/button';
import {Alert, AlertDescription} from './components/ui/alert';
import ChatDisclosure from './ChatDisclosure';
import {useState} from 'react';
import {PanelRightClose,Maximize2,Minimize2} from 'lucide-react';
import FileTypeIcon from './FileTypeIcon';
import {t} from './i18n';
import type {TurnFileChanges} from './types';
import './file-changes.css';
export default function FileChangesPanel({changes,close}:{changes:TurnFileChanges;close():void}){
 const [full,setFull]=useState(false);
 const additions=changes.files.reduce((sum,file)=>sum+(file.additions||0),0),deletions=changes.files.reduce((sum,file)=>sum+(file.deletions||0),0);
 return <aside className={`changes-panel${full?' expanded':''}`} aria-label={t('本轮文件变更')} onKeyDown={event=>{if(event.key==='Escape')full?setFull(false):close();}}>
  <header><strong>{t('本轮文件变更')}</strong><Button size="icon-sm" variant="ghost" aria-label={t(full?'还原面板':'展开面板')} onClick={()=>setFull(!full)}>{full?<Minimize2 size={18}/>:<Maximize2 size={18}/>}</Button><Button size="icon-sm" variant="ghost" aria-label={t('关闭变更面板')} onClick={close}><PanelRightClose size={18}/></Button></header>
  <div className="changes-scroll"><p>{changes.files.length} {t('个文件')} <span className="diff-added">+{additions}</span> <span className="diff-deleted">−{deletions}</span></p>
   <p className="fine-print">{t('仅展示本轮有写入记录的文件，差异基于执行前后的内容对比。同一文件的并发编辑可能包含在内。')}</p>
   {changes.notice&&<Alert role="status"><AlertDescription>{t(changes.notice)}</AlertDescription></Alert>}
   {changes.files.map(file=><ChatDisclosure className="file-diff" key={file.id} heading={<span className="flex min-w-0 items-center gap-2"><FileTypeIcon name={file.path}/><span className="diff-path" title={file.path}>{file.path}</span><small>{t({added:'已新增',modified:'已修改',deleted:'已删除'}[file.status])}</small>{file.additions!==undefined&&<span className="diff-added">+{file.additions}</span>}{file.deletions!==undefined&&<span className="diff-deleted">−{file.deletions}</span>}</span>}>
    {file.hunks?.length?<div className="diff-code" tabIndex={0} aria-label={`${file.path} ${t('文本差异')}`}>{file.hunks.map((hunk,index)=>{
     let oldLine=hunk.oldStart,newLine=hunk.newStart;
     return <div key={index}><div className="diff-hunk">@@ −{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@</div>{hunk.lines.map((line,i)=>{const type=line[0],old=type===' '||type==='-'?oldLine++:'',next=type===' '||type==='+'?newLine++:'';return <div key={i} className={`diff-line ${type==='+'?'addition':type==='-'?'deletion':''}`}><span>{old}</span><span>{next}</span><code>{line}</code></div>;})}</div>;
    })}</div>:<p className="fine-print">{t(file.reason||'文件内容无可显示的文本差异')}</p>}
   </ChatDisclosure>)}
  </div>
 </aside>;
}
