const {stat}=require('node:fs/promises');
const {basename,isAbsolute}=require('node:path');

// Persist only the user's selections. Each receiving Worker prepares its own
// attachment references after its execution project and model are known.
async function composerAttachments(files=[]) {
 if(!Array.isArray(files)||files.length>50)throw Error('最多添加 50 个文件或文件夹 / Select at most 50 attachments');
 return Promise.all(files.map(async file=>{
  if(typeof file?.path!=='string'||!isAbsolute(file.path)||file.path.length>4096||file.path.includes('\0'))throw Error('附件路径无效 / Invalid attachment path');
  const entry=await stat(file.path);
  if(!entry.isFile()&&!entry.isDirectory())throw Error('请选择文件或文件夹 / Select a file or directory');
  return {name:basename(file.path),path:file.path};
 }));
}
module.exports={composerAttachments};
