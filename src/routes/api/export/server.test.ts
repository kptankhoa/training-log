// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { fetchRawData } = vi.hoisted(() => ({ fetchRawData: vi.fn() }));
vi.mock('$lib/server/export/firestore', () => ({ fetchRawData }));

import { GET } from './+server';

const SA = { project_id: 'p1', client_email: 'x', private_key: 'k' };
const env = { EXPORT_TOKEN: 'secret-token', EXPORT_UID: 'u1', FIREBASE_SERVICE_ACCOUNT: JSON.stringify(SA) };
const emptyRaw = {
  days: {}, exercises: [], tags: [], tasks: [], splits: [], generalRules: '', coachPrompt: '', metrics: [], measurements: [],
};

function call(opts: { auth?: string; env?: Record<string, unknown>; url?: string } = {}) {
  const headers = new Headers();
  if (opts.auth !== undefined) headers.set('Authorization', opts.auth);
  const request = new Request(opts.url ?? 'https://app.test/api/export', { headers });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return GET({ request, platform: { env: opts.env ?? env } } as any);
}

beforeEach(() => {
  fetchRawData.mockReset();
  fetchRawData.mockResolvedValue(emptyRaw);
});

describe('GET /api/export', () => {
  it.each([
    ['no Authorization header', undefined],
    ['wrong token', 'Bearer wrong-token!'],
    ['token of different length', 'Bearer x'],
    ['non-bearer scheme', 'Basic secret-token'],
  ])('401 with %s', async (_label, auth) => {
    const res = await call({ auth });
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('Unauthorized');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(fetchRawData).not.toHaveBeenCalled();
  });

  it('200 with correct token, uid from server env only', async () => {
    const res = await call({ auth: 'Bearer secret-token', url: 'https://app.test/api/export?uid=other' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const body = await res.json();
    expect(body.exportedAt).toEqual(expect.any(String));
    expect(body.days).toEqual([]);
    expect(fetchRawData).toHaveBeenCalledWith(SA, 'u1');
  });

  it.each([
    ['EXPORT_TOKEN missing', { ...env, EXPORT_TOKEN: undefined }],
    ['EXPORT_UID missing', { ...env, EXPORT_UID: undefined }],
    ['FIREBASE_SERVICE_ACCOUNT missing', { ...env, FIREBASE_SERVICE_ACCOUNT: undefined }],
    ['FIREBASE_SERVICE_ACCOUNT not JSON', { ...env, FIREBASE_SERVICE_ACCOUNT: '{nope' }],
    ['FIREBASE_SERVICE_ACCOUNT lacks key fields', { ...env, FIREBASE_SERVICE_ACCOUNT: '{"apiKey":"x"}' }],
  ])('500 when %s', async (_label, badEnv) => {
    const res = await call({ auth: 'Bearer secret-token', env: badEnv });
    expect(res.status).toBe(500);
    expect(await res.text()).toBe('Server misconfigured');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('502 when Firestore fails', async () => {
    fetchRawData.mockRejectedValue(new Error('boom'));
    const res = await call({ auth: 'Bearer secret-token' });
    expect(res.status).toBe(502);
    expect(await res.text()).toBe('Upstream error');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });
});
