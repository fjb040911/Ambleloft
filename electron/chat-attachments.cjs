const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {inlineChatImage,MAX_IMAGE_BYTES} = require('./attachment-images.cjs');
const {imageInputCapability} = require('./model-capabilities.cjs');

async function prepareAttachments(files, {project, config, uploaded = [], chatImagesRequired = false}) {
  const remote = project?.type === 'ssh';
  const records = [], images = [];
  for (const file of files) {
    if (!file || typeof file.path !== 'string' || !path.isAbsolute(file.path) || file.path.length > 4096) throw Error('附件路径无效');
    const name = path.basename(file.path);
    const legacy = uploaded.find(entry => entry.path === file.path);
    if (remote && legacy?.remotePath) { records.push(legacy); continue; }
    const stat = remote ? await fs.lstat(file.path) : await fs.stat(file.path);
    if (remote && (!name || !stat.isFile() && !stat.isDirectory())) throw Error('请选择普通文件或文件夹；不支持符号链接');
    const acceptsImages=imageInputCapability(config)!=='unsupported';
    const imageName=/\.(png|jpe?g|gif|webp|avif|bmp|ico)$/i.test(name);
    if(chatImagesRequired&&stat.isFile()&&imageName&&stat.size>MAX_IMAGE_BYTES)throw Error('图片超过 25 MB，请缩小后再发送');
    const visual=(acceptsImages||chatImagesRequired)&&await inlineChatImage(file.path,stat);
    if(chatImagesRequired&&visual&&!acceptsImages)throw Error('当前模型仅支持文字，请选择可读图模型。');
    if(chatImagesRequired&&imageName&&stat.isFile()&&!visual)throw Error('无法读取图片，请检查文件格式后重试。');
    if (visual) images.push(file.path);
    const record = {name, path:file.path};
    if (remote) Object.assign(record, {attachmentId:randomUUID(), localRoot:await fs.realpath(file.path),
      kind:stat.isDirectory() ? 'directory' : 'file'});
    records.push(record);
  }
  return {records, images};
}

function attachmentPaths(records, remote, images = []) {
  if (!records?.length) return '';
  if (!remote) return '\n\n附件：\n' + records.map(file => file.path).join('\n');
  const refs = records.map(({attachmentId:id, name, kind, path:file, remotePath}) => remotePath
    ? {name, remotePath} : {id, name, kind, ...(images.includes(file) ? {imageIncluded:true} : {})});
  return '\n\nUser attachments (client-local unless a remotePath is given). Use attachment_read for local contents; '
    + 'only bind IDs to remote_exec when a server command needs these bytes. Only entries marked imageIncluded have pixels in this message.\n' + JSON.stringify(refs);
}

module.exports = {prepareAttachments, attachmentPaths};
