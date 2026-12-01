// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { decodeFields, getAccessToken, fetchRawData, type ServiceAccount } from './firestore';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';

async function makeKeyPair() {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;
  const der = Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64');
  const pem = `-----BEGIN PRIVATE KEY-----\n${der.match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
  return { pem, publicKey: pair.publicKey };
}

const b64urlDecode = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

function tokenFetch() {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    new Response(JSON.stringify({ access_token: 'tok-123' }), { status: 200 })
  );
}

describe('decodeFields', () => {
  it('decodes every Firestore value kind', () => {
    expect(
      decodeFields({
        s: { stringValue: 'a' },
        i: { integerValue: '8' },
        d: { doubleValue: 1.5 },
        b: { booleanValue: true },
        n: { nullValue: null },
        empty: { arrayValue: {} },
        t: { timestampValue: '2026-11-30T00:00:00Z' },
        sets: {
          arrayValue: {
            values: [{ mapValue: { fields: { weight: { integerValue: '60' }, reps: { integerValue: '8' } } } }],
          },
        },
      })
    ).toEqual({
      s: 'a',
      i: 8,
      d: 1.5,
      b: true,
      n: null,
      empty: [],
      t: '2026-11-30T00:00:00Z',
      sets: [{ weight: 60, reps: 8 }],
    });
  });

  it('returns an empty object for undefined fields', () => {
    expect(decodeFields(undefined)).toEqual({});
  });
});

describe('getAccessToken', () => {
  it('signs a valid RS256 JWT and returns the access token', async () => {
    const { pem, publicKey } = await makeKeyPair();
    const sa: ServiceAccount = { project_id: 'p1', client_email: 'svc@p1.iam', private_key: pem };
    const fetchFn = tokenFetch();
    const now = new Date('2026-11-30T00:00:00Z');

    expect(await getAccessToken(sa, fetchFn as unknown as typeof fetch, now)).toBe('tok-123');

    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe(TOKEN_URL);
    expect(init?.method).toBe('POST');
    const form = new URLSearchParams(init?.body as string);
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const [h, p, sig] = form.get('assertion')!.split('.');
    expect(JSON.parse(b64urlDecode(h).toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
    const claims = JSON.parse(b64urlDecode(p).toString());
    expect(claims.iss).toBe('svc@p1.iam');
    expect(claims.scope).toBe('https://www.googleapis.com/auth/datastore');
    expect(claims.aud).toBe(TOKEN_URL);
    expect(claims.iat).toBe(now.getTime() / 1000);
    expect(claims.exp - claims.iat).toBe(3600);
    const ok = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      publicKey,
      b64urlDecode(sig),
      new TextEncoder().encode(`${h}.${p}`)
    );
    expect(ok).toBe(true);
  });

  it('accepts a private_key with literal \\n escapes', async () => {
    const { pem } = await makeKeyPair();
    const sa: ServiceAccount = { project_id: 'p1', client_email: 'x', private_key: pem.replace(/\n/g, '\\n') };
    expect(await getAccessToken(sa, tokenFetch() as unknown as typeof fetch)).toBe('tok-123');
  });

  it('throws when the token endpoint fails', async () => {
    const { pem } = await makeKeyPair();
    const sa: ServiceAccount = { project_id: 'p1', client_email: 'x', private_key: pem };
    const fetchFn = vi.fn(async () => new Response('nope', { status: 400 }));
    await expect(getAccessToken(sa, fetchFn as unknown as typeof fetch)).rejects.toThrow();
  });
});

describe('fetchRawData', () => {
  const BASE = 'https://firestore.googleapis.com/v1/projects/p1/databases/(default)/documents/users/u1';
  let pem: string;

  async function sa(): Promise<ServiceAccount> {
    pem ??= (await makeKeyPair()).pem;
    return { project_id: 'p1', client_email: 'x', private_key: pem };
  }

  const doc = (coll: string, id: string, fields: Record<string, unknown>) => ({
    name: `projects/p1/databases/(default)/documents/users/u1/${coll}/${id}`,
    fields,
  });

  function firestoreFetch(routes: Record<string, (url: URL) => Response>) {
    return vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.href === TOKEN_URL) return new Response(JSON.stringify({ access_token: 'tok-123' }));
      const key = url.pathname.split('/users/u1/')[1];
      const route = routes[key];
      return route ? route(url) : new Response(JSON.stringify({}), { status: 200 });
    });
  }

  it('reads the right paths with a bearer token', async () => {
    const fetchFn = firestoreFetch({
      exercises: () =>
        new Response(JSON.stringify({ documents: [doc('exercises', 'e1', { name: { stringValue: 'Bench' }, deleted: { booleanValue: false } })] })),
      'meta/generalRules': () => new Response(JSON.stringify(doc('meta', 'generalRules', { content: { stringValue: 'rules' } }))),
      'meta/coachPrompt': () => new Response(JSON.stringify(doc('meta', 'coachPrompt', { content: { stringValue: 'be brief' } }))),
    });
    const raw = await fetchRawData(await sa(), 'u1', fetchFn as unknown as typeof fetch);

    const urls = fetchFn.mock.calls.map(([u]) => new URL(String(u))).filter((u) => u.href !== TOKEN_URL);
    expect(urls.map((u) => u.origin + decodeURIComponent(u.pathname)).sort()).toEqual(
      ['days', 'exercises', 'measurements', 'meta/coachPrompt', 'meta/generalRules', 'metrics', 'notes', 'tags', 'tasks'].map((p) => `${BASE}/${p}`).sort()
    );
    for (const [u, init] of fetchFn.mock.calls) {
      if (String(u) === TOKEN_URL) continue;
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer tok-123');
    }
    expect(raw.exercises).toEqual([{ id: 'e1', name: 'Bench', deleted: false }]);
    expect(raw.generalRules).toBe('rules');
    expect(raw.coachPrompt).toBe('be brief');
    expect(raw.days).toEqual({});
    expect(raw.splits).toEqual([]);
  });

  it('follows nextPageToken', async () => {
    const fetchFn = firestoreFetch({
      days: (url) =>
        url.searchParams.get('pageToken') === 'p2'
          ? new Response(JSON.stringify({ documents: [doc('days', '2026-11-02', { note: { stringValue: 'b' } })] }))
          : new Response(
              JSON.stringify({ documents: [doc('days', '2026-11-01', { note: { stringValue: 'a' } })], nextPageToken: 'p2' })
            ),
    });
    const raw = await fetchRawData(await sa(), 'u1', fetchFn as unknown as typeof fetch);
    expect(Object.keys(raw.days).sort()).toEqual(['2026-11-01', '2026-11-02']);
    expect(raw.days['2026-11-02']).toEqual({ note: 'b' });
  });

  it('treats missing generalRules as empty', async () => {
    const fetchFn = firestoreFetch({ 'meta/generalRules': () => new Response('{}', { status: 404 }) });
    const raw = await fetchRawData(await sa(), 'u1', fetchFn as unknown as typeof fetch);
    expect(raw.generalRules).toBe('');
  });

  it('throws on upstream 500', async () => {
    const fetchFn = firestoreFetch({ tags: () => new Response('boom', { status: 500 }) });
    await expect(fetchRawData(await sa(), 'u1', fetchFn as unknown as typeof fetch)).rejects.toThrow();
  });
});
