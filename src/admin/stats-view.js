// شاشة «الإحصاءات» في لوحة التحكم: زيارات (عدّاد خاص وGA4)، سلوك الزوار والتصفح (GA4)، البحث (Search Console وBing)،
// روابط خلفية (Bing)، وفحص سيو للصفحات. الفترة قابلة للاختيار حتى «كل البيانات» التاريخية المتاحة.
const n0 = (v) => Number(v || 0).toLocaleString('en-US');
const pct = (v) => (Number(v || 0) * 100).toFixed(1) + '%';
const dec1 = (v) => Number(v || 0).toFixed(1);
const dur = (s) => { s = Math.round(Number(s || 0)); return s >= 60 ? `${Math.floor(s / 60)} د ${s % 60} ث` : `${s} ث`; };
const KIND = { direct: 'مباشر', search: 'محركات البحث', social: 'تواصل اجتماعي', referral: 'مواقع محيلة', campaign: 'حملات' };
const DEV = { mobile: 'جوال', tablet: 'لوحي', desktop: 'حاسوب', MOBILE: 'جوال', TABLET: 'لوحي', DESKTOP: 'حاسوب', smart_tv: 'تلفاز' };
const UTYPE = { new: 'زوار جدد', returning: 'زوار عائدون' };
const CHAN = { 'Organic Search': 'بحث عضوي', Direct: 'مباشر', 'Organic Social': 'تواصل اجتماعي', Referral: 'إحالة', Email: 'بريد', 'Paid Search': 'بحث مدفوع', 'Organic Video': 'فيديو', Unassigned: 'غير مصنّف' };
// أسماء الأحداث: التلقائية في GA4، والمخصصة التي يرسلها الموقع
const EVENT = {
  page_view: 'مشاهدة صفحة', session_start: 'بدء جلسة', first_visit: 'أول زيارة', user_engagement: 'تفاعل', scroll: 'تمرير لآخر الصفحة',
  click: 'نقرة على رابط خارجي', file_download: 'تنزيل ملف', search: 'بحث داخل الموقع', view_search_results: 'عرض نتائج بحث', form_start: 'بدء تعبئة نموذج',
  form_submit: 'إرسال نموذج', video_start: 'تشغيل فيديو', video_progress: 'متابعة فيديو', video_complete: 'إكمال فيديو',
  ask_ai: 'سؤال الذكاء الاصطناعي عني', cv_download: 'تنزيل السيرة الذاتية', portfolio_download: 'تنزيل البورتفوليو', generate_lead: 'طلب تواصل', contact_click: 'نقرة تواصل',
};
const PERIODS = [[7, '7 أيام'], [28, '28 يوماً'], [90, '90 يوماً'], [365, 'سنة'], [0, 'كل البيانات']];
const perLabel = (d) => (d === 0 ? 'كل البيانات المتاحة' : d === 365 ? 'آخر سنة' : `آخر ${d} ${d === 7 ? 'أيام' : 'يوماً'}`);
let regionNames = null;
const country = (c) => {
  if (!c || c === 'XX') return 'غير معروف';
  try { regionNames ||= new Intl.DisplayNames(['ar'], { type: 'region' }); return regionNames.of(String(c).slice(0, 2).toUpperCase()) || c; } catch { return c; }
};
const countryAny = (c) => (/^[A-Za-z]{2}$/.test(c) ? country(c) : /^[A-Za-z]{3}$/.test(c) ? c.toUpperCase() : c);
const shortUrl = (u) => String(u || '').replace(/^https?:\/\/(www\.)?hussain-al-hajji\.com/, '') || '/';
// تجميع سلسلة يومية إلى شهور (للعدّاد الخاص في الفترات الطويلة)
const toMonths = (series, keys) => {
  const m = new Map();
  series.forEach((x) => { const k = x.d.slice(0, 7); const o = m.get(k) || { d: k, ...Object.fromEntries(keys.map((q) => [q, 0])) }; keys.forEach((q) => { o[q] += x[q] || 0; }); m.set(k, o); });
  return [...m.values()];
};

