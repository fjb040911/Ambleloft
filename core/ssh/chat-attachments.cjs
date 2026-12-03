const fs = require('node:fs/promises');
const {constants} = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {quote} = require('./service.cjs');
const {runChannel} = require('./channel.cjs');

// Each command requesting attachments owns a fresh private directory. Publish its paths only after every
// entry has arrived, so retries and identical basenames cannot overwrite work.
async function uploadChatAttachments(ssh, project, root, files, signal) {
  const id = project.connectionId;
  const environment = project.environment;
  const client = await ssh.connected(id);
  const batch = '.amble-attachments-' + randomUUID();
  const staging = batch + '.partial';
  const uploaded = [];
  const inContainer = environment?.kind === 'docker';
  if (inContainer) await ssh.docker.inspect(id, environment);
  async function command(script, input, abortSignal = signal) {
    const options = {input, signal:abortSignal, timeoutMs:120000, maxBytes:8192};
    const result = inContainer
      ? await ssh.docker.run(id, environment.endpoint, [...ssh.docker.args(environment, {workdir:root}), 'sh', '-c', script], options)
      : await runChannel(client, 'cd '+quote(root)+' && '+script, options);
    if (result.exitCode !== 0) throw Error(result.stderr.toString().trim() || '远端无法写入附件');
  }
  async function copy(local, target) {
    signal?.throwIfAborted();
    const stat = await fs.lstat(local);
    if (await fs.realpath(local) !== local) throw Error('附件包含符号链接或路径已变更');
    if (stat.isDirectory()) {
      await command('mkdir -m 700 '+quote(target));
      const dir = await fs.opendir(local);
      for await (const entry of dir) {
        // SSH can point back at a directory mounted on this client.
        if (entry.name !== staging) await copy(path.join(local, entry.name), target+'/'+entry.name);
      }
      return;
    }
    if (!stat.isFile()) throw Error('附件包含符号链接或特殊文件：'+local);
    const handle = await fs.open(local, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    let stream;
    try {
      const source = await handle.stat();
      if (!source.isFile() || source.ino !== stat.ino || source.dev !== stat.dev) throw Error('附件已变更：'+local);
      const file = quote(target);
      const executable = source.mode & 0o111 ? ' && chmod 700 '+file : '';
      stream=handle.createReadStream({autoClose:true});
      await command('umask 077 && cat > '+file+' && test "$(wc -c < '+file+')" -eq '+source.size+executable,
        stream);
    } finally { stream?.destroy(); await handle.close(); }
  }
  let created = false;
  try {
    await command('mkdir -m 700 '+quote(staging));
    created = true;
    for (const [i, file] of files.entries()) {
      const name = path.basename(file.path);
      if (!name) throw Error('请选择具体文件或文件夹');
      const relative = i+'/'+name;
      await command('mkdir -m 700 '+quote(staging+'/'+i));
      const parent = await fs.realpath(path.dirname(file.path));
      await copy(path.join(parent, name), staging+'/'+relative);
      uploaded.push({name, path:file.path, remotePath:batch+'/'+relative});
    }
    await command('mv '+quote(staging)+' '+quote(batch));
    return uploaded;
  } catch (error) {
    if (created) await command('rm -rf '+quote(staging), undefined, null).catch(()=>{});
    throw Error('SSH 附件传输失败：'+error.message, {cause:error});
  }
}
module.exports = {uploadChatAttachments};
