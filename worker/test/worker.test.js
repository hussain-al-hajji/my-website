import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyIdToken, isAllowed, AuthError } from '../src/auth.js';
import { validatePublish, ValidationError } from '../src/validate.js';
import { handle } from '../src/index.js';

const PROJECT = 'demo-project';
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
const getKeys = async () => [jwk];

async function mint(claims = {}, { kid = 'k1', key = privateKey } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const payload = { iss: 'https://securetoken.google.com/' + PROJECT, aud: PROJECT, sub: 'uid-123', iat: now - 10, exp: now + 3600, email: 'owner@example.com', email_verified: true, ...claims };
  const h = b64u(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' })), p = b64u(JSON.stringify(payload));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(h + '.' + p));
  return h + '.' + p + '.' + b64u(sig);
}
const opts = { projectId: PROJECT, getKeys };

test('رمز صالح يُقبل', async () => {
  const p = await verifyIdToken(await mint(), opts);
  assert.equal(p.sub, 'uid-123');
});
for (const [name, claims] of [['aud خاطئ', { aud: 'other' }], ['iss خاطئ', { iss: 'https://evil' }], ['منتهي', { exp: 1 }], ['بلا sub', { sub: '' }]]) {
  test('يرفض: ' + name, async () => {
    await assert.rejects(verifyIdToken(await mint(claims), opts), AuthError);
  });
}
test('يرفض توقيعاً بمفتاح آخر', async () => {
  const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  await assert.rejects(verifyIdToken(await mint({}, { key: other.privateKey }), opts), AuthError);
});
test('يرفض kid مجهولاً ورمزاً مشوّهاً', async () => {
  await assert.rejects(verifyIdToken(await mint({}, { kid: 'zzz' }), opts), AuthError);
  await assert.rejects(verifyIdToken('a.b', opts), AuthError);
});
test('يرفض عند غياب مشروع Firebase', async () => {
  await assert.rejects(verifyIdToken(await mint(), { getKeys }), AuthError);
});

test('القائمة المسموحة: بريد موثَّق أو UID', () => {
  const env = { ALLOWED_EMAILS: 'Owner@example.com', ALLOWED_UIDS: 'apple-uid' };
  assert.ok(isAllowed({ sub: 'x', email: 'owner@example.com', email_verified: true }, env));
  assert.ok(!isAllowed({ sub: 'x', email: 'owner@example.com', email_verified: false }, env));
  assert.ok(!isAllowed({ sub: 'x', email: 'other@example.com', email_verified: true }, env));
  assert.ok(isAllowed({ sub: 'apple-uid' }, env));
  assert.ok(!isAllowed({ sub: 'x', email: 'a@privaterelay.appleid.com', email_verified: true }, { ALLOWED_EMAILS: 'a@privaterelay.appleid.com' }));
  assert.ok(!isAllowed({ sub: 'x' }, {}));
});

const webp = Buffer.from('RIFF....WEBPVP8 ').toString('base64');
test('التحقق من النشر: مسارات وبيانات', () => {
  const ok = validatePublish({ files: [{ path: 'src/data/news.json', content: '[{"id":"n1"}]' }, { path: 'public/img/uploads/a-1.webp', content: webp, encoding: 'base64' }], message: 'x\ny' });
  assert.equal(ok.files.length, 2);
  assert.equal(ok.message, 'x y');
  for (const bad of [
    { files: [{ path: 'src/pages/index.astro', content: 'x' }] },
    { files: [{ path: '.github/workflows/deploy.yml', content: 'x' }] },
    { files: [{ path: 'src/data/../../x.json', content: '[]' }] },
    { files: [{ path: 'src/data/unknown.json', content: '[]' }] },
    { files: [{ path: 'src/data/news.json', content: '{}' }] },
    { files: [{ path: 'src/data/site.json', content: '[]' }] },
    { files: [{ path: 'src/data/news.json', content: '[1]' }] },
    { files: [{ path: 'src/data/news.json', content: 'nope' }] },
    { files: [{ path: 'public/img/uploads/x.webp', content: Buffer.from('notwebp!!').toString('base64'), encoding: 'base64' }] },
    { files: [{ path: 'public/img/uploads/x.png', content: webp, encoding: 'base64' }] },
    { files: [] }, null,
  ]) assert.throws(() => validatePublish(bad), ValidationError);
});

function fakeGithub() {
  const calls = [];
  const f = async (url, init = {}) => {
    const u = String(url).replace('https://api.github.com', '');
    calls.push([init.method || 'GET', u]);
    const json = (o) => new Response(JSON.stringify(o), { status: 200 });
    if (u.includes('/git/ref/heads/')) return json({ object: { sha: 'H' } });
    if (u.endsWith('/git/commits/H')) return json({ tree: { sha: 'T0' } });
    if (u.endsWith('/git/blobs')) return json({ sha: 'B' + calls.length });
    if (u.endsWith('/git/trees')) return json({ sha: 'T1' });
    if (u.endsWith('/git/commits')) return json({ sha: 'C1', html_url: 'u' });
    if (u.includes('/git/refs/heads/')) return json({});
    return new Response('[]', { status: 200 });
  };
  return { f, calls };
}
const env = { FIREBASE_PROJECT_ID: PROJECT, ALLOWED_EMAILS: 'owner@example.com', ALLOWED_ORIGIN: 'https://site.test', GITHUB_TOKEN: 't', GITHUB_REPO: 'o/r' };
const req = (path, init = {}) => new Request('https://w.test' + path, { ...init, headers: { Origin: 'https://site.test', ...(init.headers || {}) } });

test('نقطة النشر: بلا رمز 401، رمز غير مسموح 403، مسموح 200', async () => {
  const gh = fakeGithub();
  const deps = { auth: { getKeys }, fetch: gh.f };
  const body = JSON.stringify({ files: [{ path: 'src/data/news.json', content: '[]' }] });
  assert.equal((await handle(req('/api/publish', { method: 'POST', body }), env, deps)).status, 401);
  const bad = await mint({ email: 'intruder@example.com' });
  assert.equal((await handle(req('/api/publish', { method: 'POST', body, headers: { Authorization: 'Bearer ' + bad } }), env, deps)).status, 403);
  assert.equal(gh.calls.length, 0);
  const good = await mint();
  const r = await handle(req('/api/publish', { method: 'POST', body, headers: { Authorization: 'Bearer ' + good } }), env, deps);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).sha, 'C1');
  assert.deepEqual(gh.calls.map((c) => c[0]), ['GET', 'GET', 'POST', 'POST', 'POST', 'PATCH']);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://site.test');
});
test('نقطة النشر ترفض مساراً غير مسموح بـ 400 قبل لمس GitHub', async () => {
  const gh = fakeGithub();
  const r = await handle(req('/api/publish', { method: 'POST', body: JSON.stringify({ files: [{ path: '.github/workflows/x.yml', content: 'x' }] }), headers: { Authorization: 'Bearer ' + (await mint()) } }), env, { auth: { getKeys }, fetch: gh.f });
  assert.equal(r.status, 400);
  assert.equal(gh.calls.length, 0);
});
test('CORS وفحص الصحة', async () => {
  const o = await handle(req('/api/publish', { method: 'OPTIONS' }), env);
  assert.equal(o.status, 204);
  assert.equal((await handle(req('/api/health'), env)).status, 200);
  const foreign = await handle(new Request('https://w.test/api/health', { headers: { Origin: 'https://evil.test' } }), env);
  assert.equal(foreign.headers.get('Access-Control-Allow-Origin'), 'https://site.test');
});

