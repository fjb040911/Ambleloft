const test=require('node:test');
const assert=require('node:assert/strict');
const {projectContext}=require('../core/extensions/project-context.cjs');
function fixture(){
 const spec={title:'Lab',resource:'Remote',directory:'lab.list',status:'lab.status',link:'lab.link',unlink:'lab.unlink'};
 const item={id:'lab',kind:'package',enabled:true,trusted:true,active:'abc',generation:1,manifest:{contributes:{home:{},projectContext:spec}}};
 const run={id:'r',conversationId:'test',projectId:'p'};
 const calls=[];
 const env={service:{items:[item]},workspace:{read:async()=>({projects:[{id:'p'},{id:'q'}]})},runtime:{runs:[run]},
  taskApps:{priorSurfaceOperations:()=>['lab.old']},owner:{id:1},pageHost:{allowed:()=>true,contexts:new Map()},
  router:{invoke:async(id,args,context)=>{
   calls.push({id,args,context});
   return {ok:true,value:{result:JSON.stringify(id==='lab.status'?{state:'ready',status:'ok'}:{changed:true})}};
  }}};
 const request=(args={})=>projectContext(env,{projectId:'p',action:'status',extensionId:'lab',revision:'abc',...args});
 return {request,calls,item,run,env};
}
test('project context derives task identity and forwards only approved fields',async()=>{
 const {request,calls}=fixture();
 await request({runId:'r',task:{ref:'spoof'},operationId:'lab.link',inspect:true});
 const call=calls[0];
 assert.equal(call.id,'lab.status');
 assert.deepEqual(call.args,{projectId:'p',inspect:true});
 assert.match(call.context.task.ref,/^[a-f0-9]{64}$/);
 assert.deepEqual(call.context.task.priorSurfaceOperations,['lab.old']);
 assert.equal(call.context.canUseProject('q'),false);
 await request({action:'link',bindingVersion:'1',targetProject:'Alpha',task:{ref:'spoof'}});
 assert.equal(calls[1].id,'lab.link');
 assert.equal(calls[1].context.task,undefined);
 assert.equal(calls[1].context.caller,'page');
});
test('foreign tasks, removed projects, stale versions and inactive extensions are refused',async()=>{
 const {request,item,run,calls,env}=fixture();
 for(const args of [{projectId:'q',runId:'r'},{revision:'xyz'},{projectId:'absent'},{action:'link',runId:'r'},{action:'__proto__'}])
   await assert.rejects(request(args),/FORBIDDEN/);
 run.archivedAt='today';await assert.rejects(request({runId:'r'}),/FORBIDDEN/);
 item.enabled=false;await assert.rejects(request(),/FORBIDDEN/);
 item.enabled=true;env.pageHost.allowed=()=>false;await assert.rejects(request(),/FORBIDDEN/);
 assert.equal(calls.length,0);
});
test('invalid provider data and invalidation during the request are rejected',async()=>{
 const {request,env,item}=fixture();
 env.router.invoke=async()=>({ok:true,value:{result:'{"state":"ready","status":"ok","details":[{}]}'}});
 await assert.rejects(request(),/FORBIDDEN/);
 env.router.invoke=async()=>{item.generation++;return {ok:true,value:{result:'{"state":"ready","status":"ok"}'}}};
 await assert.rejects(request(),/FORBIDDEN/);
});
