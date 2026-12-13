const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {Database}=require('../electron/database.cjs');
const {ExtensionService}=require('../core/extensions/service.cjs');
const {AutomationService}=require('../core/automation/service.cjs');
const {ProjectInsightsService}=require('../core/project-insights/service.cjs');
const {record}=require('../core/project-insights/usage.cjs');
const id='fixture.insights';
const manifest={specVersion:'1.0-draft',publisher:'fixture',name:'insights',version:'1.0.0',displayName:'Insights',engines:{api:'1'},main:'main.cjs',permissions:['conversations.read','background.jobs','project.activity.read','project.usage.read','project.summaries.generate'].map(capability=>({capability,scope:'project'}))};
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'insights-'));let db=new Database(root);await db.call('ready');
 const extensions=new ExtensionService(db,{directory:root});await extensions.initialize();
 await db.call('patchWorkspace',{changes:['p','q'].map(id=>({kind:'project',action:'put',id,expectedRevision:null,value:{id,name:id,path:root,createdAt:'today'}}))});
 await extensions.change({action:'stage',id,revision:{id,digest:'digest',relativePath:'unused',manifest}});await extensions.change({action:'commit',id,digest:'digest'});
 await extensions.setGrants(id,manifest.permissions.map(p=>({capability:p.capability,resource:'project:p'})));
 const providers={list:async()=>({providers:[{id:'provider',models:['model']}]}),secret:async()=>({id:'provider',model:'model',baseUrl:'https://model.invalid'})};
 const automation=new AutomationService({database:db,extensions,providers,generate:async()=>({items:[{text:'Implemented a test fixture',sourceIndexes:[0]}]})});automation.tick=()=>{};extensions.automation=automation;
 const insights=new ProjectInsightsService({database:db,automation,providers});extensions.projectInsights=insights;
 const f={root,extensions,automation,insights,providers,get db(){return db;},get context(){return {id,generation:extensions.items[0].generation};},list:kind=>insights.forExtension(f.context,kind+'.list',f.query),query:{projectId:'p',from:new Date(Date.now()-86400000).toISOString(),to:new Date(Date.now()+86400000).toISOString(),timezone:'Asia/Shanghai',limit:1}};
 f.policy=()=>automation.manage({id,action:'policy',policy:{paused:false,providerId:'provider',model:'model',dailyLimit:100}});
 f.commit=async(n=1,custom)=>{const runs=Array.from({length:n},(_,i)=>({id:'run'+i,projectId:'p',status:i%2?'interrupted':'completed',terminalTurnId:'turn',messages:custom||[{id:'turn',role:'user',text:'private path /home/user/file secret source'},{id:'answer',role:'assistant',phase:'final_answer',text:'Test result'}]}));await db.call('saveRuns',runs);return (await db.call('readRuns')).map(run=>({conversationId:run.conversationId,turnId:'turn',version:1}));};
 f.insight=(method,params)=>insights.forExtension(f.context,method,{projectId:'p',...params});
 f.read=(ref,page=0)=>f.insight('conversations.readPage',{...ref,page});
 f.submit=(refs,requestKey='request',sample=[{text:'Authorized source'}])=>f.insight('modelJobs.submit',{sourceRefs:refs,input:sample,requestKey,prompt:'Synthetic test; organize supplied notes.',outputSchema:{type:'object',properties:{items:{type:'array',items:{type:'string',maxLength:400},maxItems:20}},required:['items'],additionalProperties:false}});
 f.restart=async()=>{await db.close();db=new Database(root);await db.call('ready');extensions.database=db;automation.database=db;insights.database=db;await db.call('automationRecover');};
 t.after(async()=>{await extensions.shutdown();await db.close();await fs.rm(root,{recursive:true,force:true});});return f;
}
test('activity is content-free, includes interruption, stable paginated and rechecks project grants',async t=>{
 const f=await fixture(t);await f.commit(2);const page=await f.list('activity');assert.equal(page.items.length,1);assert.ok(page.nextCursor);assert.ok(!JSON.stringify(page).includes('/home/user'));assert.equal(page.items[0].sourceAvailability,'available');
 const next=await f.insights.forExtension(f.context,'activity.list',{...f.query,cursor:page.nextCursor});assert.equal(next.items.length,1);assert.notEqual(next.items[0].id,page.items[0].id);assert.equal(next.nextCursor,null);
 await assert.rejects(f.insights.forExtension(f.context,'activity.list',{...f.query,projectId:'q',cursor:page.nextCursor}),/FORBIDDEN/);
 await assert.rejects(f.insights.forExtension(f.context,'activity.list',{...f.query,from:'bad'}),/INVALID_ARGUMENT/);
 await f.extensions.setGrants(id,[]);await assert.rejects(f.list('activity'),/FORBIDDEN/);
});
test('usage unknown != zero; attempts are independent; repeated final is idempotent and restart preserves rows',async t=>{
 const f=await fixture(t),base={id:'request:0',hostRequestId:'request',projectId:'p',startedAt:new Date().toISOString(),status:'succeeded',model:'m',purpose:'development'};
 const row=record({...base,usage:{prompt_tokens:0,completion_tokens:3,total_tokens:3},prompt:'secret'});
 await f.db.call('insightsRecordUsage',row);await f.db.call('insightsRecordUsage',row);
 await f.db.call('insightsRecordUsage',record({...base,id:'request:1',attempt:1,status:'running'}));await f.restart();
 const first=await f.list('usage');assert.equal(first.items[0].counts.input,0);assert.equal(first.items[0].revision,1);assert.ok(!JSON.stringify(first).includes('secret'));
 const next=await f.insights.forExtension(f.context,'usage.list',{...f.query,cursor:first.nextCursor});assert.equal(next.items[0].counts.input,null);assert.equal(next.items[0].quality,'unknown');assert.equal(next.items[0].status,'unknown');
 await assert.rejects(f.db.call('insightsRecordUsage',{...row,projectId:'q'}),/CONFLICT/);
});
test('generic model jobs require opt-in, deduplicate submissions and reject cross-project or revoked access',async t=>{
 const f=await fixture(t),refs=await f.commit();await assert.rejects(f.submit(refs),/INTERACTION_REQUIRED/);await f.policy();
 await assert.rejects(f.insight('summaries.prepare',{}),/UNSUPPORTED/);
 const policy=await f.insight('modelJobs.policy',{});assert.equal(policy.contractVersion,1);assert.equal(policy.maxInputBytes,32768);
 const first=await f.submit(refs);assert.equal(first.status,'queued');assert.equal((await f.submit(refs)).id,first.id);
 await assert.rejects(f.submit(refs,'request',[{text:'Different intent'}]),/CONFLICT/);
 await assert.rejects(f.insight('modelJobs.get',{projectId:'q',id:first.id}),/FORBIDDEN/);
 await assert.rejects(f.insight('conversations.readPage',{...refs[0],projectId:'q'}),/NOT_FOUND/);
 await f.extensions.setGrants(id,manifest.permissions.filter(p=>p.capability!=='project.summaries.generate').map(p=>({capability:p.capability,resource:'project:p'})));
 assert.equal(await f.db.call('automationNextJob'),null);
 await assert.rejects(f.insight('modelJobs.get',{id:first.id}),/FORBIDDEN/);
});
test('queued model cancellation is definite and running cancellation is unknown',async t=>{
 const f=await fixture(t),refs=await f.commit();await f.policy();
 const queued=await f.submit(refs,'queued');
 assert.equal((await f.insight('modelJobs.cancel',{id:queued.id})).status,'cancelled');
 const first=await f.submit(refs,'running');await f.db.call('automationStartJob',{id:first.id});
 assert.equal((await f.insight('modelJobs.cancel',{id:first.id})).status,'unknown');
 await f.db.call('automationFinishJob',{id:first.id,status:'succeeded',result:{items:[]}});
 assert.equal((await f.insight('modelJobs.get',{id:first.id})).status,'unknown');
});
test('structured provider reports each actual HTTP attempt and raw unknown usage separately',async()=>{
 const {generate}=require('../core/automation/provider.cjs');const original=global.fetch;const events=[];let calls=0;
 try{global.fetch=async()=>{calls++;return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:calls===1?'not json':'{"ok":true}'}}],usage:{prompt_tokens:12,completion_tokens:2,total_tokens:14},id:'upstream-id'}),{headers:{'content-type':'application/json'}});};
 await generate({baseUrl:'https://example.invalid/v1',model:'m',protocol:'chat'},{input:[],prompt:'test',repairInvalidOutput:true,outputSchema:{type:'object',properties:{ok:{type:'boolean'}},required:['ok']},observeUsage:e=>events.push(e)},new AbortController().signal);
 assert.equal(calls,2);assert.equal(events.length,4);assert.equal(events[0].hostRequestId,events[2].hostRequestId);assert.notEqual(events[0].id,events[2].id);assert.equal(events[2].attempt,1);assert.equal(events[0].status,'running');assert.equal(events[1].usage.prompt_tokens,12);assert.equal(events[1].providerRequestId,'upstream-id');assert.equal(events[0].id,events[1].id);
 }finally{global.fetch=original;}
});

