'use strict';
const {promisify}=require('node:util');
const exec=promisify(require('node:child_process').execFile);

// Resolve only names for an existing local grant. Never authorize a path by similarity.
function normalizeName(value){
  return value.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
}
function explicit(task,name){
  if(!name||name.length<2)return false;
  const text=normalizeName(task);
  const clause=text.replace(/^(?:请\s*)?(?:使用|操作|打开|用|给我看|在|use\s+|open\s+|in\s+)\s*/iu,'');
  const alias=normalizeName(name);
  return !!alias && clause!==text && clause.startsWith(alias) &&
    !/^[\p{Script=Latin}0-9_.-]/iu.test(clause.slice(alias.length));
}
function grantAliases(grant,localized){
  const file=grant.appPath.split(/[\\/]/u).at(-1).replace(/\.(?:app|exe)$/iu,'');
  const names=new Set([grant.name,file,localized].filter(Boolean));
  // A mixed-language name needs both the installed stem and a locally
  // corroborated translation of the entire suffix. No prefix/fuzzy launch.
  for(const [english,translated] of [['Utility','实用工具'],['Viewer','查看器'],['Manager','管理器'],['Editor','编辑器']]){
    if(file.endsWith(' '+english) && localized?.endsWith(translated)){
      const stem=file.slice(0,-english.length).trim();
      if(stem.length>=2){names.add(stem+' '+translated);names.add(stem+translated);}
    }
  }
  return [...names];
}
async function localName(path){
  if(process.platform!=='darwin'||!path.startsWith('/')||!path.endsWith('.app'))return;
  try{
    const {stdout}=await exec('/usr/bin/mdls',['-raw','-name','kMDItemDisplayName',path],{timeout:1200});
    const alias=stdout.trim().replace(/\.app$/i,'');
    if(alias && alias!=='(null)')return alias;
  }catch{}
}
async function desktopIntent(task,grants,lookup=localName){
  if(!/^(?:请\s*)?(?:使用|操作|打开|用|给我看|在|use\s+|open\s+|in\s+)/iu.test(task.trim()))return;
  const apps=grants.list().filter(g=>g.scope==='本地聊天'&&g.appPath);
  // A standalone first word is only a launch alias for a single saved
  // application. Never shorten an item in the rest of the request.
  const short=task.trim().match(/^(?:请\s*)?(?:打开|open\s+)\s*([a-z][a-z0-9]{2,})\s*(?=[，,。；;]|$)/iu)?.[1];
  const matches=await Promise.all(apps.map(async g=>{
    const aliases=grantAliases(g,await lookup(g.appPath));
    if(short && aliases.some(n=>/^[A-Z][A-Z0-9]{2,}\s/u.test(n) && normalizeName(n).startsWith(normalizeName(short)+' ')))aliases.push(short);
    const alias=aliases.filter(n=>explicit(task,n)).sort((a,b)=>b.length-a.length)[0];
    if(alias)return {...g,alias,aliases};
  }));
  const found=matches.filter(Boolean);
  if(found.length!==1)return;
  const revision=grants.read(found[0].key)?.revision;
  if(revision)return {...found[0],revision};
}
function matchesIntent(intent,app){
  return !!intent && (intent.aliases||[intent.alias,intent.name]).some(n=>n && normalizeName(n)===normalizeName(app));
}
function lookupTask(task){
  return /查(?!看|阅|验)|搜|检索|\b(?:search|look up|find)\b/iu.test(task) &&
    !/(不要|禁止|勿|别|do not|never).{0,10}(查|搜|检索|search|look up|find)/iu.test(task);
}
function searchValue(task,value){
  if(typeof value!=='string'||!value.trim()||value.length>120||/[\p{Cc}\p{Cf}]/u.test(value))return false;
  return lookupTask(task) && task.includes(value);
}
// Only split off the application already resolved by the grant lookup. Preserve
// the original control names, including case and punctuation, for exact checks.
function scopedRequest(task,intent){
  if(!intent?.revision || !intent.alias)return;
  const match=task.trim().match(/^(?:请\s*)?(打开|使用|用|在)\s*(.+)$/u);
  if(!match)return;
  const [,verb,rest]=match;
  const alias=normalizeName(intent.alias);
  const boundary=verb==='在'?/[中里]\s*[,，;；]?/gu:/[,，;；]/gu;
  for(const split of rest.matchAll(boundary)){
    const prefix=normalizeName(rest.slice(0,split.index));
    if(prefix===alias)return rest.slice(split.index+split[0].length).trim();
    if(!alias.startsWith(prefix))break;
  }
}
function displayToggle(task,label,intent){
  if(!label || /发送|删除|保存|提交|发布|支付|清空|启用|允|共享|权限|自动|同步|安装|send|delete|save|submit|share|enable|allow|sync/iu.test(label))return false;
  // A verified app prefix is separate from the requested display control.
  // A follow-up read never authorizes another action.
  const body=scopedRequest(task,intent);
  if(body){
    const [show,read,...extra]=body.replace(/[。！!]$/u,'').split(/[,，]/u).map(s=>s.trim());
    if(extra.length || read!==undefined && !/^告诉我当前[\p{L}\p{N} ]{1,40}$/u.test(read))return false;
    const request=show.match(/^(?:给我看|显示|展开|打开)\s*(.+)$/u)?.[1];
    if(!request || !['界面','面板','视图','页面',''].some(s=>request===label+s))return false;
    return /查看|视图|预览|详情|详细信息|view|preview|details/iu.test(label);
  }
  const m=task.trim().match(/^(?:请)?(?:给我看|显示|展开|打开)(?:[^，。；,;]{1,40}的)?([^，。；,;]+?)(?:界面|面板|视图|页面)[。！!]?$/u);
  return m?.[1]===label && /查看|视图|预览|详情|详细信息|view|preview|details/iu.test(label);
}
module.exports={desktopIntent,matchesIntent,explicit,lookupTask,searchValue,displayToggle,scopedRequest};
