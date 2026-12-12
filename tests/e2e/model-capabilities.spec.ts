import {test,expect} from '@playwright/test';

test.beforeEach(async({page})=>{
 await page.addInitScript(()=>{
  sessionStorage.setItem('atelier.active-view.v1', JSON.stringify({page:'home',activeGroup:'chats'}));
  let provider=JSON.parse(localStorage.getItem('image-provider')||'null')||{id:'p',name:'Local models',model:'text-model',models:['text-model','vision-model'],configured:true,baseUrl:'http://localhost/v1',hasKey:false,executable:''};
  (window as any).desktop={getProvider:async()=>provider,listProviders:async()=>({defaultId:'p',providers:[provider]}),saveProvider:async(input:any)=>{provider={...provider,...input};localStorage.setItem('image-provider',JSON.stringify(provider));return provider;},readWorkspace:async()=>({tasks:[],projects:[],theme:'light',language:'zh-CN'}),saveWorkspace:async()=>{},listRuns:async()=>[],onRun:()=>()=>{},onCommand:()=>()=>{},getDevice:async()=>({mode:'desktop',name:'Mac',memoryGB:64})};
 });
});

test('image capability is editable and persists separately for each model',async({page})=>{
 const open=async()=>{
  await page.getByRole('button',{name:'设置',exact:true}).click();
  await page.getByRole('button',{name:'模型提供商',exact:true}).click();
  await page.getByRole('button',{name:'编辑',exact:true}).click();
 };
 await page.goto('/');await open();
 const choice = (model:string, name:string) => page.getByRole('radiogroup', {name:model+' · 图片输入能力'}).getByRole('radio', {name, exact:true});
 await expect(choice('text-model','自动（默认发送图片）')).toBeChecked();
 await expect(choice('vision-model','自动（默认发送图片）')).toBeChecked();
 await choice('text-model','仅文字').click();
 await choice('vision-model','支持图片').click();
 await page.getByRole('button',{name:'保存配置',exact:true}).click();
 await expect(page.getByRole('button',{name:'编辑',exact:true})).toBeVisible();
 await page.reload();await open();
 await expect(choice('text-model','仅文字')).toBeChecked();
 await expect(choice('vision-model','支持图片')).toBeChecked();
 await page.getByLabel('可选模型',{exact:true}).fill('text-model\nvision-model\nnew-model');
 await expect(choice('new-model','自动（默认发送图片）')).toBeChecked();
});

test('provider choices stack on narrow screens and preserve selection across the radio/select boundary', async ({page}) => {
 await page.goto('/');
 await page.getByRole('button',{name:'设置',exact:true}).click();
 await page.getByRole('button',{name:'模型提供商',exact:true}).click();
 await page.getByRole('button',{name:'编辑',exact:true}).click();
 await page.setViewportSize({width:640,height:800});
 const model = 'deepseek-' + 'long-model-name'.repeat(5);
 await page.getByLabel('模型 ID',{exact:true}).fill(model);
 await page.getByRole('button',{name:'模型能力与协议'}).click();
 const tools = page.getByRole('radiogroup',{name:model+' · 工具调用能力'});
 const legend = page.getByText(model+' · 工具调用能力',{exact:true});
 const first = tools.getByRole('radio',{name:'未配置（运行时尝试）'});
 await first.focus();
 await first.press('ArrowDown');
 await expect(tools.getByRole('radio',{name:'不支持工具调用'})).toBeChecked();
 const titleBox = (await legend.boundingBox())!;
 const groupBox = (await tools.boundingBox())!;
 expect(groupBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height);
 expect(groupBox.x + groupBox.width).toBeLessThanOrEqual(640);
 await expect(page.getByRole('radiogroup',{name:'服务协议'}).getByRole('radio')).toHaveCount(3);
 await expect(page.getByRole('radiogroup',{name:'网页搜索'}).getByRole('radio')).toHaveCount(2);
 await page.getByRole('button',{name:'高级设置',exact:true}).click();
 const overrides = page.getByRole('radiogroup',{name:'模型单独覆盖'});
 await expect(overrides.getByRole('radio')).toHaveCount(3);
 await overrides.getByText('vision-model',{exact:true}).click();
 const models = page.getByLabel('可选模型',{exact:true});
 await models.fill('vision-model\nthird');
 await expect(page.getByRole('combobox',{name:'模型单独覆盖'})).toHaveValue('vision-model');
 await models.fill('vision-model');
 await expect(overrides.getByRole('radio',{name:'vision-model'})).toBeChecked();
});

