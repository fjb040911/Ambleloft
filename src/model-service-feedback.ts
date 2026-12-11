import {t} from './i18n';
import type {ProviderConfig} from './types';

// Older runs keep their original diagnostic text on disk.
export function engineErrorText(message:string) {
 const normalized=message.replace(/\bCodex\s*(?=请求失败|启动失败|进程退出|已断开|尚未初始化|请求超时|路径必须)/gi,'引擎')
   .replace('；不会使用系统 Codex','');
 if (normalized==='引擎请求超时：initialize') return t('引擎初始化超时');
 return normalized.replace(/^引擎(?:请求超时|启动失败|进程退出|尚未初始化|已断开|请求失败)/, prefix => t(prefix));
}

export function composerError(error:unknown){
 const message=(error instanceof Error?error.message:String(error)).replace(/^Error invoking remote method ['"][^'"]+['"]:\s*(?:Error:\s*)?/,'');
 if(message==='切换服务需要确认将会话历史发送到新的端点')return t('模型服务已变更。请重新选择模型并确认接收会话历史的服务。');
 return t(engineErrorText(message));
}

export function modelServiceConfirmation(provider:ProviderConfig){
 return {
  title:t('切换模型服务'),
  description:t('切换服务后，当前任务历史将发送到新的模型服务。是否继续？')+'\n'+[provider.name,provider.baseUrl].filter(Boolean).join(' · '),
  action:t('切换模型服务'),
 };
}