// ---------- الإحصاءات ----------
import { classifySource, cleanPath, deviceOf, dayKey, Stats } from '../src/stats.js';
import { googleToken, ranges, analytics4, periodOf, opportunities, shapeGa4, monthly } from '../src/google.js';

const memStorage = () => {
  const m = new Map();
  return { get: async (k) => structuredClone(m.get(k)), put: async (k, v) => { if (typeof k === 'object') for (const [a, b] of Object.entries(k)) m.set(a, structuredClone(b)); else m.set(k, structuredClone(v)); },
    list: async ({ prefix }) => new Map([...m].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v)])), delete: async (ks) => { [].concat(ks).forEach((k) => m.delete(k)); }, m };
};

test('تصنيف مصادر الزيارة', () => {
  assert.equal(classifySource('', 'hussain-al-hajji.com').kind, 'direct');
  assert.equal(classifySource('https://hussain-al-hajji.com/bio', 'hussain-al-hajji.com').kind, 'direct');
  assert.deepEqual(classifySource('https://www.google.com.sa/', 'x.com'), { kind: 'search', host: 'google.com.sa' });
  assert.equal(classifySource('https://t.co/abc', 'x.com').kind, 'social');
  assert.equal(classifySource('https://blog.example.org/post', 'x.com').kind, 'referral');
  assert.equal(classifySource('', 'x.com', 'LinkedIn').host, 'utm:linkedin');
});
test('تنظيف المسارات والأجهزة واليوم', () => {
  assert.equal(cleanPath('/bio.html?x=1#a'), '/bio');
  assert.equal(cleanPath('/blog/post-1/'), '/blog/post-1');
  assert.equal(cleanPath('/<script>'), '/');
  assert.equal(deviceOf(390), 'mobile'); assert.equal(deviceOf(800), 'tablet'); assert.equal(deviceOf(1440), 'desktop');
  assert.equal(dayKey(Date.UTC(2026, 0, 1, 22, 30)), '2026-01-02'); // الرياض UTC+3
});
test('العدّاد يزيد بالجلسة الجديدة فقط ويحسب المشاهدات', async () => {
  const st = new Stats({ storage: memStorage() });
  const base = { path: '/', ref: 'https://www.google.com/', width: 400, country: 'SA', siteHost: 'hussain-al-hajji.com', now: Date.UTC(2026, 5, 1, 9) };
  assert.equal((await st.hit({ ...base, newSession: true })).visit, 1);
  assert.equal((await st.hit({ ...base, path: '/bio.html', newSession: false })).visit, null);
  assert.equal((await st.hit({ ...base, ref: '', newSession: true })).visit, 2);
  const s = await st.snapshot(7);
  assert.equal(s.total, 2); assert.equal(s.pageviews, 3);
  assert.equal(s.sources.find((x) => x.k === 'search').n, 1);
  assert.equal(s.pages[0].k, '/');
  assert.equal(s.countries[0].k, 'SA');
});
test('/api/hit عام ويحترم النطاق والروبوتات', async () => {
  const calls = [];
  const stats = { hit: async (d) => { calls.push(d); return { visit: d.newSession ? 41 : null, total: 41 }; }, snapshot: async () => ({ total: 41 }) };
  const mk = (body, origin = 'https://hussain-al-hajji.com', ua = 'Mozilla/5.0') => handle(new Request('https://w.test/api/hit', { method: 'POST', headers: { Origin: origin, 'User-Agent': ua, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), { VISITS_BASE: '1000' }, { stats });
  const ok = await (await mk({ p: '/', s: true })).json();
  assert.equal(ok.visit, 1041); assert.equal(ok.total, 1041);
  assert.equal((await (await mk({ p: '/', s: true }, 'https://hussain-al-hajji.com', 'Googlebot/2.1')).json()).visit, null);
  assert.equal((await mk({ p: '/', s: true }, 'https://evil.example')).status, 204);
  assert.equal((await mk({ p: '/admin', s: true })).status, 200);
  assert.equal(calls.length, 1);
});
test('/api/stats يتطلب مصادقة', async () => {
  const r = await handle(new Request('https://w.test/api/stats'), {}, { stats: { snapshot: async () => ({}) } });
  assert.equal(r.status, 401);
});
test('رمز حساب خدمة Google يُوقَّع ويُطلب', async () => {
  const pk = await crypto.subtle.exportKey('pkcs8', privateKey);
  const pem = '-----BEGIN PRIVATE KEY-----\n' + Buffer.from(pk).toString('base64') + '\n-----END PRIVATE KEY-----\n';
  let sent;
  const f = async (u, o) => { sent = { u: String(u), body: String(o.body) }; return new Response(JSON.stringify({ access_token: 'tok' })); };
  const t = await googleToken({ GOOGLE_SA_JSON: JSON.stringify({ client_email: 'sa@x.iam', private_key: pem }) }, 'scope-a', f);
  assert.equal(t, 'tok');
  assert.match(sent.u, /oauth2\.googleapis\.com\/token/);
  assert.match(sent.body, /grant_type=urn/);
  await assert.rejects(googleToken({}, 's', f), /not-configured/);
  let oauthBody;
  const fo = async (u, o) => { oauthBody = String(o.body); return new Response(JSON.stringify({ access_token: 'tok2' })); };
  assert.equal(await googleToken({ GOOGLE_OAUTH_JSON: JSON.stringify({ client_id: 'c', client_secret: 's', refresh_token: 'r' }), GOOGLE_SA_JSON: 'ignored' }, 'x', fo), 'tok2');
  assert.match(oauthBody, /grant_type=refresh_token/); assert.match(oauthBody, /refresh_token=r/);
  const r = ranges(Date.UTC(2026, 5, 29));
  assert.equal(r.end, '2026-06-28'); assert.equal(r.start, '2026-06-01');
});

test('الإحصاءات: الفترات وفرص البحث وتشكيل تقارير GA4', async () => {
  assert.equal(periodOf('7'), 7); assert.equal(periodOf('90'), 90); assert.equal(periodOf('365'), 365); assert.equal(periodOf('0'), 0); assert.equal(periodOf('5'), 28); assert.equal(periodOf(null), 28); assert.equal(periodOf(''), 28);
  assert.deepEqual(monthly([{ d: '2026-01-30', clicks: 2 }, { d: '2026-01-31', clicks: 3 }, { d: '2026-02-01', clicks: 1 }], ['clicks']), [{ d: '2026-01', clicks: 5 }, { d: '2026-02', clicks: 1 }]);
  const gAll = shapeGa4([{ rows: [] }, { rows: [{ metricValues: [{ value: '9' }] }] }, { rows: [{ dimensionValues: [{ value: '202601' }], metricValues: [{ value: '4' }] }] }], 0);
  assert.equal(gAll.prev, null); assert.equal(gAll.monthly, true); assert.equal(gAll.series[0].d, '2026-01');
  const r7 = ranges(Date.UTC(2026, 5, 29), 7);
  assert.equal(r7.start, '2026-06-22'); assert.equal(r7.end, '2026-06-28'); assert.equal(r7.pEnd, '2026-06-21');
  const ops = opportunities([{ k: 'a', impressions: 50, clicks: 0, ctr: 0, position: 8 }, { k: 'b', impressions: 90, clicks: 30, ctr: 0.33, position: 2 }, { k: 'c', impressions: 70, clicks: 1, ctr: 0.014, position: 12 }]);
  assert.deepEqual(ops.map((x) => x.k), ['c', 'a']);
  const row = (dims, mets) => ({ dimensionValues: dims.map((value) => ({ value })), metricValues: mets.map((value) => ({ value: String(value) })) });
  const reports = Array.from({ length: 21 }, () => ({ rows: [] }));
  reports[0].rows = [row([], [100, 80, 60, 300, 75.5, 0.62, 62, 900])];
  reports[2].rows = [row(['20260602'], [5, 6, 9]), row(['20260601'], [3, 4, 7])];
  reports[5].rows = [row(['/bio', 'عني'], [40, 20, 800])];
  reports[12].rows = [row(['التجارة الإلكترونية'], [7]), row(['(not set)'], [3])];
  reports[15].rows = [row([], [50, 30, 3000, 20])]; reports[16].rows = [row([], [40, 25, 1600, 18])];
  reports[17].rows = [row(['/blog/', 'محتوى مضيء'], [9, 5, 90]), row(['/blog/value', 'الميزة والقيمة'], [40, 20, 2400])];
  reports[18].rows = [row(['/blog/value'], [10])];
  reports[19].rows = [row(['Organic Search'], [12])]; reports[20].rows = [row(['20260602'], [7, 4])];
  const g = shapeGa4(reports, 28);
  assert.equal(g.blog.totals.views, 50); assert.equal(g.blog.totals.time, 60); assert.equal(g.blog.prev.views, 40);
  assert.deepEqual(g.blog.articles.map((x) => x.k), ['/blog/value']); assert.equal(g.blog.articles[0].time, 60); assert.equal(g.blog.articles[0].read, 0.25);
  assert.equal(g.blog.channels[0].n, 12); assert.equal(g.blog.series[0].d, '2026-06-02');
  assert.equal(g.totals.sessions, 100); assert.equal(g.totals.events, 900); assert.equal(g.prev, null);
  assert.deepEqual(g.series.map((x) => x.d), ['2026-06-01', '2026-06-02']);
  assert.equal(g.pages[0].time, 20);
  assert.deepEqual(g.searches, [{ k: 'التجارة الإلكترونية', n: 7 }]);
});

test('GA4: التقارير تُطلب على دفعات من 5 وتُجمع بالترتيب', async () => {
  const pk = await crypto.subtle.exportKey('pkcs8', privateKey);
  const pem = '-----BEGIN PRIVATE KEY-----\n' + Buffer.from(pk).toString('base64') + '\n-----END PRIVATE KEY-----\n';
  const calls = [];
  const f = async (u, o) => {
    if (/oauth2/.test(String(u))) return new Response(JSON.stringify({ access_token: 'tok' }));
    if (/runRealtimeReport/.test(String(u))) return new Response(JSON.stringify({ rows: [{ dimensionValues: [{ value: 'الرئيسية' }], metricValues: [{ value: '3' }] }] }));
    const body = JSON.parse(o.body); calls.push({ u: String(u), n: body.requests.length, auth: o.headers.Authorization, first: body.requests[0] });
    return new Response(JSON.stringify({ reports: body.requests.map((q) => ({ rows: q.metrics[0].name === 'sessions' && !q.dimensions ? [{ metricValues: [{ value: '12' }] }] : [] })) }));
  };
  const g = await analytics4({ GA4_PROPERTY_ID: '123', GOOGLE_SA_JSON: JSON.stringify({ client_email: 'sa@x.iam', private_key: pem }) }, f, 7);
  assert.equal(calls.length, 3); assert.deepEqual(calls.map((c) => c.n), [5, 5, 5]);
  assert.match(calls[0].u, /properties\/123:batchRunReports/); assert.equal(calls[0].auth, 'Bearer tok');
  assert.deepEqual(calls[0].first.dateRanges, [{ startDate: '6daysAgo', endDate: 'today' }]);
  assert.equal(g.totals.sessions, 12); assert.equal(g.prev.sessions, 12); assert.equal(g.days, 7); assert.equal(g.realtime.users, 3);
  calls.length = 0;
  await analytics4({ GA4_PROPERTY_ID: '123', GOOGLE_SA_JSON: JSON.stringify({ client_email: 'sa@x.iam', private_key: pem }) }, f, 7, true);
  assert.deepEqual(calls.map((c) => c.n), [5, 5, 5, 5, 1]);
  calls.length = 0; const f429 = async (u) => (/oauth2/.test(String(u)) ? new Response(JSON.stringify({ access_token: 'tok' })) : new Response('{}', { status: 429 }));
  await assert.rejects(analytics4({ GA4_PROPERTY_ID: '123', GOOGLE_SA_JSON: JSON.stringify({ client_email: 'sa@x.iam', private_key: pem }) }, f429, 7), /ga4-429/);
  await assert.rejects(analytics4({}, f), /not-configured/);
});

test('/api/keywords: مغلق بلا سر، ويرفض الرمز الخاطئ، ويقبل الصحيح', async () => {
  const k = (h, e) => handle(new Request('https://w.test/api/keywords', { headers: h ? { Authorization: 'Bearer ' + h } : {} }), e, { fetch: async () => new Response('{}') });
  assert.equal((await k('x', {})).status, 404);
  const env2 = { STATS_READ_TOKEN: 'a'.repeat(32) };
  assert.equal((await k('', env2)).status, 401);
  assert.equal((await k('a'.repeat(31) + 'b', env2)).status, 401);
  assert.equal((await k('a'.repeat(33), env2)).status, 401);
  assert.equal((await k('a'.repeat(32), env2)).status, 501);
});

// ---------- الترجمة ----------
test('الترجمة: تتطلب دخولاً مسموحاً وتتحقق من المدخلات', async () => {
  const body = JSON.stringify({ texts: ['مرحبا'] });
  assert.equal((await handle(req('/api/translate', { method: 'POST', body }), env, { auth: { getKeys } })).status, 401);
  const bad = await mint({ email: 'intruder@example.com' });
  assert.equal((await handle(req('/api/translate', { method: 'POST', body, headers: { Authorization: 'Bearer ' + bad } }), env, { auth: { getKeys } })).status, 403);
  const good = { Authorization: 'Bearer ' + (await mint()) };
  const noCfg = await handle(req('/api/translate', { method: 'POST', body, headers: good }), env, { auth: { getKeys } });
  assert.equal(noCfg.status, 501);
  const empty = await handle(req('/api/translate', { method: 'POST', body: JSON.stringify({ texts: [] }), headers: good }), { ...env, ANTHROPIC_API_KEY: 'k' }, { auth: { getKeys } });
  assert.equal(empty.status, 400);
});
test('الترجمة عبر Claude: تعيد مصفوفة بالطول نفسه وترفض ناتجاً مشوّهاً', async () => {
  const good = { Authorization: 'Bearer ' + (await mint()) };
  const calls = [];
  const claude = (reply) => async (url, init) => { calls.push([String(url), JSON.parse(init.body)]); return new Response(JSON.stringify({ content: [{ type: 'text', text: reply }] }), { status: 200 }); };
  const body = JSON.stringify({ texts: ['مدرب أعمال', 'خبرة منذ {since}'] });
  const e2 = { ...env, ANTHROPIC_API_KEY: 'k' };
  const ok = await handle(req('/api/translate', { method: 'POST', body, headers: good }), e2, { auth: { getKeys }, fetch: claude('["Business trainer","Experience since {since}"]') });
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).texts, ['Business trainer', 'Experience since {since}']);
  assert.equal(calls[0][0], 'https://api.anthropic.com/v1/messages');
  const bad = await handle(req('/api/translate', { method: 'POST', body, headers: good }), e2, { auth: { getKeys }, fetch: claude('["only one"]') });
  assert.equal(bad.status, 502);
});
test('الترجمة عبر Workers AI: تحفظ بادئات القوائم والرموز', async () => {
  const good = { Authorization: 'Bearer ' + (await mint()) };
  const AI = { run: async (_m, { text }) => ({ translated_text: 'EN(' + text + ')' }) };
  const r = await handle(req('/api/translate', { method: 'POST', body: JSON.stringify({ texts: ['عنوان:\n- مهمة منذ {since}'] }), headers: good }), { ...env, AI }, { auth: { getKeys } });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).texts, ['EN(عنوان:)\n- EN(مهمة منذ ZQ0X)'.replace('ZQ0X', '{since}')]);
});

