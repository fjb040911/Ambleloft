import type {ChatAttachment} from './message-attachments';
import UserMessage from './UserMessage';
import {t} from './i18n';

/** Transient UI only: replaced by the persisted message once sending is acknowledged. */
export default function PendingMessage({text,attachments,motionId}:{motionId?:string;text:string;attachments?:ChatAttachment[]}){
 return <div className="conversation-turn pending-message" aria-label={t('正在发送的消息')}>
  <UserMessage motionId={motionId} attachments={attachments} text={text||t('请执行所选技能的工作流程。')}/>
 </div>;
}
