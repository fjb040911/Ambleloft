import {seedRuns,showTasks,taskButton} from './fixtures/desktop.mjs';
import {_electron as electron} from '@playwright/test';
import {mkdtemp,rm,mkdir,writeFile,readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {Database} from '../electron/database.cjs';
import {tmpdir} from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';
const directory=await mkdtemp(path.join(tmpdir(),'atelier-settings-'));let app,server,releaseReply;
const stamp=new Date().toISOString();
const db=new Database(directory);
try {
  await db.call('patchWorkspace',{changes:[{kind:'settings',action:'patch',expectedRevision:0,value:{theme:'light',language:'zh-CN'}}]});
  await db.call('patchWorkspace',{changes:[{kind:'project',action:'put',id:'brand',expectedRevision:null,value:{id:'brand',name:'品牌项目',path:directory,createdAt:stamp}}]});
  await db.call('writeSetting',{key:'providers',value:{baseUrl:'https://legacy.example/v1',model:'legacy-model',executable:'',encryptedKey:''}});
} finally {await db.close();}
await seedRuns(directory,{id:'archive',title:'品牌视觉提案',projectId:'brand',providerId:'legacy',model:'legacy-model',baseUrl:'https://legacy.example/v1',cwd:directory,createdAt:stamp,archivedAt:stamp,status:'completed',messages:[{id:'u',role:'user',text:'整理品牌视觉方案'},{id:'a',role:'assistant',text:'方案已准备。'}],tools:[],approvals:[],error:''});
const artifact=path.join(directory,'交付摘要.txt');
await writeFile(artifact,'已保留的验收结果');
await seedRuns(directory,{id:'previous',title:'服务迁移验证',providerId:'legacy',model:'legacy-model',baseUrl:'https://legacy.example/v1',projectId:null,cwd:directory,createdAt:stamp,status:'completed',messages:[{id:'u',role:'user',text:'整理交付摘要'},{id:'a',role:'assistant',text:'上轮结论已经保存。',turnKey:'u',model:'legacy-model'}],artifacts:[{kind:'delivery',id:'file',turnKey:'u',path:artifact,name:'交付摘要.txt',size:27,modifiedAt:stamp}],tools:[],approvals:[],error:''});
function historyAndJobs(){
 const db=new DatabaseSync(path.join(directory,'atelier.sqlite'),{readOnly:true});
 try{return ['runs','run_items','automation_jobs','automation_events','automation_turns','composer_start_receipts'].map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all());}
 finally{db.close();}
}
try{
 app=await electron.launch({args:['.',`--user-data-dir=${directory}`],env:{...process.env,ATELIER_DEV:'0'}});const page=await app.firstWindow();
 await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('heading',{name:'舒服地，开始工作'}).waitFor();
 await mkdir('test-results',{recursive:true});await page.screenshot({path:'test-results/settings-general.png'});
 await page.getByRole('navigation',{name:'设置导航'}).getByRole('button',{name:'任务',exact:true}).click();await page.screenshot({path:'test-results/settings-archives.png'});
 await page.getByRole('button',{name:'模型提供商',exact:true}).click();await page.getByRole('button',{name:'添加服务'}).click();
 await page.getByLabel('服务名称',{exact:true}).fill('Design model service');await page.getByLabel('Base URL',{exact:true}).fill('https://design.example/v1');await page.getByLabel('模型 ID',{exact:true}).fill('design-a');await page.getByRole('button',{name:'模型能力与协议',exact:true}).click();await page.getByLabel('可选模型',{exact:true}).fill('design-a\ndesign-b');await page.getByLabel('API Key',{exact:true}).fill('isolated-settings-fixture-key');await page.getByRole('button',{name:'保存配置',exact:true}).click();await page.getByRole('heading',{name:'Design model service',exact:true}).waitFor();
 assert.equal((await page.evaluate(()=>window.desktop.listProviders())).providers.length,2);
 const stored=await app.evaluate(({app,safeStorage})=>{
   const {DatabaseSync}=process.getBuiltinModule('node:sqlite');
   const path=process.getBuiltinModule('node:path');
   const db=new DatabaseSync(path.join(app.getPath('userData'),'atelier.sqlite'),{readOnly:true});
   try {
    const raw=db.prepare('SELECT data FROM settings WHERE key=?').get('providers').data;
    const provider=JSON.parse(raw).providers.find(item=>item.name==='Design model service');
    return {exposed:raw.includes('isolated-settings-fixture-key'),encrypted:safeStorage.decryptString(Buffer.from(provider.encryptedKey,'base64'))==='isolated-settings-fixture-key'};
   } finally {db.close();}
 });
 assert.deepEqual(stored,{exposed:false,encrypted:true});
 await page.getByRole('button',{name:'设为默认'}).click();await page.screenshot({path:'test-results/settings-providers.png'});
 const baseline=historyAndJobs();
 await page.evaluate(()=>window.desktop.saveProvider({create:true,name:'备用服务',model:'spare-model',baseUrl:'http://127.0.0.1:9/v1'}));
 const closeSettings=()=>page.getByRole('button',{name:'返回应用'}).click();
 const providers=async()=>{await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('button',{name:'模型提供商',exact:true}).click();};
 const remove=async(name,preview,remaining,model)=>{
   const card=page.locator('[data-slot=card]').filter({has:page.getByRole('heading',{name,exact:true})});
   await card.getByRole('button',{name:'删除服务',exact:true}).click();
   const dialog=page.getByRole('dialog');await dialog.getByText(preview,{exact:false}).waitFor();
   if(name==='原有模型服务')await dialog.getByText(/涉及的任务数：2.*所属项目数：1/).waitFor();
   await dialog.getByRole('button',{name:'确认删除服务',exact:true}).click();await dialog.waitFor({state:'hidden'});
   const catalog=await page.evaluate(()=>window.desktop.listProviders());
   assert.equal(catalog.providers.length,remaining);assert.equal(catalog.providers.find(p=>p.id===catalog.defaultId)?.model,model);
   if(!remaining)assert.equal(catalog.defaultId,null);
 };
 await remove('原有模型服务','当前默认服务：Design model service / design-a',2,'design-a');
 await closeSettings();await showTasks(page);await taskButton(page,'服务迁移验证').click();
 await page.getByText('上轮结论已经保存。',{exact:true}).first().waitFor();
 const preview=async()=>{
   await page.getByRole('button',{name:'预览 交付摘要.txt',exact:true}).click();
   await page.getByText('已保留的验收结果',{exact:true}).first().waitFor();await page.keyboard.press('Escape');
 };
 await preview();
 await page.getByLabel('继续对话',{exact:true}).fill('沿用上轮结论');
 await page.getByRole('button',{name:'发送后续消息',exact:true}).click();
 const consent=page.getByRole('alertdialog');await consent.getByText(/design.example/).waitFor();
 await consent.getByRole('button',{name:'取消',exact:true}).click();
 assert.equal(await page.getByLabel('继续对话',{exact:true}).inputValue(),'沿用上轮结论');
 await providers();await remove('Design model service','新的默认服务：备用服务 / spare-model',1,'spare-model');
 await remove('备用服务','删除后将没有模型服务',0,undefined);
 await closeSettings();await page.getByRole('button',{name:'添加模型服务',exact:true}).waitFor();
 await page.getByText('上轮结论已经保存。',{exact:true}).first().waitFor();
 await preview();
 assert.equal(await readFile(artifact,'utf8'),'已保留的验收结果');assert.deepEqual(historyAndJobs(),baseline);
 // Complete one explicitly authorized continuation against a loopback model.
 const calls=[];
 server=createServer(async(req,res)=>{
   if(req.method!=='POST'||req.url!=='/v1/chat/completions'){res.writeHead(404);res.end();return;}
   let body='';for await(const chunk of req)body+=chunk;
   calls.push(JSON.parse(body));
   await new Promise(resolve=>{releaseReply=resolve;});
   res.writeHead(200,{'content-type':'application/json'});
   res.end(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify({action:'reply',reply:'已根据上轮结论继续。'})},finish_reason:'stop'}]}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const localUrl='http://127.0.0.1:'+server.address().port+'/v1';
 await page.evaluate(({baseUrl,executable})=>window.desktop.saveProvider({create:true,name:'本地续聊验证',model:'local-chat',protocol:'chat',baseUrl,executable}),{baseUrl:localUrl,executable:process.execPath});
 await page.getByLabel('继续对话',{exact:true}).fill('请复述上轮的结论');
 await page.getByRole('button',{name:'发送后续消息',exact:true}).click();
 await consent.getByText(localUrl,{exact:false}).waitFor();
 assert.equal(calls.length,0);
 await consent.getByRole('button',{name:'切换模型服务',exact:true}).click();
 await page.waitForFunction(()=>document.body.textContent.includes('请复述上轮的结论'));
 for(let i=0;i<100&&!releaseReply;i++)await new Promise(r=>setTimeout(r,50));
 assert.ok(releaseReply,'authorized continuation must reach the local provider');
 assert.equal(calls.length,1);assert.ok(JSON.stringify(calls[0]).includes('上轮结论已经保存'));
 await providers();
 await page.evaluate(()=>window.desktop.saveProvider({create:true,name:'未占用服务',model:'idle',baseUrl:'https://idle.invalid/v1'}));
 await remove('未占用服务','当前默认服务：本地续聊验证 / local-chat',1,'local-chat');
 const activeCard=page.locator('[data-slot=card]').filter({has:page.getByRole('heading',{name:'本地续聊验证',exact:true})});
 await activeCard.getByRole('button',{name:'删除服务',exact:true}).click();
 const busy=page.getByRole('dialog');await busy.getByRole('button',{name:'确认删除服务'}).click();
 await busy.getByText(/有任务正在使用此服务/).waitFor();
 await busy.getByRole('button',{name:'取消',exact:true}).click();
 releaseReply();await closeSettings();
 await page.getByText('已根据上轮结论继续。',{exact:true}).first().waitFor();
 await preview();
 const settled=await page.evaluate(async()=> (await window.desktop.getRunSnapshot({id:'previous'})).run);
 assert.equal(settled.followDefaultProvider,true);
 assert.equal(settled.messages.filter(m=>m.text==='请复述上轮的结论').length,1);
 assert.equal(calls.length,1);
 await providers();await remove('本地续聊验证','删除后将没有模型服务',0,undefined);
 const afterExplicitSend=historyAndJobs();
 assert.equal(afterExplicitSend[0].length,baseline[0].length);
 assert.deepEqual(afterExplicitSend[2],baseline[2]); // Background jobs
 assert.equal(afterExplicitSend[5].length,baseline[5].length+1);
 await page.getByRole('button',{name:'通用',exact:true}).click();await page.getByRole('button',{name:'深色',exact:true}).click();await page.getByLabel('界面语言').selectOption('en');await page.getByRole('heading',{name:'Make yourself at home'}).waitFor();await page.screenshot({path:'test-results/settings-general-dark-en.png'});
 await page.setViewportSize({width:800,height:600});await page.screenshot({path:'test-results/settings-compact.png'});
 await page.getByRole('button',{name:'Back to app'}).click();assert.equal((await page.evaluate(()=>window.desktop.getProvider())).configured,false);
 await page.reload();await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('heading',{name:'Make yourself at home'}).waitFor();
 assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');assert.equal((await page.evaluate(()=>window.desktop.listProviders())).providers.length,0);
 assert.deepEqual(historyAndJobs(),afterExplicitSend);
 console.log('PASS Electron settings: legacy migration, multiple endpoints, encrypted key, three deletion cases, cross-service consent and unchanged history, artifacts and scheduler, language/theme persistence and responsive layout.');
}finally{releaseReply?.();server?.closeAllConnections();server?.close();await app?.close();await rm(directory,{recursive:true,force:true});}
