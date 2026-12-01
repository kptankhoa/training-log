import { PUBLIC_CHAT_UID, PUBLIC_CHAT_URL } from '$env/static/public';
import type { ChatMessage } from '$lib/types';

// Hides the chat for everyone else. The chat server enforces the same uid itself.
export function canChat(uid: string | undefined): boolean {
  return !!uid && !!PUBLIC_CHAT_URL && uid === PUBLIC_CHAT_UID;
}

// The server's own errors are plain text; anything else is the tunnel's HTML error page.
async function errorOf(res: Response): Promise<Error> {
  const isText = res.headers.get('Content-Type')?.startsWith('text/plain');
  return new Error(isText ? await res.text() : 'The coach is offline.');
}

// When the coach's copy of the log was exported, or null if it has none. POST makes it fetch a new copy first.
export async function coachLog(method: 'GET' | 'POST', idToken: string, fetchFn: typeof fetch = fetch): Promise<string | null> {
  const res = await fetchFn(`${PUBLIC_CHAT_URL}/log`, { method, headers: { Authorization: `Bearer ${idToken}` } });
  if (!res.ok) throw await errorOf(res);
  return ((await res.json()) as { exportedAt: string | null }).exportedAt;
}

// Streams one reply. Resolves with the whole text only if the server said it was complete.
export async function streamReply(
  messages: Pick<ChatMessage, 'role' | 'content'>[],
  idToken: string,
  onText: (soFar: string) => void,
  fetchFn: typeof fetch = fetch
): Promise<string> {
  const res = await fetchFn(`${PUBLIC_CHAT_URL}/chat`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: messages.map(({ role, content }) => ({ role, content })) }),
  });
  if (!res.ok || !res.body) throw await errorOf(res);

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw new Error('The connection dropped before the reply finished.');
    buffer += value;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue; // pings and blank lines
      const event = JSON.parse(line.slice(6)) as { text?: string; error?: string; done?: boolean };
      if (event.error) throw new Error(event.error);
      if (event.text) onText((text += event.text));
      if (event.done) {
        if (!text) throw new Error('The coach sent an empty reply.');
        return text;
      }
    }
  }
}
