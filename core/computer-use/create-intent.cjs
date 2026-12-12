'use strict';

// Recognize an affirmative user instruction to create a local document.
// Keep the accepted object types closed: "new transfer" and "new message"
// must never acquire the permissions of a blank document.
const objectTypes=[
  ['text', /^(?:word\s*(?:文档|document)?|文字|文字文档|文本文档|text document|document|文档)$/iu],
  ['sheet', /^(?:excel\s*(?:工作簿|表格|workbook)?|表格|工作簿|电子表格|spreadsheet|workbook)$/iu],
  ['slides', /^(?:演示|演示文稿|幻灯片|presentation|slide deck)$/iu]
];
function creationType(text){
  if(/(?:别|不要|禁止|勿|取消|do not|don't|never|cancel|instead of|rather than|是否|[?？])/iu.test(text))return;
  const clauses=text.normalize('NFKC').trim().split(/[，,。.!！;；\n]/u);
  for(const clause of clauses){
    const match=clause.trim().match(/^(?:请\s*)?(?:新建|创建|create\s+)(?:一个|一份|a\s+|an\s+)?\s*(?:新的|new\s+)?(?:空白|blank\s+)?\s*(.+)$/iu);
    if(match)return objectTypes.find(([,pattern])=>pattern.test(match[1].trim()))?.[0];
  }
}
function creationControl(type,role,label,inChooser=false){
  if(!type || !['AXButton','AXMenuItem','UIA Button','UIA MenuItem'].includes(role))return false;
  const name=label.trim().normalize('NFKC').replace(/(?:…|\.{3})$/u,'').trim();
  if(inChooser && objectTypes.some(([kind,pattern])=>kind===type && pattern.test(name)))return true;
  if(/^(?:新建|New)$/iu.test(name))return !inChooser;
  const target=name.match(/^(?:新建\s*(?:空白)?|空白|(?:new|blank)\s+)(.+)$/iu);
  return !!target && objectTypes.find(([,pattern])=>pattern.test(target[1].trim()))?.[0]===type;
}
function creationSurfaceHint(type,hint){
  if(!type || typeof hint!=='string')return false;
  const name=hint.trim().normalize('NFKC');
  return /^(?:选项|设置|偏好设置|options|settings|preferences)$/iu.test(name) ||
    creationControl(type,'UIA Button',name,true);
}
function blankChoice(type,title,label){
  const surface=title.trim().match(/^(?:新建\s*|New\s+)(.+)$/iu);
  if(!surface || !objectTypes.some(([kind,pattern])=>kind===type && pattern.test(surface[1])))return false;
  if(/^(?:新建空白|Blank)$/iu.test(label))return true;
  return /^(?:空白|Blank\s+)/iu.test(label) && creationControl(type,'AXButton',label);
}
function verifiedBlank(label,title,evidence){
  return evidence.visualOnly===true && evidence.localMatch===true && evidence.uniqueDetailLabel===true &&
    evidence.crop===label && evidence.hits?.mouseWindow==='target' && evidence.hits?.accessibilityWindow==='target' &&
    !evidence.labels.some(text=>text && text!==label && text!==title);
}
// A window transition, never its title alone, establishes the chooser scope.
// Ambiguous choices retain their normal confirmation policy.
function creationCandidates(elements,type,{chooser,template,title}){
  if(!type || (!chooser && !template))return {typedChoices:[],blankTemplates:[]};
  const actionable=elements.filter(e=>e.action==='click');
  const multipleTypes=chooser && objectTypes.filter(([kind])=>
    actionable.some(e=>creationControl(kind,e.role,e.label,true))).length>=2;
  const typedChoices=multipleTypes? actionable.filter(e=>creationControl(type,e.role,e.label,true)):[];
  const blankTemplates=template? actionable.filter(e=>
    ['UIA Button','UIA MenuItem','UIA Custom'].includes(e.role) && blankChoice(type,title,e.label)):[];
  return {typedChoices,blankTemplates};
}
module.exports={creationCandidates,creationType,creationControl,creationSurfaceHint,blankChoice,verifiedBlank};