// ---------- منع محو التعديلات الأحدث، وحالة البناء ----------
import { sha256, deployStatus } from '../src/github.js';

test('النشر يُرفض بـ 409 إن تغيّر الملف في المستودع منذ فتحته اللوحة، ويمرّ إن لم يتغيّر', async () => {
  const gh = fakeGithub();   // يعيد [] لقراءة أي ملف
  const deps = { auth: { getKeys }, fetch: gh.f };
  const headers = { Authorization: 'Bearer ' + (await mint()) };
  const files = [{ path: 'src/data/news.json', content: '[{"a":1}]' }];
  const stale = await handle(req('/api/publish', { method: 'POST', headers, body: JSON.stringify({ files, bases: { 'src/data/news.json': await sha256('[{"x":0}]') } }) }), env, deps);
  assert.equal(stale.status, 409);
  assert.deepEqual((await stale.json()).files, ['src/data/news.json']);
  assert.ok(!gh.calls.some((c) => c[0] === 'POST'), 'لا إيداع عند التعارض');
  const fresh = await handle(req('/api/publish', { method: 'POST', headers, body: JSON.stringify({ files, bases: { 'src/data/news.json': await sha256('[]') } }) }), env, deps);
  assert.equal(fresh.status, 200);
});
test('حالة البناء: الإيداع الملغى بإيداع أحدث ناجح يُعدّ منشوراً', async () => {
  const run = (sha, status, conclusion, at) => ({ head_sha: sha, status, conclusion, created_at: at, html_url: 'u-' + sha });
  const f = (runs) => async () => new Response(JSON.stringify({ workflow_runs: runs }), { status: 200 });
  const e = { GITHUB_TOKEN: 't', GITHUB_REPO: 'o/r' };
  const newest = [run('b', 'completed', 'success', '2026-01-01T00:02:00Z'), run('a', 'completed', 'cancelled', '2026-01-01T00:01:00Z')];
  assert.equal((await deployStatus(e, 'a', f(newest))).state, 'success');
  assert.equal((await deployStatus(e, 'a', f([run('a', 'in_progress', null, '2026-01-01T00:01:00Z')]))).state, 'running');
  assert.equal((await deployStatus(e, 'a', f([run('a', 'completed', 'failure', '2026-01-01T00:01:00Z')]))).state, 'failure');
  assert.equal((await deployStatus(e, 'zz', f(newest))).state, 'queued');
});

