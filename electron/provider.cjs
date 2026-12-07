const {normalizeModelImageInputs}=require('./model-capabilities.cjs');
const outputCapabilities=require('../core/automation/output-capabilities.cjs');
const {normalizeLimits,resolveLimits}=require('./model-limits.cjs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');

async function writeJSON(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  try { await fs.writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 }); await fs.rename(tmp, file); }
  finally { await fs.rm(tmp, { force: true }); }
}
function isLocalHost(host) {
  if (['localhost', '127.0.0.1', '[::1]'].includes(host)) return true;
  const parts = host.split('.').map(Number);
  return parts.length === 4 && parts.every(n => Number.isInteger(n) && n >= 0 && n <= 255) &&
    (parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168));
}
function normalizeProvider(input) {
  if (!input || typeof input.baseUrl !== 'string' || typeof input.model !== 'string') throw new Error('请填写服务 Base URL 与模型 ID');
  let url;
  try { url = new URL(input.baseUrl.trim()); } catch { throw new Error('Base URL 格式不正确'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('端点只支持 HTTP(S)，不要在地址中填写密钥、参数或用户信息');
  if (url.protocol === 'http:' && !isLocalHost(url.hostname)) throw new Error('公网端点必须使用 HTTPS；HTTP 仅支持本机或局域网 IP');
  const baseUrl = url.href.replace(/\/+$/, '');
  if (/\/(responses|chat\/completions)$/.test(baseUrl)) throw new Error('请填写 API 根地址（例如 https://服务地址/v1），不要包含 /responses');
  const model = input.model.trim();
  if (!model || model.length > 200 || /[\r\n\x00]/.test(model)) throw new Error('模型 ID 不正确');
  const executable = (input.executable || '').trim();
  if (executable && (!path.isAbsolute(executable) || executable.length > 1000)) throw new Error('Codex 路径必须是可执行文件的绝对路径');
  if(input.protocol!==undefined&&!['auto','responses','chat'].includes(input.protocol))throw new Error('服务协议无效');
  const webSearch = input.webSearch ?? 'disabled';
  if (!['disabled', 'live'].includes(webSearch)) throw new Error('网页搜索设置无效');
  if (webSearch === 'live' && require('./chat-bridge.cjs').usesChat({ baseUrl, model, protocol: input.protocol || 'auto' })) throw new Error('原生网页搜索需要支持搜索工具的 Responses 服务，Chat Completions 不支持此选项');
  const limits=normalizeLimits(input.limits);
  const modelLimits={};
  if(input.modelLimits!==undefined && (!input.modelLimits || typeof input.modelLimits!=='object' || Array.isArray(input.modelLimits) || Object.keys(input.modelLimits).length>100))throw new Error('模型覆盖设置无效');
  for(const [id,value] of Object.entries(input.modelLimits||{})){Object.defineProperty(modelLimits,id,{value:normalizeLimits(value),enumerable:true});resolveLimits(limits,modelLimits[id]);}
  resolveLimits(limits);
  return { ...(input.modelToolCalls?{modelToolCalls:normalizeModelImageInputs(input.modelToolCalls,'模型工具调用能力')} : {}), modelImageInputs:normalizeModelImageInputs(input.modelImageInputs), webSearch, limits, modelLimits, baseUrl, model, executable, protocol:input.protocol||'auto', reasoningSummary: input.reasoningSummary !== false };
}
const fingerprint = config => createHash('sha256').update(JSON.stringify([config.baseUrl, config.model])).digest('hex');

function createProviderStore(directory, encryption, database) {
  const file = path.join(directory, 'provider.json');
  let queue = Promise.resolve();
  const read = async () => {
    let raw;
    try { raw = database ? await database.call('readSetting', {key:'providers'}) : JSON.parse(await fs.readFile(file, 'utf8')); if (!raw) return {version:2,defaultId:null,providers:[]}; }
    catch (error) { if (error.code === 'ENOENT') return { version: 2, defaultId: null, providers: [] }; throw new Error('模型配置无法读取，请保留文件并检查后重试'); }
    if (raw.version === 2) {
      if (!Array.isArray(raw.providers) || raw.providers.some(p => typeof p.id !== 'string') || new Set(raw.providers.map(p=>p.id)).size !== raw.providers.length || (raw.defaultId !== null && !raw.providers.some(p=>p.id===raw.defaultId))) throw new Error('模型配置格式不正确');
      raw.providers.forEach(normalizeProvider); return raw;
    }
    normalizeProvider(raw);
    // Keep legacy ciphertext intact; migration never decrypts or changes its keychain backend.
    return { version: 2, defaultId: 'legacy', providers: [{ ...raw, id: 'legacy', name: '原有模型服务', models: [raw.model] }] };
  };
  const publicConfig = p => p ? { ...normalizeProvider(p), id:p.id, name:p.name || p.model, models:p.models || [p.model], hasKey:!!p.encryptedKey, configured:true } : {baseUrl:'',model:'',executable:'',hasKey:false,configured:false};
  const serialize = operation => {const work=queue.then(operation);queue=work.catch(()=>{});return work;};
  const mutate = operation => serialize(async()=>{const state=await read();const result=await operation(state);await (database ? database.call('writeSetting',{key:'providers',value:state}) : writeJSON(file,state));return result;});
  return {
    async list() { await queue;const state=await read();return {defaultId:state.defaultId,providers:state.providers.map(publicConfig),removedIds:state.removedIds||[],legacyDefaultRuns:state.legacyDefaultRuns||[]}; },
    async public(id) { await queue;const state=await read();return publicConfig(state.providers.find(p=>p.id===(id||state.defaultId))); },
    save(input) { return mutate(async state=>{
      const config=normalizeProvider(input);
      const id=input.id || (input.create ? randomUUID() : state.defaultId || randomUUID());
      const old=state.providers.find(p=>p.id===id);
      if(input.modelToolCalls===undefined&&old?.baseUrl===config.baseUrl&&old.modelToolCalls)config.modelToolCalls=old.modelToolCalls;
      if(input.id&&!old)throw new Error('模型服务不存在');
      if(input.name!==undefined&&(typeof input.name!=='string'||!input.name.trim()||input.name.length>120))throw new Error('请填写 1–120 字的服务名称');
      const models=input.models || [config.model];
      if(!Array.isArray(models)||!models.length||models.length>100||models.some(m=>typeof m!=='string'||!m.trim()||m.length>200||/[\r\n\x00]/.test(m)))throw new Error('模型列表不正确');
      const unique=[...new Set(models.map(m=>m.trim()))];if(!unique.includes(config.model))throw new Error('默认模型必须在模型列表中');
      if(input.apiKey!==undefined&&(typeof input.apiKey!=='string'||input.apiKey.length>10000||/[\r\n\x00]/.test(input.apiKey)))throw new Error('API Key 格式不正确');
      let encryptedKey='';
      if(input.apiKey){if(!encryption.isEncryptionAvailable())throw new Error('系统加密存储不可用，未保存 API Key');encryptedKey=encryption.encryptString(input.apiKey).toString('base64');}
      else if(!input.clearKey&&old?.encryptedKey){if(old.baseUrl!==config.baseUrl)throw new Error('端点已更换，请重新填写 API Key 或明确移除密钥，避免将旧密钥发送到新服务');encryptedKey=old.encryptedKey;}
      const saved={...config,id,revision:(old?.revision||0)+1,name:input.name?.trim()||old?.name||config.model,models:unique,encryptedKey};
      saved.outputProfiles=(old?.outputProfiles||[]).filter(p=>unique.includes(p.model)&&outputCapabilities.valid(p,outputCapabilities.key({...saved,model:p.model})));
      state.providers=old?state.providers.map(p=>p.id===id?saved:p):[...state.providers,saved];state.defaultId ||= id;
      return publicConfig(saved);
    }); },
    setDefault(id) { return mutate(state=>{if(!state.providers.some(p=>p.id===id))throw new Error('模型服务不存在');state.defaultId=id;}); },
    remove(id, {runs=[], inUse=()=>false, expectedReplacementId}={}) {
      return mutate(state=>{
        const {affectedRuns,removalImpact}=require('./provider-removal.cjs');
        const impact=removalImpact(state,id,runs);
        if(expectedReplacementId!==undefined && impact.replacementId!==expectedReplacementId)throw Error('默认服务已变更，请重新查看后删除');
        if(inUse(id))throw Error('有任务正在使用此服务，请在本轮结束后删除。');
        const legacy=affectedRuns(state,id,runs).filter(run=>!run.providerId).map(run=>run.id);
        state.legacyDefaultRuns=[...new Set([...(state.legacyDefaultRuns||[]),...legacy])];
        state.removedIds=[...(state.removedIds||[]),id];
        state.providers=state.providers.filter(p=>p.id!==id);
        state.defaultId=impact.replacementId;
      });
    },
    async secret(id, model, owner, expectedDefaultId) {
      const stored=await serialize(async()=>{
        const state=await read();
        if(expectedDefaultId && state.defaultId!==expectedDefaultId)throw Error('默认服务已变更，请重新确认后发送。');
        const provider=state.providers.find(p=>p.id===(id||state.defaultId));
        if(provider && owner)owner.usingProviderId=provider.id;
        return provider;
      });
      if(!stored)throw new Error('请先在设置中配置对应的模型服务');
      const config=normalizeProvider({...stored,model:model||stored.model});
      if(model&&!(stored.models||[stored.model]).includes(model))throw new Error('模型已从服务配置中移除，请恢复配置后再继续会话');
      let apiKey='';
      if(stored.encryptedKey){if(!encryption.isEncryptionAvailable())throw new Error('系统加密存储不可用，无法读取 API Key');try{apiKey=encryption.decryptString(Buffer.from(stored.encryptedKey,'base64'));}catch{throw new Error('API Key 无法解密，请在设置中重新填写');}}
      const capabilityKey=outputCapabilities.key({...stored,...config});
      const outputProfiles=(stored.outputProfiles||[]).filter(p=>outputCapabilities.valid(p,capabilityKey));
      const detected=outputProfiles.toSorted((a,b)=>b.verifiedAt-a.verifiedAt)[0]?.protocol;
      const result={...config,discoverModelLimits:true,effectiveLimits:resolveLimits(config.limits,config.modelLimits[config.model]),id:stored.id,revision:stored.revision||0,apiKey,outputProfiles,...(config.protocol==='auto'&&detected?{detectedProtocol:detected}:{})};
      require('../core/project-insights/usage.cjs').bind(result,database);
      return outputCapabilities.bind(result,profile=>mutate(state=>{
        const current=state.providers.find(p=>p.id===stored.id);
        if(!current||!(current.models||[current.model]).includes(config.model)||outputCapabilities.key({...current,model:config.model})!==capabilityKey)return;
        const record={key:capabilityKey,model:config.model,...profile};
        current.outputProfiles=[...(current.outputProfiles||[]).filter(p=>outputCapabilities.valid(p,outputCapabilities.key({...current,model:p.model}))&&!(p.key===record.key&&p.protocol===record.protocol&&p.streaming===record.streaming)),record].slice(-200);
      }));
    },
  };
}
function redact(message, key) { return key ? String(message).split(key).join('[REDACTED]') : String(message); }
async function probeProvider(config) {
  // Fixed, non-business fixture. Verify schema and protocol through the same
  // bounded adapter used by planning, rather than accepting any HTTP 200.
  const {generate}=require('../core/automation/provider.cjs');
  const {structuredErrorMessage}=require('../core/automation/structured-output.cjs');
  const schema={type:'object',additionalProperties:false,required:['status','count'],properties:{status:{type:'string',enum:['ok']},count:{type:'integer',enum:[2]}}};
  // Retest the strongest representable format, even when a cached fallback exists.
  config.outputProfiles=[];
  try{
    await generate(config,{prompt:'Return JSON with status "ok" and count 2. This is a connection and structured output compatibility test.',input:{test:true},outputSchema:schema,maxOutputTokens:1024,repairInvalidOutput:true,probeProtocol:true},AbortSignal.timeout(45000));
    const capability=config.outputProfiles.find(p=>!p.streaming);
    return {message:'端点与结构化输出测试通过。',capability:{model:config.model,...capability}};
  }catch(error){
    if(error.name==='TimeoutError'||error.name==='AbortError')throw Error('端点测试超时，请检查地址、网络或模型响应速度。');
    const message=structuredErrorMessage(error);
    if(message!==error.message)throw Error(message);
    throw Error('端点未通过协议或结构化输出测试，请检查地址、模型和服务协议。'+(error.diagnostics?.httpStatus?' HTTP '+error.diagnostics.httpStatus:''));
  }
}

module.exports = { writeJSON, normalizeProvider, createProviderStore, fingerprint, redact, probeProvider, isLocalHost };
