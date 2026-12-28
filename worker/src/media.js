// مركز التحميل: فحص رابط واستخراج الوسائط (صور وفيديو وصوت) منه، وتمرير الملف المختار للتنزيل.
// لا يعمل إلا للمدير (يُتحقق في index.js). الحماية من الوصول إلى الشبكات الداخلية (SSRF) في checkUrl وsafeFetch.

export class MediaError extends Error {}

const UA = 'Mozilla/5.0 (compatible; HussainMediaCenter/1.0)';
const MAX_HTML = 2_000_000;
const MAX_ITEMS = 60;
const MAX_FILE = 800_000_000;   // 800 ميغابايت
const IMG_EXT = /\.(jpe?g|png|gif|webp|avif|svg|bmp|tiff?|ico)$/i;
const VID_EXT = /\.(mp4|m4v|webm|mov|mkv|avi|ogv|3gp)$/i;
const AUD_EXT = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i;
const STREAM_EXT = /\.(m3u8|mpd)$/i;
const SOCIAL = /(^|\.)(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com|fb\.watch|twitter\.com|x\.com|snapchat\.com|netflix\.com|shahid\.net|spotify\.com)$/i;

const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
function privateV4(h) {
  const m = ipv4.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

/** يتحقق أن الرابط عام وآمن للجلب. يعيد كائن URL أو يرمي MediaError. */
export function checkUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { throw new MediaError('bad-url'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new MediaError('bad-url');
  if (u.username || u.password) throw new MediaError('bad-url');
  if (u.port && u.port !== '80' && u.port !== '443') throw new MediaError('blocked');
  const h = u.hostname.toLowerCase();
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan') || h.includes(':') || h.startsWith('[')) throw new MediaError('blocked');
  if (privateV4(h)) throw new MediaError('blocked');
  if (!/\.[a-z]{2,}$/i.test(h) && !h.includes('xn--')) throw new MediaError('blocked');   // يمنع الأرقام الصرفة والأسماء بلا نطاق
  return u;
}

/** جلب يتتبع التحويلات يدوياً ويفحص كل قفزة. */
async function safeFetch(raw, init, f, signalMs = 15000) {
  let cur = checkUrl(raw);
  for (let hop = 0; hop < 6; hop++) {
    const res = await f(cur.href, { ...init, redirect: 'manual', signal: AbortSignal.timeout(signalMs), headers: { 'User-Agent': UA, Accept: '*/*', ...(init.headers || {}) } });
    if (res.status >= 300 && res.status < 400 && res.headers.get('Location')) {
      cur = checkUrl(new URL(res.headers.get('Location'), cur).href);
      try { await res.body?.cancel(); } catch { /* لا شيء */ }
      continue;
    }
    return { res, url: cur };
  }
  throw new MediaError('redirects');
}

async function readText(res, max) {
  const reader = res.body.getReader();
  const dec = new TextDecoder('utf-8', { fatal: false });
  let out = '', n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    out += dec.decode(value, { stream: true });
    if (n >= max) { try { await reader.cancel(); } catch { /* لا شيء */ } break; }
  }
  return out;
}

const decodeEntities = (s) => String(s).replace(/&amp;/g, '&').replace(/&#38;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#x2F;/gi, '/');
const kindOf = (url, hint) => {
  const p = url.split('?')[0].split('#')[0];
  if (STREAM_EXT.test(p)) return 'stream';
  if (VID_EXT.test(p)) return 'video';
  if (AUD_EXT.test(p)) return 'audio';
  if (IMG_EXT.test(p)) return 'image';
  return hint || null;
};
const kindOfMime = (m) => (/^image\//.test(m) ? 'image' : /^video\//.test(m) ? 'video' : /^audio\//.test(m) ? 'audio' : /mpegurl|dash\+xml/.test(m) ? 'stream' : null);

/** يستخرج روابط الوسائط من نص HTML. */
export function extractMedia(html, pageUrl) {
  const baseTag = /<base[^>]+href=["']([^"']+)["']/i.exec(html);
  let base = pageUrl;
  try { if (baseTag) base = new URL(decodeEntities(baseTag[1]), pageUrl).href; } catch { /* لا شيء */ }
  const found = new Map();
  const add = (raw, hint, source) => {
    if (!raw) return;
    raw = decodeEntities(String(raw).trim());
    if (!raw || raw.startsWith('data:') || raw.startsWith('blob:') || raw.startsWith('javascript:') || raw.startsWith('#')) return;
    let abs;
    try { abs = new URL(raw, base); } catch { return; }
    if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return;
    abs.hash = '';
    const href = abs.href;
    const kind = kindOf(href, hint);
    if (!kind) return;
    if (!found.has(href)) found.set(href, { url: href, kind, source });
  };
  const meta = (re, hint, source) => { for (const m of html.matchAll(re)) add(m[1], hint, source); };
  meta(/<meta[^>]+(?:property|name)=["'](?:og:image|og:image:url|og:image:secure_url|twitter:image|twitter:image:src)["'][^>]*content=["']([^"']+)["']/gi, 'image', 'meta');
  meta(/<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|og:image:url|og:image:secure_url|twitter:image|twitter:image:src)["']/gi, 'image', 'meta');
  meta(/<meta[^>]+(?:property|name)=["'](?:og:video|og:video:url|og:video:secure_url|twitter:player:stream)["'][^>]*content=["']([^"']+)["']/gi, 'video', 'meta');
  meta(/<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:video|og:video:url|og:video:secure_url|twitter:player:stream)["']/gi, 'video', 'meta');
  meta(/<meta[^>]+(?:property|name)=["']og:audio(?::url|:secure_url)?["'][^>]*content=["']([^"']+)["']/gi, 'audio', 'meta');
  meta(/<link[^>]+rel=["'](?:image_src|apple-touch-icon[^"']*)["'][^>]*href=["']([^"']+)["']/gi, 'image', 'link');
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    for (const a of ['src', 'data-src', 'data-original', 'data-lazy-src', 'data-full-url', 'data-large-file']) {
      const v = new RegExp('\\s' + a + '=["\']([^"\']+)["\']', 'i').exec(tag);
      if (v) add(v[1], 'image', 'img');
    }
    const ss = /\s(?:srcset|data-srcset)=["']([^"']+)["']/i.exec(tag);
    if (ss) {
      const best = ss[1].split(',').map((p) => p.trim().split(/\s+/)).filter((p) => p[0]).map((p) => ({ u: p[0], w: parseFloat(p[1]) || 1 })).sort((a, b) => b.w - a.w)[0];
      if (best) add(best.u, 'image', 'img');
    }
  }
  for (const m of html.matchAll(/<source\b[^>]*>/gi)) {
    const src = /\ssrc=["']([^"']+)["']/i.exec(m[0]), type = /\stype=["']([^"']+)["']/i.exec(m[0]);
    if (src) add(src[1], type ? kindOfMime(type[1].toLowerCase()) : null, 'source');
    const ss = /\ssrcset=["']([^"']+)["']/i.exec(m[0]);
    if (ss) { const first = ss[1].split(',').map((p) => p.trim().split(/\s+/)[0]).pop(); add(first, 'image', 'source'); }
  }
  for (const m of html.matchAll(/<(video|audio)\b[^>]*>/gi)) {
    const src = /\ssrc=["']([^"']+)["']/i.exec(m[0]);
    if (src) add(src[1], m[1].toLowerCase(), m[1].toLowerCase());
    const poster = /\sposter=["']([^"']+)["']/i.exec(m[0]);
    if (poster) add(poster[1], 'image', 'poster');
  }
  for (const m of html.matchAll(/<a\b[^>]*\shref=["']([^"']+)["']/gi)) add(m[1], null, 'link');
  for (const m of html.matchAll(/"(?:contentUrl|thumbnailUrl|embedUrl|image|contentURL|url)"\s*:\s*"(https?:[^"]+)"/g)) add(m[1].replace(/\\\//g, '/'), null, 'json');
  for (const m of html.matchAll(/https?:\\?\/\\?\/[^\s"'<>]+?\.(?:mp4|webm|m3u8|mp3|m4a)(?:\?[^\s"'<>\\]*)?/gi)) add(m[0].replace(/\\\//g, '/'), null, 'script');
  return [...found.values()].slice(0, MAX_ITEMS * 2);
}

const titleOf = (html) => {
  const og = /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)["']/i.exec(html) || /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:title["']/i.exec(html);
  const t = og ? og[1] : (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '';
  return decodeEntities(t).replace(/\s+/g, ' ').trim().slice(0, 140);
};

export const fileNameOf = (url, mime) => {
  let n = '';
  try { n = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || ''); } catch { n = ''; }
  n = n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 90);
  if (!n) n = 'ملف';
  if (!/\.[A-Za-z0-9]{2,5}$/.test(n) && mime) {
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif', 'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a' }[mime.split(';')[0].trim()];
    if (ext) n += '.' + ext;
  }
  return n;
};

/** فحص رابط: ملف وسائط مباشر، أو صفحة تُستخرج منها الوسائط. */
export async function scanUrl(raw, f = fetch) {
  const first = checkUrl(raw);
  const { res, url } = await safeFetch(first.href, { method: 'GET' }, f);
  if (!res.ok) { try { await res.body?.cancel(); } catch { /* لا شيء */ } throw new MediaError('http-' + res.status); }
  const ct = (res.headers.get('Content-Type') || '').toLowerCase();
  const social = SOCIAL.test(url.hostname) || SOCIAL.test(first.hostname);
  const direct = kindOfMime(ct);
  if (direct) {
    try { await res.body?.cancel(); } catch { /* لا شيء */ }
    const size = Number(res.headers.get('Content-Length')) || 0;
    return { title: fileNameOf(url.href, ct), page: url.href, social: false, items: [{ url: url.href, kind: direct, mime: ct.split(';')[0], size, name: fileNameOf(url.href, ct), source: 'direct' }] };
  }
  if (!/html|xml|json|text\/plain/.test(ct) && ct) { try { await res.body?.cancel(); } catch { /* لا شيء */ } throw new MediaError('unsupported'); }
  const html = await readText(res, MAX_HTML);
  const cands = extractMedia(html, url.href);
  // فحص رؤوس كل ملف للتأكد من نوعه وحجمه (بالتوازي وبمهلة قصيرة)
  const probe = async (c) => {
    try {
      const { res: r } = await safeFetch(c.url, { method: 'HEAD' }, f, 6000);
      try { await r.body?.cancel(); } catch { /* لا شيء */ }
      if (!r.ok) return r.status === 405 || r.status === 403 ? { ...c, mime: '', size: 0 } : null;
      const mime = (r.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
      const size = Number(r.headers.get('Content-Length')) || 0;
      const k = kindOfMime(mime) || (mime && !/octet-stream/.test(mime) ? null : c.kind);
      if (!k) return null;
      if (k === 'image' && size && size < 1500) return null;   // بكسلات التتبع والأيقونات الدقيقة
      return { ...c, kind: k, mime, size };
    } catch { return { ...c, mime: '', size: 0 }; }
  };
  const out = [];
  const queue = cands.slice(0, 80);
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (queue.length) { const r = await probe(queue.shift()); if (r) out.push(r); }
  }));
  const order = { video: 0, audio: 1, image: 2, stream: 3 };
  out.sort((a, b) => (order[a.kind] - order[b.kind]) || ((b.size || 0) - (a.size || 0)));
  const items = out.slice(0, MAX_ITEMS).map((x) => ({ ...x, name: fileNameOf(x.url, x.mime) }));
  return { title: titleOf(html), page: url.href, social, items };
}

/** يجلب ملفاً ليُمرَّر إلى المتصفح كتنزيل. */
export async function fetchFile(raw, referer, f = fetch) {
  const headers = {};
  if (referer) { try { headers.Referer = checkUrl(referer).href; } catch { /* يُهمل */ } }
  const { res, url } = await safeFetch(raw, { method: 'GET', headers }, f, 30000);
  if (!res.ok) { try { await res.body?.cancel(); } catch { /* لا شيء */ } throw new MediaError('http-' + res.status); }
  const len = Number(res.headers.get('Content-Length')) || 0;
  if (len > MAX_FILE) { try { await res.body?.cancel(); } catch { /* لا شيء */ } throw new MediaError('too-large'); }
  const mime = (res.headers.get('Content-Type') || 'application/octet-stream').split(';')[0].trim();
  if (/^text\/html|json/.test(mime)) { try { await res.body?.cancel(); } catch { /* لا شيء */ } throw new MediaError('not-media'); }
  return { body: res.body, mime, length: len, name: fileNameOf(url.href, mime) };
}
