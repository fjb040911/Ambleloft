'use strict';
// Evidence belongs to the run, never to the capability grant or its fingerprint.
// Only retain display metadata and aggregate outcomes of allowlisted operations.
function describe(item, skills, operations, description) {
 const labels = new Map((item.manifest.operations || []).map(op=>[op.id,op.title]));
 return {
  extensionId:item.id, version:item.manifest.version, skills,
  ...(typeof description==='string'&&description.trim()?{description:description.slice(0,500)}:{}),
  operations:[...new Set(operations)].map(id=>({
   id, title:typeof labels.get(id)==='string'?labels.get(id):id, returned:0, failed:0
  }))
 };
}
async function observe(activity, operation, invoke, publish) {
 const row=activity?.operations.find(o=>o.id===operation);
 if(!row)return invoke();
 let result;
 try {result=await invoke();}
 catch(error){row.failed++;publish();throw error;}
 // A normal return may contain a negative preflight or a user confirmation request.
 if(result?.isError||result?.ok===false)row.failed++;else row.returned++;
 publish();
 return result;
}
module.exports={describe,observe};
