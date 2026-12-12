import {lazy,memo,Suspense,type ComponentProps} from 'react';
import {preserveMarkdownPosition} from './turn-scroll-anchor';

let parserReady=false;
const MarkdownContent=lazy(async()=>{
 const module=await import('./MarkdownContent');
 parserReady=true;
 return module;
});
function previewRef(node:HTMLDivElement|null){
 if(node)return ()=>{if(parserReady)preserveMarkdownPosition(node);};
}

// Match the rendered paragraph spacing while the parser loads. Counting every
// blank line as a full line can shrink a long transcript past the reader's scrollTop.
function MarkdownPreview({text}:{text:string}){
 const paragraphs=text.split(/\r?\n(?:[ \t]*\r?\n)+/);
 return <div ref={previewRef} className="markdown">{paragraphs.map((paragraph,index)=>
  paragraph&&<p key={index} className="whitespace-pre-wrap">{paragraph}</p>
 )}</div>;
}

export default memo(function Markdown(props:ComponentProps<typeof MarkdownContent>){
 return <Suspense fallback={<MarkdownPreview text={props.text}/>}><MarkdownContent {...props}/></Suspense>;
});
