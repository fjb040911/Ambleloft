import ChatAttachments from './ChatAttachments';
import {messageAttachments,type ChatAttachment} from './message-attachments';
import MessageBody from './MessageBody';
import type {AgentRun} from './types';
import {useLayoutEffect,useRef,type ReactNode} from 'react';
import {animateSentMessage} from './send-scroll';
import {Message,MessageContent} from './components/ui/message';
import ChatBubble from './ChatBubble';
import {t} from './i18n';

/** Shared user surface for persisted, pending and collaboration messages. */
export default function UserMessage({text,context,label,message,attachments,motionId}:{motionId?:string;attachments?:ChatAttachment[];message?:AgentRun['messages'][number];text:string;context?:ReactNode;label?:string}){
 const element=useRef<HTMLDivElement>(null);
 const outgoingId=motionId||message?.composerRequest?.id||message?.id;
 useLayoutEffect(()=>animateSentMessage(outgoingId,element.current),[outgoingId]);
 const content=messageAttachments(text,attachments||message?.attachments);
 return <Message align="end" role="article" aria-label={label||t('你的消息')} data-message-role="user" className="my-[18px]"><MessageContent ref={element}><ChatAttachments files={content.attachments}/><ChatBubble user>{context}<div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message?.textPreview?<MessageBody message={message} plain/>:content.text}</div></ChatBubble></MessageContent></Message>;
}
