import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import type { User } from 'firebase/auth';

const mockOnSnapshot = vi.fn();
const mockSetDoc = vi.fn();
const mockDeleteDoc = vi.fn();
const mockDoc = vi.fn((..._args: unknown[]) => ({ id: 'new1' }));
const mockStreamReply = vi.fn();
const mockShowError = vi.fn();

vi.mock('$lib/firebase', () => ({ db: {} }));
vi.mock('$lib/chat', () => ({ streamReply: mockStreamReply }));
vi.mock('$lib/stores/toast', () => ({ showError: mockShowError }));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({})),
  query: vi.fn(() => ({})),
  orderBy: vi.fn(),
  limit: vi.fn(),
  arrayUnion: (x: unknown) => ({ union: x }),
  doc: mockDoc,
  onSnapshot: mockOnSnapshot,
  setDoc: mockSetDoc,
  deleteDoc: mockDeleteDoc,
}));

const user = { uid: 'u1', getIdToken: async () => 'tok' } as unknown as User;
const old = { role: 'assistant', content: 'earlier', at: '2026-12-01T00:00:00Z' };

async function load() {
  const store = await import('./chats');
  mockOnSnapshot.mockImplementation((_q, cb) => {
    cb({ docs: [{ id: 'c1', data: () => ({ title: 'T', updatedAt: old.at, messages: [old] }) }] });
    return () => {};
  });
  store.initChats('u1');
  return store;
}
const idle = (store: { streaming: Parameters<typeof get>[0] }) => vi.waitFor(() => expect(get(store.streaming)).toBeNull());

describe('chats store', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockSetDoc.mockResolvedValue(undefined);
    mockStreamReply.mockResolvedValue('the reply');
  });

  it('loads chats', async () => {
    const store = await load();
    expect(get(store.chats)).toEqual([{ id: 'c1', title: 'T', updatedAt: old.at, messages: [old] }]);
    expect(get(store.chatsLoading)).toBe(false);
  });

  it('starts a chat with a title, then saves the reply', async () => {
    const store = await load();
    expect(store.sendMessage(user, null, 'hello')).toBe('new1');
    await idle(store);
    expect(mockSetDoc.mock.calls[0][1]).toMatchObject({ title: 'hello', messages: { union: { role: 'user', content: 'hello' } } });
    expect(mockSetDoc.mock.calls[1][1]).toMatchObject({ messages: { union: { role: 'assistant', content: 'the reply' } } });
    expect(mockSetDoc.mock.calls[1][1]).not.toHaveProperty('title');
    expect(mockDoc).toHaveBeenCalledWith({}, 'users', 'u1', 'chats', 'new1');
  });

  it('sends the history of an existing chat and keeps its title', async () => {
    const store = await load();
    store.sendMessage(user, 'c1', 'next');
    await idle(store);
    expect(mockStreamReply.mock.calls[0][0]).toMatchObject([old, { role: 'user', content: 'next' }]);
    expect(mockSetDoc.mock.calls[0][1]).not.toHaveProperty('title');
  });

  it('saves no reply when the stream fails', async () => {
    mockStreamReply.mockRejectedValue(new Error('limit reached'));
    const store = await load();
    store.sendMessage(user, 'c1', 'next');
    await idle(store);
    expect(mockSetDoc).toHaveBeenCalledTimes(1);
    expect(mockShowError).toHaveBeenCalledWith('limit reached');
  });

  it('retryReply asks again without adding a message', async () => {
    const store = await load();
    const chat = { id: 'c1', title: 'T', updatedAt: '', messages: [{ role: 'user' as const, content: 'q', at: '' }] };
    store.retryReply(user, chat);
    await idle(store);
    expect(mockStreamReply.mock.calls[0][0]).toEqual(chat.messages);
    expect(mockSetDoc).toHaveBeenCalledTimes(1);
    expect(mockSetDoc.mock.calls[0][1]).toMatchObject({ messages: { union: { role: 'assistant' } } });
  });

  it('deletes a chat', async () => {
    const store = await load();
    await store.deleteChat('u1', 'c1');
    expect(mockDeleteDoc).toHaveBeenCalledOnce();
  });
});
