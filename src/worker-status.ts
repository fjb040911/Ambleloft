import {t} from './i18n';
import type {AgentRun} from './types';

export function workerStatus(run:AgentRun) {
  if(run.storageBackpressure||run.queueReason?.kind==='storage')return t('正在保存输出 · 暂缓接收，保存后自动继续');
  if(run.observing)return t('正在查询实时状态');
  if(!run.queued)return '';
  const reason=run.queueReason;
  if(!reason)return t('排队中');
  const label=t('排队中 · 等待工作目录释放');
  return [label,...reason.tasks].join(' · ');
}
