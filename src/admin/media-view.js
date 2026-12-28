// مركز التحميل: ألصق رابطاً فيه صور أو فيديو أو صوت، فتُستخرج الوسائط ويُنزَّل ما تختار.
const KINDS = [['all', 'الكل'], ['video', 'فيديو'], ['image', 'صور'], ['audio', 'صوت']];
const KIND_LABEL = { video: 'فيديو', image: 'صورة', audio: 'صوت', stream: 'بث مجزأ' };
const ERR = {
  'bad-url': 'الرابط غير صالح. اكتبه كاملاً مع https://',
  blocked: 'هذا الرابط غير مسموح (عنوان داخلي أو منفذ غير معتاد).',
  redirects: 'الرابط يحوّل كثيراً ولم يُمكن الوصول إلى وجهته.',
  unsupported: 'الرابط لا يحمل صفحة ولا وسائط يمكن فحصها.',
  'too-large': 'الملف أكبر من 800 ميغابايت.',
  'not-media': 'الرابط يشير إلى صفحة لا ملف وسائط.',
  upstream: 'تعذّر الاتصال بالموقع المطلوب. قد يمنع الوصول الآلي أو يكون بطيئاً.',
};
const errText = (e) => (/^http-/.test(e) ? `الموقع ردّ بالرمز ${e.slice(5)}. قد يحتاج إلى تسجيل دخول أو يمنع الوصول الآلي.` : ERR[e] || 'حدث خطأ غير متوقع. جرّب مرة أخرى.');
const size = (n) => (!n ? '' : n >= 1e9 ? (n / 1e9).toFixed(1) + ' غ.ب' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' م.ب' : Math.max(1, Math.round(n / 1e3)) + ' ك.ب');
const HIST = 'media-center-history';
const hist = () => { try { return JSON.parse(localStorage.getItem(HIST) || '[]'); } catch { return []; } };
const pushHist = (u) => { try { localStorage.setItem(HIST, JSON.stringify([u, ...hist().filter((x) => x !== u)].slice(0, 8))); } catch { /* لا شيء */ } };

// ---- ضغط ZIP بلا ضغط فعلي (تخزين فقط) لجمع عدة ملفات في ملف واحد ----
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = ~0; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
function makeZip(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let off = 0;
  const now = new Date(), dt = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate(), tm = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), n = f.data.length;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true); lh.setUint16(10, tm, true); lh.setUint16(12, dt, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, n, true); lh.setUint32(22, n, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(lh.buffer, name, f.data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, tm, true); ch.setUint16(14, dt, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, n, true); ch.setUint32(24, n, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
    central.push(ch.buffer, name);
    off += 30 + name.length + n;
  }
  const csize = central.reduce((a, b) => a + (b.byteLength ?? b.length), 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, csize, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}
const save = (blob, name) => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
};
const uniq = (list) => { const seen = new Map(); return list.map((n) => { const c = seen.get(n) || 0; seen.set(n, c + 1); return c ? n.replace(/(\.[^.]+)?$/, `-${c + 1}$1`) : n; }); };

