'use strict';

// A model may choose a fresh host reference, never a screen coordinate.
const keys=['find','tab','pageUp','pageDown','up','down','left','right'];
const advanced=['hover','rightClick','select','drag','type','pressKey'];
function sensitive(label){
  return /账户|账号|帐号|用户名|密码|令牌|密钥|验证码|口令|卡号|终端|控制台|password|user.?name|account|secret|credential|token|api.?key|terminal|console|passcode/iu.test(label);
}
function regionOf(value){
  if(!value || !['x','y','width','height'].every(k=>Number.isInteger(value[k])) ||
    value.x<0||value.y<0||value.width<1||value.height<1||
    value.x+value.width>1000||value.y+value.height>1000)throw Error('局部观察需要窗口内 0–1000 的矩形');
  const {x,y,width,height}=value;
  return {x,y,width,height};
}
function decorate(view,refs,{extended,mcp,restricted,keyboard,observation}){
  const anchors=[];
  for(const row of view.items||[]){
    const item=refs.get(row.ref);
    if(!item)continue;
    if(item.position)row.location=item.position;
    const navigation=['navigate','list row','select','expand','showMenu','openItem'].includes(row.interaction);
    const primary=['fill','type'].includes(row.interaction)?row.interaction:navigation?'navigate':'click';
    const actions=item.actions=row.actions=[primary];
    if(!mcp && ['point','listText','openItem','openCollectionItem'].includes(item.action))actions.push('doubleClick');
    if(!restricted && !mcp && ['point','listText'].includes(item.action))actions.push('scroll');
    if(!extended||restricted||item.create||item.page||item.toggle||item.pickerEntry||item.verifyLabel||item.action==='fill')continue;
    if(item.action==='select'||item.kind==='UIA ListItem'||item.kind==='UIA TreeItem')actions.push('select');
    if(mcp?item.source!=='semantic'||item.action!=='click':!['point','listText','select','click'].includes(item.action))continue;
    if(!Number.isSafeInteger(item.x)||!Number.isSafeInteger(item.y))continue;
    actions.push('hover','rightClick');
    if(mcp)actions.push('scroll','doubleClick');
    anchors.push(item);
  }
  if(anchors.some(a=>a.x!==anchors[0].x||a.y!==anchors[0].y))for(const item of anchors)item.actions.push('drag');
  if(extended&&!restricted&&keyboard&&view.windowId&&!view.queryRef&&!view.displayedDestination&&!view.waitingFor){
    view.keyboard={ref:observation+'.keyboard',keys};
    refs.set(view.keyboard.ref,{action:'pressKey',actions:['pressKey'],label:'当前焦点'});
  }
}
function plan(args,item,refs,task,mcp){
  const {action,key,value}=args;
  if(!advanced.includes(action)&&!(mcp&&['doubleClick','scroll'].includes(action)))return;
  if(!item?.actions?.includes(action))throw Error('此引用不支持该动作，未派发，请重新观察');
  if(action==='select')return {op:item,description:'选择',approve:item.action!=='select'};
  if(action==='type'){
    if(typeof value!=='string'||!value.trim()||value.length>120||/[\p{C}\u2028\u2029]/u.test(value)||!task.includes(value))
      throw Error('只允许输入本轮用户提供的单行原文');
    return {op:{...item,value},description:'输入「'+value+'」到',approve:true};
  }
  if(action==='pressKey'){
    if(!keys.includes(key))throw Error('仅支持已列出的导航键');
    return {op:{action:'pressKey',key},description:'按 '+key+' 键，目标为',approve:true};
  }
  const description={drag:'拖动',rightClick:'右键点击',hover:'悬停',scroll:'滚动',doubleClick:'双击'}[action];
  const op=mcp?{...item,gesture:action}:{...item,action:{hover:'hoverPoint',rightClick:'rightPoint',drag:'dragPoint'}[action]};
  if(action==='scroll'){
    if(!['up','down'].includes(args.direction))throw Error('需要选择滚动方向');
    op.direction=args.direction;
  }
  if(action==='drag'){
    const to=refs.get(args.toRef);
    if(!to?.actions?.includes('drag')||to.x===item.x&&to.y===item.y)throw Error('拖动需要同一观察中两个不同的有效目标');
    Object.assign(op,mcp?{toId:to.id}:{x2:to.x,y2:to.y});
    return {op,description,approve:true,destination:to.label};
  }
  return {op,description,approve:!['hover','scroll'].includes(action)};
}
module.exports={sensitive,advanced,keys,regionOf,decorate,plan};
