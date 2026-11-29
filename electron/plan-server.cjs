// Local MCP tools for the user-visible task plan and explicit deliverable declarations.
const {createInterface}=require('node:readline');
const MERMAID_INSTRUCTIONS = `
Mermaid output contract (the host renders Mermaid 11 with securityLevel=strict and htmlLabels=false):
- Put each complete diagram in its own fenced code block labeled mermaid. Start with a valid diagram declaration, such as flowchart LR or sequenceDiagram. Keep explanations outside the fence; do not mix syntax from different diagram types.
- For flowcharts, use simple ASCII node IDs (A, B, Storage_1), separate from display labels. Always double-quote node and subgraph display labels, especially Chinese text, paths, placeholders, parentheses and brackets: C["documents/{space}/{doc}/{hash}.md"]. Bare braces inside an unquoted label are parsed as diagram syntax and can break rendering. Decision shapes use D{"条件"}.
- Inside a quoted label, use typographic quotation marks (“引用”) or rephrase instead of nesting ASCII double quotes or using JavaScript-style backslash escapes. Prefer short plain-text labels; avoid HTML tags such as <br/>, inline HTML, init/config directives, click handlers and external resources. The host owns styling and security settings.
- Keep node/edge statements on separate lines, close all quotes/brackets, and match each subgraph with end. Do not use lowercase end as a node ID; use EndNode. Put spaces around arrows to avoid unintended o/x edge markers.
- Before sending, check the diagram against these rules. If a parser error is reported, correct the quoted label or syntax at the indicated location while preserving meaning. If an existing Mermaid validation tool is available, use it; otherwise do not claim parser validation. Do not install dependencies or launch repeated browser/terminal probes merely to check a diagram. If repair remains uncertain, provide a simpler diagram or a clear text explanation.
Correct example, including path placeholders and a decision:
\`\`\`mermaid
flowchart LR
  A["写入文档"] --> B["SQLite 元数据（workforce.spaces.v1）"]
  B --> C["正文按 SHA-256 落盘：documents/{space}/{doc}/{hash}.md"]
  C --> D{"是否包含 “引用”？"}
  D -->|是| E["复核授权与版本"]
  D -->|否| EndNode["完成"]
\`\`\`
`;
const mermaidGuide={uri:'amble://guides/mermaid',name:'Mermaid output contract',mimeType:'text/plain'};
const inputSchema={type:'object',properties:{explanation:{type:'string'},plan:{type:'array',minItems:1,maxItems:30,items:{type:'object',properties:{step:{type:'string',minLength:1,maxLength:500},status:{type:'string',enum:['pending','in_progress','completed']}},required:['step','status'],additionalProperties:false}}},required:['plan'],additionalProperties:false};
function validPlan(args){return args&&Array.isArray(args.plan)&&args.plan.length>0&&args.plan.length<=30&&args.plan.every(s=>s&&typeof s.step==='string'&&s.step.trim()&&s.step.length<=500&&['pending','in_progress','completed'].includes(s.status))&&(args.explanation===undefined||(typeof args.explanation==='string'&&args.explanation.length<=2000));}
const deliverySchema={type:'object',properties:{path:{type:'string',minLength:1,maxLength:4096},title:{type:'string',minLength:1,maxLength:160}},required:['path','title'],additionalProperties:false};
function validDelivery(args){return args&&typeof args.path==='string'&&!!args.path.trim()&&args.path.length<=4096&&typeof args.title==='string'&&!!args.title.trim()&&args.title.length<=160;}
const updateSchema={type:'object',properties:{version:{type:'integer',minimum:1},summary:{type:'string',minLength:1,maxLength:2000}},required:['version','summary'],additionalProperties:false};
function validUpdate(args){return args&&Number.isSafeInteger(args.version)&&args.version>0&&typeof args.summary==='string'&&!!args.summary.trim()&&args.summary.length<=2000;}
function handle(message){
 if(message.id===undefined)return;
 let result;
 if(message.method==='initialize')result={protocolVersion:message.params?.protocolVersion||'2024-11-05',capabilities:{tools:{},resources:{}},serverInfo:{name:'atelier-progress',version:'1.0.0'}};
 else if(message.method==='ping')result={};
 else if(message.method==='resources/list')result={resources:[mermaidGuide]};
 else if(message.method==='resources/read'&&message.params?.uri===mermaidGuide.uri)result={contents:[{uri:mermaidGuide.uri,mimeType:mermaidGuide.mimeType,text:MERMAID_INSTRUCTIONS}]};
 else if(message.method==='tools/list')result={tools:[{name:'register_deliverable',description:'Explicitly nominate a final file for a deliverable card, after creating or verifying it. Use only for user-facing outcomes, not every edited source file. The host verifies workspace access and existence at turn completion. Ordinary references stay Markdown links.',inputSchema:deliverySchema,annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}},{name:'update_plan',description:'Maintain the visible task checklist for a complex task. Send the full current plan; update statuses only when actual progress changes. Simple questions do not require a plan.',inputSchema,annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}}]};
 else if(message.method==='tools/call'&&message.params?.name==='acknowledge_update')result=validUpdate(message.params.arguments)?{content:[{type:'text',text:JSON.stringify(message.params.arguments)}]}:{isError:true,content:[{type:'text',text:'Provide the exact received update version and a summary of how it was applied.'}]};
 else if(message.method==='tools/call'&&message.params?.name==='register_deliverable')result=validDelivery(message.params.arguments)?{content:[{type:'text',text:JSON.stringify(message.params.arguments)}]}:{isError:true,content:[{type:'text',text:'Provide a local file path and a short title.'}]};
 else if(message.method==='tools/call'&&message.params?.name==='update_plan')result=validPlan(message.params.arguments)?{content:[{type:'text',text:JSON.stringify(message.params.arguments)}]}:{isError:true,content:[{type:'text',text:'Invalid plan. Provide 1–30 steps with pending, in_progress or completed status.'}]};
 else return {jsonrpc:'2.0',id:message.id,error:{code:-32601,message:'Method not found'}};
 if(message.method==='tools/list')result.tools.push({name:'acknowledge_update',description:'Execution agent acknowledgement of a versioned user update. Call only after reconciling the plan, affected subagents and older results. Report the exact received version and what changed. This records your acknowledgement; it does not verify the work.',inputSchema:updateSchema,annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}});
 return {jsonrpc:'2.0',id:message.id,result};
}
if(require.main===module)createInterface({input:process.stdin}).on('line',line=>{try{const response=handle(JSON.parse(line));if(response)process.stdout.write(JSON.stringify(response)+'\n');}catch{process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}})+'\n');}});
module.exports={validPlan,validDelivery,validUpdate,handle};