export function mediaPanel({ h, S, API, render }) {
  const m = S.media || (S.media = { url: '', status: 'idle', filter: 'all', sel: new Set(), prog: {} });
  const authed = async (path, init = {}) => fetch(API + path, { ...init, headers: { ...(init.headers || {}), Authorization: 'Bearer ' + (await S.token()) } });

  async function scan(u) {
    m.url = (u ?? m.url).trim();
    if (!m.url) return;
    if (!/^https?:\/\//i.test(m.url)) m.url = 'https://' + m.url;
    m.status = 'loading'; m.data = null; m.sel = new Set(); m.prog = {}; m.err = ''; render();
    try {
      const r = await authed('/api/media/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: m.url }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'auth' : j.error || 'upstream');
      m.data = j; m.status = 'ok'; pushHist(m.url);
    } catch (e) { m.status = 'err'; m.err = e.message === 'auth' ? 'انتهت الجلسة أو لا صلاحية. سجّل الدخول من جديد.' : errText(e.message); }
    render();
  }

  async function grab(item, onProg) {
    const r = await authed('/api/media/file?url=' + encodeURIComponent(item.url) + '&ref=' + encodeURIComponent(m.data.page));
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'upstream'); }
    const total = Number(r.headers.get('Content-Length')) || item.size || 0;
    const reader = r.body.getReader(), chunks = []; let got = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; onProg(total ? got / total : -1); }
    return { chunks, mime: r.headers.get('Content-Type') || item.mime || 'application/octet-stream', got };
  }

  async function one(item) {
    if (m.prog[item.url] != null && m.prog[item.url] < 1) return;
    m.prog[item.url] = 0; render();
    try {
      const f = await grab(item, (p) => { m.prog[item.url] = p; update(item.url); });
      save(new Blob(f.chunks, { type: f.mime }), item.name);
      m.prog[item.url] = 1;
    } catch (e) { m.prog[item.url] = 'err:' + errText(e.message); }
    render();
  }

  async function many(items, zip) {
    if (!items.length) return;
    if (!zip) { for (const it of items) await one(it); return; }
    const files = [], names = uniq(items.map((i) => i.name));
    let i = 0;
    for (const it of items) {
      m.prog[it.url] = 0; render();
      try {
        const f = await grab(it, (p) => { m.prog[it.url] = p; update(it.url); });
        files.push({ name: names[i], data: new Uint8Array(await new Blob(f.chunks).arrayBuffer()) });
        m.prog[it.url] = 1;
      } catch (e) { m.prog[it.url] = 'err:' + errText(e.message); }
      i++; render();
    }
    if (files.length) save(makeZip(files), 'وسائط-' + new Date().toISOString().slice(0, 10) + '.zip');
  }

  const update = (url) => { const el = document.querySelector(`[data-mprog="${CSS.escape(url)}"]`); const p = m.prog[url]; if (el && typeof p === 'number') el.textContent = p < 0 ? 'جارٍ التنزيل…' : Math.round(p * 100) + '%'; };

  const items = (m.data?.items || []).filter((x) => m.filter === 'all' || x.kind === m.filter);
  const counts = Object.fromEntries(KINDS.map(([k]) => [k, (m.data?.items || []).filter((x) => k === 'all' || x.kind === k).length]));
  const chosen = (m.data?.items || []).filter((x) => m.sel.has(x.url) && x.kind !== 'stream');

  const card = (it) => {
    const p = m.prog[it.url], busy = typeof p === 'number' && p < 1;
    const media = it.kind === 'image'
      ? h('img', { src: it.url, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
      : it.kind === 'video' ? h('video', { src: it.url, preload: 'metadata', muted: true, controls: true, playsinline: true, referrerpolicy: 'no-referrer' })
        : h('div', { class: 'mc-ico' }, it.kind === 'audio' ? h('audio', { src: it.url, controls: true, preload: 'none' }) : 'بث');
    return h('article', { class: 'mc-card' + (m.sel.has(it.url) ? ' on' : '') },
      h('label', { class: 'mc-pick' }, h('input', { type: 'checkbox', checked: m.sel.has(it.url), disabled: it.kind === 'stream', onChange: (e) => { e.target.checked ? m.sel.add(it.url) : m.sel.delete(it.url); render(); } }), h('span', { class: 'mc-k' }, KIND_LABEL[it.kind])),
      h('div', { class: 'mc-media' }, media),
      h('div', { class: 'mc-meta' }, h('b', { title: it.name, dir: 'ltr' }, it.name), h('small', {}, [it.mime && it.mime.split('/')[1], size(it.size)].filter(Boolean).join(' · ') || ' ')),
      it.kind === 'stream'
        ? h('p', { class: 'mc-warn' }, 'بث مجزأ إلى مقاطع صغيرة، لا يُنزَّل كملف واحد.')
        : h('div', { class: 'mc-act' },
          h('button', { class: 'btn primary sm', disabled: busy, onClick: () => one(it) }, busy ? h('span', { 'data-mprog': it.url }, p < 0 ? 'جارٍ التنزيل…' : Math.round(p * 100) + '%') : p === 1 ? 'نُزّل. مرة أخرى' : 'تحميل'),
          h('a', { class: 'btn sm ghost', href: it.url, target: '_blank', rel: 'noopener noreferrer' }, 'فتح الأصل')),
      typeof p === 'string' && h('p', { class: 'mc-err' }, p.slice(4)));
  };

  const recent = hist();
  return h('div', { class: 'mc' },
    h('h1', {}, 'مركز التحميل'),
    h('p', { class: 'st-note' }, 'ألصق رابط صفحة أو ملف فيه صور أو فيديو أو صوت، ثم اضغط «فحص»، واختر ما تريد تنزيله. للمواد التي تملك حقوقها أو المسموح بتنزيلها فقط.'),
    S.mode !== 'live' ? h('p', { class: 'demo' }, 'يعمل مركز التحميل بعد تسجيل الدخول، لأنه يمر عبر الـ Worker.') : null,
    h('form', { class: 'mc-form', onSubmit: (e) => { e.preventDefault(); scan(e.target.elements.u.value); } },
      h('input', { class: 'q', name: 'u', type: 'url', dir: 'ltr', inputmode: 'url', placeholder: 'https://example.com/page', value: m.url, required: true, 'aria-label': 'الرابط' }),
      h('button', { class: 'btn primary', type: 'submit', disabled: m.status === 'loading' || S.mode !== 'live' }, m.status === 'loading' ? 'جارٍ الفحص…' : 'فحص')),
    recent.length > 0 && m.status === 'idle' && h('div', { class: 'mc-hist' }, h('small', {}, 'آخر الروابط:'), ...recent.map((u) => h('button', { class: 'st-tab', type: 'button', dir: 'ltr', onClick: () => scan(u) }, u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40)))),
    m.status === 'err' && h('p', { class: 'mc-err big' }, m.err),
    m.status === 'ok' && m.data && h('div', {},
      h('div', { class: 'st-card' },
        h('h3', {}, m.data.title || 'نتيجة الفحص'),
        h('p', { class: 'st-note', dir: 'ltr' }, m.data.page),
        m.data.social && h('p', { class: 'mc-warn' }, 'هذا الموقع منصة بث أو تواصل. تُعرض فيه الصور الظاهرة في الصفحة فقط، أما الفيديو فيُبثّ مجزأً ومحمياً ولا يُستخرج من الصفحة، وشروط المنصة تمنع تنزيله.'),
        !m.data.items.length && h('p', { class: 'st-note' }, 'لم أجد وسائط في هذا الرابط. بعض الصفحات تحمّل محتواها بالجافاسكربت بعد فتحها فلا تظهر في الفحص.'),
        m.data.items.length > 0 && h('div', { class: 'mc-bar' },
          h('div', { class: 'st-tabs' }, ...KINDS.filter(([k]) => k === 'all' || counts[k]).map(([k, l]) => h('button', { class: 'st-tab' + (m.filter === k ? ' on' : ''), type: 'button', onClick: () => { m.filter = k; render(); } }, `${l} (${counts[k]})`))),
          h('div', { class: 'mc-bulk' },
            h('button', { class: 'btn sm ghost', type: 'button', onClick: () => { items.filter((x) => x.kind !== 'stream').forEach((x) => m.sel.add(x.url)); render(); } }, 'تحديد المعروض'),
            h('button', { class: 'btn sm ghost', type: 'button', disabled: !m.sel.size, onClick: () => { m.sel = new Set(); render(); } }, 'إلغاء التحديد'),
            h('button', { class: 'btn sm primary', type: 'button', disabled: !chosen.length, onClick: () => many(chosen, chosen.length > 1) }, chosen.length > 1 ? `تحميل ${chosen.length} ملفاً مضغوطاً` : 'تحميل المحدد')))),
      h('div', { class: 'mc-grid' }, ...items.map(card))));
}
