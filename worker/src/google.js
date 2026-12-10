// الوصول إلى واجهات Google (Search Console وGA4) بحساب خدمة: مفتاح JSON سري في أسرار الـ Worker (GOOGLE_SA_JSON).
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = (s) => new TextEncoder().encode(s);

// بديل عن حساب الخدمة: صلاحية حساب Google لصاحب الموقع نفسه عبر رمز تحديث OAuth (سر GOOGLE_OAUTH_JSON فيه client_id وclient_secret وrefresh_token).
// يُقدَّم على حساب الخدمة إن وُجد، فيقرأ Analytics وSearch Console بالصلاحيات التي يملكها صاحب الموقع أصلاً.
async function oauthToken(env, f) {
  const o = JSON.parse(env.GOOGLE_OAUTH_JSON);
  const r = await f('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', client_id: o.client_id, client_secret: o.client_secret, refresh_token: o.refresh_token }) });
  if (!r.ok) throw new Error('google-oauth');
  return (await r.json()).access_token;
}

export async function googleToken(env, scope, f = fetch) {
  if (env.GOOGLE_OAUTH_JSON) return oauthToken(env, f);
  if (!env.GOOGLE_SA_JSON) throw new Error('not-configured');
  const sa = JSON.parse(env.GOOGLE_SA_JSON);
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(enc(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claim = b64u(enc(JSON.stringify({ iss: sa.client_email, scope, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })));
  const der = Uint8Array.from(atob(sa.private_key.replace(/-----[A-Z ]+-----|\s/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = b64u(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc(head + '.' + claim)));
  const r = await f('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }) });
  if (!r.ok) throw new Error('google-token');
  return (await r.json()).access_token;
}

const iso = (t) => new Date(t).toISOString().slice(0, 10);
export function ranges(now = Date.now(), len = 28) {
  const end = now - 864e5, start = end - (len - 1) * 864e5;
  return { start: iso(start), end: iso(end), pStart: iso(start - len * 864e5), pEnd: iso(start - 864e5) };
}
const row = (r, n = 1) => ({ k: (r.keys || []).slice(0, n).join(' | '), clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position });

// الفترات: 7 و28 و90 يوماً وسنة، و0 = كل البيانات التاريخية (Search Console يحتفظ بـ16 شهراً، وGA4 منذ إنشاء الخاصية)
export const PERIODS = [7, 28, 90, 365, 0];
export const periodOf = (v) => (v != null && v !== '' && PERIODS.includes(Number(v)) ? Number(v) : 28);
const GSC_MAX = 486;                                   // نحو 16 شهراً
const ym = (d) => d.slice(0, 7);
/** تجميع سلسلة يومية إلى شهور عند الفترات الطويلة */
export function monthly(series, keys) {
  const m = new Map();
  for (const x of series) { const k = ym(x.d); const o = m.get(k) || Object.fromEntries([['d', k], ...keys.map((q) => [q, 0])]); keys.forEach((q) => { o[q] += x[q] || 0; }); m.set(k, o); }
  return [...m.values()].sort((a, b) => a.d.localeCompare(b.d));
}

/** بيانات Search Console للفترة المختارة: إجماليات ومقارنة بالفترة السابقة، السلسلة اليومية، الاستعلامات، الصفحات، الدول، الأجهزة، وفرص التحسين */
export async function searchConsole(env, f = fetch, now = Date.now(), days = 28, withBlog = false) {
  if (!env.GSC_SITE) throw new Error('not-configured');
  const token = await googleToken(env, 'https://www.googleapis.com/auth/webmasters.readonly', f);
  const all = days === 0, len = all ? GSC_MAX : days;
  const { start, end, pStart, pEnd } = ranges(now, len);
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(env.GSC_SITE)}/searchAnalytics/query`;
  const q = async (body) => {
    const r = await f(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error('gsc-' + r.status);
    return (await r.json()).rows || [];
  };
  const blogF = { dimensionFilterGroups: [{ filters: [{ dimension: 'page', operator: 'contains', expression: '/blog/' }] }] };
  const [tot, prev, byDate, byQuery, byPage, byCountry, byDevice, bTot, bPrev, bPages, bQueries] = await Promise.all([
    q({ startDate: start, endDate: end }), all ? Promise.resolve([]) : q({ startDate: pStart, endDate: pEnd }),
    q({ startDate: start, endDate: end, dimensions: ['date'] }),
    q({ startDate: start, endDate: end, dimensions: ['query'], rowLimit: 250 }),
    q({ startDate: start, endDate: end, dimensions: ['page'], rowLimit: 15 }),
    q({ startDate: start, endDate: end, dimensions: ['country'], rowLimit: 8 }),
    q({ startDate: start, endDate: end, dimensions: ['device'] }),
    // أداء المدونة في البحث: إجماليات ومقارنة والمقالات والكلمات التي جلبتها
    withBlog ? q({ startDate: start, endDate: end, ...blogF }) : [], withBlog && !all ? q({ startDate: pStart, endDate: pEnd, ...blogF }) : [],
    withBlog ? q({ startDate: start, endDate: end, dimensions: ['page'], rowLimit: 60, ...blogF }) : [],
    withBlog ? q({ startDate: start, endDate: end, dimensions: ['query'], rowLimit: 20, ...blogF }) : [],
  ]);
  const z = { clicks: 0, impressions: 0, ctr: 0, position: 0 };
  const pick = (r) => ({ clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position });
  const t = tot[0] || { clicks: 0, impressions: 0, ctr: 0, position: 0 }, p = prev[0] || { clicks: 0, impressions: 0, ctr: 0, position: 0 };
  const queries = byQuery.map((r) => row(r));
  return {
    days, range: { start, end }, totals: { clicks: t.clicks, impressions: t.impressions, ctr: t.ctr, position: t.position }, prev: all ? null : { clicks: p.clicks, impressions: p.impressions, ctr: p.ctr, position: p.position },
    series: ((s) => (len > 90 ? monthly(s, ['clicks', 'impressions']) : s))(byDate.map((r) => ({ d: r.keys[0], clicks: r.clicks, impressions: r.impressions }))), monthly: len > 90,
    queriesByClicks: [...queries].filter((x) => x.clicks > 0).sort((a, b) => b.clicks - a.clicks).slice(0, 15),
    queriesByImpressions: [...queries].sort((a, b) => b.impressions - a.impressions).slice(0, 15),
    // فرص قريبة: كلمات يظهر فيها الموقع في الصفحة الأولى أو الثانية بنقرات قليلة، فتحسين عنوان الصفحة ووصفها قد يرفعها
    opportunities: opportunities(queries),
    pages: byPage.map((r) => row(r)), countries: byCountry.map((r) => row(r)), devices: byDevice.map((r) => row(r)),
    blog: !withBlog ? null : { totals: bTot[0] ? pick(bTot[0]) : z, prev: all ? null : (bPrev[0] ? pick(bPrev[0]) : z), pages: bPages.map((r) => row(r)).sort((a, b) => b.impressions - a.impressions), queries: bQueries.map((r) => row(r)).sort((a, b) => b.impressions - a.impressions).slice(0, 15) },
  };
}
export const opportunities = (queries, n = 12) => queries
  .filter((x) => x.position >= 4 && x.position <= 20 && x.impressions >= 5 && x.ctr < 0.05)
  .sort((a, b) => b.impressions - a.impressions).slice(0, n);

/** شكل تقارير GA4 المجمّعة (يُختبر منفصلاً عن الشبكة) */
export function shapeGa4(res, days) {
  const m = (r, i) => Number(r?.metricValues?.[i]?.value || 0);
  const d = (r, i = 0) => r?.dimensionValues?.[i]?.value || '';
  const rows = (i) => res[i]?.rows || [];
  const kv = (i, mi = 0) => rows(i).map((r) => ({ k: d(r), n: m(r, mi) })).filter((x) => x.k && x.k !== '(not set)');
  const tot = (r) => ({ sessions: m(r, 0), users: m(r, 1), newUsers: m(r, 2), views: m(r, 3), avgDuration: m(r, 4), engagement: m(r, 5), engaged: m(r, 6), events: m(r, 7) });
  const cur = rows(0)[0], prev = days === 0 ? null : rows(1)[0];
  const ymd = (s) => (s.length === 6 ? `${s.slice(0, 4)}-${s.slice(4, 6)}` : `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`);
  return {
    days, monthly: days === 0 || days > 90,
    totals: tot(cur), prev: prev ? tot(prev) : null,
    series: rows(2).map((r) => ({ d: ymd(d(r)), users: m(r, 0), sessions: m(r, 1), views: m(r, 2) })).sort((a, b) => a.d.localeCompare(b.d)),
    channels: kv(3), sources: kv(4),
    pages: rows(5).map((r) => ({ k: d(r), title: d(r, 1), views: m(r, 0), users: m(r, 1), time: m(r, 0) ? m(r, 2) / m(r, 0) : 0 })),
    landing: rows(6).map((r) => ({ k: d(r), sessions: m(r, 0), engagement: m(r, 1), bounce: m(r, 2) })),
    countries: kv(7), cities: kv(8), devices: kv(9), userType: kv(10),
    events: kv(11), searches: kv(12), downloads: kv(13), outbound: kv(14),
    blog: res.length > 15 ? shapeBlog(res, days) : null,
  };
}

/** تقارير المدونة من GA4 (من الفهرس 15 فصاعداً): إجماليات ومقارنة ومقالات ومرات التمرير وقنوات الدخول وسلسلة المشاهدات */
export function shapeBlog(res, days) {
  const rows = (i) => res[i]?.rows || [];
  const m = (r, i) => Number(r?.metricValues?.[i]?.value || 0);
  const d = (r, i = 0) => r?.dimensionValues?.[i]?.value || '';
  const tot = (r) => ({ views: m(r, 0), users: m(r, 1), time: m(r, 0) ? m(r, 2) / m(r, 0) : 0, sessions: m(r, 3) });
  const scroll = Object.fromEntries(rows(18).map((r) => [d(r), m(r, 0)]));
  const ymd = (s) => (s.length === 6 ? `${s.slice(0, 4)}-${s.slice(4, 6)}` : `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`);
  return {
    totals: tot(rows(15)[0]), prev: days === 0 ? null : (rows(16)[0] ? tot(rows(16)[0]) : null),
    articles: rows(17).filter((r) => d(r) !== '/blog/' && d(r) !== '/blog').map((r) => ({ k: d(r), title: d(r, 1), views: m(r, 0), users: m(r, 1), time: m(r, 0) ? m(r, 2) / m(r, 0) : 0, read: m(r, 0) ? Math.min(1, (scroll[d(r)] || 0) / m(r, 0)) : 0 })),
    channels: rows(19).map((r) => ({ k: d(r), n: m(r, 0) })).filter((x) => x.k),
    series: rows(20).map((r) => ({ d: ymd(d(r)), views: m(r, 0), users: m(r, 1) })).sort((a, b) => a.d.localeCompare(b.d)),
  };
}

/** بيانات GA4 للفترة المختارة: الإجماليات ومقارنتها، السلسلة اليومية، المصادر، الصفحات وصفحات الهبوط، الجغرافيا والأجهزة، وسلوك الزوار (الأحداث والبحث داخل الموقع والتنزيلات والروابط الخارجية) */
export async function analytics4(env, f = fetch, days = 28, withBlog = false) {
  if (!env.GA4_PROPERTY_ID) throw new Error('not-configured');
  const token = await googleToken(env, 'https://www.googleapis.com/auth/analytics.readonly', f);
  // كل البيانات: من أقدم تاريخ تقبله واجهة GA4، فتعيد ما لدى الخاصية منذ إنشائها
  // الفترة تشمل اليوم الحالي (بيانات اليوم جزئية وتتأخر ساعات قليلة)، والسابقة بالطول نفسه قبلها مباشرة
  const cur = [{ startDate: days === 0 ? '2015-08-14' : `${days - 1}daysAgo`, endDate: 'today' }];
  const prev = days === 0 ? [{ startDate: 'today', endDate: 'today' }] : [{ startDate: `${days * 2 - 1}daysAgo`, endDate: `${days}daysAgo` }];
  const long = days === 0 || days > 90;
  const met = (...n) => n.map((name) => ({ name }));
  const dim = (...n) => n.map((name) => ({ name }));
  const by = (metricName) => [{ metric: { metricName }, desc: true }];
  const pf = { filter: { fieldName: 'pagePath', stringFilter: { matchType: 'BEGINS_WITH', value: '/blog/' } } };
  const ev = (names) => ({ filter: { fieldName: 'eventName', inListFilter: { values: names } } });
  const TOT = met('sessions', 'totalUsers', 'newUsers', 'screenPageViews', 'averageSessionDuration', 'engagementRate', 'engagedSessions', 'eventCount');
  const reqs = [
    { dateRanges: cur, metrics: TOT },
    { dateRanges: prev, metrics: TOT },
    { dateRanges: cur, dimensions: dim(long ? 'yearMonth' : 'date'), metrics: met('activeUsers', 'sessions', 'screenPageViews'), limit: 400 },
    { dateRanges: cur, dimensions: dim('sessionDefaultChannelGroup'), metrics: met('sessions'), limit: 8, orderBys: by('sessions') },
    { dateRanges: cur, dimensions: dim('sessionSource'), metrics: met('sessions'), limit: 10, orderBys: by('sessions') },
    { dateRanges: cur, dimensions: dim('pagePath', 'pageTitle'), metrics: met('screenPageViews', 'activeUsers', 'userEngagementDuration'), limit: 15, orderBys: by('screenPageViews') },
    { dateRanges: cur, dimensions: dim('landingPage'), metrics: met('sessions', 'engagementRate', 'bounceRate'), limit: 12, orderBys: by('sessions') },
    { dateRanges: cur, dimensions: dim('country'), metrics: met('sessions'), limit: 10, orderBys: by('sessions') },
    { dateRanges: cur, dimensions: dim('city'), metrics: met('sessions'), limit: 10, orderBys: by('sessions') },
    { dateRanges: cur, dimensions: dim('deviceCategory'), metrics: met('sessions'), orderBys: by('sessions') },
    { dateRanges: cur, dimensions: dim('newVsReturning'), metrics: met('activeUsers'), orderBys: by('activeUsers') },
    { dateRanges: cur, dimensions: dim('eventName'), metrics: met('eventCount'), limit: 20, orderBys: by('eventCount') },
    { dateRanges: cur, dimensions: dim('searchTerm'), metrics: met('eventCount'), dimensionFilter: ev(['search', 'view_search_results']), limit: 20, orderBys: by('eventCount') },
    { dateRanges: cur, dimensions: dim('fileName'), metrics: met('eventCount'), dimensionFilter: ev(['file_download']), limit: 12, orderBys: by('eventCount') },
    { dateRanges: cur, dimensions: dim('linkDomain'), metrics: met('eventCount'), dimensionFilter: ev(['click']), limit: 12, orderBys: by('eventCount') },
    // أداء المدونة (كل صفحة مسارها /blog/): إجماليات وسابقتها، والمقالات، ومرات التمرير حتى نهاية المقال، والقنوات، والسلسلة
    { dateRanges: cur, metrics: met('screenPageViews', 'activeUsers', 'userEngagementDuration', 'sessions'), dimensionFilter: pf },
    { dateRanges: prev, metrics: met('screenPageViews', 'activeUsers', 'userEngagementDuration', 'sessions'), dimensionFilter: pf },
    { dateRanges: cur, dimensions: dim('pagePath', 'pageTitle'), metrics: met('screenPageViews', 'activeUsers', 'userEngagementDuration'), dimensionFilter: pf, limit: 60, orderBys: by('screenPageViews') },
    { dateRanges: cur, dimensions: dim('pagePath'), metrics: met('eventCount'), dimensionFilter: { andGroup: { expressions: [pf, ev(['scroll'])] } }, limit: 60, orderBys: by('eventCount') },
    { dateRanges: cur, dimensions: dim('sessionDefaultChannelGroup'), metrics: met('sessions'), dimensionFilter: { filter: { fieldName: 'landingPage', stringFilter: { matchType: 'BEGINS_WITH', value: '/blog/' } } }, limit: 8, orderBys: by('sessions') },
    { dateRanges: cur, dimensions: dim(long ? 'yearMonth' : 'date'), metrics: met('screenPageViews', 'activeUsers'), dimensionFilter: pf, limit: 400 },
  ];
  // تُرسل التقارير على دفعات (5 تقارير لكل طلب، وهو حد batchRunReports)
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${env.GA4_PROPERTY_ID}:batchRunReports`;
  const batches = [];
  const reqsUsed = withBlog ? reqs : reqs.slice(0, 15);
  for (let i = 0; i < reqsUsed.length; i += 5) batches.push(reqsUsed.slice(i, i + 5));
  // على التوالي لا بالتوازي: واجهة GA4 تحدّ الطلبات المتزامنة للخاصية الواحدة (429)، وتقارير المدونة لا تُطلب إلا عند فتح تبويبها
  const out = [];
  for (const requests of batches) {
    const r = await f(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ requests }) });
    if (!r.ok) throw new Error('ga4-' + r.status);
    out.push((await r.json()).reports || []);
  }
  const res = shapeGa4(out.flat(), days);
  // الزوار الآن (آخر 30 دقيقة): يؤكد أن القياس يعمل قبل أن تكتمل التقارير اليومية
  try {
    const rt = await f(`https://analyticsdata.googleapis.com/v1beta/properties/${env.GA4_PROPERTY_ID}:runRealtimeReport`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ dimensions: [{ name: 'unifiedScreenName' }], metrics: [{ name: 'activeUsers' }], limit: 8 }) });
    if (rt.ok) {
      const j = await rt.json();
      const rows = (j.rows || []).map((r) => ({ k: r.dimensionValues?.[0]?.value || '', n: Number(r.metricValues?.[0]?.value || 0) }));
      res.realtime = { users: Number(j.totals?.[0]?.metricValues?.[0]?.value || 0) || rows.reduce((a, x) => a + x.n, 0), pages: rows };
    }
  } catch { /* الزوار الآن اختياري */ }
  return res;
}

