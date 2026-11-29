const {estimateInput, resolveBudget, thinking} = require('./budget.cjs');

// Shared by the dialogue router, Worker and discussion host.
const taskPriorities = 'Within the user’s scope and explicit limits, prioritize verified deliverable quality, then fidelity to the current goal and corrections, then completion time, then cost. Verify against the requested acceptance criteria. Prefer faster equivalent approaches, then the cheaper one. If missing evidence or conflicting requirements materially change the result, surface the gap.';

// Keep complete, version-ordered user amendments ahead of routine conversation.
// Expose an incomplete window rather than splicing two distant passages together.
function requirementWindow(records, project, {config = {}, profile, envelope} = {}) {
  if (!records.length) return {requirements: [], omittedRequirements: 0};
  const budget = resolveBudget(config, {profile, reasoning: thinking(config)});
  // Unknown model capacity uses a bounded byte window. For a known model,
  // spend available context on exact amendments after reserving reply space.
  let remaining = 48000;
  if (budget.contextWindow) {
    const inputTokens = estimateInput(envelope);
    const replyTokens = Math.min(budget.maxOutputTokens, 2048);
    remaining = Math.max(0, budget.contextWindow - budget.contextReserve - inputTokens - replyTokens) * 3;
  }
  const requirements = [];
  for (let i = records.length - 1; i >= 0; i--) {
    const entry = project(records[i]);
    const bytes = Buffer.byteLength(JSON.stringify(entry)) + 1;
    if (bytes > remaining) break;
    requirements.push(entry);
    remaining -= bytes;
  }
  return {requirements: requirements.reverse(), omittedRequirements: records.length - requirements.length};
}

module.exports = {taskPriorities, requirementWindow};
