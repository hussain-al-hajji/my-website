// تقارير الكلمات المفتاحية الدورية: تُكتب آلياً (بسر STATS_READ_TOKEN) وتُقرأ من لوحة التحكم. لكل تقرير معرّف فريد (التاريخ والوقت) فلا يستبدل تقرير تقريراً قديماً، وتتراكم حتى الحد الأقصى.
export const KW_MAX = 300;
const str = (v, n) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n);
const num = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 1000) / 1000 : 0);
const slugs = (a) => (Array.isArray(a) ? a : []).map((x) => str(x, 80)).filter((x) => /^[\w-]+$/.test(x)).slice(0, 6);

export class KwReportError extends Error {}

/** يتحقق من تقرير وارد ويعيد نسخة نظيفة. الصيغة موثّقة في تعليمات المهمة المجدولة. */
export function cleanReport(b) {
  if (!b || typeof b !== 'object') throw new KwReportError('bad-request');
  const date = str(b.date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new KwReportError('bad-date');
  const topics = (Array.isArray(b.topics) ? b.topics : []).slice(0, 10).map((t) => ({
    title: str(t?.title, 160), keyword: str(t?.keyword, 120), reason: str(t?.reason, 500),
    kit: /^[\w-]{1,60}$/.test(str(t?.kit, 60)) ? str(t?.kit, 60) : '', related: slugs(t?.related),
    status: ['proposed', 'written', 'skipped'].includes(t?.status) ? t.status : 'proposed',
  })).filter((t) => t.title);
  const rows = (a) => (Array.isArray(a) ? a : []).slice(0, 25).map((r) => ({ k: str(r?.k, 160), impressions: num(r?.impressions), clicks: num(r?.clicks), position: num(r?.position), note: str(r?.note, 200) })).filter((r) => r.k);
  const out = {
    id: date + '-' + new Date().toISOString().slice(11, 19).replace(/:/g, '') + '-' + Math.random().toString(36).slice(2, 6), date, source: str(b.source, 60) || 'Search Console',
    summary: str(b.summary, 2500), changes: str(b.changes, 1500),
    opportunities: rows(b.opportunities), uncovered: (Array.isArray(b.uncovered) ? b.uncovered : []).slice(0, 25).map((x) => str(x, 160)).filter(Boolean),
    ideas: (Array.isArray(b.ideas) ? b.ideas : []).slice(0, 40).map((x) => ({ k: str(x?.k, 160), signal: str(x?.signal, 120), note: str(x?.note, 200), covered: !!x?.covered })).filter((x) => x.k),
    topics, at: new Date().toISOString(),
  };
  if (!out.summary && !topics.length) throw new KwReportError('empty');
  return out;
}
