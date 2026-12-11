const fs = require('node:fs/promises');
const {constants} = require('node:fs');
const path = require('node:path');

// The client issues IDs only for user-selected roots. Look them up in this run,
// including a steer being acknowledged concurrently with its first tool call.
function selectedAttachment(context, id) {
  if (typeof id !== 'string' || !id) throw Error('缺少附件 ID');
  const match = message => message.attachments?.find(item => item.attachmentId === id && item.localRoot);
  for (const input of context.formInputs?.values() || []) {
    const file = match(input);
    if (file) return file;
  }
  for (let i = context.run.messages.length - 1; i >= 0; i--) {
    const message = context.run.messages[i];
    if (message.role !== 'user') continue;
    const file = match(message);
    if (file) return file;
  }
  for(const message of require('../../electron/active-history.cjs').past(context.run,{reverse:true,
    where:" AND json_extract(data,'$.role')='user' AND EXISTS (SELECT 1 FROM json_each(data,'$.attachments') a WHERE json_extract(a.value,'$.attachmentId')=?)",args:[id]})){
    const file=match(message);if(file)return file;
  }
  throw Error('当前任务中没有这个附件');
}

async function localPath(file, relative = '') {
  if (typeof relative !== 'string' || relative.includes('\0') || relative.includes('\\') ||
      path.posix.isAbsolute(relative) || path.win32.parse(relative).root || relative.split('/').includes('..')) {
    throw Error('只能读取所选附件内的相对路径');
  }
  if (relative && file.kind !== 'directory') throw Error('附件不是文件夹');
  const rootStat = await fs.lstat(file.path);
  if (file.kind === 'directory' ? !rootStat.isDirectory() : !rootStat.isFile()) throw Error('所选附件类型已变更');
  const full = path.resolve(file.localRoot, relative);
  if (await fs.realpath(file.path) !== file.localRoot || await fs.realpath(full) !== full) {
    throw Error('附件路径已变更或包含符号链接');
  }
  return full;
}

async function readAttachment(file, relative, offset = 0, signal) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw Error('附件偏移量无效');
  const full = await localPath(file, relative);
  const stat = await fs.lstat(full);
  if (stat.isDirectory()) {
    const entries = [];
    let index = 0;
    for await (const entry of await fs.opendir(full)) {
      signal.throwIfAborted();
      if (index++ < offset) continue;
      if (entries.length === 128) return {entries, nextOffset:offset + entries.length};
      entries.push({name:entry.name, kind:entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : 'special'});
    }
    return {entries};
  }
  if (!stat.isFile()) throw Error('不支持读取符号链接或特殊文件');
  const handle = await fs.open(full, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | constants.O_NONBLOCK);
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.ino !== stat.ino || opened.dev !== stat.dev) throw Error('附件已变更');
    const buffer = Buffer.alloc(Math.min(16384, Math.max(0, opened.size - offset)));
    const {bytesRead} = await handle.read(buffer, 0, buffer.length, offset);
    const bytes = buffer.subarray(0, bytesRead);
    const more = bytesRead > 0 && offset + bytesRead < opened.size;
    if (!bytes.includes(0)) {
      try {
        const text = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(bytes, {stream:more});
        return {text, ...(more ? {nextOffset:offset + Buffer.byteLength(text)} : {})};
      } catch { /* Binary data is still available by byte range. */ }
    }
    return {base64:bytes.toString('base64'), ...(more ? {nextOffset:offset + bytesRead} : {})};
  } finally { await handle.close(); }
}

module.exports = {selectedAttachment, localPath, readAttachment};