// ---------- تقارير الكلمات المفتاحية الدورية ----------
test('/api/kw-reports: الكتابة بالسر فقط، والتحقق من المحتوى، والقراءة للمدير فقط', async () => {
  const store = new Map();
  const stats = { putReport: async (r) => { store.set(r.id, r); }, listReports: async () => [...store.values()].sort((a, b) => b.date.localeCompare(a.date)) };
  const E = { STATS_READ_TOKEN: 'a'.repeat(32), ALLOWED_EMAILS: 'owner@example.com', FIREBASE_PROJECT_ID: PROJECT };
  const post = (tok, body) => handle(new Request('https://w.test/api/kw-reports', { method: 'POST', headers: tok ? { Authorization: 'Bearer ' + tok } : {}, body: JSON.stringify(body) }), E, { stats });
  const ok = { date: '2026-12-13', summary: 'ملخص', ideas: [{ k: 'فكرة', signal: 'أعلى اقتراح', covered: 1 }, { k: '' }], topics: [{ title: 'عنوان', keyword: 'كلمة', reason: 'سبب', kit: 'b2b', related: ['online-sale', 'bad slug!'] }] };
  assert.equal((await handle(new Request('https://w.test/api/kw-reports', { method: 'POST', body: '{}' }), {}, { stats })).status, 404);
  assert.equal((await post('', ok)).status, 401);
  assert.equal((await post('b'.repeat(32), ok)).status, 401);
  assert.equal((await post('a'.repeat(32), { date: 'غلط', summary: 'x' })).status, 400);
  assert.equal((await post('a'.repeat(32), { date: '2026-12-13' })).status, 400);
  assert.equal((await post('a'.repeat(32), ok)).status, 200);
  assert.equal([...store.values()].find((x) => x.date === '2026-12-13').topics[0].related.length, 1);
  assert.deepEqual([...store.values()].find((x) => x.date === '2026-12-13').ideas, [{ k: 'فكرة', signal: 'أعلى اقتراح', note: '', covered: true }]);
  await post('a'.repeat(32), { ...ok, date: '2026-12-20' });
  await post('a'.repeat(32), { ...ok, date: '2026-12-13' });
  assert.equal(store.size, 3);   // إيداع بتاريخ مكرر لا يحذف القديم
  const noAuth = await handle(new Request('https://w.test/api/kw-reports'), E, { stats, auth: { getKeys } });
  assert.equal(noAuth.status, 401);
  const list = await handle(new Request('https://w.test/api/kw-reports', { headers: { Authorization: 'Bearer ' + (await mint()) } }), E, { stats, auth: { getKeys } });
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).reports.map((r) => r.date), ['2026-12-20', '2026-12-13', '2026-12-13']);
  const viaToken = await handle(new Request('https://w.test/api/kw-reports', { headers: { Authorization: 'Bearer ' + 'a'.repeat(32) } }), E, { stats });
  assert.equal(viaToken.status, 200);
});

