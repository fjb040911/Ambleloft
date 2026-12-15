'use strict';
// Exercise production parameter construction without launching a model or tools.
const {AgentRuntime}=require('../../electron/agent-runtime.cjs');
async function capture(input={},runtime={}){
  let captured;
  const context={config:{model:'fixture'},...input,run:{cwd:process.cwd(),messages:[],...input.run}};
  context.rpc={send(){},async call(method,params){
    if(method==='initialize')return {};
    if(!['thread/start','thread/resume'].includes(method))throw Error(method);
    captured=params;
    context.done=true;
    return {};
  }};
  await AgentRuntime.prototype.execute.call(runtime,context);
  return captured;
}
module.exports={capture};
