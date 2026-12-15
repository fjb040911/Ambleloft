const {streamInterruption,streamRecovery}=require('../core/models/stream-recovery.cjs');
const {TextSpool,append:appendText,spoolObject}=require('./text-spool.cjs');
const {packets}=require('./stream-json.cjs');
const {writeChunk}=require('./byte-stream.cjs');
const {applyImageInputPolicy,currentImageMessages}=require('./model-capabilities.cjs');
const {resolveBudget,recoverBudget,estimateInput,thinking,limitErrorKind}=require('../core/models/budget.cjs');
const {discoverCapacity}=require('../core/models/capacity.cjs');
// Codex owns tool execution and approvals. The bridge translates protocols,
// records metadata and stops further requests when a no-progress loop persists.
const http = require('node:http');
const {ToolLoopGuard, PAUSE_MESSAGE, REMINDER, safeName} = require('./tool-loop-guard.cjs');
const {toolCatalog, callDiagnostic, responseObserver} = require('./run-diagnostics.cjs');
const { randomUUID, createHash } = require('node:crypto');
const usesChat = config => config.protocol === 'chat' || ((!config.protocol || config.protocol === 'auto') && (config.detectedProtocol ? config.detectedProtocol === 'chat' : /^deepseek/i.test(config.model)));
const toolName = item => {
  const readable=item.namespace?`${item.namespace}__${item.name}`:item.name;
  // Keep names copyable for Chat models; random-looking suffixes are prone to
  // transcription errors. Use the same deterministic mapping for history.
  return /^[a-zA-Z0-9_-]{1,64}$/.test(readable)?readable:
    String(item.name).replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,32)+'_'+createHash('sha256').update((item.namespace||'')+'/'+item.name).digest('hex').slice(0,24);
};
// Some compatible services reject tool_choice even when it is "none" if tools
// is absent. Normalize after capability filtering and protocol translation.
function normalizeToolSelection(body) {
  if(body.tools?.length)return body;
  const {tools,tool_choice,parallel_tool_calls,...withoutTools}=body;
  return withoutTools;
}
function translateRequest(data,config){
  return translateChatRequest(applyImageInputPolicy(data,config),config);
}
function translateChatRequest(data, config) {
  if(data.previous_response_id)throw new Error('协议适配需要完整会话历史，不能使用 previous_response_id');
  const definitions = new Map();
  const tools=[];
  function add(tool,namespace) {
    if(tool.type==='namespace'){for(const child of tool.tools||[])add(child,tool.name);return;}
    if(!['function','custom'].includes(tool.type))throw new Error(`此协议暂不支持工具类型：${tool.type}`);
    const entry={...tool,namespace};const name=toolName(entry);if(definitions.has(name))throw new Error('工具名称重复，无法安全映射');definitions.set(name,entry);
    tools.push({type:'function',function:{name,description:tool.description||'',parameters:tool.type==='custom'?{type:'object',properties:{input:{type:'string',description:'Complete raw input for this tool.'}},required:['input'],additionalProperties:false}:tool.parameters||{type:'object',properties:{}}}});
  }
  for(const tool of data.tools||[])add(tool);
  const messages=[];let reasoning='';
  const pendingCalls=new Set();let toolImages=[];
  const flushImages=()=>{
    if(toolImages.length){messages.push({role:'user',content:toolImages});toolImages=[];}
  };
  const imagePart=c=>({type:'image_url',image_url:{url:c.image_url,...(c.detail?{detail:c.detail}:{})}});
  if(data.instructions)messages.push({role:'system',content:data.instructions});
  for(const item of typeof data.input==='string'?[{role:'user',content:data.input}]:data.input||[]) {
    if(item.type==='reasoning'){reasoning+=(item.content?.map(c=>c.text).join('\n')||item.summary?.map(c=>c.text).join('\n')||'');continue;}
    if(['function_call','custom_tool_call'].includes(item.type)){
      const last=messages.at(-1);const message=last?.role==='assistant'?last:{role:'assistant',content:null};
      if(message!==last)messages.push(message);
      if(reasoning){message.reasoning_content=reasoning;reasoning='';}
      pendingCalls.add(item.call_id);
      message.tool_calls||=[];message.tool_calls.push({id:item.call_id,type:'function',function:{name:toolName(item),arguments:item.type==='custom_tool_call'?JSON.stringify({input:item.input}):item.arguments}});continue;
    }
    if(['function_call_output','custom_tool_call_output'].includes(item.type)){
      let content=item.output;
      if(Array.isArray(content)){
        const text=[];
        for(const part of content){
          if(['input_text','output_text','text'].includes(part.type))text.push(part.text);
          else if(part.type==='input_image'){
            // Chat tool messages cannot carry images. Attach them after all parallel
            // tool results, so no user message splits an assistant/tool exchange.
            toolImages.push({type:'text',text:`Image returned by tool call ${item.call_id}:`},imagePart(part));
            text.push('[Image attached after tool results]');
          }else throw new Error(`此协议暂不支持工具结果类型：${part.type}`);
        }
        content=text.join('\n');
      }
      messages.push({role:'tool',tool_call_id:item.call_id,content:typeof content==='string'?content:JSON.stringify(content)});
      pendingCalls.delete(item.call_id);
      if(!pendingCalls.size)flushImages();
      continue;
    }
    flushImages();
    if(item.type&&item.type!=='message')throw new Error(`此协议暂不支持输入类型：${item.type}`);
    let content=item.content;
    if(Array.isArray(content))content=content.map(c=>{
      if(['input_text','output_text','text'].includes(c.type))return {type:'text',text:c.text};
      if(c.type==='input_image')return imagePart(c);
      throw new Error(`此协议暂不支持内容类型：${c.type}`);
    });
    const message={role:item.role==='developer'?'system':item.role,content};
    if(item.role==='assistant'&&reasoning){message.reasoning_content=reasoning;reasoning='';}
    messages.push(message);
  }
  flushImages();
  const body={model:data.model,messages,stream:true,stream_options:{include_usage:true},...(tools.length?{tools}:{}),...(/^deepseek/i.test(config.model)?{thinking:{type:config.reasoningSummary===false?'disabled':'enabled'}}:{})};
  if(data.max_output_tokens)body.max_tokens=data.max_output_tokens;
  if(data.temperature!==undefined)body.temperature=data.temperature;
  if(data.tool_choice&&typeof data.tool_choice==='string')body.tool_choice=data.tool_choice;
  return {body:normalizeToolSelection(body),definitions};
}
function resolveTool(name, definitions) {
  if(definitions.has(name))return definitions.get(name);
  // Only exact aliases of tools advertised in this request; ambiguous aliases are rejected.
  const matches=[...definitions.values()].filter(tool=>name===tool.name ||
    (tool.namespace && name===tool.namespace+'.'+tool.name));
  return matches.length===1?matches[0]:undefined;
}
function resolveStreamTool(parts, definitions) {
  const exact=resolveTool(parts.join(''),definitions);
  if(exact)return exact;
  // Some compatible gateways repeat the complete name on argument deltas.
  // Accept only identical chunks that each resolve to one advertised tool.
  if(parts.length>1&&parts.every(part=>part===parts[0]))return resolveTool(parts[0],definitions);
}
async function* readSSE(body) {
  const decoder=new TextDecoder();let buffer='';
  for await(const chunk of body){buffer+=decoder.decode(chunk,{stream:true});buffer=buffer.replace(/\r\n/g,'\n');let end;
    while((end=buffer.indexOf('\n\n'))>=0){const block=buffer.slice(0,end);buffer=buffer.slice(end+2);const data=block.split('\n').filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');if(data)yield data;}
    if(buffer.length>8*1024*1024)throw new Error('模型流事件过大');
  }
  if(buffer.trim())throw Object.assign(new Error('模型流在事件结束前断开'),{code:'INCOMPLETE_STREAM'});
}
// Never retain the raw error body: gateways can echo credentials or image data.
function sanitizeError(value,key){
  let text=typeof value==='string'?value:'';
  if(key)text=text.split(key).join('[REDACTED]');
  return text.replace(/data:[^\s"']+/gi,'[IMAGE REDACTED]')
    .replace(/Bearer\s+[^\s"',;]+/gi,'Bearer [REDACTED]')
    .replace(/sk-[a-zA-Z0-9_-]+/g,'[REDACTED]')
    .replace(/[a-zA-Z0-9+/=_-]{128,}/g,'[DATA REDACTED]')
    .replace(/[\x00-\x1f\x7f]/g,' ').slice(0,600);
}
function modelRejectsImages(message,code){
  if(/^(image_input_not_supported|unsupported_image_input|model_does_not_support_images)$/i.test(code))return true;
  // A rejected file format, URL or size says nothing about the model's modality.
  if(/format|mime|encoding|dimensions?|resolution|image urls?\b|remote urls?\b|too (?:large|small)|格式|尺寸|大小/i.test(message))return false;
  return /(?:model|endpoint)\b[^.\n]{0,64}?(?:does not support|doesn't support|cannot (?:accept|process)) (?:images?\b|vision\b|multimodal\b)/i.test(message)
    || /(?:image inputs?|image_url|input_image|images|vision)\b['"]? (?:is |are )?(?:not supported|unsupported|only supported by certain models)\b/i.test(message)
    || /(?:model|endpoint)\b[^.\n]{0,48}?(?:is text.only|only supports? text)\b/i.test(message)
    || /模型.{0,18}(?:仅支持文[字本]|不支持(?:接收|输入|处理)?(?:图片|图像|视觉))/.test(message);
}
async function readUpstreamError(response,key){
  const reader=response.body?.getReader();let raw='';let size=0;let timer;
  if(reader){
    timer=setTimeout(()=>{void reader.cancel().catch(()=>{});},3000);
    try{while(size<16384){const {done,value}=await reader.read();if(done)break;
      raw+=Buffer.from(value.subarray(0,16384-size)).toString('utf8');size+=value.length;
    }}catch{}finally{clearTimeout(timer);await reader.cancel().catch(()=>{});}
  }
  let error;try{const parsed=JSON.parse(raw);error=parsed.error||parsed;}catch{}
  const message=sanitizeError(typeof error==='string'?error:error?.message,key);
  const code=sanitizeError(error?.code||error?.type,key);
  const hint=message+' '+code;
  const limitKind=limitErrorKind(hint);
  const rejectsImages=[400,415,422].includes(response.status)&&modelRejectsImages(message,code);
  const category=rejectsImages?'model_rejects_images':limitKind==='context'?'context_length_exceeded':limitKind==='output'?'output_budget_rejected':
    /image|vision|multimodal/i.test(hint)?'image_request_error':'upstream_error';
  const label=rejectsImages?'当前模型不支持图片输入':category==='context_length_exceeded'?'上下文超限':category==='output_budget_rejected'?'输出预算不受服务支持':category==='image_request_error'?'图片请求不受支持或格式无效':'请求被模型服务拒绝';
  return {upstreamCode:code||category,errorCategory:category,upstreamMessage:message?`${label}；${message}`:label};
}
// Complete the existing App Server turn with a labelled host receipt. This
// path has no provider request, inferred tool call, or token usage.
async function emitDisplayReceipt(emit,text){
  const id='msg_desktop_'+randomUUID();
  const response={id:'resp_desktop_'+randomUUID(),object:'response',created_at:Math.floor(Date.now()/1000),status:'in_progress',output:[]};
  const item={id,type:'message',role:'assistant',phase:'final_answer',status:'in_progress',content:[]};
  const part={type:'output_text',text:'',annotations:[]};
  const index={output_index:0,item_id:id,content_index:0};
  await emit('response.created',{response});
  await emit('response.output_item.added',{output_index:0,item});
  await emit('response.content_part.added',{...index,part});
  await emit('response.output_text.delta',{...index,delta:text});
  await emit('response.output_text.done',{...index,text});
  part.text=text;
  await emit('response.content_part.done',{...index,part});
  item.status='completed';item.content.push(part);
  await emit('response.output_item.done',{output_index:0,item});
  response.status='completed';response.output.push(item);
  await emit('response.completed',{response});
}
async function startChatBridge(config, sessionId = randomUUID(), passthrough = false, onDiagnostic = () => {}, onUsage = () => {}, options = {}) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId)) throw new Error("模型会话 ID 无效");
  // Make discovered context capacity available before the engine is launched.
  await discoverCapacity(config);
  const registeredImages=new Map();
  const token=randomUUID();const active=new Set();
  // Only a validated, terminal answer may flush an unmatched secret prefix.
  // Entries normally live until the engine echoes output_item.done via RPC.
  const finalTextIds=new Set();
  const loopGuard=new ToolLoopGuard();
  const server=http.createServer(async(req,res)=>{
    if(req.headers.authorization!==`Bearer ${token}`){res.writeHead(401);res.end();return;}
    if(req.method!=='POST'||req.url!=='/v1/responses'){res.writeHead(404);res.end();return;}
    let textSpool;const controller=new AbortController();active.add(controller);res.on('close',()=>controller.abort());
    const deadline=require('../core/automation/inference-deadline.cjs').inferenceDeadline(controller.signal,{timeoutMs:null,idleTimeoutMs:options.idleTimeoutMs||300000});
    const diagnostic={threadId:req.headers['thread-id'],parentThreadId:req.headers['x-codex-parent-thread-id'],requestId:randomUUID(),sessionId,startedAt:new Date().toISOString(),protocol:passthrough?'responses':'chat',stage:'request',events:0,done:false,finishReason:null};
    let usageAttempt=null;
    const usageNotify=async(status)=>{if(!usageAttempt)return;try{await onUsage({...usageAttempt,status,finishedAt:status==='running'?null:new Date().toISOString(),parentThreadId:diagnostic.parentThreadId,...(diagnostic.parentThreadId?{origin:'subagent'}:{})});}catch{}};
    const usageBegin=async(attempt)=>{usageAttempt={id:diagnostic.requestId+':'+attempt,hostRequestId:diagnostic.requestId,attempt,startedAt:new Date().toISOString(),usage:null};await usageNotify('running');};
    const started=performance.now();
    const report=()=>{diagnostic.durationMs=Math.round(performance.now()-started);try{onDiagnostic({...diagnostic});}catch{}};
    const forward=chunk=>writeChunk(res,chunk,controller.signal,waiting=>waiting?deadline.pause():deadline.resume());
    // Include SSE framing in the bounded packet. Tiny events otherwise require
    // three HTTP writes each; large final responses still await drain per 64 KiB.
    let seq=0;const emit=async(type,fields)=>{for(const part of packets(Object.defineProperties({type,sequence_number:seq++},Object.getOwnPropertyDescriptors(fields)),65536,{prefix:`event: ${type}\ndata: `,suffix:'\n\n'}))await forward(part);};
    try {
      const parts=[];let requestBytes=0;for await(const chunk of req){requestBytes+=chunk.length;if(requestBytes>32*1024*1024)throw Object.assign(new Error('请求过大：会话请求超过 32 MiB 传输预算；历史未截断，请缩小上下文或新建任务'),{code:'request_body_limit',httpStatus:413});parts.push(chunk);}const raw=Buffer.concat(parts,requestBytes).toString('utf8');parts.length=0;
      const rawData=JSON.parse(raw);
      const attachedMessages=currentImageMessages(rawData.input,registeredImages);
      let data=applyImageInputPolicy(rawData,config,attachedMessages);
      const route=options.displayRoute?.(data,diagnostic);
      if(route?.confirmation){
        res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
        await emitDisplayReceipt(emit,route.confirmation);
        diagnostic.stage='desktop_receipt';diagnostic.done=true;res.end();return;
      }
      if(route?.data)data=route.data;
      diagnostic.diagnosticVersion=1;
      const fingerprint=value=>loopGuard.fingerprint(value);
      diagnostic.tools=toolCatalog(data.tools,fingerprint);
      diagnostic.toolChoice=typeof data.tool_choice==='string'?safeName(data.tool_choice):data.tool_choice?.type||'auto';
      Object.assign(diagnostic,loopGuard.inspect(data,req.headers['thread-id']||'root'));
      if(diagnostic.loopGuard?.action==='pause'){
        diagnostic.stage='loop_guard';
        throw Object.assign(new Error(PAUSE_MESSAGE),{code:'tool_loop_detected'});
      }
      if(diagnostic.loopGuard?.action==='warn'){
        data={...data,input:[...(typeof data.input==='string'?[{role:'user',content:data.input}]:data.input||[]),{role:'developer',content:REMINDER}]};
      }
      await discoverCapacity(config,controller.signal);
      let budget=resolveBudget(config,{profile:options.profile||'chat',requested:data.max_output_tokens,reasoning:thinking(config,data),inputTokens:estimateInput({input:data.input,instructions:data.instructions,tools:data.tools})});
      data.max_output_tokens=budget.maxOutputTokens;
      diagnostic.budget=budget;diagnostic.outputBudgets=[budget.maxOutputTokens];
      const {body,definitions}=passthrough ? {body:normalizeToolSelection(data)} : translateChatRequest(data,config);
      const requestBody=JSON.stringify(body);
      diagnostic.requestBytes=Buffer.byteLength(requestBody);
      if(!passthrough){
        diagnostic.messageCount=body.messages.length;
        diagnostic.imageCount=body.messages.reduce((n,m)=>n+(Array.isArray(m.content)?m.content.filter(c=>c.type==='image_url').length:0),0);
      }
      if(config.effectiveLimits)diagnostic.limits={...config.effectiveLimits};
      const recovery=streamRecovery();
      let requestAttempt=0;
      async function openUpstream(payload,suffix=''){
        deadline.signal.throwIfAborted();
        await usageBegin(requestAttempt++);
        const result=await fetch(config.baseUrl+(passthrough?'/responses':'/chat/completions'),{method:'POST',headers:{'Content-Type':'application/json','X-Model-Client':'atelier-codex','X-Model-Session-Id':sessionId,'X-Request-Id':diagnostic.requestId+suffix,...(config.apiKey?{Authorization:'Bearer '+config.apiKey}:{})},body:payload,redirect:'error',signal:deadline.signal});
        diagnostic.httpStatus=result.status;diagnostic.stage='upstream_stream';
        if(!result.ok){
          const detail=await readUpstreamError(result,config.apiKey);
          Object.assign(diagnostic,detail);
          if(detail.errorCategory==='model_rejects_images'&&attachedMessages.size)
            diagnostic.rejectedImageMessageId=attachedMessages.values().next().value;
          throw Object.assign(Error(`模型服务返回 HTTP ${result.status}：${detail.upstreamMessage}`),{httpStatus:result.status,code:detail.upstreamCode});
        }
        usageAttempt.providerRequestId=result.headers.get('x-request-id')||undefined;
        return result;
      }
      let upstream;
      try{upstream=await openUpstream(requestBody);}
      catch(error){
        // Only retry explicit request validation failures. No streamed output
        // or action can have been accepted at this point. Keep the same tool.
        if(!route?.data || ![400,422].includes(error.httpStatus) ||
          !/tool[_ ]choice/iu.test(diagnostic.upstreamMessage+' '+diagnostic.upstreamCode))throw error;
        await usageNotify('failed');
        delete diagnostic.upstreamCode;delete diagnostic.upstreamMessage;delete diagnostic.errorCategory;
        delete body.tool_choice;
        diagnostic.toolChoice='auto';diagnostic.toolChoiceFallback=true;
        upstream=await openUpstream(JSON.stringify(body),'-choice-fallback');
      }
      async function reconnect(error,safe){
        deadline.signal.throwIfAborted();
        const interruption=streamInterruption(error,deadline.signal,{model:config.model,requestId:usageAttempt?.providerRequestId||diagnostic.requestId});
        if(!interruption)throw error;
        diagnostic.interruption=interruption;
        if(!recovery.claim(interruption,safe,deadline.signal)){
          diagnostic.streamInterrupted=true;
          throw Object.assign(Error('模型连接中断，本轮回复未完成。请核对已有结果后继续。'),{code:'INCOMPLETE_STREAM',cause:error});
        }
        diagnostic.streamRetried=true;diagnostic.stage='retrying_stream';report();
        await usageNotify('unknown');
        upstream=await openUpstream(JSON.stringify(body),'-stream-retry');
      }
      if(passthrough){
        res.writeHead(upstream.status,{'Content-Type':upstream.headers.get('content-type')||'application/json','Cache-Control':'no-cache'});
        const onResponseUsage=(usage,id)=>{usageAttempt.usage=usage;usageAttempt.providerRequestId=id||usageAttempt.providerRequestId;};
        let forwarded=false;
        const isStream=upstream.headers.get('content-type')?.includes('text/event-stream');
        const clientTools=tools=>(tools||[]).every(tool=>tool.type==='namespace'?clientTools(tool.tools):['function','custom'].includes(tool.type));
        while(true){
          // Hold only the initial SSE envelope. Once a delta, tool event or
          // bounded prefix is forwarded the downstream decoder owns this stream.
          const observe=responseObserver(diagnostic,fingerprint,onResponseUsage);
          const prefix=[];let prefixBytes=0;
          try{
            for await(const chunk of upstream.body){
              if(res.destroyed)break;
              const before=diagnostic.progressEvents||0;
              observe(chunk);if(diagnostic.progressEvents>before)deadline.touch();
              if(isStream&&!forwarded){
                prefixBytes+=chunk.length;
                if(!diagnostic.progressEvents&&prefixBytes<=16384){prefix.push(chunk);continue;}
                forwarded=true;
                for(const part of prefix)await forward(part);
                prefix.length=0;
              }
              forwarded=true;await forward(chunk);
            }
            if(isStream&&!diagnostic.done&&!diagnostic.metadataTruncated)throw Error('INCOMPLETE_STREAM');
            break;
          }catch(error){
            if(diagnostic.done)break;
            await reconnect(error,!forwarded&&clientTools(data.tools));
          }
        }
        await usageNotify(diagnostic.done&&diagnostic.finishReason==='completed'?'succeeded':'unknown');usageAttempt=null;
        diagnostic.stage='forwarded';res.end();return;
      }
      textSpool=new TextSpool();res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
      const response={id:'resp_'+randomUUID(),object:'response',created_at:Math.floor(Date.now()/1000),model:data.model,status:'in_progress',output:[]};
      await emit('response.created',{response});let reasoningItem,textItem,activeItem;const closedItems=new Set();let usage;
      const add=async item=>{item.index=response.output.length;response.output.push(item);await emit('response.output_item.added',{output_index:item.index,item:Object.defineProperty(Object.defineProperties({},Object.getOwnPropertyDescriptors(item)),'index',{value:undefined,enumerable:true,configurable:true})});return item;};
      // The engine consumes one active Responses item at a time.
      const closeItem=async item=>{
        if(!item||closedItems.has(item))return;
        const done={item_id:item.id,output_index:item.index,content_index:0};
        Object.defineProperty(done,'text',Object.getOwnPropertyDescriptor(item.content[0],'text'));
        if(item.type==='reasoning')await emit('response.reasoning_text.done',done);
        else {item.status='completed';await emit('response.output_text.done',done);await emit('response.content_part.done',{item_id:item.id,output_index:item.index,content_index:0,part:item.content[0]});}
        await emit('response.output_item.done',{output_index:item.index,item:Object.defineProperty(Object.defineProperties({},Object.getOwnPropertyDescriptors(item)),'index',{value:undefined,enumerable:true,configurable:true})});closedItems.add(item);
      };
      const segment=async kind=>{
        if(activeItem?.type===kind)return activeItem;
        await closeItem(activeItem);
        const id=(kind==='reasoning'?'rs_':'msg_')+response.id+'_part_'+response.output.length;
        const item=kind==='reasoning'?{id,type:kind,summary:[],content:[{type:'reasoning_text',text:''}]}:{id,type:kind,role:'assistant',status:'in_progress',content:[{type:'output_text',text:'',annotations:[]}]};
        // Short alternating segments must not retain the entire final response
        // in RAM or create thousands of tiny files. Share one append-only file.
        require('./text-spool.cjs').install(item.content[0],'text',textSpool.createSegment());
        activeItem=await add(item);
        if(kind==='message')await emit('response.content_part.added',{item_id:id,output_index:activeItem.index,content_index:0,part:{type:'output_text',text:'',annotations:[]}});
        return activeItem;
      };
      let calls,finish,outputRetried=false,correctionUsed=false;
      let keepEarlierReasoning=false;
      for(let attempt=0;attempt<3;attempt++){
        calls=new Map();finish=undefined;let done=false,attemptUsage;
        try{
          for await(const rawEvent of readSSE(upstream.body)){
            if(rawEvent==='[DONE]'){done=true;diagnostic.done=true;break;}
            diagnostic.events++;diagnostic.lastEventAt=new Date().toISOString();
            const chunk=JSON.parse(rawEvent);if(chunk.error)throw new Error('模型返回流式错误');if(chunk.usage){attemptUsage=chunk.usage;usageAttempt.usage=chunk.usage;}if(chunk.id)usageAttempt.providerRequestId=chunk.id;
            const choice=chunk.choices?.[0];if(!choice)continue;
            if(choice.finish_reason){finish=choice.finish_reason;diagnostic.finishReason=finish;}
            const delta=choice.delta||{};
            if(choice.finish_reason||delta.content||delta.reasoning_content||delta.reasoning||delta.reasoning_text||delta.tool_calls?.some(call=>call.function?.name||call.function?.arguments))deadline.touch();
            const thought=[delta.reasoning_content,delta.reasoning,delta.reasoning_text].find(v=>typeof v==='string'&&v.length);
            if(thought&&!keepEarlierReasoning){
              reasoningItem=await segment('reasoning');
              reasoningItem.content[0]||={type:'reasoning_text',text:''};appendText(reasoningItem.content[0],'text',thought,textSpool);
              await emit('response.reasoning_text.delta',{item_id:reasoningItem.id,output_index:reasoningItem.index,content_index:0,delta:thought});
            }
            if(delta.content){
              textItem=await segment('message');
              textItem.content[0]||={type:'output_text',text:'',annotations:[]};appendText(textItem.content[0],'text',delta.content,textSpool);
              await emit('response.output_text.delta',{item_id:textItem.id,output_index:textItem.index,content_index:0,delta:delta.content});
            }
            for(const call of delta.tool_calls||[]){
              const acc=calls.get(call.index)||{name:'',nameParts:[],args:'',id:''};
              if(call.function?.name){acc.name+=call.function.name;acc.nameParts.push(call.function.name);}
              appendText(acc,'args',call.function?.arguments||'',textSpool);if(call.id&&call.id!==acc.id)acc.id+=call.id;calls.set(call.index,acc);
            }
          }
          diagnostic.stage='validate_completion';
          if(!done||!finish)throw Error('INCOMPLETE_STREAM');
        }catch(error){
          await reconnect(error,!textItem);
          keepEarlierReasoning=!!reasoningItem;
          diagnostic.done=false;diagnostic.finishReason=null;
          attempt--;continue;
        }
        await usageNotify(done&&finish?(finish==='length'?'failed':'succeeded'):'unknown');usageAttempt=null;
        if(attemptUsage){usage||={prompt_tokens:0,completion_tokens:0,total_tokens:0};for(const key of Object.keys(usage))usage[key]+=attemptUsage[key]||0;}
        diagnostic.stage='validate_completion';
        if(!['stop','tool_calls','length'].includes(finish))throw new Error(`模型未正常完成：${finish}`);
        if(finish==='length'){
          // Tool calls are buffered below. Retry only while no answer text or
          // executable call has been delivered; never replay a visible answer.
          const next=recoverBudget(budget,{attempts:outputRetried?1:0,committed:!!textItem});
          if(next&&attempt<2){
            outputRetried=true;budget=next;body.max_tokens=next.maxOutputTokens;
            diagnostic.outputLimitRetried=true;diagnostic.budget=next;diagnostic.outputBudgets.push(next.maxOutputTokens);
            diagnostic.stage='recover_output';diagnostic.done=false;diagnostic.finishReason=null;
            upstream=await openUpstream(JSON.stringify(body),'-output-recovery');
            continue;
          }
          diagnostic.outputRecovery= textItem?'visible-output-preserved':'budget-exhausted';
        }
        // Never execute a truncated tool call.
        if(finish==='length'&&calls.size)throw new Error('工具参数被输出长度限制截断，未执行');
        diagnostic.calls=[...(diagnostic.calls||[]),...[...calls.values()].slice(0,64).map(call=>callDiagnostic(call.name,resolveStreamTool(call.nameParts,definitions)?.name,call.args,fingerprint,attempt))].slice(0,64);
        const unknown=[...calls.values()].filter(call=>!resolveStreamTool(call.nameParts,definitions));
        if(unknown.length&&!correctionUsed&&attempt<2){
          correctionUsed=true;
          diagnostic.toolCorrectionAttempts=1;
          const names=unknown.map(call=>/^[a-zA-Z0-9_.-]{1,160}$/.test(call.name)?call.name:'[invalid tool name]');
          diagnostic.rejectedTools=names.slice(0,20);
          const catalog=(body.tools||[]).map(tool=>({name:tool.function.name,requiredArguments:tool.function.parameters?.required||[]}));
          const correction={...body,messages:[...body.messages,{role:'system',content:'Your previous response requested unavailable or ambiguous tools: '+JSON.stringify(names.slice(0,20))+'. No tool calls from that response were executed. This is a FUNCTION NAME error, not an argument error. The complete list of callable function names and their required argument keys for THIS request is: '+JSON.stringify(catalog)+'. Copy the exact name from this list, including its namespace prefix. Argument keys (such as cmd or command) are not function names. Do not combine a namespace from one tool with the name of another, or reuse tools from earlier sessions. Use the matching schema in tools for the arguments. Retry the original request using only exact function names from the tools provided in this request. Do not invent tools. If no suitable tool exists, explain the limitation without calling it.'}]};
          body.messages=correction.messages;
          // Separate any streamed narration from the corrected response.
          if(textItem){textItem=await segment('message');appendText(textItem.content[0],'text','\n\n',textSpool);await emit('response.output_text.delta',{item_id:textItem.id,output_index:textItem.index,content_index:0,delta:'\n\n'});}
          diagnostic.stage='correct_tools';diagnostic.done=false;diagnostic.finishReason=null;
          upstream=await openUpstream(JSON.stringify(correction),'-tool-correction');
          continue;
        }
        break;
      }
      if(textItem)textItem.phase=calls.size?'commentary':'final_answer';
      if(finish==='stop'&&!calls.size&&textItem&&textItem===activeItem){
        if(finalTextIds.size>=256)finalTextIds.delete(finalTextIds.values().next().value);
        finalTextIds.add(textItem.id);
      }
      await closeItem(activeItem);
      diagnostic.stage='translate_tools';
      const translatedCalls=[];
      for(const call of calls.values()){
        const def=resolveStreamTool(call.nameParts,definitions);
        if(!def){
          const safeName=name=>/^[a-zA-Z0-9_.-]{1,160}$/.test(name)?name:'[invalid tool name]';
          diagnostic.returnedTool=safeName(call.name);
          diagnostic.toolNameDetails={length:call.name.length,chunks:call.nameParts.length,
            chunkLengths:call.nameParts.slice(0,32).map(part=>part.length),
            repeatedChunks:call.nameParts.length>1&&call.nameParts.every(part=>part===call.nameParts[0]),
            validCharacters:/^[a-zA-Z0-9_.-]+$/.test(call.name)};
          diagnostic.availableTools=[...definitions.keys()].slice(0,100).map(safeName);
          throw new Error('模型调用了未提供或名称不唯一的工具：'+sanitizeError(diagnostic.returnedTool,config.apiKey)+'；已尝试一次自动纠正，未执行本次响应中的工具调用');
        }
        const args=JSON.parse(call.args);const item={id:'fc_'+randomUUID(),call_id:call.id||randomUUID(),type:def.type==='custom'?'custom_tool_call':'function_call',name:def.name,...(def.namespace?{namespace:def.namespace}:{}),status:'completed'};
        if(def.type==='custom'){if(typeof args.input!=='string')throw new Error('工具输入无效');item.input=args.input;}else Object.defineProperty(item,'arguments',Object.getOwnPropertyDescriptor(call,'args'));spoolObject(item,textSpool);
        translatedCalls.push(item);
      }
      // Validate the whole batch before exposing any executable calls.
      for(const item of translatedCalls)await add(item);
      for(const item of response.output){const index=item.index;delete item.index;if(!closedItems.has(item))await emit('response.output_item.done',{output_index:index,item});}
      response.status=finish==='length'?'incomplete':'completed';
      if(finish==='length')response.incomplete_details={reason:'max_output_tokens'};
      response.usage={input_tokens:usage?.prompt_tokens||0,output_tokens:usage?.completion_tokens||0,total_tokens:usage?.total_tokens||0};
      diagnostic.usage=response.usage;
      await emit(finish==='length'?'response.incomplete':'response.completed',{response});diagnostic.stage='completed';res.end();
    }catch(error){
      diagnostic.failed=true;diagnostic.cancelled=controller.signal.aborted;
      diagnostic.timedOut=deadline.signal.reason?.code==='MODEL_RESPONSE_TIMEOUT';
      if(diagnostic.timedOut)error=Error('模型服务长时间未返回有效内容，已停止等待。请检查服务后继续任务。');
      diagnostic.errorType=error.name;
      diagnostic.causeCode=diagnostic.streamInterrupted?diagnostic.interruption?.causeCode:error.cause?.code;
      // Error details are bounded and sanitized before they reach diagnostics.
      diagnostic.reason=error.message==='CONTEXT_LIMIT'?'模型上下文容量不足，请减少参考内容或压缩对话':error instanceof SyntaxError?'JSON 格式解析失败':/^(模型|工具|此协议|请求过大)/.test(error.message)?error.message:'连接读取或转发失败';
      report();
      if(!res.destroyed){if(res.headersSent){await emit('error',{message:sanitizeError(error.message,config.apiKey),code:'bridge_error'}).catch(()=>{});res.end();}else{res.writeHead(error.httpStatus||502,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:diagnostic.reason,code:error.code||'bridge_error'}}));}}}
    finally{textSpool?.close();deadline.dispose();await usageNotify(controller.signal.aborted?'unknown':diagnostic.failed?'failed':'unknown');if(!diagnostic.failed)report();controller.abort();active.delete(controller);}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  return {config:{...config,baseUrl:`http://127.0.0.1:${server.address().port}/v1`,apiKey:token},
    registerAttachedMessage(text,id){registeredImages.set(text,id);},
    takeFinalTextId:id=>finalTextIds.delete(id),
    close(){finalTextIds.clear();for(const controller of active)controller.abort();server.close();server.closeAllConnections();}};
}
module.exports={startChatBridge,translateRequest,readSSE,usesChat,resolveTool};
