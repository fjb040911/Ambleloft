'use strict';
const {createHash}=require('node:crypto');
function check(ok){if(!ok)throw Error('INVALID_ARGUMENT')}
async function read(get){
 let data='',hash,total;
 for(let i=0;i<48;i++){
   const part=await get(data.length);
   if(!i){hash=part.sha256;total=part.total;}
   const v=part.artifactChunk;
   check(typeof v==='string'&&v.length<=45000&&/^[a-zA-Z0-9+/]+={0,2}$/.test(v)&&
     Number.isInteger(total)&&total>=44&&total<=1800000&&part.total===total&&part.sha256===hash&&data.length+v.length<=total);
   data+=v;
   if(data.length===total)break;
 }
 const bytes=Buffer.from(data,'base64');
 check(data.length===total&&bytes.toString('base64')===data&&bytes.subarray(0,16).toString('hex')==='89504e470d0a1a0a0000000d49484452'&&
       createHash('sha256').update(bytes).digest('hex')===hash);
 const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20);
 check(w&&h&&w<=4096&&h<=4096&&w*h<=10000000&&bytes.subarray(-8).toString('hex')==='49454e44ae426082');
 return data;
}
module.exports={read};
