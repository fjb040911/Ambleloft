const {test}=require('node:test'),assert=require('node:assert/strict');
const {intent,definition,catalogId}=require('../core/extensions/a2ui/protocol.cjs');
const {read}=require('../core/extensions/a2ui/artifact.cjs');
const {createHash}=require('node:crypto');
const raw='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR4kAAAAASUVORK5CYII=';
const sha=v=>createHash('sha256').update(Buffer.from(v,'base64')).digest('hex');
test('gallery actions take the operation only from the declared component',()=>{
 const msg=(k,fields)=>({version:'1.0',[k]:{surfaceId:'demo',...fields}});
 const card=definition(JSON.stringify([msg('createSurface',{catalogId,sendDataModel:false}),
 msg('updateComponents',{components:[{component:'Column',id:'root',children:['g','sync']},
  {component:'ArtifactGallery',id:'g',items:{'@path':'/view/gallery'},label:'Gallery',operation:'getPhoto'},
  {component:'Refresh',id:'sync',operation:'refresh',watch:{'@path':'/view/busy'}}]}),
 msg('updateDataModel',{path:'/draft',value:{}})]));
 const request=params=>intent(card,{method:'a2ui/artifact',params:{componentId:'g',key:'photo',variant:'original',...params}});
 assert.deepEqual(request({operation:'delete',projectId:'forged'}),{name:'getPhoto',read:true,artifact:true,context:{key:'photo',variant:'original'}});
 assert.deepEqual(request({variant:'inspect',operation:'write'}),{name:'getPhoto',read:true,artifact:true,context:{key:'photo',variant:'inspect'}});
 for(const value of [{componentId:'sync'},{key:'../photo'},{key:'https://a'},{variant:'html'}])assert.throws(()=>request(value));
});
test('PNG pages have bounded size, stable source and digest, and no active formats',async()=>{
 const get=i=>({total:raw.length,sha256:sha(raw),artifactChunk:raw.slice(i,i+32)});
 assert.equal(await read(get),raw);
 for(const patch of [{total:1800001},{artifactChunk:''},{sha256:'bad'},{total:raw.length-1}])
   await assert.rejects(read(i=>({...get(i),...(i?patch:{})})));
 const html=Buffer.from('<html>'.repeat(50)).toString('base64');
 await assert.rejects(read(()=>({total:html.length,sha256:sha(html),artifactChunk:html})));
});