const HINTS = {
  gsc: 'غير متصل. اربط Search Console: أنشئ حساب خدمة في Google Cloud، وأضف بريده مستخدماً في خاصية الموقع بـ Search Console، ثم ضع مفتاحه سراً GOOGLE_SA_JSON وقيمة GSC_SITE في الـ Worker.',
  ga4: 'غير متصل. فعّل واجهة Google Analytics Data API، وأضف بريد حساب الخدمة «مشاهداً» في خاصية GA4، وضع GA4_PROPERTY_ID في الـ Worker، ومعرّف القياس (G-…) في «الصفحة الرئيسية» باللوحة.',
  bing: 'غير متصل. وثّق الموقع في Bing Webmaster Tools، وأنشئ مفتاح API، وضعه سراً BING_API_KEY مع BING_SITE في الـ Worker.',
};

export function statsPanel({ h, S, reload, setDays, loadKw }) {
  const st = S.stats || (S.stats = { status: 'idle', tab: 'overview', days: 28 });
  const card = (title, ...kids) => h('section', { class: 'st-card' }, title && h('h3', {}, title), ...kids);
  const notice = (src, r) => h('p', { class: 'st-note' }, /429/.test(r?.detail || '') ? 'تجاوزت الطلبات حصة Google المؤقتة لهذه الخاصية (429). انتظر بضع دقائق ثم اضغط «تحديث»، وتجنب التبديل السريع بين الفترات.' : r?.reason === 'error' ? `تعذّر الجلب من ${src === 'gsc' ? 'Search Console' : src === 'ga4' ? 'GA4' : 'Bing'} (${r.detail || 'خطأ'}). تحقق من الصلاحيات والإعدادات.` : HINTS[src]);
  const kpi = (label, value, sub, good) => h('div', { class: 'st-kpi' }, h('span', {}, label), h('b', {}, value), sub != null && h('small', { class: good === true ? 'up' : good === false ? 'down' : '' }, sub));
  const delta = (cur, prev, invert) => {
    if (prev == null || (!prev && !cur)) return [null, null];
    const d = invert ? prev - cur : cur - prev, rel = prev ? (cur - prev) / prev : 0;
    const txt = invert ? (d === 0 ? 'دون تغيّر' : (d > 0 ? '▲ ' : '▼ ') + dec1(Math.abs(d))) : (d === 0 ? 'دون تغيّر' : (d > 0 ? '▲ ' : '▼ ') + Math.abs(Math.round(rel * 100)) + '%');
    return [txt + ' عن الفترة السابقة', d === 0 ? null : d > 0];
  };
  const kd = (label, value, cur, prev, invert) => { const [t, g] = delta(cur, prev, invert); return kpi(label, value, t, g); };
  const table = (cols, rows, empty = 'لا بيانات بعد.') => rows?.length
    ? h('div', { class: 'st-tbl' }, h('table', {}, h('thead', {}, h('tr', {}, ...cols.map((c) => h('th', { class: c.num ? 'num' : '' }, c.t)))),
      h('tbody', {}, ...rows.map((r) => h('tr', {}, ...cols.map((c) => h('td', { class: c.num ? 'num' : '', dir: c.ltr ? 'ltr' : null }, c.f(r))))))))
    : h('p', { class: 'st-note' }, empty);
  const bars = (series, key, label) => {
    if (!series?.length) return h('p', { class: 'st-note' }, 'لا بيانات في هذه الفترة.');
    const max = Math.max(1, ...series.map((x) => x[key] || 0)), W = 600, H = 120, bw = W / series.length;
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H + 18}`); svg.setAttribute('class', 'st-chart'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label);
    series.forEach((x, i) => {
      const r = document.createElementNS(NS, 'rect'), v = x[key] || 0, hh = Math.max(v ? 2 : 0, (v / max) * H);
      r.setAttribute('x', W - (i + 1) * bw + Math.min(1.5, bw * 0.15)); r.setAttribute('y', H - hh); r.setAttribute('width', Math.max(0.6, bw - Math.min(3, bw * 0.3))); r.setAttribute('height', hh); r.setAttribute('rx', Math.min(2, bw / 4));
      const t = document.createElementNS(NS, 'title'); t.textContent = `${x.d}: ${n0(v)}`; r.append(t); svg.append(r);
    });
    const lab = (d) => (d.length > 7 ? d.slice(5) : d);
    [0, series.length - 1].forEach((i) => { const t = document.createElementNS(NS, 'text'); t.setAttribute('x', i === 0 ? W - 2 : 2); t.setAttribute('y', H + 14); t.setAttribute('text-anchor', i === 0 ? 'start' : 'end'); t.textContent = lab(series[i].d); svg.append(t); });
    return svg;
  };
  const list = (rows, f, head = 'المصدر', unit = 'العدد') => table([{ t: head, f: (r) => f(r.k) }, { t: unit, num: true, f: (r) => n0(r.n) }], rows);
  const per = perLabel(st.days);

  const head = h('div', { class: 'head' }, h('h1', {}, 'الإحصاءات'),
    h('button', { class: 'btn ghost', disabled: st.status === 'loading', onClick: reload }, st.status === 'loading' ? 'جارٍ التحديث…' : 'تحديث'));
  const periods = h('div', { class: 'st-tabs st-per', role: 'group', 'aria-label': 'الفترة' }, h('span', { class: 'st-lbl' }, 'الفترة:'),
    ...PERIODS.map(([d, t]) => h('button', { class: 'st-tab' + (st.days === d ? ' on' : ''), 'aria-pressed': String(st.days === d), disabled: st.status === 'loading', onClick: () => setDays(d) }, t)));
  if (st.status === 'demo') return h('div', {}, head, h('p', { class: 'hint' }, 'الإحصاءات تحتاج الدخول بحساب مسموح (وضع المعاينة لا يتصل بالخدمة).'));
  if (st.status === 'idle' || st.status === 'loading') return h('div', {}, head, periods, h('p', { class: 'boot' }, 'جارٍ جلب الإحصاءات…'));
  if (st.status === 'err') return h('div', {}, head, periods, h('p', { class: 'hint' }, `تعذّر جلب الإحصاءات (${st.err}). تأكد من نشر آخر نسخة من الـ Worker وربط العدّاد.`));

  const { own, gsc, ga4, bing, at } = st.data, audit = st.audit;
  const ownSeries = st.days ? own.series.slice(-st.days) : own.series;
  const ownLong = st.days === 0 || st.days > 90 ? toMonths(ownSeries, ['v', 'pv']) : ownSeries;
  const ownSum = ownSeries.reduce((a, x) => ({ v: a.v + (x.v || 0), pv: a.pv + (x.pv || 0) }), { v: 0, pv: 0 });
  const tabs = [['overview', 'نظرة عامة'], ['visits', 'الزيارات'], ['behavior', 'سلوك الزوار'], ['blog', 'المدونة'], ['search', 'البحث'], ['kw', 'تقارير الكلمات'], ['links', 'الروابط الخلفية'], ['seo', 'فحص السيو']];
  const nav = h('div', { class: 'st-tabs', role: 'tablist' }, ...tabs.map(([k, t]) => h('button', { class: 'st-tab' + (st.tab === k ? ' on' : ''), role: 'tab', 'aria-selected': String(st.tab === k), onClick: () => { st.tab = k; if (k === 'kw') loadKw(); reload(!(k === 'blog' && !st.data?.blog)); } }, t)));
  const stamp = h('p', { class: 'cnt' }, 'آخر تحديث: ' + new Date(at).toLocaleString('ar-SA-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' }) + ` · الفترة: ${per}` + (gsc.ok ? ` · Search Console من ${gsc.range.start}` : '') + ' · بيانات Search Console تتأخر يومين تقريباً' + (st.days === 0 ? ' · يحتفظ Search Console بـ16 شهراً، وGA4 منذ إنشاء الخاصية، والعدّاد الخاص بآخر 400 يوم' : ''));
  const g = ga4.ok ? ga4 : null, s = gsc.ok ? gsc : null;
  const gp = g?.prev, sp = s?.prev;
  let body;

  if (st.tab === 'overview') {
    body = h('div', {},
      card(`الزيارات (عدّاد الموقع، ${per})`, h('div', { class: 'st-kpis' },
        kpi('إجمالي الزيارات منذ البداية', n0(own.total)), kpi('اليوم', n0(own.today?.v)), kpi('زيارات الفترة', n0(ownSum.v)), kpi('مشاهدات الفترة', n0(ownSum.pv))),
        bars(ownLong, 'v', 'الزيارات في الفترة'), h('p', { class: 'st-note' }, 'عدّاد خاص بلا بيانات شخصية؛ تُحتسب الزيارة بالجلسة، ولا تُحتسب زياراتك أنت بعد دخولك للوحة ولا الروبوتات.')),
      card(`Google Analytics (${per})`, g ? [h('div', { class: 'st-kpis' },
        g.realtime && kpi('الزوار الآن', n0(g.realtime.users), 'آخر 30 دقيقة'),
        kd('المستخدمون', n0(g.totals.users), g.totals.users, gp?.users), kd('الجلسات', n0(g.totals.sessions), g.totals.sessions, gp?.sessions),
        kd('مشاهدات الصفحات', n0(g.totals.views), g.totals.views, gp?.views), kd('معدل التفاعل', pct(g.totals.engagement), g.totals.engagement, gp?.engagement)),
        bars(g.series, 'users', 'المستخدمون في الفترة'),
        g.realtime?.pages?.length ? h('p', { class: 'st-note' }, 'يتصفحون الآن: ' + g.realtime.pages.map((x) => `${x.k} (${n0(x.n)})`).join('، ')) : null,
        h('p', { class: 'st-note' }, 'تقارير Google Analytics تتأخر من ساعات إلى يوم قبل أن تكتمل؛ «الزوار الآن» يظهر فوراً.')] : notice('ga4', ga4)),
      card(`الظهور في بحث Google (${per})`, s ? [h('div', { class: 'st-kpis' },
        kd('مرات الظهور', n0(s.totals.impressions), s.totals.impressions, sp?.impressions), kd('النقرات', n0(s.totals.clicks), s.totals.clicks, sp?.clicks),
        kpi('نسبة النقر', pct(s.totals.ctr)), kd('متوسط الترتيب', dec1(s.totals.position), s.totals.position, sp?.position, true)),
        bars(s.series.map((x) => ({ d: x.d, v: x.impressions })), 'v', 'الظهور في البحث')] : notice('gsc', gsc)),
      card('الروابط الخلفية والسيو', h('div', { class: 'st-kpis' },
        kpi('روابط واردة (Bing)', bing.ok ? n0(bing.links.total) : '—'), kpi('صفحات بها ملاحظات سيو', audit ? n0(audit.summary.withIssues) + ' من ' + n0(audit.summary.indexable) : '—'),
        kpi('أكثر كلمة جلبت زواراً', s?.queriesByClicks?.[0]?.k || '—'), kpi('أكثر صفحة مشاهدة', g?.pages?.[0] ? (g.pages[0].title || g.pages[0].k) : (own.pages?.[0]?.k || '—'))),
        !bing.ok && notice('bing', bing)));
  } else if (st.tab === 'visits') {
    body = h('div', {},
      card(`Google Analytics: الزيارات (${per})`, g ? [h('div', { class: 'st-kpis' },
        kd('المستخدمون', n0(g.totals.users), g.totals.users, gp?.users), kd('مستخدمون جدد', n0(g.totals.newUsers), g.totals.newUsers, gp?.newUsers),
        kd('الجلسات', n0(g.totals.sessions), g.totals.sessions, gp?.sessions), kd('جلسات متفاعلة', n0(g.totals.engaged), g.totals.engaged, gp?.engaged),
        kd('المشاهدات', n0(g.totals.views), g.totals.views, gp?.views), kpi('مشاهدات لكل جلسة', dec1(g.totals.sessions ? g.totals.views / g.totals.sessions : 0))),
        bars(g.series, 'sessions', 'الجلسات في الفترة'),
        h('div', { class: 'st-grid' }, card('قنوات الاكتساب', list(g.channels, (k) => CHAN[k] || k, 'القناة', 'جلسات')), card('أكثر المصادر', list(g.sources, (k) => k, 'المصدر', 'جلسات'))),
        h('div', { class: 'st-grid' }, card('الدول', list(g.countries, (k) => k, 'الدولة', 'جلسات')), card('المدن', list(g.cities, (k) => k, 'المدينة', 'جلسات'))),
        h('div', { class: 'st-grid' }, card('الأجهزة', list(g.devices, (k) => DEV[k] || k, 'الجهاز', 'جلسات')), card('جدد وعائدون', list(g.userType, (k) => UTYPE[k] || k, 'النوع', 'مستخدمون')))] : notice('ga4', ga4)),
      card('عدّاد الموقع: المصادر', h('div', { class: 'st-grid' },
        list(own.sources, (k) => KIND[k] || k), list(own.referrers, (k) => (k.startsWith('utm:') ? 'حملة: ' + k.slice(4) : k), 'المُحيل'))),
      card('عدّاد الموقع: الدول والأجهزة', h('div', { class: 'st-grid' }, list(own.countries, country, 'الدولة'), list(own.devices, (k) => DEV[k] || k, 'الجهاز'))),
      h('p', { class: 'st-note' }, 'أرقام عدّاد الموقع للمصادر والدول والأجهزة تراكمية منذ بدء العدّاد، أما Google Analytics فبحسب الفترة المختارة.'));
  } else if (st.tab === 'behavior') {
    const ev = (rows, head) => list(rows, (k) => EVENT[k] || k, head, 'المرات');
    body = g ? h('div', {},
      card(`التفاعل (${per})`, h('div', { class: 'st-kpis' },
        kd('متوسط مدة الجلسة', dur(g.totals.avgDuration), g.totals.avgDuration, gp?.avgDuration), kd('معدل التفاعل', pct(g.totals.engagement), g.totals.engagement, gp?.engagement),
        kpi('مشاهدات لكل جلسة', dec1(g.totals.sessions ? g.totals.views / g.totals.sessions : 0)), kd('إجمالي الأحداث', n0(g.totals.events), g.totals.events, gp?.events))),
      card('أكثر الصفحات تصفحاً', table([{ t: 'الصفحة', f: (r) => h('span', {}, r.title || r.k, h('small', { class: 'st-path', dir: 'ltr' }, r.k)) }, { t: 'المشاهدات', num: true, f: (r) => n0(r.views) }, { t: 'المستخدمون', num: true, f: (r) => n0(r.users) }, { t: 'متوسط الوقت', num: true, f: (r) => dur(r.time) }], g.pages)),
      card('صفحات الدخول (أول صفحة يراها الزائر)', table([{ t: 'الصفحة', ltr: true, f: (r) => r.k || '/' }, { t: 'الجلسات', num: true, f: (r) => n0(r.sessions) }, { t: 'معدل التفاعل', num: true, f: (r) => pct(r.engagement) }, { t: 'مغادرة سريعة', num: true, f: (r) => pct(r.bounce) }], g.landing)),
      h('div', { class: 'st-grid' },
        card('ما يبحث عنه الزوار داخل الموقع', list(g.searches, (k) => k, 'عبارة البحث', 'المرات'), h('p', { class: 'st-note' }, 'من نافذة البحث في الموقع؛ تُسجَّل العبارة بعد توقف الكتابة.')),
        card('أكثر الأحداث', ev(g.events, 'الحدث'))),
      h('div', { class: 'st-grid' },
        card('الملفات المنزّلة', list(g.downloads, (k) => k, 'الملف', 'التنزيلات')),
        card('روابط خارجية نقر عليها الزوار', list(g.outbound, (k) => k, 'الموقع', 'النقرات'))))
      : card('سلوك الزوار', notice('ga4', ga4), h('p', { class: 'st-note' }, 'هذا القسم يعتمد على Google Analytics: الصفحات الأكثر تصفحاً ومدة البقاء وصفحات الدخول والبحث داخل الموقع والتنزيلات والنقرات.'));
  } else if (st.tab === 'blog') {
    const gb = g?.blog, sb = s?.blog, pb = gb?.prev, ps = sb?.prev;
    // دمج أداء كل مقال: GA4 (المشاهدات والوقت والقراءة) مع Search Console (الظهور والنقرات والترتيب) عبر مسار المقال
    const sMap = Object.fromEntries((sb?.pages || []).map((r) => [shortUrl(r.k).replace(/\/$/, ''), r]));
    const arts = (gb?.articles || []).map((a) => ({ ...a, s: sMap[a.k.replace(/\/$/, '')] }));
    const noGa = !gb ? notice('ga4', ga4) : null;
    body = h('div', {},
      card(`أداء المدونة (${per})`, gb ? [h('div', { class: 'st-kpis' },
        kd('مشاهدات المقالات', n0(gb.totals.views), gb.totals.views, pb?.views), kd('قرّاء المدونة', n0(gb.totals.users), gb.totals.users, pb?.users),
        kd('متوسط وقت القراءة', dur(gb.totals.time), gb.totals.time, pb?.time), kd('جلسات المدونة', n0(gb.totals.sessions), gb.totals.sessions, pb?.sessions),
        sb && kd('نقرات البحث للمدونة', n0(sb.totals.clicks), sb.totals.clicks, ps?.clicks), sb && kd('ظهور المدونة في البحث', n0(sb.totals.impressions), sb.totals.impressions, ps?.impressions)),
        bars(gb.series, 'views', 'مشاهدات المدونة في الفترة'),
        h('p', { class: 'st-note' }, 'المشاهدات والقراءة من Google Analytics، والظهور والنقرات من Search Console. «نسبة القراءة» هي نسبة المشاهدات التي وصل أصحابها إلى آخر المقال تقريباً.')] : [noGa]),
      card('أداء كل مقال', arts.length ? table([
        { t: 'المقال', f: (r) => h('span', {}, r.title || r.k, h('small', { class: 'st-path', dir: 'ltr' }, r.k)) },
        { t: 'مشاهدات', num: true, f: (r) => n0(r.views) }, { t: 'قرّاء', num: true, f: (r) => n0(r.users) },
        { t: 'وقت القراءة', num: true, f: (r) => dur(r.time) }, { t: 'نسبة القراءة', num: true, f: (r) => pct(r.read) },
        { t: 'ظهور في البحث', num: true, f: (r) => (r.s ? n0(r.s.impressions) : '—') }, { t: 'نقرات', num: true, f: (r) => (r.s ? n0(r.s.clicks) : '—') },
        { t: 'الترتيب', num: true, f: (r) => (r.s ? dec1(r.s.position) : '—') }], arts) : h('p', { class: 'st-note' }, 'لا بيانات للمقالات في هذه الفترة بعد.')),
      h('div', { class: 'st-grid' },
        card('كيف يصل القرّاء إلى المدونة؟', gb ? list(gb.channels, (k) => CHAN[k] || k, 'القناة', 'جلسات') : noGa),
        card('كلمات البحث التي جلبت قرّاء للمدونة', sb ? table([{ t: 'الكلمة', f: (r) => r.k }, { t: 'ظهور', num: true, f: (r) => n0(r.impressions) }, { t: 'نقرات', num: true, f: (r) => n0(r.clicks) }, { t: 'الترتيب', num: true, f: (r) => dec1(r.position) }], sb.queries, 'لا كلمات بعد.') : notice('gsc', gsc))),
      sb ? card('مقالات تحتاج تحسيناً', table([{ t: 'المقال', ltr: true, f: (r) => shortUrl(r.k) }, { t: 'ظهور', num: true, f: (r) => n0(r.impressions) }, { t: 'نقرات', num: true, f: (r) => n0(r.clicks) }, { t: 'نسبة النقر', num: true, f: (r) => pct(r.ctr) }, { t: 'الترتيب', num: true, f: (r) => dec1(r.position) }],
        sb.pages.filter((r) => r.impressions >= 5 && r.ctr < 0.05 && r.position <= 20).slice(0, 8), 'لا مقالات بهذه الحالة الآن.'),
        h('p', { class: 'st-note' }, 'مقالات تظهر في البحث بين المركز الأول والعشرين بنسبة نقر منخفضة: حسّن عنوان البحث والوصف من نموذج المقال في لوحة التحكم.')) : null);
  } else if (st.tab === 'search') {
    const q = (rows, empty) => table([{ t: 'الكلمة', f: (r) => r.k }, { t: 'نقرات', num: true, f: (r) => n0(r.clicks) }, { t: 'ظهور', num: true, f: (r) => n0(r.impressions) }, { t: 'نسبة النقر', num: true, f: (r) => pct(r.ctr ?? (r.impressions ? r.clicks / r.impressions : 0)) }, { t: 'الترتيب', num: true, f: (r) => dec1(r.position) }], rows, empty);
    body = h('div', {},
      s ? [
        card(`النقرات من بحث Google (${per})`, h('div', { class: 'st-kpis' },
          kd('النقرات', n0(s.totals.clicks), s.totals.clicks, sp?.clicks), kd('الظهور', n0(s.totals.impressions), s.totals.impressions, sp?.impressions), kpi('نسبة النقر', pct(s.totals.ctr)), kd('متوسط الترتيب', dec1(s.totals.position), s.totals.position, sp?.position, true)),
          bars(s.series.map((x) => ({ d: x.d, v: x.clicks })), 'v', 'النقرات من البحث')),
        card('الكلمات التي قادت الزوار إلى الموقع', q(s.queriesByClicks)),
        card('الكلمات التي ظهر فيها الموقع (الأكثر ظهوراً)', q(s.queriesByImpressions)),
        card('فرص قريبة للتحسين', q(s.opportunities, 'لا فرص واضحة في هذه الفترة.'), h('p', { class: 'st-note' }, 'كلمات يظهر فيها الموقع بين المركز 4 و20 بنسبة نقر منخفضة؛ تحسين عنوان الصفحة المعنية ووصفها أو إضافة محتوى عنها قد يرفع ترتيبها.')),
        card('أفضل الصفحات في نتائج البحث', table([{ t: 'الصفحة', ltr: true, f: (r) => shortUrl(r.k) }, { t: 'نقرات', num: true, f: (r) => n0(r.clicks) }, { t: 'ظهور', num: true, f: (r) => n0(r.impressions) }, { t: 'الترتيب', num: true, f: (r) => dec1(r.position) }], s.pages)),
        card('الدول والأجهزة', h('div', { class: 'st-grid' },
          table([{ t: 'الدولة', f: (r) => countryAny(r.k) }, { t: 'نقرات', num: true, f: (r) => n0(r.clicks) }, { t: 'ظهور', num: true, f: (r) => n0(r.impressions) }], s.countries),
          table([{ t: 'الجهاز', f: (r) => DEV[r.k] || r.k }, { t: 'نقرات', num: true, f: (r) => n0(r.clicks) }, { t: 'ظهور', num: true, f: (r) => n0(r.impressions) }], s.devices))),
      ] : card('Google Search Console', notice('gsc', gsc)),
      g?.searches?.length ? card('البحث داخل الموقع (GA4)', list(g.searches, (k) => k, 'عبارة البحث', 'المرات')) : null,
      card('Bing: الكلمات والظهور (آخر 28 يوماً)', bing.ok ? [h('div', { class: 'st-kpis' }, kpi('ظهور', n0(bing.totals.impressions)), kpi('نقرات', n0(bing.totals.clicks))), q(bing.queries)] : notice('bing', bing)));
  } else if (st.tab === 'kw') {
    const kw = st.kw || { status: 'idle' };
    const STATUS = { proposed: 'مقترح', written: 'كُتب', skipped: 'مؤجل' };
    const reports = kw.reports || [];
    const topicsAll = reports.reduce((n, r) => n + (r.topics?.length || 0), 0);
    const one = (r, i) => h('details', { class: 'kw-rep', open: i === 0 },
      h('summary', {}, h('b', {}, new Date(r.date + 'T12:00:00').toLocaleDateString('ar-SA-u-nu-latn', { dateStyle: 'long' }) + (r.at ? ' · ' + new Date(r.at).toLocaleTimeString('ar-SA-u-nu-latn', { timeStyle: 'short' }) : '')), h('span', {}, `${r.topics?.length || 0} مواضيع مقترحة`)),
      r.summary && h('p', { class: 'kw-sum' }, r.summary),
      r.changes && h('p', { class: 'st-note' }, 'ما تغيّر: ' + r.changes),
      r.topics?.length > 0 && h('div', {}, h('h4', {}, 'مواضيع مقترحة لمقالات جديدة'), table([
        { t: 'العنوان المقترح', f: (x) => h('span', {}, x.title, h('small', { class: 'st-path' }, x.reason)) }, { t: 'الكلمة الرئيسية', f: (x) => x.keyword },
        { t: 'الحقيبة', ltr: true, f: (x) => x.kit || '-' }, { t: 'الحالة', f: (x) => STATUS[x.status] || x.status }], r.topics)),
      r.opportunities?.length > 0 && h('div', {}, h('h4', {}, 'فرص قريبة'), table([
        { t: 'الكلمة', f: (x) => h('span', {}, x.k, x.note && h('small', { class: 'st-path' }, x.note)) }, { t: 'ظهور', num: true, f: (x) => n0(x.impressions) }, { t: 'نقرات', num: true, f: (x) => n0(x.clicks) }, { t: 'الترتيب', num: true, f: (x) => dec1(x.position) }], r.opportunities)),
      r.ideas?.length > 0 && h('div', {}, h('h4', {}, 'كلمات مطلوبة في السوق (اقتراحات بحث قوقل بالعربية في السعودية)'), table([
        { t: 'الكلمة', f: (x) => h('span', {}, x.k, x.note && h('small', { class: 'st-path' }, x.note)) }, { t: 'إشارة الطلب', f: (x) => x.signal || '-' }, { t: 'في الموقع', f: (x) => (x.covered ? 'له مقال' : 'بلا مقال') }], r.ideas),
        h('p', { class: 'st-note' }, 'الإشارة مبنية على ظهور العبارة وترتيبها في اقتراحات قوقل، وهي مؤشر اتجاه لا رقم حجم بحث.')),
      r.uncovered?.length > 0 && h('p', { class: 'st-note' }, 'كلمات بلا مقال مخصص: ' + r.uncovered.join('، ')));
    body = kw.status === 'loading' || kw.status === 'idle' ? card('تقارير الكلمات المفتاحية', h('p', { class: 'boot' }, 'جارٍ جلب التقارير…'))
      : kw.status === 'err' ? card('تقارير الكلمات المفتاحية', h('p', { class: 'st-note' }, `تعذّر جلب التقارير (${kw.err}). تأكد من نشر آخر نسخة من الـ Worker.`))
        : h('div', {}, card('تقارير الكلمات المفتاحية الدورية', h('div', { class: 'st-kpis' }, kpi('عدد التقارير', n0(reports.length)), kpi('مواضيع اقتُرحت', n0(topicsAll)), kpi('آخر تقرير', reports[0]?.date || '-')),
          h('p', { class: 'st-note' }, 'تُضاف التقارير تلقائياً كل أسبوع من تحليل بيانات Search Console لمجال الموقع، وتتراكم هنا الأحدث أولاً.')),
          reports.length ? card('', ...reports.map(one)) : card('', h('p', { class: 'st-note' }, 'لا تقارير بعد. يظهر أول تقرير بعد أول تشغيل للمهمة الأسبوعية.')));
  } else if (st.tab === 'links') {
    body = bing.ok ? h('div', {},
      card('الروابط الواردة (Bing Webmaster)', h('div', { class: 'st-kpis' }, kpi('إجمالي الروابط الواردة', n0(bing.links.total)), kpi('صفحات مرتبط بها', n0(bing.links.pages.length))),
        h('p', { class: 'st-note' }, 'يغطي Bing جزءاً من الروابط الخلفية الكلية؛ يصلح مؤشراً على الاتجاه لا حصراً كاملاً.')),
      card('أكثر صفحاتك ارتباطاً من مواقع أخرى', table([{ t: 'الصفحة', ltr: true, f: (r) => shortUrl(r.k) }, { t: 'روابط واردة', num: true, f: (r) => n0(r.n) }], bing.links.pages)),
      card('مواقع تُحيل إلى أكثر صفحاتك ارتباطاً', table([{ t: 'الموقع', ltr: true, f: (r) => r.k }, { t: 'روابط', num: true, f: (r) => n0(r.n) }], bing.links.domains, 'لم تُرجِع Bing تفاصيل المواقع المُحيلة بعد.')))
      : card('الروابط الواردة', notice('bing', bing));
  } else {
    const a = audit;
    body = !a ? card('فحص السيو', h('p', { class: 'st-note' }, 'ملف الفحص غير متوفر (يُولَّد مع كل بناء للموقع).')) : h('div', {},
      card('ملخص الفحص', h('div', { class: 'st-kpis' },
        kpi('صفحات قابلة للأرشفة', n0(a.summary.indexable)), kpi('صفحات بها ملاحظات', n0(a.summary.withIssues), a.summary.withIssues ? 'تحتاج مراجعة' : 'سليمة', !a.summary.withIssues),
        kpi('إجمالي الملاحظات', n0(a.summary.issueCount)), kpi('صور بلا نص بديل', n0(a.summary.noAlt)), kpi('بيانات منظمة (Schema)', `${n0(a.summary.schema)} صفحة`), kpi('روابط خريطة الموقع', n0(a.summary.sitemapUrls)), kpi('متوسط طول العنوان', Math.round(a.summary.avgTitle) + ' حرفاً'), kpi('متوسط طول الوصف', Math.round(a.summary.avgDesc) + ' حرفاً')),
        h('p', { class: 'st-note' }, 'ملفات الموقع: ' + Object.entries(a.files).map(([k, v]) => `${k} ${v ? '✓' : '✗'}`).join(' · ') + (a.summary.dupTitles ? ` · عناوين مكررة: ${a.summary.dupTitles}` : ' · لا عناوين مكررة'))),
      card('صفحات تحتاج مراجعة', table([{ t: 'الصفحة', ltr: true, f: (r) => r.p }, { t: 'الملاحظات', f: (r) => r.issues.join('، ') }], a.pages.filter((x) => x.issues.length).slice(0, 40), 'كل الصفحات سليمة.')),
      h('p', { class: 'st-note' }, `آخر فحص: ${new Date(a.at).toLocaleString('ar-SA-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' })}. معايير الفحص: العنوان 15–70 حرفاً، الوصف 70–170، عنوان رئيسي واحد، نص بديل للصور، رابط قانوني، صورة مشاركة.`));
  }
  return h('div', { class: 'stats' }, head, periods, nav, stamp, body);
}
