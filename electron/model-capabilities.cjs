const IMAGE_INPUT_VALUES=['unknown','supported','unsupported'];
function normalizeModelImageInputs(value={},label='模型图片能力') {
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length>100)throw new Error(label+'设置无效');
  const result={};
  for(const [model,capability] of Object.entries(value)){
    if(!model.trim()||model.length>200||/[\r\n\x00]/.test(model)||!IMAGE_INPUT_VALUES.includes(capability))throw new Error(label+'设置无效');
    Object.defineProperty(result,model,{value:capability,enumerable:true});
  }
  return result;
}
function imageInputCapability(config){return config.modelImageInputs?.[config.model]||'unknown';}
function imageInputNotice(config){return imageInputCapability(config)==='unsupported'
  ?'当前模型不支持图片，无法查看此图片。可提取文字或使用已配置的视觉模型；尚未完成视觉检查。'
  :'历史或工具图片未随本轮发送。需要查看时，请用户重新添加图片。';}
function imageInputInstructions(config){return imageInputCapability(config)==='supported'?'':
  imageInputCapability(config)==='unsupported'
  ? '\nImage input is unsupported; skip image input and view_image, and do not claim to have seen images or verified layout via OCR.\n'
  : '\nUse any images attached to the current user message directly. Do not use view_image or claim to have seen omitted images.\n';}
// Match the newest occurrence of each host-submitted message in a resumed thread.
function currentImageMessages(input,registered){
  const matches=new Map();
  if(!registered?.size||!Array.isArray(input))return matches;
  const remaining=new Map(registered);
  for(let i=input.length-1;i>=0&&remaining.size;i--){
    const item=input[i];
    if(item.role!=='user'||!Array.isArray(item.content)||!item.content.some(p=>p.type==='input_image'))continue;
    const match=item.content.find(p=>p.type==='input_text'&&remaining.has(p.text));
    if(match){matches.set(item,remaining.get(match.text));remaining.delete(match.text);}
  }
  return matches;
}
function applyImageInputPolicy(data,config,attachedMessages){
  const capability=imageInputCapability(config);
  if(capability==='supported')return data;
  const notice=imageInputNotice(config);
  const content=parts=>Array.isArray(parts)?parts.map(part=>part.type==='input_image'?{type:'input_text',text:notice}:part):parts;
  const tools=list=>(list||[]).flatMap(tool=>{
    if(tool.type==='namespace'){const children=tools(tool.tools);return children.length?[{...tool,tools:children}]:[];}
    return tool.name==='view_image'?[]:[tool];
  });
  return {...data,...(data.tools?{tools:tools(data.tools)}:{}),input:Array.isArray(data.input)?data.input.map(item=>{
    if(capability==='unknown'&&attachedMessages?.has(item))return item;
    if(['function_call_output','custom_tool_call_output'].includes(item.type))return {...item,output:content(item.output)};
    return {...item,...(Array.isArray(item.content)?{content:content(item.content)}:{})};
  }):data.input};
}
module.exports={currentImageMessages,normalizeModelImageInputs,imageInputCapability,imageInputNotice,imageInputInstructions,applyImageInputPolicy};
