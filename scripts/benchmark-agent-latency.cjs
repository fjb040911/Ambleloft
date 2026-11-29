// node scripts/benchmark-agent-latency.cjs [samples per scenario]
// Runs the installed engine, a real command and SQLite in a temporary profile.
// The loopback provider removes network/model variance and performs no inference.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const {AgentRuntime} = require('../electron/agent-runtime.cjs');
const {Database} = require('../electron/database.cjs');
const {ChatInputs} = require('../core/forms/chat-inputs.cjs');

function message(text) {
  return {id:randomUUID(), type:'message', role:'assistant', status:'completed', content:[{type:'output_text',text}]};
}

function stream(res, item) {
  const response = {id:randomUUID(), object:'response', status:'in_progress', output:[]};
  let seq = 0;
  function send(type, data) {
    res.write('event: '+type+'\ndata: '+JSON.stringify({type,sequence_number:seq++,...data})+'\n\n');
  }
  res.writeHead(200, {'content-type':'text/event-stream'});
  send('response.created', {response});
  send('response.output_item.added', {output_index:0,item});
  send('response.output_item.done', {output_index:0,item});
  send('response.completed', {response:{...response,status:'completed',output:[item]}});
  res.end();
}

async function waitFor(predicate) {
  const deadline = performance.now() + 20000;
  while (!predicate()) {
    if (performance.now() > deadline) throw Error('Timed out waiting for benchmark milestone');
    await delay(2);
  }
}

function distribution(rows) {
  const result = {};
  for (const key of Object.keys(rows[0])) {
    const values = rows.map(r=>r[key]).sort((a,b)=>a-b);
    assert.ok(values.every(Number.isFinite), key+' was not observed');
    const percentile = p=>Number(values[Math.ceil(values.length*p)-1].toFixed(1));
    result[key] = {p50:percentile(0.5), p95:percentile(0.95)};
  }
  return result;
}

