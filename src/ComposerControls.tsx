import {isImageAttachment} from './message-attachments';
import type {RefObject} from 'react';
import PermissionStatus from './PermissionStatus';
import ModelStatus from './ModelStatus';
import {InputGroupButton} from './components/ui/input-group';
import {cn} from 'cn';
import ComposerErrorNotice from './ComposerErrorNotice';
import {composerError,modelServiceConfirmation} from './model-service-feedback';
import {useConfirm} from './Confirmation';
import {useEffect,useRef,useState} from 'react';
import {Image as ImageIcon,Monitor,Plus,X,ChevronDown,ShieldCheck,Folder,Sparkles,Check} from 'lucide-react';
import {t} from './i18n';
import {useSkills} from './skills';
import type {ProviderCatalog,PermissionChange,ModelChange} from './types';
import {Button} from './components/ui/button';
import {ToggleGroup,ToggleGroupItem} from './components/ui/toggle-group';
import {Popover,PopoverTrigger,PopoverContent,PopoverTitle,PopoverDescription} from './components/ui/popover';
import {Command,CommandInput,CommandList,CommandEmpty,CommandGroup,CommandItem} from './components/ui/command';
export interface ComposerOptions {followDefaultProvider?:boolean;clientMutationId?:string;employeeId?:string;selectedSkillIds?:string[];providerId?:string;model?:string;permission?:'default'|'full';attachments?:{name:string;path:string}[];confirmProviderChange?:boolean;confirmedProviderBaseUrl?:string}
const popupLayout='w-80 max-w-[calc(100vw-24px)] max-h-[min(380px,var(--available-height))] overflow-y-auto motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none';
export default function ComposerControls({modelButtonRef,onOpenOffice,permissionChange,modelChange,catalog,value,onChange,disabled,skillsDisabled=false,permissionDisabled=disabled,onPermissionChange,permissionScope,onModelChange,previousProviderIds,modelDisabled=disabled,modelPending=false,openSettings,previousProviderId,previousBaseUrl}:{modelButtonRef?:RefObject<HTMLButtonElement|null>;onOpenOffice?():void;permissionChange?:PermissionChange;modelChange?:ModelChange;catalog:ProviderCatalog;value:ComposerOptions;onChange(value:ComposerOptions):void;disabled?:boolean;skillsDisabled?:boolean;permissionDisabled?:boolean;onPermissionChange?(permission:'default'|'full'):Promise<void>;permissionScope?:string;onModelChange?(value:ComposerOptions):Promise<void>;previousProviderIds?:string[];modelDisabled?:boolean;modelPending?:boolean;openSettings?(section:string):void;previousProviderId?:string;previousBaseUrl?:string}){
 const confirm=useConfirm();
 const permissionTrigger=useRef<HTMLButtonElement>(null);
 const {skills,error:skillsError}=useSkills();
 const [menu,setMenu]=useState(''),[query,setQuery]=useState(''),[error,setError]=useState('');
 useEffect(()=>{setMenu(current=>(current==='models'?modelDisabled:current==='permission'?permissionDisabled:disabled)?'':current);},[disabled,modelDisabled,permissionDisabled]);
 const separatePickers=['win32','linux'].includes(window.desktop?.platform||'');
 const select=async(kind?:'file'|'folder')=>{try{if(!window.desktop?.selectAttachments)throw new Error(t('请在桌面应用中添加文件和文件夹'));const files=await window.desktop.selectAttachments(kind);onChange({...value,attachments:[...(value.attachments||[]),...files].filter((f,i,a)=>a.findIndex(x=>x.path===f.path)===i)});setError('');setMenu('');}catch(e){setError((e as Error).message);}};
 return <div className="composer-options">

  {error&&<ComposerErrorNotice message={error} dismiss={()=>setError('')}/>}
  <div className="composer-option-row min-h-8">
   <Popover open={menu==='add'||menu==='skills'} onOpenChange={open=>{setMenu(open?'add':'');if(open)setQuery('');}}>
    <PopoverTrigger render={<InputGroupButton variant="outline" size="icon-sm" className="rounded-full" disabled={disabled} aria-label={t(menu==='add'||menu==='skills'?'关闭添加菜单':'添加内容')}/>}>{menu==='add'||menu==='skills'?<X/>:<Plus/>}</PopoverTrigger>
    <PopoverContent className={popupLayout} side="top" align="start" sideOffset={8} aria-label={t('添加内容')}>
     <PopoverTitle className="sr-only">{t('添加内容')}</PopoverTitle>
     {menu==='skills'?<><Command><CommandInput autoFocus aria-label={t('搜索技能')} placeholder={t('搜索技能')} value={query} onValueChange={setQuery}/><CommandList aria-label={t('技能')}><CommandEmpty>{t('未找到匹配的技能')}</CommandEmpty><CommandGroup heading={t('仅对本次请求指定使用')}>{skills.filter(c=>c.enabled).map(c=><CommandItem key={c.id} value={c.id} keywords={[c.name,c.description]} data-checked={value.selectedSkillIds?.includes(c.id)||false} disabled={!value.selectedSkillIds?.includes(c.id)&&(value.selectedSkillIds?.length||0)>=20} onSelect={()=>{const selected=value.selectedSkillIds||[];onChange({...value,selectedSkillIds:selected.includes(c.id)?selected.filter(id=>id!==c.id):[...selected,c.id]});}}><span className="min-w-0 flex-1 break-words">{c.name}<span className="block text-xs text-muted-foreground line-clamp-2">{c.description}</span></span></CommandItem>)}</CommandGroup></CommandList></Command>{skillsError&&<ComposerErrorNotice message={skillsError}/>}{!skills.some(c=>c.enabled)&&<PopoverDescription>{t('暂无已启用的技能。请到“技能与扩展”安装或启用。')}</PopoverDescription>}</>:<><Button variant="ghost" className="justify-start" onClick={()=>void select(separatePickers?'file':undefined)}><ImageIcon/>{t('添加图片或文件')}</Button>{separatePickers&&<Button variant="ghost" className="justify-start" onClick={()=>void select('folder')}><Folder/>{t('选择文件夹')}</Button>}<Button variant="ghost" className="justify-start" disabled={skillsDisabled} onClick={()=>setMenu('skills')}><Sparkles/>{t('技能')}</Button>{onOpenOffice&&<Button variant="ghost" className="justify-start" onClick={()=>{setMenu('');onOpenOffice();}}><Monitor/>{t('手动控制窗口')}</Button>}</>}
    </PopoverContent>
   </Popover>
   <div className="permission-feedback relative flex min-w-0 items-center"><Popover open={menu==='permission'} onOpenChange={open=>setMenu(open?'permission':'')}>
    <PopoverTrigger render={<Button type="button" variant="ghost" size="sm" className="composer-permission @max-[480px]/composer:size-7 @max-[480px]/composer:px-0" disabled={permissionDisabled} ref={permissionTrigger} aria-label={t(value.permission==='full'?'完全访问':'默认权限')} title={t(value.permission==='full'?'完全访问':'默认权限')}/> }><ShieldCheck/><span className="@max-[480px]/composer:hidden">{t(value.permission==='full'?'完全访问':'默认权限')}</span><ChevronDown className="@max-[480px]/composer:hidden"/></PopoverTrigger>
    <PopoverContent className={popupLayout} side="top" align="start" sideOffset={8} aria-label={t('权限模式')}>
     <div className="flex flex-col gap-1 px-1"><PopoverTitle className="m-0 text-sm leading-snug">{t('权限模式')}</PopoverTitle><PopoverDescription className="m-0 text-xs leading-relaxed">{t('选择此任务的执行权限。')}</PopoverDescription></div>
     <ToggleGroup orientation="vertical" className="w-full" value={[value.permission==='full'?'full':'default']} disabled={permissionDisabled} onValueChange={async values=>{const permission=values[0];if(!permission||permission===value.permission||permission==='default'&&value.permission!=='full')return;if(permission==='full'){setMenu('');if(!await confirm({title:t('允许完全访问'),description:(permissionScope?permissionScope+'\n':'')+t('允许当前任务完全访问？AI 可以修改文件和执行命令，无需逐次批准。'),action:t('允许完全访问'),returnFocus:permissionTrigger.current}))return;}setMenu('');try{if(onPermissionChange)await onPermissionChange(permission==='full'?'full':'default');else onChange({...value,permission:permission==='full'?'full':'default'});setError('');}catch(e){setError((e as Error).message);}}} aria-label={t('权限模式')}>
      {(['default','full'] as const).map(permission=><ToggleGroupItem key={permission} value={permission} aria-label={t(permission==='full'?'完全访问':'默认权限')} className="h-auto min-h-16 w-full items-start justify-start gap-3 whitespace-normal px-3 py-2.5"><span className="flex min-w-0 flex-1 flex-col gap-1 text-left"><span>{t(permission==='full'?'完全访问':'默认权限')}</span><span className="text-xs font-normal leading-relaxed text-muted-foreground">{t(permission==='full'?'可修改文件和执行命令，无需逐次批准。':'读取文件；修改文件或提升权限时请求批准。')}</span></span><Check className={cn('mt-0.5 size-4 shrink-0',{'invisible':(value.permission==='full')!==(permission==='full')})}/></ToggleGroupItem>)}
     </ToggleGroup>
    </PopoverContent>
   </Popover>
   <PermissionStatus value={permissionChange} inline/></div>
   <div className="composer-model-anchor relative flex min-w-0 items-center">
    <ModelPicker buttonRef={modelButtonRef} catalog={catalog} previousProviderIds={previousProviderIds} value={value} onChange={onModelChange||onChange} disabled={modelDisabled} pending={modelPending} openSettings={openSettings} previousProviderId={previousProviderId} previousBaseUrl={previousBaseUrl}/>
    <ModelStatus value={modelChange} inline/>
   </div>
  </div>
 </div>;
}

