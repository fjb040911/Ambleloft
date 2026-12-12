'use strict';
// Developer preview: one offline synthetic quotation, no arbitrary sites, scripts,
// desktop access, credentials, submission, or model-controlled write operations.
const {randomUUID}=require('node:crypto');
const {imageInputCapability}=require('../../electron/model-capabilities.cjs');
const empty={type:'object',properties:{},additionalProperties:false};
const TOOLS=[
 {name:'computer_use_observe',description:'Read the user-opened synthetic quotation lab. Includes a synthetic preview image only if enabled and model supports it.',inputSchema:empty},
 {name:'computer_use_preview_draft',description:'Propose a quantity change to the synthetic quotation. Does not edit. User must review and apply in the lab.',inputSchema:{type:'object',properties:{observationId:{type:'string'},quantity:{type:'integer',minimum:1,maximum:100}},required:['observationId','quantity'],additionalProperties:false}}
];
const error=(code,message=code)=>Object.assign(Error(message),{code});
const validQuantity=n=>Number.isInteger(n)&&n>=1&&n<=100;
const expectedKeys=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k));
const HTML='<main><h1>Computer Use Lab: fictional quotation</h1><p>Product: Demo cable</p><label>Quantity <input id="quantity" type="number" min="1" max="100" value="2"></label><p>Unit price: 42</p><p>Total: <output id="total">84</output></p><p>Draft only. No submission.</p></main>';
class BrowserLabService{
 constructor({launch=async()=>require('playwright').chromium.launch({headless:true}),enabled=true}={}){this.enabled=enabled;this.launch=launch;this.sessions=new Map();this.closed=false;}
 get(runId,owner){const s=this.sessions.get(runId);return s&&s.owner===owner?s:null;}
 snapshot(runId,owner){const s=this.get(runId,owner);return {available:this.enabled&&!this.closed,session:s?{id:s.id,state:s.state,quantity:s.quantity,total:s.quantity*42,images:s.images,revision:s.revision,events:[...s.events],pending:s.pending?{id:s.pending.id,quantity:s.pending.quantity,total:s.pending.quantity*42}:null}:null};}
 async open(runId,owner,images=false){
  if(!this.enabled||this.closed)throw error('UNAVAILABLE','Computer Use lab unavailable');
  if(this.sessions.has(runId))throw error('BUSY','A lab session already exists');
  const s={id:randomUUID(),owner,runId,state:'opening',quantity:2,images:images===true,revision:0,events:[],pending:null,observation:null,queue:Promise.resolve(),browser:null,page:null,opening:null};this.sessions.set(runId,s);
  s.opening=(async()=>{
  try{
   s.browser=await this.launch();if(this.closed||s.state!=='opening')throw error('CANCELLED');
   s.page=await s.browser.newPage({viewport:{width:640,height:400}});await s.page.route('**/*',r=>r.abort());
   await s.page.setContent(HTML);if(this.closed||s.state!=='opening')throw error('CANCELLED');s.state='ready';this.event(s,'opened');return this.snapshot(runId,owner);
  }catch(e){await s.browser?.close().catch(()=>{});if(this.sessions.get(runId)===s)this.sessions.delete(runId);throw error('UNAVAILABLE','Could not open offline browser lab; verify installed Chromium.');}
  })();return s.opening;
 }
 need(runId,owner){const s=this.get(runId,owner);if(!s)throw error('FORBIDDEN','No user-opened lab for this conversation');return s;}
 serial(s,fn){const result=s.queue.then(fn);s.queue=result.catch(()=>{});return result;}
 clear(s){s.observation=null;s.pending=null;s.revision++;}
 event(s,kind){s.events.push({kind,at:new Date().toISOString(),revision:s.revision});if(s.events.length>20)s.events.shift();}
 async pause(runId,owner){const s=this.need(runId,owner);if(!['ready','paused'].includes(s.state))throw error('INVALID_STATE');s.state='paused';this.clear(s);await s.queue;this.event(s,'paused');return this.snapshot(runId,owner);}
 resume(runId,owner){const s=this.need(runId,owner);if(s.state!=='paused')throw error('INVALID_STATE');this.clear(s);s.state='ready';this.event(s,'resumed');return this.snapshot(runId,owner);}
 async close(runId,owner){const s=this.need(runId,owner);s.state='closing';this.clear(s);await s.queue;await s.opening?.catch(()=>{});try{await s.browser?.close();}catch{s.state='close-failed';throw error('UNVERIFIED','Browser close not confirmed');}if(this.sessions.get(runId)===s)this.sessions.delete(runId);return this.snapshot(runId,owner);}
 async shutdown(){this.closed=true;await Promise.allSettled([...this.sessions.values()].map(s=>this.close(s.runId,s.owner)));}
 async stop(runId){const s=this.sessions.get(runId);if(s&&s.state==='ready')await this.pause(runId,s.owner);}
 async closeRun(runId){const s=this.sessions.get(runId);if(s)await this.close(runId,s.owner);}
 async closeOwner(owner){await Promise.allSettled([...this.sessions.values()].filter(s=>s.owner===owner).map(s=>this.close(s.runId,s.owner)));}
 checkReady(s,signal){if(this.closed||this.sessions.get(s.runId)!==s||s.state!=='ready'||signal?.aborted)throw error('CANCELLED','Lab is paused, ended or unavailable');}
 async readValues(s){const raw=await s.page.locator('#quantity').inputValue();const total=await s.page.locator('#total').innerText();if(!validQuantity(Number(raw))||Number(total)!==Number(raw)*42)throw error('UNVERIFIED','Draft values do not reconcile');return {quantity:Number(raw),total:Number(total)};}
 async observe(s,config,signal){
  return this.serial(s,async()=>{this.checkReady(s,signal);const revision=s.revision;const values=await this.readValues(s);const snapshot=await s.page.locator('main').ariaSnapshot();
   let image=null;if(s.images&&config&&imageInputCapability(config)==='supported'){const png=await s.page.locator('main').screenshot({timeout:3000});if(png.length<=128*1024)image={type:'image',mimeType:'image/png',data:png.toString('base64')};}
   this.checkReady(s,signal);if(s.revision!==revision)throw error('STALE_OBSERVATION');const id=randomUUID();s.observation={id,revision};s.quantity=values.quantity;this.event(s,'observed');
   return {content:[{type:'text',text:JSON.stringify({target:'offline synthetic quotation',observationId:id,revision,values,snapshot,visualStatus:image?'synthetic image attached':'semantic only'})},...(image?[image]:[])],isError:false};
  });
 }
 async preview(s,args,signal){return this.serial(s,async()=>{this.checkReady(s,signal);if(!expectedKeys(args,['observationId','quantity'])||!validQuantity(args.quantity)||typeof args.observationId!=='string')throw error('INVALID_ARGUMENT');if(s.observation?.id!==args.observationId||s.observation.revision!==s.revision)throw error('STALE_OBSERVATION','Read the current lab before proposing a draft');s.pending={id:randomUUID(),quantity:args.quantity,revision:s.revision};this.event(s,'previewed');return {content:[{type:'text',text:JSON.stringify({status:'waiting_user_review',oldQuantity:s.quantity,newQuantity:args.quantity,newTotal:args.quantity*42,applied:false})}],isError:false};});}
 async apply(runId,owner,proposalId){const s=this.need(runId,owner);return this.serial(s,async()=>{this.checkReady(s);const p=s.pending;if(!p||p.id!==proposalId||p.revision!==s.revision)throw error('STALE_PROPOSAL');s.pending=null;await this.write(s,p.quantity);this.event(s,'user-approved');return this.snapshot(runId,owner);});}
 async reject(runId,owner,proposalId){const s=this.need(runId,owner);return this.serial(s,async()=>{this.checkReady(s);if(s.pending?.id!==proposalId)throw error('STALE_PROPOSAL');s.pending=null;this.event(s,'user-rejected');return this.snapshot(runId,owner);});}
 async userEdit(runId,owner,quantity){const s=this.need(runId,owner);return this.serial(s,async()=>{if(s.state!=='paused'||!validQuantity(quantity))throw error('INVALID_STATE');await this.write(s,quantity);this.event(s,'user-edited');return this.snapshot(runId,owner);});}
 async write(s,quantity){this.clear(s);try{await s.page.locator('#quantity').fill(String(quantity));await s.page.locator('#total').evaluate((el,value)=>{el.textContent=String(value);},quantity*42);const values=await this.readValues(s);if(values.quantity!==quantity)throw error('UNVERIFIED');s.quantity=quantity;}catch(e){s.state='recovery-required';throw error('UNVERIFIED','Draft state is unknown; end the lab before continuing');}}
 bind(runId,owner,getConfig){const s=this.get(runId,owner);if(!s||s.state!=='ready')return undefined;return {tools:()=>s.state==='ready'?TOOLS:[],call:async(name,args,signal)=>{if(name==='computer_use_observe'&&expectedKeys(args,[]))return this.observe(s,getConfig(),signal);if(name==='computer_use_preview_draft')return this.preview(s,args,signal);throw error('INVALID_ARGUMENT');}};}
}
module.exports={BrowserLabService,TOOLS};
