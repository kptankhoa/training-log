import { writable } from 'svelte/store';
import { db } from '$lib/firebase';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';

const _coachPrompt = writable<string>('');
const _coachPromptLoading = writable<boolean>(true);

export const coachPrompt = { subscribe: _coachPrompt.subscribe };
export const coachPromptLoading = { subscribe: _coachPromptLoading.subscribe };

export function initCoachPrompt(userId: string): () => void {
  _coachPromptLoading.set(true);
  return onSnapshot(doc(db, 'users', userId, 'meta', 'coachPrompt'), (snap) => {
    _coachPrompt.set(snap.exists() ? (snap.data()?.content ?? '') : '');
    _coachPromptLoading.set(false);
  });
}

export async function saveCoachPrompt(userId: string, content: string): Promise<void> {
  await setDoc(doc(db, 'users', userId, 'meta', 'coachPrompt'), { content }, { merge: true });
}
