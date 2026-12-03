import {FieldSet, FieldLegend} from './components/ui/field';
import {NativeSelect, NativeSelectOption} from './components/ui/native-select';
import {FormField, useCopy} from './WorkforceInputs';
import type {PackageDefinition} from './workforce-types';

export default function PlanBranchEditor({node,definitions,change}:{
 node:PackageDefinition; definitions:PackageDefinition[]; change(patch:Partial<PackageDefinition>):void;
}){
 const L=useCopy(), children=definitions.filter(child=>child.dependencies.includes(node.id));
 if(!children.length&&node.dependencies.length<2)return null;
 function setEdge(targetId:string,label:string|null|undefined){
  const branches=(node.branches||[]).filter(edge=>edge.targetId!==targetId);
  if(label!==undefined)branches.push({targetId,label});
  change({branches:branches.length?branches:undefined});
 }
 return <FieldSet><FieldLegend>{L('条件分支与汇合','Branch routing and joins')}</FieldLegend>
  {children.map(child=>{
   const edge=node.branches?.find(candidate=>candidate.targetId===child.id);
   return <div key={child.id}><label>{child.title}
    <NativeSelect value={!edge?'always':edge.label===null?'fallback':'label'} onChange={e=>setEdge(child.id,e.target.value==='always'?undefined:e.target.value==='fallback'?null:'')}>
     <NativeSelectOption value="always">{L('总是执行','Always run')}</NativeSelectOption>
     <NativeSelectOption value="label">{L('匹配标签','Match label')}</NativeSelectOption>
     <NativeSelectOption value="fallback">{L('无标签匹配时执行','Fallback')}</NativeSelectOption>
    </NativeSelect></label>
    {edge&&edge.label!==null&&<FormField label={child.title+L('的路由标签',' route label')} value={edge.label} maxLength={80} onChange={v=>setEdge(child.id,v)}/>}
   </div>;
  })}
  {!!node.branches?.length&&<p>{L('本节点单独提交路由回执，正文按原格式交付。通过验收后才执行命中的路径。','Submit the route separately and preserve the delivery format. Selected paths run after acceptance.')}</p>}
  {node.dependencies.length>=2&&<label>{L('汇合规则','Join rule')}<NativeSelect value={node.joinRule||'all'} onChange={e=>change({joinRule:e.target.value==='selected'?'selected':undefined})}>
   <NativeSelectOption value="all">{L('所有前置路径均通过','All paths accepted')}</NativeSelectOption>
   <NativeSelectOption value="selected">{L('已选路径全部通过，至少一条','All selected paths accepted, at least one')}</NativeSelectOption>
  </NativeSelect></label>}
 </FieldSet>;
}
