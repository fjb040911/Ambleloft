// Companion runtime for the signed EasyEDA connector. No executable path, URL or action is supplied by a package.
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {spawn} = require('node:child_process');
const {setTimeout: delay} = require('node:timers/promises');

const release = 'v1.22.0';
const binaries = {
  'darwin-arm64':['easyeda_darwin_arm64','9a6b96e4cc6e284a49d8185103430dad15e4216cdf36dffc1ce163df08a4b06c'],
  'darwin-x64':['easyeda_darwin_amd64','7ad7a9d565c57996b8eb02a18d501f471bae0cba82ec9f224ee3a78ba66ac481'],
  'linux-arm64':['easyeda_linux_arm64','82ccd968d0f086a4143706362955551974a46a0daea4bca73ae683b3164ca2f5'],
  'linux-x64':['easyeda_linux_amd64','60749362d52a3ff3a9facfaa5911d4de8b7d9a0db20a79ef0f1115a9494da772'],
  'win32-x64':['easyeda_windows_amd64.exe','23b8dde1c752c5029d3f86f3940641d2e72939c6f26a3fb824f60076506c97ff'],
};
const checksum = data => createHash('sha256').update(data).digest('hex');
async function bounded(response, limit) {
  if (!response.ok) {await response.body?.cancel(); throw Error('HTTP '+response.status);}
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > limit) throw Error('RESPONSE_LIMIT');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function prepare(directory, fetchRelease, signal) {
  const asset = binaries[process.platform+'-'+process.arch];
  if (!asset) throw Error('UNSUPPORTED_PLATFORM');
  const [name, digest] = asset;
  const folder = path.join(directory, 'easyeda-runtime', release);
  await fs.mkdir(folder,{recursive:true,mode:0o700});
  const file = path.join(folder,name);
  try {
    const info = await fs.lstat(file);
    if (!info.isFile() || info.size > 32*1024*1024 || checksum(await fs.readFile(file)) !== digest) throw Error('INTEGRITY');
    return file;
  } catch (error) {if (error.code !== 'ENOENT' && error.message !== 'INTEGRITY') throw error;}
  const temp = path.join(folder,randomUUID()+'.tmp');
  try {
    const response = await fetchRelease('https://github.com/zhoushoujianwork/easyeda-agent/releases/download/'+release+'/'+name,
      {signal:AbortSignal.any([signal,AbortSignal.timeout(150000)])});
    const bytes = await bounded(response,32*1024*1024);
    if (checksum(bytes)!==digest) throw Error('INTEGRITY');
    await fs.writeFile(temp,bytes,{flag:'wx',mode:0o700});
    signal.throwIfAborted();
    await fs.rename(temp,file);
    return file;
  } finally {await fs.rm(temp,{force:true});}
}
async function local(port, body) {
  if (!Number.isInteger(port)||port<60832||port>60841) throw Error('INVALID_PORT');
  const response = await fetch('http://127.0.0.1:'+port+(body?'/action':'/health'),{
    redirect:'error',signal:AbortSignal.timeout(body?10000:1000),
    ...(body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})
  });
  return JSON.parse((await bounded(response,512*1024)).toString());
}
async function health(port) {
  const data = await local(port);
  if (data.service!=='easyeda-agent'||data.status!=='ok'||data.port!==port||!(Array.isArray(data.windows)||data.windows===null)) throw Error('UNKNOWN_SERVICE');
  return data;
}
async function discover() {
  const results = await Promise.allSettled(Array.from({length:10},(_,i)=>health(60832+i)));
  return results.filter(r=>r.status==='fulfilled').map(r=>r.value);
}
class EasyedaBridge {
  constructor(directory,fetchRelease=fetch) {this.directory=directory;this.fetchRelease=fetchRelease;}
  ensure() {
    if (!this.starting) {
      const controller = new AbortController();
      this.controller=controller;
      this.starting=this.start(controller.signal).finally(()=>{if(this.controller===controller){this.controller=null;this.starting=null;}});
    }
    return this.starting;
  }
  async start(signal) {
    const existing=await discover();
    if (existing.some(s=>s.port===60832||s.windows?.length)) return;
    const binary=await prepare(this.directory,this.fetchRelease,signal);
    signal.throwIfAborted();
    const owner=randomUUID();
    const child=spawn(binary,['daemon','serve-owned','--port','60832','--owner-id',owner,'--autosave-debounce','0s'],
      {windowsHide:true,stdio:['pipe','ignore','ignore'],env:require('./process-adapter.cjs').environment()});
    this.child=child;
    child.stdin.on('error',()=>{});
    let failed=false;
    child.once('error',()=>{failed=true;});
    child.once('exit',()=>{if(this.child===child)this.child=null;});
    try {
      for(let i=0;i<35;i++){
        signal.throwIfAborted();
        const service=await health(60832).catch(()=>null);
        if(service && (service.lifecycle?.ownerId===owner||child.exitCode!==null)){
          // The daemon accepts HTTP before the already-open editor re-registers its windows.
          const deadline=Date.now()+8000;
          let windowCount=service.windows?.length||0;
          let lastChange=Date.now();
          while(Date.now()<deadline && (!windowCount || Date.now()-lastChange<2000)){
            await delay(400,undefined,{signal});
            const next=await health(60832).catch(()=>null);
            const count=next?.windows?.length||0;
            if(count!==windowCount){windowCount=count;lastChange=Date.now();}
          }
          return;
        }
        if(failed||child.exitCode!==null)break;
        await delay(100,undefined,{signal});
      }
      throw Error('BRIDGE_START_FAILED');
    } catch(error){child.stdin.end();throw error;}
  }
  stop(){this.controller?.abort();this.controller=null;this.starting=null;this.child?.stdin.end();this.child=null;}
  async status(){
    const services=await discover();
    return {running:!!services.length,windows:services.flatMap(s=>(s.windows||[]).slice(0,128).filter(w=>typeof w.windowId==='string').map(w=>({
      port:s.port,windowId:w.windowId,project:String(w.context?.projectName||'').slice(0,256),type:String(w.context?.documentType||'').slice(0,80)
    })))};
  }
  async verify({port,windowId}){
    const state=await health(port);
    if(typeof windowId!=='string'||!state.windows?.some(w=>w.windowId===windowId))throw Error('WINDOW_GONE');
    const data=await local(port,{action:'document.current',windowId,timeoutMs:8000,payload:{}});
    if(!data.ok||!data.result?.uuid)throw Error('NO_DOCUMENT');
    if(!['schematic','pcb'].includes(data.result.documentType))throw Error('SELECT_DESIGN');
    return {document:String(data.result.uuid).slice(0,256)};
  }
}
module.exports={EasyedaBridge,prepare};
