// Upgrade a workspace provider in place. No host restart, external data or real grants.
import {_electron as electron,expect} from '@playwright/test';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {zipSync,strToU8} from 'fflate';
const root=await mkdtemp(path.join(tmpdir(),'amble-sidebar-'));
let app;
async function archive(upgrade){
 const directory='sample.library.directory';
 const workspace={title:'Library',icon:'database',overview:'Summary',activity:'Updates',projects:'Books',directory,agentOperations:[]};
 if(upgrade){
   workspace.views=[{id:'summary',type:'overview'},{id:'changes',type:'activity'},
     {id:'catalog',type:'page',title:'Catalog'},{id:'authors',type:'page',title:'Authors'}];
   workspace.sidebar={sections:[
     {type:'navigation',title:'Collections',items:[
       {view:'catalog',icon:'book-open',when:'ready'},{view:'summary',icon:'layout-dashboard'},
       {view:'changes',icon:'history',badge:'running'}]},
     {type:'projectTree',title:'My books'},
     {type:'navigation',title:'Browse',items:[{view:'authors',icon:'list',when:'hasProjects'}]}
   ]};
 }
 const manifest={specVersion:'1.0-draft',publisher:'sample',name:'library',version:upgrade?'1.1.0':'1.0.0',
   displayName:'Library test',engines:{api:'1'},main:'main.cjs',permissions:[],
   contributes:{home:{title:'Library',webRoot:'web',entry:'index.html'},workspace},
   operations:[{id:directory,handler:'directory',title:'Directory',description:'Read catalog',effect:'read',
     projectScoped:false,exposeTo:['page'],requiredPermissions:[],
     inputSchema:{type:'object',properties:{},additionalProperties:false},
     outputSchema:{type:'object',properties:{result:{type:'string',maxLength:4096}},required:['result'],additionalProperties:false}}]};
 const data={scope:'test',status:'Connected',state:'ready',canCreate:false,projects:[{id:'book',name:'Handbook'}],
   activity:[{id:'event',projectId:'book',name:'Sync',time:1,status:'Syncing',state:'running'}]};
 const main="exports.activate=c=>{c.subscriptions.push(c.operations.register('directory',async()=>({result:"+JSON.stringify(JSON.stringify(data))+"})));};";
 const file=path.join(root,manifest.version+'.amble-extension');
 await writeFile(file,zipSync({'extension.json':strToU8(JSON.stringify(manifest)),'main.cjs':strToU8(main),
   'web/index.html':strToU8('<html><body><script src="app.js"></script></body></html>'),
   'web/app.js':strToU8("ambleExtension.initialize().then(c=>document.body.textContent=c.workspaceTarget?'wrong project':c.workspaceViewId)")}));
 return file;
}
try{
 app=await electron.launch({args:['.','--user-data-dir='+path.join(root,'profile')],env:{...process.env,ATELIER_DEV:'0'}});
 const page=await app.firstWindow();
 page.setDefaultTimeout(10000);
 await page.getByRole('textbox',{name:'任务内容'}).waitFor();
 async function install(upgrade){
   await app.evaluate(({dialog},file)=>{
     dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});
     dialog.showMessageBox=async()=>({response:1});
   },await archive(upgrade));
   await page.evaluate(()=>window.desktop.extensions.install({}));
 }
 const tree=page.locator('.provider-nav');
 const content=()=>app.evaluate(({webContents})=>Promise.all(webContents.getAllWebContents()
    .filter(w=>w.getURL().startsWith('amble-extension://')).map(w=>w.executeJavaScript('document.body.innerText'))));
 await install(false);
 await page.getByRole('button',{name:'Library',exact:true}).click();
 await expect(tree.locator('.project-tree-name')).toHaveText('Handbook');
 await expect(tree.locator('.provider-connection')).toBeVisible();
 await install(true);
 await expect(tree.locator(':scope > ul button')).toHaveText(['Catalog','Summary','Updates1','Authors']);
 await expect(tree.locator('.provider-caption')).toHaveText(['Collections','My books','Browse']);
 await expect(tree.locator('.provider-connection')).toHaveCount(0);
 await expect(tree.locator('.provider-caption button')).toHaveCount(0);
 await tree.getByText('Handbook').click();
 await expect(page.getByRole('heading',{name:'Handbook'})).toBeVisible();
 for(const [name,id] of [['Catalog','catalog'],['Authors','authors']]){
   await tree.getByText(name).click();
   await expect.poll(content).toEqual([id]);
 }
 await tree.getByText('Summary').click();
 await expect.poll(content).toEqual([]);
 await expect(page.getByRole('heading',{name:'Summary'})).toBeVisible();
 console.log('PASS legacy provider, live update, groups, badge and isolated extension pages');
}finally{
 await app?.close();
 await rm(root,{recursive:true,force:true});
}
