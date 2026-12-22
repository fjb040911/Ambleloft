import {Badge} from './components/ui/badge';
import {Item,ItemContent,ItemDescription,ItemGroup,ItemTitle} from './components/ui/item';

type Metric={label:string;value:string|number;unit?:string;tone?:string};

// A partial final row shares the remaining width. Values remain selectable
// and wrap inside their own item, including paths without break opportunities.
export default function ExtensionMetrics({entries,compact=false}:{entries:Metric[];compact?:boolean}){
 if(!entries.length)return null;
 return <ItemGroup className="w-full min-w-0 flex-row flex-wrap gap-2 [overflow-wrap:anywhere]">
  {entries.map(({label,value,unit,tone},i)=>
   <Item key={i} variant="muted" size={compact?'xs':'sm'} className="min-w-0 flex-[1_1_11rem] items-start">
    <ItemContent className="min-w-0">
     <ItemDescription className="line-clamp-none">{label}</ItemDescription>
     <ItemTitle className="line-clamp-none block w-full whitespace-pre-wrap tabular-nums">
      {tone==='good'||tone==='warn'
       ?<Badge variant={tone==='good'?'success':'warning'} className="h-auto min-h-5 max-w-full whitespace-normal">{value}</Badge>
       :value}{unit&&' '+unit}
     </ItemTitle>
    </ItemContent>
   </Item>)}
 </ItemGroup>;
}
