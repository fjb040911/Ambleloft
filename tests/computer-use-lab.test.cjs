const test=require('node:test'),assert=require('node:assert/strict');
const {BrowserLabService}=require('../core/computer-use/browser-lab.cjs');
const {createAgentChannel}=require('../core/extensions/agent-channel.cjs');
function fixture(){
 let quantity=2,total=84,closed=0;
 const page={route:async()=>{},setContent:async()=>{},locator(id){if(id==='#quantity')return {inputValue:async()=>String(quantity),fill:async v=>{quantity=Number(v);}};if(id==='#total')return {innerText:async()=>String(total),evaluate:async(_fn,n)=>{total=n;}};return {ariaSnapshot:async()=>`Quantity ${quantity}; Total ${total}`,screenshot:async()=>Buffer.from('fake fixture image')};}};
 const service=new BrowserLabService({launch:async()=>({newPage:async()=>page,close:async()=>{closed++;}})});return {service,closed:()=>closed};
}
function read(result){return JSON.parse(result.content[0].text);}
test('lab is host-opened, scoped, and requires user confirmation for draft changes',async t=>{
 const {service}=fixture();t.after(()=>service.shutdown());
 assert.equal(service.bind('a',1,()=>({})),undefined);
 await service.open('a',1,true);assert.equal(service.bind('a',2,()=>({})),undefined);assert.equal(service.bind('b',1,()=>({})),undefined);
 const bind=service.bind('a',1,()=>({model:'fixture',modelImageInputs:{fixture:'supported'}}));
 const observed=await bind.call('computer_use_observe',{});assert.equal(observed.content[1].type,'image');const o=read(observed);
 const preview=read(await bind.call('computer_use_preview_draft',{observationId:o.observationId,quantity:5}));assert.equal(preview.applied,false);assert.equal(service.snapshot('a',1).session.quantity,2);
 const proposal=service.snapshot('a',1).session.pending;
 await assert.rejects(service.apply('a',2,proposal.id),/No user-opened/);await service.apply('a',1,proposal.id);
 assert.equal(service.snapshot('a',1).session.total,210);await assert.rejects(service.apply('a',1,proposal.id),/STALE/);
 await assert.rejects(bind.call('computer_use_preview_draft',{observationId:o.observationId,quantity:6}),/Read the current/);
});
test('pause and user takeover invalidate old observations, no agent changes while paused',async t=>{
 const {service,closed}=fixture();t.after(()=>service.shutdown());await service.open('x',1,true);
 const bind=service.bind('x',1,()=>({model:'fixture',modelImageInputs:{fixture:'unknown'}}));const r=await bind.call('computer_use_observe',{});assert.equal(r.content.length,1);
 await bind.call('computer_use_preview_draft',{observationId:read(r).observationId,quantity:5});await service.pause('x',1);
 assert.deepEqual(bind.tools(),[]);assert.equal(service.snapshot('x',1).session.pending,null);
 await assert.rejects(bind.call('computer_use_observe',{}),/paused/);await service.userEdit('x',1,8);assert.equal(service.snapshot('x',1).session.total,336);service.resume('x',1);
 await assert.rejects(bind.call('computer_use_preview_draft',{observationId:read(r).observationId,quantity:9}),/Read the current/);await service.closeOwner(1);assert.equal(closed(),1);assert.equal(service.snapshot('x',1).session,null);
});
test('host-owned MCP preserves typed output without changing ordinary extension results',async t=>{
 const {service}=fixture();t.after(()=>service.shutdown());await service.open('a',1,true);
 const cfg={model:'f',modelImageInputs:{f:'supported'}};const bind=service.bind('a',1,()=>cfg);
 const ch=await createAgentChannel({computerUse:bind,list:async()=>[],invoke:async()=>({ok:true,value:'normal'})});t.after(()=>ch.close());
 const ask=async(method,params)=>{const r=await fetch(ch.config.url,{method:'POST',headers:{Authorization:ch.config.http_headers.Authorization},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});return (await r.json()).result;};
 const catalog=await ask('tools/list',{});assert.ok(catalog.tools.some(x=>x.name==='computer_use_observe'));
 const observed=await ask('tools/call',{name:'computer_use_observe',arguments:{}});assert.equal(observed.content[1].type,'image');
 cfg.modelImageInputs.f='unsupported';assert.equal((await ask('tools/call',{name:'computer_use_observe',arguments:{}})).content.length,1);
 const normal=await ask('tools/call',{name:'extension_invoke_operation',arguments:{operationId:'normal',input:{}}});assert.equal(normal.content[0].type,'text');assert.equal(JSON.parse(normal.content[0].text).value,'normal');
 await service.pause('a',1);assert.equal((await ask('tools/call',{name:'computer_use_observe',arguments:{}})).isError,true);
});
test('disabled lab never launches; failed or cancelled open is closed',async()=>{
 let launch=0;const off=new BrowserLabService({enabled:false,launch:async()=>{launch++;}});await assert.rejects(off.open('a',1),/unavailable/);assert.equal(launch,0);
 let release;let closes=0;const blocked=new BrowserLabService({launch:()=>new Promise(r=>release=r)});const pending=blocked.open('a',1);const stopped=blocked.closeOwner(1);release({close:async()=>{closes++;}});await assert.rejects(pending,/Could not open/);await stopped;assert.ok(closes>=1);assert.equal(blocked.snapshot('a',1).session,null);
});

test('reject is a user-only state transition and lab engine is constrained',async t=>{
 const {service}=fixture();t.after(()=>service.shutdown());await service.open('a',1);
 const b=service.bind('a',1,()=>({model:'f'}));const o=read(await b.call('computer_use_observe',{}));await b.call('computer_use_preview_draft',{observationId:o.observationId,quantity:6});
 const p=service.snapshot('a',1).session.pending;await service.reject('a',1,p.id);assert.equal(service.snapshot('a',1).session.quantity,2);assert.equal(service.snapshot('a',1).session.pending,null);
 const args=require('../electron/codex-rpc.cjs').configurationArgs({model:'fixture',baseUrl:'http://127.0.0.1/v1',computerUseLab:true},'/tmp/fixture',null);
 for(const feature of ['shell_tool','unified_exec','shell_snapshot','browser_use','computer_use','multi_agent'])assert.ok(args.includes('features.'+feature+'=false'));
 assert.ok(args.includes('web_search="disabled"'));
});
