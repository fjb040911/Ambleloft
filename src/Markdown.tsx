import {memo,useEffect,useState,type ComponentProps} from 'react';
import type MarkdownContent from './MarkdownContent';

type Renderer=typeof MarkdownContent;
let renderer:Renderer|undefined;
let loading:Promise<Renderer>|undefined;

export default memo(function Markdown(props:ComponentProps<Renderer>){
 const [content,setContent]=useState(()=>renderer);
 const [error,setError]=useState<Error>();
 useEffect(()=>{
  if(content)return;
  let mounted=true;
  loading??=import('./MarkdownContent').then(module=>renderer=module.default);
  loading.then(result=>{if(mounted)setContent(()=>result);},reason=>{if(mounted)setError(reason);});
  return ()=>{mounted=false;};
 },[content]);
 if(error)throw error;
 // A newly mounted history row needs synchronous geometry while the shared
 // parser loads, including when React renders the virtual range in a transition.
 const Content=content;
 return Content?<Content {...props}/>:<div className="markdown whitespace-pre-wrap">{props.text}</div>;
});