test('renaming the primary model replaces its picker entry and keeps additional models', async ({page}) => {
 await page.goto('/');
 const picker = page.getByRole('button', {name:'选择模型', exact:true});
 await picker.click();
 await page.getByRole('button', {name:'配置模型服务'}).click();
 await page.getByRole('button', {name:'编辑', exact:true}).click();
 await page.getByLabel('模型 ID', {exact:true}).fill('glm-5.3');
 await page.getByRole('button', {name:'保存配置', exact:true}).click();
 await expect(page.getByRole('button', {name:'编辑', exact:true})).toBeVisible();
 await page.getByRole('button', {name:'返回应用', exact:true}).click();
 await picker.click();
 const menu = page.getByRole('dialog', {name:'模型列表'});
 await expect(menu.getByRole('option')).toHaveText(['glm-5.3', 'vision-model']);
 await menu.getByRole('option', {name:'glm-5.3 Local models'}).click();
 await expect(picker).toContainText('glm-5.3');
});

test('an additional model on a saved service card is directly editable and removable', async ({page}) => {
 await page.goto('/');
 await page.evaluate(() => localStorage.setItem('image-provider', JSON.stringify({
  id:'p', name:'zhipu', model:'glm-5.3', models:['GLM', 'glm-5.3'],
  configured:true, baseUrl:'http://localhost/v1', hasKey:false, executable:'',
 })));
 await page.reload();
 const picker = page.getByRole('button', {name:'选择模型', exact:true});
 await picker.click();
 await page.getByRole('button', {name:'配置模型服务'}).click();
 await expect(page.getByText('GLM · glm-5.3', {exact:true})).toBeVisible();
 await page.getByRole('button', {name:'编辑', exact:true}).click();
 await expect(page.getByLabel('模型 ID', {exact:true})).toHaveValue('glm-5.3');
 const additionalModels = page.getByLabel('可选模型', {exact:true});
 await expect(additionalModels).toBeVisible();
 await expect(additionalModels).toHaveValue('GLM');
 await additionalModels.fill('');
 await page.getByRole('button', {name:'保存配置', exact:true}).click();
 await expect(page.locator('.settings-workspace').getByText('glm-5.3', {exact:true})).toBeVisible();
 await expect(page.getByText('GLM · glm-5.3', {exact:true})).toHaveCount(0);
 await page.getByRole('button', {name:'返回应用', exact:true}).click();
 await picker.click();
 await expect(page.getByRole('dialog', {name:'模型列表'}).getByRole('option')).toHaveText(['glm-5.3']);
});

test('a dropped screenshot can go to an unconfigured model and survives switching from text only',async({page})=>{
 await page.goto('/');
 await page.evaluate(()=>localStorage.setItem('image-provider',JSON.stringify({
  id:'p',name:'Local models',model:'text',models:['text','auto','vision'],modelImageInputs:{text:'unsupported',vision:'supported'},
  configured:true,baseUrl:'http://localhost/v1',hasKey:false,executable:'',
 })));
 await page.reload();
 await page.evaluate(()=>{window.desktop!.importAttachments=async files=>files.map(f=>({name:f.name,path:'/tmp/'+f.name}));});
 const input=page.getByRole('textbox',{name:'任务内容'});await input.fill('看这张截图');
 await input.evaluate(el=>{
  const data=new DataTransfer();data.items.add(new File(['fixture'],'sample.png',{type:'image/png'}));
  el.dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}));
 });
 const send=page.getByRole('button',{name:'发送任务',exact:true});
 await expect(send).toBeDisabled();
 await page.getByRole('button',{name:'选择可读图模型'}).click();
 await expect(page.getByRole('option')).toHaveText(['vision支持图片','auto默认可发图','text仅文字']);
 await page.getByRole('option',{name:'auto Local models'}).click();
 await expect(input).toHaveValue('看这张截图');
 await expect(page.getByRole('button',{name:'预览图片 sample.png'})).toBeVisible();
 await expect(send).toBeEnabled();
});
