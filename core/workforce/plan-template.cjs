/** Store a pointer to the immutable definition revision already kept by PlanService. */
function markTemplate(state, {spaceId, planId, revision}) {
  const plan = state.plans.find(candidate => candidate.spaceId === spaceId && candidate.id === planId);
  if (!plan || plan.revision !== revision) throw Error('计划版本已变化，请刷新');
  if (plan.templates?.some(template => template.revision === revision)) return;
  if (plan.status !== 'completed' || !plan.packages.length || plan.packages.some(node =>
    node.stale || (node.status !== 'skipped' && (node.status !== 'accepted' || !node.acceptance?.accepted || node.acceptance.source === 'completion-policy'))
  )) throw Error('只有全部节点验收通过的计划可以保存为模板');
  if (!plan.versions?.some(version => version.revision === revision)) throw Error('缺少此版本的计划定义');
  (plan.templates ||= []).push({name:plan.name, revision});
}

function templateDraft(plan, revision, space) {
  const version = plan?.versions?.find(entry => entry.revision === revision);
  if (!version || !plan.templates?.some(entry => entry.revision === revision)) throw Error('计划模板不存在');
  const {randomUUID} = require('node:crypto');
  const value = version.value;
  const ids = new Map(value.packages.map(node => [node.id, randomUUID()]));
  return {
    name:value.name, goal:'', acceptancePolicy:value.acceptancePolicy,
    packages:value.packages.map(node => ({
      id:ids.get(node.id), title:node.title, instruction:node.instruction, mode:node.mode,
      ownerId:space.members.some(member => member.employeeId === node.ownerId) ? node.ownerId : '',
      projectId:null, documentRefs:[], dependencies:node.dependencies.map(id => ids.get(id)),
      ...(node.branches?{branches:node.branches.map(edge=>({...edge,targetId:ids.get(edge.targetId)}))}:{}),
      ...(node.joinRule?{joinRule:node.joinRule}:{}),deliverables:node.deliverables, acceptance:node.acceptance, verification:node.verification,
      constraints:node.constraints, acceptancePolicy:node.acceptancePolicy, acceptanceChecks:node.acceptanceChecks,
    })),
  };
}
module.exports = {markTemplate, templateDraft};
