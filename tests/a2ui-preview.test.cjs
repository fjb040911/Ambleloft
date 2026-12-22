'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {catalogId,definition}=require('../core/extensions/a2ui/protocol.cjs');
const {snapshot}=require('../core/extensions/a2ui/history.cjs');
function preview(props){
 const wire=(name,values)=>({version:'1.0',[name]:{surfaceId:'preview',...values}});
 return definition(JSON.stringify([
   wire('createSurface',{catalogId,sendDataModel:false}),
   wire('updateComponents',{components:[
     {id:'root',component:'Column',children:['text','preview','refresh']},
     {id:'text',component:'Text',text:'Summary'},
     {id:'preview',component:'RasterPreview',label:'Preview',png:{'@path':'/view/data'},...props},
     {id:'refresh',component:'Refresh',operation:'update',watch:{'@path':'/view/busy'}}
   ]}),
   wire('updateDataModel',{path:'/draft',value:{}}),
   wire('updateDataModel',{path:'/view',value:{busy:false,data:'private-image-data'}})
 ]));
}
test('image fields accept bindings only, no links or events',()=>{
 assert.throws(()=>preview({png:'https://invalid.example/test.png'}));
 assert.throws(()=>preview({png:{'@path':'/other/key'}}));
 assert.throws(()=>preview({src:'data:text/html,hello'}));
 assert.throws(()=>preview({action:{}}));
});
test('image bytes and controls stay out of historical snapshots',()=>{
 const saved=JSON.stringify(snapshot(preview()));
 assert.match(saved,/Summary/);
 assert.doesNotMatch(saved,/private-image-data|RasterPreview|Refresh/);
});
