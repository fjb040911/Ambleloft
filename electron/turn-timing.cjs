// Offsets share one monotonic clock. Missing milestones mean the event did
// not occur (for example, a conversation-only reply has no worker start).
function markTurn(context, field) {
  if (context.timing && context.timing[field] == null) {
    context.timing[field] = Math.max(0, Math.round(performance.now() - context.startedTick));
  }
}

module.exports = {markTurn};
