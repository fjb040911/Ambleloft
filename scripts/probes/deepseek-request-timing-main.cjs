// Electron entry point for deepseek-request-timing.cjs. No instrumentation is
// installed during normal application startup.
const path = require('node:path');

const now = () => performance.timeOrigin + performance.now();
const byteLength = value => Buffer.byteLength(JSON.stringify(value));
const fetchUpstream = global.fetch;
global.probeRequests = [];

function instructionParts(messages) {
  return messages.filter(m => ['system', 'developer'].includes(m.role)).flatMap(message => {
    const parts = Array.isArray(message.content) ? message.content.map(p => p.text) : [message.content];
    return parts.map(text => {
      const kind = text.startsWith('<permissions instructions>') ? 'permissions'
        : text.startsWith('<skills_instructions>') ? 'skillManifest'
        : text.startsWith('You are Ambleloft') ? 'application'
        : text.startsWith('You are a coding agent') ? 'engine' : 'other';
      return {kind, textBytes: Buffer.byteLength(text), escapedBytes: byteLength(text) - 2};
    });
  });
}

global.fetch = async function measureRequest(url, options) {
  if (typeof options?.body !== 'string') return fetchUpstream(url, options);
  let body;
  try { body = JSON.parse(options.body); } catch { return fetchUpstream(url, options); }
  if (body.model !== process.env.PROBE_MODEL || !Array.isArray(body.messages)) return fetchUpstream(url, options);

  const worker = body.stream === true;
  const row = {stage: global.probeStage, worker, bytes: Buffer.byteLength(options.body)};
  if (worker) {
    const instructions = body.messages.filter(m => ['system', 'developer'].includes(m.role));
    row.instructionBytes = instructions.reduce((total, m) => total + byteLength(m), 0);
    row.parts = instructionParts(instructions);
    row.toolsBytes = byteLength(body.tools || []);
  }
  global.probeRequests.push(row);
  row.sent = now();
  const response = await fetchUpstream(url, options);
  row.headers = now();
  row.status = response.status;
  if (!worker && response.body) {
    const getReader = response.body.getReader.bind(response.body);
    response.body.getReader = (...args) => {
      const reader = getReader(...args);
      const read = reader.read.bind(reader);
      reader.read = async () => {
        const packet = await read();
        if (packet.value?.byteLength) row.firstBody ??= now();
        if (packet.done) row.bodyEnd = now();
        return packet;
      };
      return reader;
    };
  }
  return response;
};

// Use a separately checked-out backend to compare revisions with the same
// built renderer. Both trees must have working Electron dependencies and dist/.
require(path.resolve(process.env.PROBE_APP_ROOT, 'electron/main.cjs'));
