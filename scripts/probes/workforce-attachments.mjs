// Real Electron composers, native clipboard and file picker, actual provider and SSH transport.
// Run via npm run test:ssh:attachments:live -- --workforce (or pass the flag to node directly).
import assert from 'node:assert/strict';
import { randomInt, createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from '@playwright/test';

export async function verifyWorkforce({page, attach, root, remote, screenshot, tokens, folder, file, track}) {
  const api = (method, input) => page.evaluate(([route, args]) => {
    const [service, action] = route.split('.');
    return action ? window.desktop[service][action](args) : window.desktop[service](args);
  }, [method,input]);
  const project = (await api('readWorkspace')).projects[0];
  const expert = await api('workforce.save', {value:{name:'附件核验专家',domain:'质量验收',responsibilities:'在执行中核验用户提交的资料',methods:'实际读取每份附件并按要求验证',deliverables:'准确返回原始标记和验证结果',skills:[]}});
  const space = await api('spaces.save', {value:{name:'附件验收',purpose:'核验原始证据',projectIds:[project.id],members:[{employeeId:expert.id,assignment:expert.responsibilities,projectIds:[project.id]}]}});
  const provider = (await api('listProviders')).providers[0];
  assert.equal(provider.name.toLowerCase(), 'deepseek2');
  const button=name=>page.getByRole('button',{name,exact:true});
  const tab=name=>page.getByRole('tab',{name,exact:true});
  await button('协作工作平台').click();
  await page.getByRole('button',{name:/附件验收.*核验原始证据/}).click();
  const stage = () => remote("find . -maxdepth 1 -type d -name '.amble-attachments-*' -print");
  for (const mode of ['discussion','work']) {
    const work = mode === 'work';
    const script = path.join(root,'discussion-check.sh'), flag = path.join(root,'discussion-release'), started = path.join(root,'discussion-started');
    if (!work) await writeFile(script, `set -eu\necho started >> '${started}'\nfor i in $(seq 1 100); do if test -f '${flag}'; then echo ready; exit 0; fi; sleep 1; done\nexit 1\n`);
    if (work) await remote(`cat > wait-for-checksum.sh <<'SCRIPT'
set -eu
touch local-inspection-finished
for i in $(seq 1 100); do
  if test -f checksum-requested; then exit 0; fi
  sleep 1
done
exit 1
SCRIPT`);
    const instruction = work ? '用 remote_exec 运行 bash original.sh 一次，保留输出。' : '请用本地终端实际运行 bash '+script+' 一次，等待命令结束。这个命令是本次讨论的取证步骤。';
    const prompt=instruction+' 我会在执行中补发三份资料。之后请读取截图验证码、普通文件内容、文件夹根目录及子目录内的标记，逐字列出这四个标记和命令输出。默认在客户端读取。'+(work?'读取齐全后，在回复最终答案前用 remote_exec 执行 bash wait-for-checksum.sh，等我发最后的校验要求。':'');
    const editor=work?page.locator('.wf-node-conversation').getByRole('textbox',{name:'继续对话',exact:true}):page.getByRole('textbox',{name:'这次想推进什么？',exact:true});
    let planId;
    if(work){
      const node = {
        id:'inspect', title:'读取并核验附件', ownerId:expert.id, mode:'work', projectId:project.id,
        projectBinding:{responsibility:'提供本次附件校验的隔离 SSH 目录',relations:[],confirmed:true},
        instruction:prompt, deliverables:'四个标记、命令输出和校验结果', acceptance:'读出正确的标记和实际命令输出',
        verification:'逐字核对附件和命令输出', constraints:'仅使用测试目录', dependencies:[], documentRefs:[]
      };
      const plan = await api('spaces.savePlan', {
        spaceId:space.id, value:{name:'SSH 专家附件验收',goal:'核验同一轮专家的补发附件',packages:[node]}
      });
      planId=plan.id;
      await tab('任务').click();
      await page.getByRole('combobox',{name:'计划授权模式'}).selectOption('full');
      await page.getByRole('alertdialog').getByRole('button',{name:'应用计划授权',exact:true}).click();
      await button('启动计划').click();
      await expect(button('暂停计划')).toBeVisible();
      await page.locator('.wf-graph-node[data-package-id="inspect"]').click();
    }else{
      await tab('讨论').click();
      const composer=editor.locator('xpath=ancestor::form[1]');
      await composer.getByRole('button',{name:'默认权限',exact:true}).click();
      await button('完全访问').click();
      await page.getByRole('alertdialog').getByRole('button',{name:'允许完全访问'}).click();
      await editor.fill('@附件核验专家 '+prompt);
      await composer.getByRole('button',{name:'发起讨论',exact:true}).click();
    }
    const locateRequest=async()=>{
      const snapshot=await api('spaces.snapshot');
      const attempt=planId&&snapshot.plans.find(p=>p.id===planId)?.packages[0].attempts[0];
      return snapshot.requests.find(r=>work?r.id===attempt?.requestId:r.spaceId===space.id&&r.mode===mode&&r.participants.some(p=>p.employeeId===expert.id));
    };
    await expect.poll(async()=>(await locateRequest())?.participants[0]?.runId,{timeout:90000}).toBeTruthy();
    const {id:requestId,participants}=await locateRequest(),runId=participants[0].runId;
    assert.ok(runId); track(runId);
    const run=()=>api('getRunPage',{id:runId});
    const inbox=async()=>(await api('inputs.list',{runId})).deliveries;
    const poll={timeout:150000,intervals:[400,800]};
    await expect.poll(async()=>work ? remote('if test -s attempts; then echo started; fi') : readFile(started,'utf8').then(s=>s.trim()).catch(()=>''),poll).toBe('started');
    const initial=await run();
    assert.equal(initial.collaboration.mode,mode);
    assert.equal(initial.employee.id,expert.id);
    assert.equal(initial.providerId,provider.id);
    assert.equal(initial.projectId,work?project.id:null);
    assert.ok(initial.threadId&&initial.turnId);
    const code=String(randomInt(100000,1000000));
    const inputs=[[await screenshot(code),'读出这张截图中的验证码。'],[file,'读出这个普通文件的标记。'],[folder,'读出这个文件夹的根目录与子目录文件中的标记。']];
    for(const [index,[local,text]] of inputs.entries()){
      const kind=['paste','file','folder'][index];
      await attach(kind, local, text, work?'发送补充':'发送追问', editor);
      await expect.poll(async()=>(await inbox()).some(d=>d.text===text),poll).toBe(true);
      console.log(mode+' desktop '+kind+' submitted.');
    }
    await expect.poll(async()=>(await inbox()).filter(x=>x.state==='delivered').length,poll).toBe(3);
    for(const item of await inbox()){
      assert.deepEqual([item.target.mode,item.target.threadId,item.target.turnId],['steer',initial.threadId,initial.turnId]);
      assert.equal(item.attachments.length,1);
    }
    if(!work){
      const current=(await api('spaces.snapshot')).requests.find(r=>r.id===requestId);
      assert.ok(current.followups.every(f=>f.action==='update'&&f.reply.includes('已收到附件')&&f.deliveries.length===1&&f.deliveries[0].runId===runId));
    }
    assert.equal(await stage(),'');
    if(work) await remote('touch continue.flag'); else await writeFile(flag,'ready');
    const digest=createHash('sha256').update(tokens[2]).digest('hex');
    if (work) {
      await expect.poll(()=>remote('if test -f local-inspection-finished; then echo ready; fi'),poll).toBe('ready');
      assert.equal(await stage(),'','Local inspection staged an attachment');
      const text='请保留四个标记和原命令输出，并在 SSH 服务器上用 sha256sum 校验所附文件夹中的 子目录/detail.txt，仅绑定此子文件，最终也返回校验值。';
      await editor.fill(text);
      await editor.locator('xpath=ancestor::form[1]').getByRole('button',{name:'发送补充',exact:true}).click();
      await expect.poll(async()=>(await inbox()).find(d=>d.text===text)?.state,poll).toBe('delivered');
      const {target}= (await inbox()).find(d=>d.text===text);
      assert.deepEqual([target.mode,target.threadId,target.turnId],['steer',initial.threadId,initial.turnId]);
      await remote('touch checksum-requested');
    }
    await expect.poll(async()=>{const r=await run();if(['interrupted','failed'].includes(r.status))throw Error(r.error||r.status);return r.status;},poll).toBe('completed');
    const answer=r=>r.messages.filter(m=>m.role==='assistant'&&m.phase==='final_answer').at(-1)?.text||'';
    const ended=await run();
    assert.equal(ended.totalTurns,1);
    for(const marker of [code,...tokens])assert.ok(answer(ended).includes(marker),mode+' final answer omitted '+marker);
    if(!work) assert.equal(await stage(),'');
    console.log('PASS '+mode+': three original-turn attachments, four verified local markers, zero SSH uploads during local inspection.');
    if(!work){assert.equal((await readFile(started,'utf8')).trim(),'started');continue;}
    const once=await remote('cat attempts');
    assert.match(once,/^[a-f0-9]{32}$/);assert.ok(answer(ended).includes(once));
    assert.ok(answer(ended).includes(digest),'Expert omitted the remote digest');
    const staged=await remote("find . -path './.amble-attachments-*/*' -type f -print");
    assert.match(staged,/^\.\/\.amble-attachments-[0-9a-f-]+\/0\/detail\.txt$/);
    assert.equal((await remote('sha256sum '+staged)).split(' ')[0],digest);
    assert.equal(await remote('cat attempts'),once);
    console.log('PASS SSH expert: remote checksum matched; exactly one requested nested file staged; original command ran once.');
  }
}