test('cursor tampering is rejected and expired source metadata cannot resurrect frozen text',async t=>{
 const f=await fixture(t),refs=await f.commit(2);await f.policy();const page=await f.list('activity');const cursor=JSON.parse(Buffer.from(page.nextCursor,'base64url').toString());cursor.watermark+=10;
 await assert.rejects(f.insights.forExtension(f.context,'activity.list',{...f.query,cursor:Buffer.from(JSON.stringify(cursor)).toString('base64url')}),/INVALID_ARGUMENT/);
 await f.db.call('automationNextEvent',{now:Date.now()+8*86400000});assert.equal((await f.list('activity')).items[0].sourceAvailability,'expired');await assert.rejects(f.read(refs[0]),/NOT_FOUND|SOURCE_EXPIRED/);
});

test('real Chat bridge records correction attempts independently and never promotes adapter zero to observed usage',async t=>{
 const http=require('node:http'),{startChatBridge}=require('../electron/chat-bridge.cjs');let calls=0;const events=[];
 const upstream=http.createServer(async(req,res)=>{for await(const _part of req){}calls++;const tool=calls===1?'invented':'known';res.writeHead(200,{'Content-Type':'text/event-stream'});const chunks=[{id:'upstream-'+calls,choices:[{delta:{tool_calls:[{index:0,id:'call',function:{name:tool,arguments:'{}'}}]},finish_reason:'tool_calls'}]},...(calls===1?[{choices:[],usage:{prompt_tokens:5,completion_tokens:2,total_tokens:7}}]:[])];res.end(chunks.map(c=>'data: '+JSON.stringify(c)+'\n\n').join('')+'data: [DONE]\n\n');});
 await new Promise(r=>upstream.listen(0,'127.0.0.1',r));const bridge=await startChatBridge({baseUrl:'http://127.0.0.1:'+upstream.address().port,model:'fixture',protocol:'chat'},'fixture',false,()=>{},e=>events.push(e));t.after(()=>{bridge.close();upstream.closeAllConnections();upstream.close();});
 const response=await fetch(bridge.config.baseUrl+'/responses',{method:'POST',headers:{Authorization:'Bearer '+bridge.config.apiKey,'Content-Type':'application/json','x-codex-parent-thread-id':'parent'},body:JSON.stringify({model:'fixture',input:[],tools:[{type:'function',name:'known',parameters:{type:'object'}}]})});await response.text();
 assert.equal(calls,2);const final=events.filter(e=>e.status!=='running');assert.equal(final.length,2);assert.notEqual(final[0].id,final[1].id);assert.equal(final[0].hostRequestId,final[1].hostRequestId);assert.equal(final[0].usage.prompt_tokens,5);assert.equal(final[1].usage,null);assert.equal(final[0].origin,'subagent');
});