// ---------- مركز التحميل ----------
import { checkUrl, extractMedia, scanUrl, MediaError } from '../src/media.js';

test('مركز التحميل: يرفض الروابط الداخلية والخطرة', () => {
  for (const u of ['http://localhost/a', 'http://127.0.0.1/a', 'http://10.0.0.5/x', 'http://192.168.1.1/x', 'http://169.254.169.254/latest', 'http://2130706433/', 'http://[::1]/', 'http://a.local/x', 'file:///etc/passwd', 'ftp://example.com/x', 'https://user:pw@example.com/', 'https://example.com:8080/', 'javascript:alert(1)', '']) {
    assert.throws(() => checkUrl(u), MediaError, u);
  }
  assert.equal(checkUrl('https://example.com/a.jpg').hostname, 'example.com');
});

test('مركز التحميل: يستخرج الصور والفيديو والصوت من الصفحة', () => {
  const html = `<html><head><title>صفحة &amp; اختبار</title>
    <meta property="og:image" content="/img/cover.jpg"><meta content="https://cdn.example.com/v.mp4" property="og:video">
    </head><body><img src="a.png" srcset="a-1x.png 1x, a-2x.png 2x"><img data-src="//cdn.example.com/lazy.webp">
    <video src="clip.webm" poster="poster.jpg"></video><audio><source src="s.mp3" type="audio/mpeg"></audio>
    <a href="/files/doc.pdf">pdf</a><a href="/files/song.m4a">m</a><script>var x="https:\\/\\/cdn.example.com\\/s.m3u8";</script></body></html>`;
  const urls = extractMedia(html, 'https://example.com/post/1').map((x) => x.url);
  for (const u of ['https://example.com/img/cover.jpg', 'https://cdn.example.com/v.mp4', 'https://example.com/post/a.png', 'https://example.com/post/a-2x.png', 'https://cdn.example.com/lazy.webp', 'https://example.com/post/clip.webm', 'https://example.com/post/poster.jpg', 'https://example.com/post/s.mp3', 'https://example.com/files/song.m4a', 'https://cdn.example.com/s.m3u8']) assert.ok(urls.includes(u), u);
  assert.ok(!urls.some((u) => u.endsWith('doc.pdf')));
});

