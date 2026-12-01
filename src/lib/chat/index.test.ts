// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';

vi.mock('$env/static/public', () => ({ PUBLIC_CHAT_UID: 'me', PUBLIC_CHAT_URL: 'https://coach.test' }));

import { canChat, streamReply } from './index';

const messages = [{ role: 'user' as const, content: 'hi', at: '2026-12-01T00:00:00Z' }];

function replying(chunks: string[], init: ResponseInit = {}) {
  const body = new ReadableStream({
    start(c) {
      for (const chunk of chunks) c.enqueue(new TextEncoder().encode(chunk));
      c.close();
    },
  });
  return vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(body, init));
}
const run = (fetchFn: unknown, onText: (s: string) => void = () => {}) =>
  streamReply(messages, 'tok', onText, fetchFn as typeof fetch);

describe('canChat', () => {
  it('only allows the configured uid', () => {
    expect(canChat('me')).toBe(true);
    expect(canChat('someone')).toBe(false);
    expect(canChat('')).toBe(false);
    expect(canChat(undefined)).toBe(false);
  });
});

describe('streamReply', () => {
  it('joins events split across chunks, ignoring pings', async () => {
    const seen: string[] = [];
    const fetchFn = replying([': ok\n\nda', 'ta: {"text":"Bench "}\n', '\n: ping\n\ndata: {"text":"60×8"}\n\ndata: {"done":true}\n\n']);
    expect(await run(fetchFn, (s) => seen.push(s))).toBe('Bench 60×8');
    expect(seen).toEqual(['Bench ', 'Bench 60×8']);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://coach.test/chat');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer tok');
    expect(JSON.parse(String(init?.body))).toEqual({ messages: [{ role: 'user', content: 'hi' }] });
  });

  it.each([
    ['a reply cut off midway', replying(['data: {"text":"half"}\n\n']), 'dropped'],
    ['a server error event', replying(['data: {"text":"half"}\n\ndata: {"error":"limit reached"}\n\n']), 'limit reached'],
    ['an empty reply', replying(['data: {"done":true}\n\n']), 'empty'],
    ['a refused account', replying(['No access'], { status: 403, headers: { 'Content-Type': 'text/plain' } }), 'No access'],
    ['a tunnel error page', replying(['<html>'], { status: 530, headers: { 'Content-Type': 'text/html' } }), 'offline'],
  ])('rejects on %s', async (_label, fetchFn, message) => {
    await expect(run(fetchFn)).rejects.toThrow(message);
  });
});
