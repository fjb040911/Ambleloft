import type {ReactElement} from 'react';
import type {LucideIcon} from 'lucide-react';
import {X} from 'lucide-react';
import {Button} from './components/ui/button';
import {t} from './i18n';

// The label and dismiss button are siblings so keyboard users can inspect without removing.
export function WorkspaceChip({icon:Icon,title,label=title,disabled,remove,trigger}:{
 icon:LucideIcon;title:string;label?:string;disabled?:boolean;remove():void;
 trigger?:(button:ReactElement)=>ReactElement;
}){
 const content=<><Icon className="size-3.5 shrink-0 text-muted-foreground"/><span className="truncate">{title}</span></>;
 return <span className="inline-flex h-7 min-w-0 max-w-full items-center rounded-lg bg-secondary text-xs text-secondary-foreground">
  {trigger?trigger(<Button variant="ghost" size="sm" type="button" className="h-7 min-w-0 gap-1.5 px-2 text-xs"
    disabled={disabled} title={title} aria-label={label}>{content}</Button>):
    <span className="flex min-w-0 items-center gap-1.5 px-2" title={title}>{content}</span>}
  <Button type="button" variant="ghost" size="icon-sm" className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
   disabled={disabled} aria-label={t('移除')+' · '+title} onClick={remove}><X className="size-3.5"/></Button>
 </span>;
}
