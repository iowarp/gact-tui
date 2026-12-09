import { createContext, useContext } from 'react';

export type ConversationMessageSender = (text: string) => void;

export const ConversationMessageSenderContext = createContext<
  ConversationMessageSender | undefined
>(undefined);

/** Send a user message into the active conversation, when one is on screen. */
export function useSendConversationMessage(): ConversationMessageSender | undefined {
  return useContext(ConversationMessageSenderContext);
}
