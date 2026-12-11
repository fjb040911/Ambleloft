const test=require('node:test');
const assert=require('node:assert/strict');
const {OfficeSessions}=require('../core/computer-use/office-session.cjs');
test('office bindings enforce project, owner, observation lifetime and image consent',async()=>{
 const service=new OfficeSessions();
 let captures=0;
 const sheet={run:'run',owner:1,project:'project-a',id:'first',state:'ready',status:'待办',events:[],undo:[],win:{destroy(){},webContents:{
  executeJavaScript:async()=> '任务登记 当前状态 待办',
  capturePage:async()=>{captures++;return {toPNG:()=>Buffer.from('fixture')};}
 }}};
 service.sessions.set(sheet.run,sheet);
 const config=()=>({model:'local',modelImageInputs:{local:'supported'}});
 assert.throws(()=>service.bind('run',1,config,'project-b'));
 assert.equal(service.bind('run',2,config,'project-a'),undefined);
 const binding=service.bind('run',1,config,'project-a');
 const observe=()=>binding.call('computer_use_observe',{});
 await observe();assert.equal(captures,0);
 sheet.images=true;const observation=await observe();
 assert.equal(captures,1);assert.equal(observation.content[1].type,'image');
 const args={observationId:JSON.parse(observation.content[0].text).observationId,status:'进行中'};
 await binding.call('computer_use_preview_draft',args);
 await service.action('run',1,'first','reject',sheet.pending.id);
 assert.equal(sheet.status,'待办');assert.equal(sheet.pending,null);
 await assert.rejects(binding.call('computer_use_preview_draft',args));
 await service.action('run',1,'first','pause');await assert.rejects(observe());
 await service.closeRun('run');service.sessions.set('run',{...sheet,id:'replacement',state:'ready'});
 await assert.rejects(observe());await assert.rejects(service.action('run',1,'first','end'));
});