function withFixtureDb(f,callback){
 const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(f.db.file);try{return callback(db);}finally{db.close();}
}
async function allMessages(f,ref){
 const all=[];let page=0;
 do{const value=await f.read(ref,page);assert.equal(value.version,1);assert.equal(value.source.projectId,'p');assert.equal(value.source.turnId,ref.turnId);assert.ok(Date.parse(value.source.occurredAt));assert.ok(Buffer.byteLength(JSON.stringify(value.messages))<=12288);all.push(...value.messages);page=value.nextPage;}while(page!==null);return all;
}
test('conversation projection denies unmarked fragments; excludes reasoning, tool and attachments even for paged and older snapshots',async t=>{
 const f=await fixture(t),messages=[
  {id:'turn',role:'user',text:'USER_VISIBLE',attachments:[{name:'ATTACHMENT_SECRET',text:'ATTACHMENT_SECRET'}]},
  {id:'legacy',role:'assistant',text:'UNMARKED_SECRET'},
  {id:'commentary',role:'assistant',phase:'commentary',text:'COMMENTARY_SECRET'},
  {id:'internal',role:'assistant',kind:'reasoning',phase:'final_answer',text:'REASONING_SECRET'},
  {id:'tool',role:'tool',text:'TOOL_SECRET'},
  {id:'answer',role:'assistant',phase:'final_answer',text:'<think>TAG_SECRET</think>FINAL_VISIBLE'},
 ];
 let [ref]=await f.commit(1,messages);
 assert.deepEqual((await f.read(ref)).messages,[{role:'user',text:'USER_VISIBLE'},{role:'assistant',text:'FINAL_VISIBLE'}]);
 const legacySmall=await f.automation.forExtension(f.context,'getTurn',ref);
 assert.deepEqual(legacySmall.messages.map(m=>m.text),['USER_VISIBLE','FINAL_VISIBLE']);
 // Purposely remove the explicit final marker to emulate a legacy tiny row.
 withFixtureDb(f,db=>db.prepare("update automation_turns set data=json_remove(data,'$.messages[5].phase') where conversation_id=? and turn_id=?").run(ref.conversationId,ref.turnId));
 assert.deepEqual((await f.read(ref)).messages,[{role:'user',text:'USER_VISIBLE'}]);
 // Seed a second long turn so the tiny immutable snapshot remains available.
 const longFinal='中😀'.repeat(140000);
 const long=[...messages.slice(0,-1),{id:'answer2',role:'assistant',phase:'final_answer',text:'<reasoning>'+('TAG_SECRET '.repeat(250))+'</reasoning>'+longFinal}];
 const second=await f.db.call('readRuns');await f.db.call('saveRuns',[...second,{id:'long',projectId:'p',status:'completed',terminalTurnId:'turn',messages:long}]);
 ref={conversationId:(await f.db.call('readRuns')).find(r=>r.id==='long').conversationId,turnId:'turn',version:1};
 const projected=await allMessages(f,ref);
 assert.deepEqual(projected.filter(m=>m.role==='user').map(m=>m.text),['USER_VISIBLE']);
 assert.equal(projected.filter(m=>m.role==='assistant').map(m=>m.text).join(''),longFinal);
 assert.ok(!JSON.stringify(projected).includes('SECRET'));
 withFixtureDb(f,db=>db.prepare("update automation_turns set data=json_remove(data,'$.messageProjection') where conversation_id=? and turn_id=?").run(ref.conversationId,ref.turnId));
 assert.deepEqual(await allMessages(f,ref),[{role:'user',text:'USER_VISIBLE'}]);
});
test('legacy queued input cannot dispatch or be explicitly retried after upgrade',async t=>{
 const f=await fixture(t),refs=await f.commit();await f.policy();const job=await f.submit(refs);
 withFixtureDb(f,db=>db.prepare("update automation_jobs set data=json_remove(data,'$.inputProjection') where id=?").run(job.id));
 let requests=0;f.automation.request=async()=>{requests++;return {items:[]};};
 await f.restart();await f.automation.runJob();
 assert.equal(requests,0);
 const failed=await f.insight('modelJobs.get',{id:job.id});assert.equal(failed.status,'cancelled');assert.equal(failed.error,'SOURCE_UNAVAILABLE');
 await assert.rejects(f.automation.manage({action:'retryJob',id,jobId:job.id}),/SOURCE_EXPIRED/);
});
test('outgoing model body carries only projected conversation and finite budgets; usage and terminal reasons persist',async t=>{
 const f=await fixture(t),model='deepseek-flash';
 const refs=await f.commit(1,[{id:'turn',role:'user',text:'USER_VISIBLE'},
  {id:'guess',role:'assistant',text:'SECRET_UNMARKED'},
  {id:'progress',role:'assistant',phase:'commentary',text:'SECRET_PROGRESS'},
  {id:'thinking',role:'assistant',kind:'reasoning',phase:'final_answer',text:'SECRET_THINKING'},
  {id:'tool',role:'tool',text:'SECRET_TOOL'},
  {id:'answer',role:'assistant',phase:'final_answer',text:'<think>SECRET_TAG</think>FINAL_VISIBLE'}]);
 const usage=require('../core/project-insights/usage.cjs');
 let effectiveLimits={maxOutputTokens:12000};
 f.providers.list=async()=>({providers:[{id:'provider',models:[model]}]});
 f.providers.secret=async()=>usage.bind({id:'provider',baseUrl:'https://worklog-summary.invalid/v1',protocol:'chat',model,effectiveLimits},f.db);
 await f.automation.manage({id,action:'policy',policy:{paused:false,providerId:'provider',model,dailyLimit:20}});
 f.automation.request=require('../core/automation/provider.cjs').generate;
 const calls=[],original=global.fetch;
 const input=[{messages:(await f.read(refs[0])).messages}];
 try{
  global.fetch=async(url,opts)=>{
   const b=JSON.parse(opts.body);calls.push(b.max_tokens);
   assert.equal(url,'https://worklog-summary.invalid/v1/chat/completions');assert.deepEqual(JSON.parse(b.messages[1].content),input);assert.ok(!opts.body.includes('SECRET_'));assert.equal(b.tools,undefined);
   const success=calls.length===2;
   return new Response(JSON.stringify({choices:[{finish_reason:success?'stop':'length',message:{content:success?'{"items":["完整摘要"]}':'{"items":'}}],usage:{prompt_tokens:20,completion_tokens:b.max_tokens,total_tokens:20+b.max_tokens}}));
  };
  const first=await f.submit(refs,'recover',input);await f.automation.runJob();
  const ready=await f.insight('modelJobs.get',{id:first.id});assert.equal(ready.status,'succeeded');assert.deepEqual(ready.result,{items:['完整摘要']});assert.deepEqual(calls,[8192,12000]);assert.deepEqual(ready.usageRecords.map(x=>[x.purpose,x.status]),[['summary','failed'],['summary','succeeded']]);
  effectiveLimits={maxOutputTokens:2048};calls.length=0;
  global.fetch=async(url,opts)=>{calls.push(JSON.parse(opts.body).max_tokens);return new Response(JSON.stringify({choices:[{finish_reason:'length',message:{content:''}}]}));};
  const second=await f.submit(refs,'honor-cap',input);await f.automation.runJob();
  const failed=await f.insight('modelJobs.get',{id:second.id});assert.deepEqual(calls,[2048]);assert.equal(failed.status,'failed');assert.equal(failed.error,'OUTPUT_LIMIT');assert.equal(failed.result,undefined);
 }finally{global.fetch=original;}
});
