import { writable, get } from 'svelte/store';
import { db } from '$lib/firebase';
import { collection, onSnapshot, doc, setDoc, deleteDoc, arrayUnion, query, orderBy, limit } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { streamReply } from '$lib/chat';
import { showError } from '$lib/stores/toast';
import type { Chat, ChatMessage } from '$lib/types';

const _chats = writable<Chat[]>([]);
const _chatsLoading = writable<boolean>(true);
export const chats = { subscribe: _chats.subscribe };
export const chatsLoading = { subscribe: _chatsLoading.subscribe };

// The reply being streamed. Lives here, not in the page, so leaving the page doesn't lose it.
const _streaming = writable<{ chatId: string; text: string } | null>(null);
export const streaming = { subscribe: _streaming.subscribe };

// shortcut: loads the messages of the 50 newest chats, split messages out if this gets slow
export function initChats(userId: string): () => void {
  _chatsLoading.set(true);
  return onSnapshot(query(collection(db, 'users', userId, 'chats'), orderBy('updatedAt', 'desc'), limit(50)), (snap) => {
    _chats.set(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Chat));
    _chatsLoading.set(false);
  });
}

async function appendMessage(userId: string, chatId: string, message: ChatMessage, title?: string): Promise<void> {
  await setDoc(
    doc(db, 'users', userId, 'chats', chatId),
    { messages: arrayUnion(message), updatedAt: message.at, ...(title ? { title } : {}) },
    { merge: true }
  );
}

export async function deleteChat(userId: string, chatId: string): Promise<void> {
  await deleteDoc(doc(db, 'users', userId, 'chats', chatId));
}

async function answer(user: User, chatId: string, messages: ChatMessage[]): Promise<void> {
  _streaming.set({ chatId, text: '' });
  try {
    const content = await streamReply(messages, await user.getIdToken(), (text) => _streaming.set({ chatId, text }));
    // Not awaited: offline, the write only resolves once it syncs.
    appendMessage(user.uid, chatId, { role: 'assistant', content, at: new Date().toISOString() }).catch(() => showError());
  } catch (e) {
    showError(e instanceof TypeError ? 'The coach is offline — check your connection.' : (e as Error).message);
  } finally {
    _streaming.set(null);
  }
}

// Adds the message to the chat (a new one without chatId) and starts the reply. Returns the chat's id.
export function sendMessage(user: User, chatId: string | null, content: string): string {
  const id = chatId ?? doc(collection(db, 'users', user.uid, 'chats')).id;
  const message: ChatMessage = { role: 'user', content, at: new Date().toISOString() };
  const history = get(_chats).find((c) => c.id === id)?.messages ?? [];
  appendMessage(user.uid, id, message, chatId ? undefined : content.slice(0, 60)).catch(() => showError());
  void answer(user, id, [...history, message]);
  return id;
}

// For a chat whose last message never got its reply.
export function retryReply(user: User, chat: Chat): void {
  void answer(user, chat.id, chat.messages);
}
