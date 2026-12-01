// Minimal Firestore REST client authenticated as a service account.
// firebase-admin doesn't run on Cloudflare Workers, so the JWT is signed with WebCrypto.
import type { RawData } from './buildExport';

export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/datastore';

type FirestoreValue = Record<string, unknown>;
interface FirestoreDoc {
  name: string;
  fields?: Record<string, unknown>;
}

function decodeValue(v: FirestoreValue): unknown {
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) {
    const values = (v.arrayValue as { values?: FirestoreValue[] }).values ?? [];
    return values.map(decodeValue);
  }
  if ('mapValue' in v) return decodeFields((v.mapValue as { fields?: Record<string, unknown> }).fields);
  return null; // nullValue, plus kinds this app never writes (geoPoint, reference, bytes)
}

export function decodeFields(fields: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields ?? {})) out[k] = decodeValue(v as FirestoreValue);
  return out;
}

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const b64urlJson = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));

async function importPrivateKey(pem: string): Promise<CryptoKey> {
  // Keys pasted into env vars often carry literal "\n" instead of newlines.
  const body = pem
    .replace(/\\n/g, '\n')
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}

export async function getAccessToken(sa: ServiceAccount, fetchFn: typeof fetch = fetch, now = new Date()): Promise<string> {
  const iat = Math.floor(now.getTime() / 1000);
  const unsigned = `${b64urlJson({ alg: 'RS256', typ: 'JWT' })}.${b64urlJson({
    iss: sa.client_email,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat,
    exp: iat + 3600,
  })}`;
  const key = await importPrivateKey(sa.private_key);
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)));

  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${b64url(sig)}`,
    }).toString(),
  });
  if (!res.ok) throw new Error(`token exchange failed: ${res.status}`);
  return ((await res.json()) as { access_token: string }).access_token;
}

const docId = (d: FirestoreDoc) => d.name.slice(d.name.lastIndexOf('/') + 1);

export async function fetchRawData(sa: ServiceAccount, uid: string, fetchFn: typeof fetch = fetch): Promise<RawData> {
  const token = await getAccessToken(sa, fetchFn);
  const base = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents/users/${uid}`;
  const get = (url: string) => fetchFn(url, { headers: { Authorization: `Bearer ${token}` } });

  async function list(collection: string): Promise<FirestoreDoc[]> {
    const docs: FirestoreDoc[] = [];
    let pageToken = '';
    do {
      const url = `${base}/${collection}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
      const res = await get(url);
      if (!res.ok) throw new Error(`list ${collection} failed: ${res.status}`);
      const body = (await res.json()) as { documents?: FirestoreDoc[]; nextPageToken?: string };
      docs.push(...(body.documents ?? []));
      pageToken = body.nextPageToken ?? '';
    } while (pageToken);
    return docs;
  }

  async function metaContent(id: string): Promise<string> {
    const res = await get(`${base}/meta/${id}`);
    if (res.status === 404) return '';
    if (!res.ok) throw new Error(`get ${id} failed: ${res.status}`);
    return String(decodeFields(((await res.json()) as FirestoreDoc).fields).content ?? '');
  }

  const withIds = (docs: FirestoreDoc[]) => docs.map((d) => ({ id: docId(d), ...decodeFields(d.fields) }));

  // 'notes' is the splits collection (deferred rename, see stores/splits.ts).
  const [days, exercises, tags, tasks, splits, metrics, measurements, rules, coachPrompt] = await Promise.all([
    list('days'),
    list('exercises'),
    list('tags'),
    list('tasks'),
    list('notes'),
    list('metrics'),
    list('measurements'),
    metaContent('generalRules'),
    metaContent('coachPrompt'),
  ]);

  return {
    days: Object.fromEntries(days.map((d) => [docId(d), decodeFields(d.fields)])),
    exercises: withIds(exercises),
    tags: withIds(tags),
    tasks: withIds(tasks),
    splits: withIds(splits),
    metrics: withIds(metrics),
    measurements: withIds(measurements),
    generalRules: rules,
    coachPrompt,
  } as unknown as RawData; // trust boundary: shapes are what this app's own stores write
}
