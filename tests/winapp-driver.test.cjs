'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createWinAppDriver}=require('./fixtures/winapp-driver.cjs');

const target={id:'window:391:0',exe:'C:\\test\\Example.exe',pid:279193,name:'测试'};
function setup(overrides={}) {
  const calls=[];
  const guard={name:'测试',identity:'279193/123',surface:391,title:'测试',surfacePid:target.pid,surfaceIdentity:'279193/123'};
  const page={windows:[{hwnd:391,title:'测试',elements:[
    {type:'Window',name:'测试',isEnabled:true,children:[
      {type:'Button',name:'打开',isEnabled:true,value:'private',x:12,y:14,width:80,height:24},
      {type:'Edit',name:'private',isEnabled:true,x:15,y:20,width:20,height:24}
    ]}
  ]}]};
  const driver=createWinAppDriver(target,'probe',{
    resolveBinary:async()=>'pinned',
    run:async(binary,args,signal)=>{
      calls.push({binary,args});
      return binary==='probe' ? (overrides.guard?.(calls.length)??guard) : (overrides.inspect?.(signal)??page);
    }
  });
  return {calls,driver};
}

test('only exact HWND inspect is issued and verified visible labels have no action refs',async()=>{
  const {calls,driver}=setup();
  await driver.open();
  const page=await driver.observe('one');
  assert.deepEqual(page.items,[{kind:'UIA Button',label:'打开',ancestors:['Window'],position:{x:12,y:14,width:80,height:24}}]);
  assert.equal(JSON.stringify(page).includes('private'),false);
  assert.deepEqual(calls.filter(c=>c.binary==='pinned').map(c=>c.args),
    [['ui','inspect','-w','391','--depth','16','--hide-offscreen','--json']]);
  assert.deepEqual(page.elements,[]);
  assert.equal(driver.canCapture,false);
  assert.equal(await driver.apply({id:'1',action:'click'}),false);
  assert.equal(calls.length,4);
});
test('foreign window, changed instance, unbound picker and closed session stop',async()=>{
  const foreign=setup({inspect:()=>({windows:[{hwnd:940,title:'测试',elements:[]}]})});
  await assert.rejects(foreign.driver.observe());
  const changed=setup({guard:i=>({name:'测试',identity:String(i),controls:[]})});
  await assert.rejects(changed.driver.observe());
  assert.throws(()=>createWinAppDriver({id:target.id,name:target.name},'probe'));
  foreign.driver.dispose();
  await assert.rejects(foreign.driver.observe());
});
test('revocation and takeover discard a delayed subprocess result',async()=>{
  for (const stop of ['dispose','invalidate']) {
    let started,finish;
    const entered=new Promise(resolve=>{started=resolve;});
    const {driver}=setup({inspect:()=>new Promise(resolve=>{finish=resolve;started();})});
    const observed=driver.observe('one');
    await entered;
    driver[stop]();
    finish({windows:[]});
    await assert.rejects(observed,{name:'AbortError'});
  }
});
test('turn cancellation before inspect starts spawns no processes',async()=>{
  const {driver,calls}=setup();
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(driver.observe('one','detail',controller.signal),{name:'AbortError'});
  assert.equal(calls.length,0);
});

function popupDriver(recognize) {
  const owner={name:target.name,identity:'279193/10',surface:473,title:'',surfacePid:22,surfaceIdentity:'22/12'};
  const row={name:'Sample',selector:'0',type:'ListItem',x:21,y:34,width:90,height:19,
    isEnabled:true,isOffscreen:false,isEditable:true,value:'private',
    children:[{type:'Text',name:'private',x:21,y:34,width:90,height:19}]};
  const state={owner,row,actions:0,selected:false};
  state.driver=createWinAppDriver(target,'probe',{
    resolveBinary:async()=>'cli',
    recognize:recognize??(async()=>[{label:'Sample',x:1,y:2,width:32,height:15}]),
    run:async(binary,args)=>{
      if(binary==='probe')return {...owner,png:args[0]==='winapp-capture'?'YQ==':null};
      assert.equal(args[args.indexOf('-w')+1],'473');
      if(args[1]==='inspect')return {windows:[{hwnd:473,title:'',elements:[{type:'List',children:[{...row}]}]}]};
      if(args[1]==='get-property'){
        assert.equal(args[2],state.actions?'itm-0-cdef':'0');
        const element={...row,selector:'itm-0-cdef',...state.property};
        return {element,elementId:element.selector,properties:{Name:element.name,IsSelected:state.selected?'True':'False'}};
      }
      if(args.at(-2)==='invoke'){
        state.actions++;
        return {hwnd:473,elementId:args[2],performedAction:'invoke'};
      }
      assert.deepEqual(args,['ui','invoke','itm-0-cdef','-w','473','--type','ListItem','--action','select','--json']);
      state.actions++;
      state.selected=true;
      return {hwnd:473,elementId:args[2],performedAction:'select'};
    }
  });
  return state;
}