/** تقرير الكلمات المفتاحية للقراءة الآلية (لتطوير المحتوى): استعلامات Search Console وصفحاتها، وعبارات البحث داخل الموقع من GA4 */
export async function keywordReport(env, f = fetch, now = Date.now(), days = 486) {
  if (!env.GSC_SITE) throw new Error('not-configured');
  const token = await googleToken(env, 'https://www.googleapis.com/auth/webmasters.readonly', f);
  const { start, end } = ranges(now, Math.min(486, Math.max(7, days)));
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(env.GSC_SITE)}/searchAnalytics/query`;
  const q = async (body) => {
    const r = await f(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ startDate: start, endDate: end, ...body }) });
    if (!r.ok) throw new Error('gsc-' + r.status);
    return (await r.json()).rows || [];
  };
  const pick = (r) => ({ clicks: r.clicks, impressions: r.impressions, ctr: Math.round(r.ctr * 1e4) / 1e4, position: Math.round(r.position * 10) / 10 });
  const [queries, pages, pairs, countries] = await Promise.all([
    q({ dimensions: ['query'], rowLimit: 1000 }), q({ dimensions: ['page'], rowLimit: 200 }),
    q({ dimensions: ['query', 'page'], rowLimit: 1000 }), q({ dimensions: ['country'], rowLimit: 10 }),
  ]);
  let siteSearch = null;
  if (env.GA4_PROPERTY_ID) {
    try {
      const gt = await googleToken(env, 'https://www.googleapis.com/auth/analytics.readonly', f);
      const r = await f(`https://analyticsdata.googleapis.com/v1beta/properties/${env.GA4_PROPERTY_ID}:runReport`, { method: 'POST', headers: { Authorization: 'Bearer ' + gt, 'Content-Type': 'application/json' },
        body: JSON.stringify({ dateRanges: [{ startDate: '2015-08-14', endDate: 'today' }], dimensions: [{ name: 'searchTerm' }], metrics: [{ name: 'eventCount' }], dimensionFilter: { filter: { fieldName: 'eventName', inListFilter: { values: ['search', 'view_search_results'] } } }, limit: 200 }) });
      if (r.ok) siteSearch = ((await r.json()).rows || []).map((x) => ({ k: x.dimensionValues[0].value, n: Number(x.metricValues[0].value) })).filter((x) => x.k && x.k !== '(not set)');
    } catch { /* اختياري */ }
  }
  return {
    range: { start, end },
    queries: queries.map((r) => ({ k: r.keys[0], ...pick(r) })),
    pages: pages.map((r) => ({ k: r.keys[0], ...pick(r) })),
    pairs: pairs.map((r) => ({ query: r.keys[0], page: r.keys[1], ...pick(r) })),
    countries: countries.map((r) => ({ k: r.keys[0], ...pick(r) })),
    siteSearch,
  };
}
