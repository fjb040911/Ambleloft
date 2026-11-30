import type {Root,RootContent,Parent,PhrasingContent} from 'mdast';

// Match paths in prose conservatively. Markdown links and backticks also support
// spaces in filenames. Never rewrite code blocks, web links, or link labels.
const plainPath=/(?<![^\s（(【\[])((?:(?:[A-Za-z]:[\\/]|\.\.?[\\/]|\/)|(?:[\p{L}\p{N}_@.-]+[\\/]))(?:[\p{L}\p{N}_.@+~-]+[\\/])*[\p{L}\p{N}_.@+~-]+\.[A-Za-z0-9]{1,12}(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)?)(?=$|[\s,.;:!?，。；：！？）)】\]])/gu;
const codePath=/^(?![a-z][a-z\d+.-]*:\/\/)(?!\/\/)(?!.*[\n\r<>"|*?])(?:[a-z]:[\\/]|\.?\.?[\\/])?(?:[^\\/]+[\\/])*[^\\/]+\.[a-z\d]{1,12}(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)?$/i;
// An isolated dotted identifier (e.g. process.env) can also be code.
const filename=/\.(?:[cm]?[jt]sx?|py|rs|go|c|cpp|h|hpp|java|kt|swift|rb|sh|ps1|vue|css|scss|html?|sql|ya?ml|toml|jsonc?|xml|ini|mdx?|txt|log|csv|tsv|pdf|docx?|xlsx?|pptx?|png|jpe?g|gif|webp|svg|zip)(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)?$/i;
const link=(value:string,child:PhrasingContent):PhrasingContent=>({type:'link',url:value.replaceAll('\\','/').replaceAll('%','%25'),children:[child]});

export function remarkChatFileLinks(){
 return (root:Root)=>{
  function walk(parent:Parent){
   const next:RootContent[]=[];
   for(const node of parent.children){
    if(node.type==='inlineCode'&&node.value.length<=4096&&codePath.test(node.value)&&(/[\\/]/.test(node.value)||filename.test(node.value))&&!/^\s|\s$/.test(node.value)){
     next.push(link(node.value,node));
    }else if(node.type==='text'){
     let start=0;
     for(const match of node.value.matchAll(plainPath)){
      if(match.index>start)next.push({type:'text',value:node.value.slice(start,match.index)});
      next.push(link(match[0],{type:'text',value:match[0]}));start=match.index+match[0].length;
     }
     if(start<node.value.length)next.push({type:'text',value:node.value.slice(start)});
    }else{
     if('children' in node&&node.type!=='link'&&node.type!=='linkReference')walk(node);
     next.push(node);
    }
   }
   parent.children=next;
  }
  walk(root);
 };
}