function imageRank(provider:ProviderCatalog['providers'][number],model:string){
 const capability=provider.modelImageInputs?.[model];
 return capability==='supported'?0:capability==='unsupported'?2:1;
}

// Shared by ordinary task and space discussion composers.
export function ModelPicker({buttonRef,catalog,value,onChange,disabled,pending=false,openSettings,previousProviderId,previousProviderIds,previousBaseUrl}:{buttonRef?:RefObject<HTMLButtonElement|null>;catalog:ProviderCatalog;value:ComposerOptions;onChange(value:ComposerOptions):void|Promise<void>;previousProviderIds?:string[];disabled?:boolean;pending?:boolean;openSettings?:(section:string)=>void;previousProviderId?:string;previousBaseUrl?:string}){
 const confirm=useConfirm(),localTrigger=useRef<HTMLButtonElement>(null);
 const modelTrigger=buttonRef||localTrigger;
 const withImages=value.attachments?.some(isImageAttachment);
 const [open,setOpen]=useState(false),[modelError,setModelError]=useState('');
 useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
 const selectModel=async(provider:ProviderCatalog['providers'][number],model:string)=>{
  setModelError('');
  const crossing=!!(previousProviderIds?.some(id=>id!==provider.id)||
   previousProviderId&&previousProviderId!==provider.id||previousBaseUrl&&previousBaseUrl!==provider.baseUrl);
  setOpen(false);
  if(crossing&&!await confirm({...modelServiceConfirmation(provider),returnFocus:modelTrigger.current}))return;
  try{
   await onChange({...value,providerId:provider.id,model,followDefaultProvider:false,confirmProviderChange:crossing,
    confirmedProviderBaseUrl:crossing?provider.baseUrl:undefined});
  }catch(error){setModelError(composerError(error));}
 };
 return (<>{modelError&&<ComposerErrorNotice message={modelError} dismiss={()=>setModelError('')}/>}<Popover open={open} onOpenChange={setOpen}>
     <PopoverTrigger render={<Button type="button" variant="ghost" size="sm" className="max-w-full" disabled={disabled} aria-label={t('选择模型')} ref={modelTrigger}/> }><span className="composer-model-name min-w-0 truncate">{value.model||t('选择模型')}</span>{pending&&<span className="text-xs text-muted-foreground">{t('下一轮')}</span>}<ChevronDown/></PopoverTrigger>
     <PopoverContent className={popupLayout} side="top" align="end" sideOffset={8} aria-label={t('模型列表')}>
      <PopoverTitle className="sr-only">{t('模型列表')}</PopoverTitle>
      <Command>
       <CommandInput aria-label={t('搜索模型')} placeholder={t('搜索模型')}/>
       <CommandList aria-label={t('模型列表')}>
        <CommandEmpty>{t('未找到匹配的模型')}</CommandEmpty>
        {catalog.providers.map(provider=>{
         const models=provider.models||[provider.model];
         const ordered=withImages?[...models].sort((a,b)=>imageRank(provider,a)-imageRank(provider,b)):models;
         return <CommandGroup key={provider.id} heading={provider.name}>{ordered.map(model=>{
          const capability=provider.modelImageInputs?.[model];
          const label=t(capability==='unsupported'?'仅文字':capability==='supported'?'支持图片':'默认可发图');
          return <CommandItem key={model} value={provider.id+':'+model} keywords={[provider.name||provider.id||provider.baseUrl,model]}
           aria-label={model+' '+provider.name} aria-description={withImages||capability==='supported'?label:undefined}
           data-checked={value.providerId===provider.id&&value.model===model} onSelect={()=>void selectModel(provider,model)}>
           <span className="min-w-0 break-all">{model}</span>
           {withImages?<span className="ml-auto shrink-0 text-xs text-muted-foreground">{label}</span>
            :capability==='supported'&&<span className="text-muted-foreground" title={label}><ImageIcon aria-hidden="true" className="size-3.5"/></span>}
          </CommandItem>;
         })}</CommandGroup>;
        })}
       </CommandList>
      </Command>
      {!catalog.providers.length&&<PopoverDescription>{t('尚未配置模型服务')}</PopoverDescription>}{openSettings&&<Button variant="ghost" size="sm" onClick={()=>{setOpen(false);openSettings('providers');}}>{t('配置模型服务')}</Button>}
     </PopoverContent>
    </Popover></>);
}
