import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/svelte';

const m = vi.hoisted(() => ({ goto: vi.fn(), init: vi.fn(() => () => {}), send: vi.fn(() => 'c1'), retry: vi.fn(), stores: {} as Record<string, any> }));
vi.mock('$env/static/public', () => ({ PUBLIC_CHAT_UID: 'me', PUBLIC_CHAT_URL: 'https://coach.test' }));
vi.mock('$lib/firebase', () => ({ db: {}, auth: {} }));
vi.mock('$app/navigation', () => ({ goto: m.goto }));
vi.mock('$lib/stores/auth', async () => {
  const { writable } = await import('svelte/store');
  m.stores.user = writable({ uid: 'me' });
  return { user: m.stores.user, authReady: writable(true) };
});
vi.mock('$lib/stores/chats', async () => {
  const { writable } = await import('svelte/store');
  m.stores.chats = writable([]);
  m.stores.streaming = writable(null);
  return {
    chats: m.stores.chats, chatsLoading: writable(false), streaming: m.stores.streaming,
    initChats: m.init, sendMessage: m.send, retryReply: m.retry, deleteChat: vi.fn(),
  };
});

import Page from './+page.svelte';

Element.prototype.scrollIntoView = () => {};

describe('chat page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.stores.user.set({ uid: 'me' });
    m.stores.chats.set([]);
    m.stores.streaming.set(null);
  });

  it('sends other accounts away without loading anything', () => {
    m.stores.user.set({ uid: 'someone' });
    const { container } = render(Page);
    expect(m.goto).toHaveBeenCalledWith('/');
    expect(m.init).not.toHaveBeenCalled();
    expect(container.querySelector('textarea')).toBeNull();
  });

  it('sends on Enter, but not on Shift+Enter or while composing', async () => {
    const { container } = render(Page);
    const box = container.querySelector('textarea')!;
    await fireEvent.input(box, { target: { value: ' hi ' } });
    await fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    await fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
    expect(m.send).not.toHaveBeenCalled();
    await fireEvent.keyDown(box, { key: 'Enter' });
    expect(m.send).toHaveBeenCalledWith({ uid: 'me' }, null, 'hi');
  });

  it('offers a retry for an unanswered message, and renders both sides as markdown without raw HTML', async () => {
    const chat = { id: 'c1', title: 'T', updatedAt: '2026-12-01T00:00:00Z', messages: [
      { role: 'assistant', content: '**hey** <img src=x>', at: '1' }, { role: 'user', content: '- *q* <img src=x>', at: '2' }] };
    m.stores.chats.set([chat]);
    const { getByText, container } = render(Page);
    await fireEvent.click(getByText('T'));
    expect(container.querySelector('strong')).toHaveTextContent('hey');
    expect(container.querySelector('li em')).toHaveTextContent('q');
    expect(container.querySelector('img')).toBeNull();
    await fireEvent.click(getByText('No reply yet — retry'));
    expect(m.retry).toHaveBeenCalledWith({ uid: 'me' }, chat);
  });
});