async function main(samples) {
  assert.ok(Number.isSafeInteger(samples) && samples>0);
  let sample;
  const question='What is the current progress?';
  const server=http.createServer(async(req,res)=>{
    let raw=''; for await(const chunk of req)raw+=chunk;
    const body=JSON.parse(raw);
    if (!body.stream) {
      // The user message is part of the router's serialized structured input.
      const asking=sample.questionAt!==undefined;
      sample[asking?'followupBytes':'routerBytes']=Buffer.byteLength(raw);
      const decision=asking?{action:'reply',reply:'Checking the directory.'}:{action:'execute',reply:'Inspect the directory and report.'};
      res.writeHead(200,{'content-type':'application/json'});
      res.end(JSON.stringify({status:'completed',output:[message(JSON.stringify(decision))]}));
    } else if (!sample.workerBytes) {
      sample.workerBytes=Buffer.byteLength(raw);
      const tools=body.tools.flatMap(t=>t.type==='namespace'?t.tools.map(member=>({...member,namespace:t.name})):[t]);
      const tool=tools.find(t=>t.name==='exec_command');
      stream(res,{id:randomUUID(),call_id:randomUUID(),type:'function_call',name:tool.name,namespace:tool.namespace,
        arguments:JSON.stringify({cmd:'pwd'}),status:'completed'});
    } else if (sample.kind==='seed') {
      sample.heldResponse=res;
    } else {
      stream(res,message('Verified.'));
    }
  });
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'amble-agent-latency-'));
  const database=new Database(directory);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const provider={secret:async()=>({id:'local',model:'fixture',protocol:'responses',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1'})};
  const rt=new AgentRuntime({directory,database,workspace:{read:async()=>({projects:[]})},provider,publish(){}});
  const queue=new ChatInputs({database,runtime:rt,publish(){}});
  rt.chatInputs=queue;
  // Observe the same boundaries on versions that predate built-in measurements.
  const factory=rt.rpcFactory;
  rt.rpcFactory=options=>{
    const rpc=factory(options),call=rpc.call.bind(rpc);
    rpc.call=async(method,params,...args)=>{
      if ((method==='thread/start'||method==='thread/resume') && params.developerInstructions)
        sample.instructionBytes=Buffer.byteLength(params.developerInstructions);
      if (method==='turn/start')sample.inputBytes=Buffer.byteLength(params.input[0].text);
      const result=await call(method,params,...args);
      if (method==='turn/start' && result?.turn?.id)sample.workerStartedMs??=performance.now()-sample.start;
      return result;
    };
    return rpc;
  };
  const notify=rt.notification.bind(rt);
  rt.notification=(ctx,event)=>{
    if (event.method==='turn/started' && event.params.threadId===ctx.run.threadId)
      sample.workerStartedMs??=performance.now()-sample.start;
    return notify(ctx,event);
  };
  const changed=rt.changed.bind(rt);
  rt.changed=(run,...args)=>{
    const root=run.messages.findLast(m=>m.role==='user'&&!m.turnKey);
    if (sample && root) {
      const reply=run.messages.findLast(m=>m.agentRole==='conversation'&&m.role==='assistant'&&m.turnKey===root.id);
      if (reply)sample.firstResponseMs??=performance.now()-sample.start;
      if (reply && sample.questionAt!==undefined && reply.id!=='conversation:'+root.id)
        sample.followupMs??=performance.now()-sample.questionAt;
      if (run.tools.some(t=>t.turnKey===root.id))sample.firstToolMs??=performance.now()-sample.start;
    }
    return changed(run,...args);
  };
  const rows={short:[],continuation:[],activeFollowup:[]};
  try {
    await rt.init();await queue.initialize();
    for (let i=0;i<=samples;i++) {
      let runId;
      for (const kind of ['short','seed','continuation']) {
        sample={kind,start:performance.now()};
        const prompt=kind==='seed'?'Check the working directory. '+'Long reference text for the next step. '.repeat(190):'Verify the working directory.';
        // The loopback fixture emits only the fixed read-only pwd command. Exclude
        // interactive approval latency, which differs across operating systems.
        await rt.start({runId,prompt,permission:'full'},{userAuthored:true});
        const ctx=rt.active;runId=ctx.run.id;
        if (kind==='seed') {
          await waitFor(()=>sample.heldResponse);
          sample.questionAt=performance.now();
          const receipt=await queue.append({runId,clientMutationId:randomUUID(),text:question});
          await waitFor(()=>sample.followupMs!==undefined);
          while ((await queue.get(receipt.id)).state!=='delivered') {
            if(performance.now()-sample.questionAt>20000)throw Error('Follow-up receipt timed out');
            await delay(2);
          }
          stream(sample.heldResponse,message('Recorded the verified evidence. '.repeat(180)));
        }
        await waitFor(()=>!rt.contexts.size);
        assert.equal(ctx.run.status,'completed',ctx.run.error);
        if (!i) continue; // warm-up
        if (kind==='seed')rows.activeFollowup.push({firstResponseMs:sample.followupMs,routerBytes:sample.followupBytes});
        else rows[kind].push({firstResponseMs:sample.firstResponseMs,workerStartedMs:sample.workerStartedMs,
          firstToolMs:sample.firstToolMs,completedMs:performance.now()-sample.start,routerBytes:sample.routerBytes,
          handoffBytes:sample.instructionBytes+sample.inputBytes,workerBytes:sample.workerBytes});
      }
    }
    console.log(JSON.stringify({samples,...Object.fromEntries(Object.entries(rows).map(([key,values])=>[key,distribution(values)]))},null,2));
  } finally {
    await rt.shutdown();await queue.shutdown();await database.close();
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    await fs.rm(directory,{recursive:true,force:true,maxRetries:8,retryDelay:100});
  }
}
main(Number(process.argv[2]||20)).catch(error=>{console.error(error);process.exitCode=1;});
