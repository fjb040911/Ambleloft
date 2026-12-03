// Keep setup and observation on the separate test process side of the IPC boundary.
// User actions, including submit, go through the unmodified renderer and main handlers.
const { SshService } = require('../../core/ssh/service.cjs');
const connect = SshService.prototype.connect;
SshService.prototype.connect = async function (...args) {
  const client = await connect.apply(this, args);
  global.attachmentTestSsh = this;
  return client;
};
require('../../electron/main.cjs');
