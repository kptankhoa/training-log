import type { RequestHandler } from './$types';
import { buildExport } from '$lib/server/export/buildExport';
import { fetchRawData, type ServiceAccount } from '$lib/server/export/firestore';

const HEADERS = { 'Cache-Control': 'no-store' };
const text = (body: string, status: number) => new Response(body, { status, headers: HEADERS });

// Constant-time compare: hashing first makes both sides 32 bytes regardless of input length.
async function tokensMatch(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', enc.encode(s))));
  const xa = new Uint8Array(x);
  const ya = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < xa.length; i++) diff |= xa[i] ^ ya[i];
  return diff === 0;
}

export const GET: RequestHandler = async ({ request, platform }) => {
  const env = (platform?.env ?? {}) as Record<string, string | undefined>;
  const { EXPORT_TOKEN, EXPORT_UID, FIREBASE_SERVICE_ACCOUNT } = env;
  let sa: ServiceAccount;
  try {
    if (!EXPORT_TOKEN || !EXPORT_UID || !FIREBASE_SERVICE_ACCOUNT) throw new Error();
    sa = JSON.parse(FIREBASE_SERVICE_ACCOUNT);
    if (!sa.project_id || !sa.client_email || !sa.private_key) throw new Error();
  } catch {
    return text('Server misconfigured', 500);
  }

  const auth = request.headers.get('Authorization') ?? '';
  const given = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!given || !(await tokensMatch(given, EXPORT_TOKEN))) return text('Unauthorized', 401);

  try {
    // uid is pinned server-side so the token can only ever read this one user.
    const raw = await fetchRawData(sa, EXPORT_UID);
    return new Response(JSON.stringify(buildExport(raw, new Date())), {
      headers: { ...HEADERS, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('export failed', e);
    return text('Upstream error', 502);
  }
};
