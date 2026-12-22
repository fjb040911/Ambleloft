const test=require('node:test'),assert=require('node:assert/strict');
const {describe,observe}=require('../core/extensions/expert-activity.cjs');
test('run evidence only counts actual in-scope calls and never stores arguments or results',async()=>{
 const activity=describe({id:'test.books',manifest:{version:'1',operations:[{id:'books.read',title:'Read'}]}},[{name:'sort',label:'Sort'}],['books.read','books.read']);
 let changed=0;
 const call=(id,fn)=>observe(activity,id,fn,()=>changed++);
 assert.equal(activity.operations.length,1);
 assert.equal(activity.operations[0].returned,0);
 await call('books.unknown',()=>null);
 await call('books.read',async()=>({text:'secret'}));
 await call('books.read',async()=>({isError:true}));
 await call('books.read',async()=>({ok:false,error:{message:'secret'}}));
 await assert.rejects(call('books.read',()=>{throw Error('secret')}),/secret/);
 assert.deepEqual(activity.operations,[{id:'books.read',title:'Read',returned:1,failed:3}]);
 assert.equal(changed,4);
 assert.doesNotMatch(JSON.stringify(activity),/secret|unknown/);
});
