const { _electron:electron,expect }=require('@playwright/test');
const {spawnSync}=require('node:child_process');
const {DatabaseSync}=require('node:sqlite');
const path=require('node:path'),os=require('node:os'),fs=require('node:fs/promises');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
async function main(){
  const executablePath=process.argv[2];
  if(!executablePath)throw Error('Pass the local candidate executable path');
  const output=path.resolve(process.argv[3]||'output/storage-upgrade-verification');
  await fs.mkdir(output,{recursive:true});
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'amble-packaged-upgrade-')),profile=path.join(dir,'profile');
  let app;
  try{
    const old=path.join(dir,'schema17');
    await fs.mkdir(old);await fs.mkdir(profile);
    const archive=spawnSync('git',['archive','6766a88','electron','core'],{cwd:root,maxBuffer:64*1024*1024});
    assert.equal(archive.status,0);assert.equal(spawnSync('tar',['-xf','-','-C',old],{input:archive.stdout}).status,0);
    await fs.symlink(path.join(root,'node_modules'),path.join(old,'node_modules'),'junction');
    const db=new(require(path.join(old,'electron/database.cjs')).Database)(profile),past='2024-01-02T10:00:00.000Z';
    const messages=[{id:'u',role:'user',text:'保留的历史输入',timing:{outcome:'completed',finishedAt:past}},
      {id:'reasoning',kind:'reasoning',role:'assistant',text:'历史过程',order:1,turnKey:'u'},
      {id:'final',role:'assistant',phase:'final_answer',text:'保留的交付结论',order:35}];
    const tools=Array.from({length:33},(_,i)=>({id:'t'+i,turnKey:'u',order:i+2,type:'commandExecution',status:'completed',label:'检查记录 '+i,detail:'历史记录 😀 '.repeat(1100)}));
    const archiveTools=Array.from({length:512},(_,i)=>({...tools[i%tools.length],id:'t'+i,order:i+2}));
    try{await db.call('writeSetting',{key:'workspace',value:{theme:'light',language:'zh-CN',layoutMode:'classic'}});await db.call('saveRuns',[{id:'chat',status:'completed',title:'存储升级验收',createdAt:past,updatedAt:past,messages,tools},
      {id:'archive',status:'completed',archivedAt:past,title:'存储清理验收',createdAt:past,updatedAt:past,messages,tools:archiveTools}]);}finally{await db.close();}
    const offline=process.env.AMBLELOFT_STORAGE_OFFLINE==='1';
    const wrapper=path.join(dir,'offline-app');
    if(offline)await fs.writeFile(wrapper,`#!/bin/sh
exec /usr/bin/sandbox-exec -p '(version 1)(allow default)(deny network-outbound (remote ip "*:*"))(allow network-outbound (remote ip "localhost:*"))' "$AMBLELOFT_STORAGE_TEST_EXEC" "$@"
`,{mode:0o700});
    const launch=()=>electron.launch({executablePath:offline?wrapper:executablePath,args:[...(offline?['--no-sandbox']:[]),'--user-data-dir='+profile],env:{...process.env,AMBLELOFT_STORAGE_TEST_EXEC:executablePath,CODEX_HOME:path.join(dir,'codex'),CODEX_SQLITE_HOME:path.join(dir,'codex')}});
    app=await launch();
    if(offline){
      const networkError=await app.evaluate(()=>new Promise(resolve=>{
        const socket=process.getBuiltinModule('node:net').connect(443,'192.0.2.1');
        socket.setTimeout(1500);socket.once('timeout',()=>{socket.destroy();resolve('timeout');});
        socket.once('error',error=>resolve(error.code));
        socket.once('connect',()=>{socket.destroy();resolve('connected');});
      }));
      assert.ok(['EPERM','EACCES'].includes(networkError),String(networkError));
    }
    // The migration window can already be gone when Playwright attaches.
    // Require unattended startup and verify the original records before cleanup.
    let page;
    await expect.poll(async()=>{
      for(const candidate of app.windows()){
        if(await candidate.evaluate(()=>!!window.desktop?.getRunPage).catch(()=>false)){
          page=candidate;return true;
        }
      }
      return false;
    },{timeout:30000}).toBe(true);
    const installVersion=await app.evaluate(({app})=>app.getVersion());
    const migrated=new DatabaseSync(path.join(profile,'atelier.sqlite'),{readOnly:true});
    try{
      assert.equal(migrated.prepare('PRAGMA user_version').get().user_version,18);
      assert.equal(migrated.prepare("SELECT count(*) AS n FROM run_items WHERE collection='tools'").get().n,545);
      assert.equal(migrated.prepare('SELECT count(*) AS n FROM trace_cleanup_receipts').get().n,0);
    }finally{migrated.close();}
    const first=await page.evaluate(()=>window.desktop.getRunPage({id:'chat'}));
    assert.equal(first.messages.length,2);assert.equal(first.tools.length,0);
    const history=first.messages[0].historyTrace;assert.equal(history.count,34);
    await page.evaluate(()=>sessionStorage.setItem('atelier.active-view.v1',JSON.stringify({page:'home',activeGroup:'chats'})));
    await page.reload();await page.waitForFunction(()=>!!window.desktop?.getRunPage);
    await page.locator('.tree-task > button:first-child').filter({hasText:'存储升级验收'}).click();
    const toggle=page.locator('.turn-progress-toggle');
    await expect(toggle).toContainText('34');
    const cdp=await page.context().newCDPSession(page),heap=[],expansions=[];
    for(let i=0;i<50;i++){
      const start=performance.now();await toggle.evaluate(button=>button.click());await page.getByRole('button',{name:'加载更多'}).waitFor({state:'visible'});expansions.push(performance.now()-start);
      if(i===0){await page.getByRole('button',{name:'加载更多'}).click();await expect(page.getByRole('button',{name:'加载更多'})).toHaveCount(0);}
      await toggle.click();await expect(page.locator('.process-panel')).toHaveCount(0);
      if((i+1)%10===0){await cdp.send('HeapProfiler.collectGarbage');heap.push((await cdp.send('Runtime.getHeapUsage')).usedSize);}
    }
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.send('menu:command','settings'));
    await page.getByRole('button',{name:'存储空间',exact:true}).click();
    const card=page.getByText('历史执行过程',{exact:true}).locator('..').locator('..');
    await card.getByRole('button',{name:'预览清理'}).click();
    const dialog=page.getByRole('dialog');
    await expect(dialog).toContainText('513');
    await dialog.screenshot({path:path.join(output,'cleanup-confirm.png')});
    await dialog.getByRole('button',{name:'清理 513 条记录'}).click();
    await card.getByRole('button',{name:'暂停清理'}).click();
    await expect(card).toContainText('清理已暂停');
    const paused=await page.evaluate(()=>window.desktop.storage.traceStatus());
    assert.equal(paused.status,'paused');assert.ok(paused.count>0&&paused.count<513);
    await card.screenshot({path:path.join(output,'cleanup-paused.png')});
    await app.close();app=await launch();
    const reopened=await app.firstWindow();
    await reopened.waitForFunction(()=>!!window.desktop?.storage?.traceStatus);
    assert.deepEqual(await reopened.evaluate(()=>window.desktop.storage.traceStatus()),paused);
    await reopened.getByText('今天，想完成什么？',{exact:true}).waitFor();
    await expect(async()=>{
      await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.send('menu:command','settings'));
      await expect(reopened.getByRole('button',{name:'存储空间',exact:true})).toBeVisible({timeout:1200});
    }).toPass({timeout:10000});
    await reopened.getByRole('button',{name:'存储空间',exact:true}).click();
    await reopened.getByRole('button',{name:'继续清理'}).click();
    await expect.poll(()=>reopened.evaluate(token=>window.desktop.storage.traceStatus(token).then(r=>r.count),paused.token)).toBeGreaterThan(paused.count);
    const exited=app.waitForEvent('close');app.process().kill('SIGKILL');await exited;app=null;
    const interrupted=new DatabaseSync(path.join(profile,'atelier.sqlite'),{readOnly:true});
    let checkpoint;
    try{
      checkpoint=JSON.parse(interrupted.prepare('SELECT result FROM trace_cleanup_receipts WHERE token=?').get(paused.token).result);
      assert.equal(checkpoint.status,'running');assert.ok(checkpoint.count<513);
    }finally{interrupted.close();}
    app=await launch();
    const resumed=await app.firstWindow();
    await resumed.waitForFunction(()=>!!window.desktop?.storage?.traceStatus);
    await expect.poll(()=>resumed.evaluate(token=>window.desktop.storage.traceStatus(token).then(r=>r.status),paused.token),{timeout:30000}).toBe('complete');
    const receipt=await resumed.evaluate(token=>window.desktop.storage.traceStatus(token),paused.token);
    assert.equal(receipt.count,513);assert.equal(receipt.turns,1);
    assert.deepEqual(await resumed.evaluate(token=>window.desktop.storage.cleanTrace(token),paused.token),receipt);
    await expect(async()=>{
      await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.send('menu:command','settings'));
      await expect(resumed.getByRole('button',{name:'存储空间',exact:true})).toBeVisible({timeout:1200});
    }).toPass({timeout:10000});
    await resumed.getByRole('button',{name:'存储空间',exact:true}).click();
    await resumed.getByText('历史执行过程',{exact:true}).locator('..').locator('..').getByRole('button',{name:'预览清理',exact:true}).click();
    const empty=resumed.getByRole('dialog',{name:'目前没有可清理的记录'});
    await expect(empty).toBeVisible();
    await expect(empty.getByRole('button',{name:/清理/})).toHaveCount(0);
    await empty.screenshot({path:path.join(output,'cleanup-empty.png')});
    await resumed.evaluate(()=>{document.documentElement.dataset.theme='dark';});
    await empty.screenshot({animations:'disabled',path:path.join(output,'cleanup-empty-dark.png')});
    await empty.getByRole('button',{name:'完成'}).click();
    await app.close();app=null;
    const sql=new DatabaseSync(path.join(profile,'atelier.sqlite'),{readOnly:true});
    try{
      assert.equal(sql.prepare('PRAGMA user_version').get().user_version,18);
      const get=(id,key)=>JSON.parse(sql.prepare('SELECT data FROM run_items WHERE run_id=? AND item_key=?').get(id,key).data);
      assert.deepEqual(get('archive','final'),messages.at(-1));assert.equal(get('archive','t0').historyCleared,true);assert.equal(get('chat','t0').historyCleared,undefined);
      assert.equal(sql.prepare('SELECT count(*) AS n FROM trace_cleanup_receipts').get().n,1);
    }finally{sql.close();}
    console.log(JSON.stringify({upgrade:'17→18',offline,realRenderer:true,disclosureCycles:50,pagedRecords:34,cleaned:receipt.count,pausedAfter:paused.count,killedAfter:checkpoint.count,receiptSequence:receipt.sequence,rendererHeapAfterGC:heap,expansionMs:expansions,installVersion}));
  }catch(error){
    for(const w of app?.windows()||[])if(!w.isClosed())console.error((await w.locator('body').innerText().catch(()=>'' )).slice(0,2500));
    throw error;
  }finally{await app?.close();await fs.rm(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
