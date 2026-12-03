// Branch rules are owned by the producer, so editing a rule invalidates its
// acceptance through the same definition revision check as editing its prompt.
function validate(definitions) {
  for (const source of definitions) {
    if (source.joinRule !== undefined && source.joinRule !== 'selected') throw Error('汇合方式无效');
    if (source.branches === undefined) continue;
    if (!Array.isArray(source.branches) || !source.branches.length || source.branches.length > definitions.length) throw Error('分支定义无效');
    const labels = new Set(), targets = new Set();
    for (const edge of source.branches) {
      const target = definitions.find(node => node.id === edge?.targetId);
      if (!target?.dependencies.includes(source.id) || targets.has(target.id)) throw Error('条件分支必须指向不同的直接下游');
      if (edge.label !== null && (typeof edge.label !== 'string' || !edge.label.trim() || edge.label !== edge.label.trim() || edge.label.length > 80)) throw Error('请填写 1–80 字的路由标签');
      if (labels.has(edge.label)) throw Error('路由标签或默认分支重复');
      labels.add(edge.label); targets.add(target.id);
    }
    if (![...labels].some(label => label !== null)) throw Error('默认分支至少需要一个带标签的分支');
  }
}

function decide(branches, messages) {
  const last = messages?.findLast(m => m.role === 'assistant' && m.kind !== 'reasoning');
  let route;
  try {route = JSON.parse(last.text.trim().split(/\r?\n/).at(-1)).route;} catch {}
  if (route === undefined) throw Error('缺少路由回执；旧版交付的最后一行须提交路由 JSON');
  return select(branches, route);
}

function select(branches, route) {
  const labels = Array.isArray(route) ? route : [route];
  if (!labels.length || labels.length>30 || labels.some(v => typeof v !== 'string' || !v.trim() || v.length > 80)) throw Error('路由须为有效标签或标签数组');
  const selected = branches.filter(edge => edge.label !== null && labels.includes(edge.label));
  if (!selected.length) {
    const fallback = branches.find(edge => edge.label === null);
    if (!fallback) throw Error('路由未命中且未设置默认分支');
    selected.push(fallback);
  }
  return {labels:[...new Set(labels)], targets:selected.map(edge => edge.targetId)};
}

function gate(packages, node) {
  const inputs = [];
  let skipped = false;
  for (const id of node.definition.dependencies) {
    const source = packages.find(p => p.id === id);
    if (!source || source.stale) return {state:'waiting'};
    if (source.status === 'skipped') {skipped = true; continue;}
    if (source.status !== 'accepted') return {state:'waiting'};
    if (source.definition.branches?.some(edge => edge.targetId === node.id)) {
      const receipt = source.acceptance;
      const attempt = source.attempts.find(a => a.id === receipt?.attemptId);
      if (!receipt?.accepted || !attempt?.route || attempt.resultHash !== receipt.resultHash) return {state:'waiting'};
      if (!attempt.route.targets.includes(node.id)) {skipped = true; continue;}
    }
    inputs.push(id);
  }
  if (skipped && (!inputs.length || node.definition.joinRule !== 'selected')) return {state:'skipped'};
  return {state:'ready', inputs};
}

function settleSkips(plan) {
  let changed;
  do {
    changed = false;
    for (const node of plan.packages) {
      if (node.status === 'pending' && !node.stale && gate(plan.packages,node).state === 'skipped') {
        node.status = 'skipped'; node.reason = '上游路由未选择此路径'; changed = true;
      }
    }
  } while (changed);
}
module.exports = {validate, decide, select, gate, settleSkips};