test('owned cross-process popup uses the CLI tree, OCR and a single verified selection',async()=>{
  const state=popupDriver();
  const signal=new AbortController().signal;
  const page=await state.driver.observe('t');
  assert.equal(page.crossProcess,true);
  assert.equal(page.popup,true);
  assert.equal(page.items[0].label,'Sample');
  assert.equal(JSON.stringify(page).includes('private'),false);
  const pixels=await state.driver.observeWindowsPixels('t',{shareImages:false},false,signal);
  assert.deepEqual(pixels.visibleText,['Sample']);
  assert.deepEqual(pixels.candidates,[]);
  const op={token:'t',action:'select',id:page.items[0].id};
  assert.equal(await state.driver.apply(op,signal),true);
  assert.equal(await state.driver.apply(op,signal),false);
  assert.equal(state.actions,1);
});
test('a property lookup cannot redirect selection to another row or inject an option',async()=>{
  for(const property of [{y:35},{name:'Other'},{selector:'--help'},{isPassword:true},{isOffscreen:true}]){
    const state=popupDriver();
    state.property=property;
    await state.driver.observe('t');
    await assert.rejects(state.driver.apply({token:'t',id:'1',action:'select'}),{code:'WINAPP_NOT_DISPATCHED'});
    assert.equal(state.actions,0);
  }
});
test('invalidated owner, row drift and revoked grant all stop before dispatch',async()=>{
  for(const reason of ['owner','row','grant','selected']){
    const state=popupDriver();
    await state.driver.observe('t');
    if(reason==='owner')state.owner.surfaceIdentity='22/33';
    if(reason==='row')state.row.y++;
    if(reason==='selected')state.selected=true;
    await assert.rejects(state.driver.apply({token:'t',id:'1',action:'select'},undefined,()=>{
      if(reason==='grant')throw Error('revoked');
    }),{code:'WINAPP_NOT_DISPATCHED'});
    assert.equal(state.actions,0);
  }
});

test('local OCR uses the original buffer and translated in-frame geometry only',async()=>{
  for(const mode of ['match','neighbor','wrong','outside','unavailable']){
    let frame,reads=0;
    const state=popupDriver(async(png,han,signal,region)=>{
      if(!region){frame=png;return [];}
      reads++;
      assert.equal(png,frame);
      assert.deepEqual(region,{x:7,y:10,width:98,height:27});
      assert.equal(han,false);
      if(mode==='unavailable')throw Error('private error');
      return [{label:mode==='wrong'?'Other':'Sample',x:10,y:mode==='neighbor'?0:7,width:36,height:4}];
    });
    state.owner.bounds={x:10,y:20,width:mode==='outside'?50:200,height:100};
    await state.driver.observe('t');
    const pixels=await state.driver.observeWindowsPixels('t',{visualLabel:'Sample'},true,new AbortController().signal);
    assert.equal(reads,mode==='outside'?0:1);
    assert.deepEqual(pixels.visibleText,[]);
    assert.deepEqual(pixels.candidates,[]);
    assert.equal(pixels.localChecks[0]?.status,({match:'matched',outside:undefined,unavailable:'unavailable'})[mode]??(mode==='outside'?undefined:'unconfirmed'));
    assert.equal(state.actions,0);
  }
});

test('invoke requires a fresh advertised action and host authorization and consumes the reference',async()=>{
  const state=popupDriver();
  state.row.isInvokable=true;
  const page=await state.driver.observe('t');
  assert.deepEqual(page.items[0].actions,['select','click']);
  const op={id:'1',token:'t',action:'click'};
  assert.equal(await state.driver.apply(op),false);
  await assert.rejects(state.driver.apply(op,undefined,()=>{throw Error('revoked');}),{code:'WINAPP_NOT_DISPATCHED'});
  assert.equal(state.actions,0);
  await state.driver.observe('u');
  op.token='u';
  assert.equal(await state.driver.apply(op,undefined,()=>{}),true);
  assert.equal(await state.driver.apply(op,undefined,()=>{}),false);
  assert.equal(state.actions,1);
});

test('wide neighboring rows share one contextual crop and require independent exact hits',async()=>{
  const bounds={x:-400,y:60,width:900,height:500};
  const guard={name:target.name,identity:'i',surface:391,title:'Panel',surfacePid:target.pid,surfaceIdentity:'s',bounds};
  const elements=['North','South'].map((name,n)=>({name,selector:String(n),type:'ListItem',isEnabled:true,
    x:-310,y:160+28*n,width:500,height:24}));
  let captures=0,regions=0;
  const driver=createWinAppDriver(target,'probe',{
    resolveBinary:async()=>'cli',
    run:async(binary,args)=>{
      if(binary==='cli')return {windows:[{hwnd:391,title:'Panel',elements}]};
      if(args[0]==='winapp-capture')captures++;
      return {...guard,png:'YQ=='};
    },
    recognize:async(png,han,signal,region)=>{
      if(!region)throw Error('full image unavailable');
      regions++;
      assert.deepEqual(region,{x:86,y:74,width:240,height:100});
      return elements.map(({name},i)=>({label:name,x:20,y:33+i*28,width:40,height:12}));
    }
  });
  await driver.observe('view');
  const pixels=await driver.observeWindowsPixels('view',{discoverLabel:()=>true},false,new AbortController().signal);
  assert.equal(captures,1);
  assert.equal(regions,1);
  assert.equal(pixels.wholeUnavailable,true);
  assert.deepEqual(pixels.localChecks.map(c=>c.status),['matched','matched']);
});
