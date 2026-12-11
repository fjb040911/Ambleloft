import {Button} from './components/ui/button';
import {t} from './i18n';
import ChatAttachments from './ChatAttachments';
import type {ComposerOptions} from './ComposerControls';

export default function ComposerAttachments({value,onChange,disabled,blocked,chooseModel}:{
 value:ComposerOptions;
 onChange(value:ComposerOptions):void;
 disabled?:boolean;
 blocked?:boolean;
 chooseModel?():void;
}){
 return <>
  <ChatAttachments compact files={value.attachments||[]} disabled={disabled}
   onRemove={path=>onChange({...value,attachments:value.attachments?.filter(file=>file.path!==path)})}/>
  {blocked&&<div role="status" className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
   {t(chooseModel?'当前模型仅支持文字。':'专家讨论仅支持文字，请移除附件。')}
   {chooseModel&&<Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={chooseModel}>{t('选择可读图模型')}</Button>}
  </div>}
 </>;
}