test('مركز التحميل: فحص صفحة بجلب وهمي، وملف مباشر، ورفض غير الوسائط', async () => {
  const page = '<title>ت</title><img src="/p.jpg"><img src="/dot.gif"><a href="/x.mp4">v</a>';
  const f = async (u, init) => {
    u = String(u);
    if (u.endsWith('/page')) return new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    if (u.endsWith('/p.jpg')) return new Response(null, { headers: { 'Content-Type': 'image/jpeg', 'Content-Length': '90000' } });
    if (u.endsWith('/dot.gif')) return new Response(null, { headers: { 'Content-Type': 'image/gif', 'Content-Length': '43' } });
    if (u.endsWith('/x.mp4')) return new Response(null, { headers: { 'Content-Type': 'video/mp4', 'Content-Length': '5000000' } });
    if (u.endsWith('/direct.png')) return new Response('x', { headers: { 'Content-Type': 'image/png' } });
    if (u.endsWith('/redir')) return new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1/secret' } });
    return new Response('{}', { headers: { 'Content-Type': 'application/zip' } });
  };
  const r = await scanUrl('https://example.com/page', f);
  assert.equal(r.title, 'ت');
  assert.deepEqual(r.items.map((x) => x.kind), ['video', 'image']);   // النقطة الدقيقة استُبعدت
  const d = await scanUrl('https://example.com/direct.png', f);
  assert.equal(d.items.length, 1);
  await assert.rejects(scanUrl('https://example.com/redir', f), MediaError);   // تحويل إلى عنوان داخلي
  await assert.rejects(scanUrl('https://example.com/file.zip', f), MediaError);
});

test('مركز التحميل: المسارات تتطلب مديراً', async () => {
  const res = await handle(new Request('https://w/api/media/scan', { method: 'POST', body: JSON.stringify({ url: 'https://example.com' }) }), {});
  assert.equal(res.status, 401);
  const res2 = await handle(new Request('https://w/api/media/file?url=https://example.com/a.jpg'), {});
  assert.equal(res2.status, 401);
});
