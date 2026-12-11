const test = require('node:test');
const assert = require('node:assert/strict');
const {capture} = require('../scripts/probes/adaptive-guidance-capture.cjs');
const {taskPriorities} = require('../core/models/task-priorities.cjs');

test('new and resumed ordinary threads receive the same scoped verification guidance', async () => {
  const context = {desktopTaskAvailable:true};
  const runtime = {extensionRouter:{}};
  const start = await capture(context, runtime);
  const resume = await capture({...context,run:{threadId:'existing',messages:[]}}, runtime);
  assert.equal(resume.threadId, 'existing');
  assert.equal(resume.developerInstructions, start.developerInstructions);
  assert.ok(start.developerInstructions.includes(taskPriorities));
  assert.match(start.developerInstructions, /desktop\.visibleDialogs/);
  assert.match(start.developerInstructions, /scope, completeness and missing/);
  assert.equal(start.sandbox,'read-only');
  assert.equal(start.approvalPolicy,'on-request');
});

test('verification only advertises tools actually exposed in the context', async () => {
  const bare = await capture();
  const remote = await capture({remoteProject:{path:'/fixture'}},{extensionRouter:{}});
  const bound = await capture({computerUseActive:true},{extensionRouter:{}});
  for(const p of [bare,remote,bound]) {
    assert.doesNotMatch(p.developerInstructions,/discover the computer_use tools|extension_list_operations/);
    assert.match(p.developerInstructions,/exact unverified outcome/);
  }
  assert.match(remote.developerInstructions,/Use ONLY remote_list/);
  assert.match(bound.developerInstructions,/Text and Return require separate confirmations/);
  assert.equal(bound.approvalPolicy,'never');
  assert.equal(bound.ephemeral,true);
  const connectorOnly = await capture({}, {extensionRouter:{}});
  assert.match(connectorOnly.developerInstructions,/extension_list_operations/);
  assert.doesNotMatch(connectorOnly.developerInstructions,/desktop\.visibleDialogs/);
});
