/* Lumenflix web app — plain JavaScript, no framework, no build step. */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
const store = { get: (k, d) => { try { const v = localStorage.getItem('lf_' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('lf_' + k, JSON.stringify(v)); } catch {} } };
const S = { me: null, profiles: [], prefs: {}, server: {}, lite: store.get('lite', false), tint: store.get('tint', true) };
document.documentElement.classList.toggle('lite', S.lite);

async function api(url, opts = {}) {
  const o = { method: opts.method || 'GET', headers: { 'X-Lumenflix': '1' }, credentials: 'same-origin' };
  if (opts.body !== undefined) { o.body = JSON.stringify(opts.body); o.headers['Content-Type'] = 'application/json'; }
  const controller = url.startsWith('/api/cast/') && window.AbortController ? new AbortController() : null;
  if (controller) o.signal = controller.signal;
  const timeout = controller && setTimeout(() => controller.abort(), 10000);
  const r = await fetch(url, o).finally(() => clearTimeout(timeout));
  let data = null; try { data = await r.json(); } catch {}
  if (r.status === 401 && data?.signin) { location.href = '/login'; throw new Error('Sign in first'); }
  if (r.status === 401 && !url.includes('/api/select')) { go('/profiles'); throw new Error('Pick a profile'); }
  if (!r.ok) throw Object.assign(new Error(data?.error || `Request failed (${r.status})`), { status: r.status });
  return data;
}
const post = (url, body = {}) => api(url, { method: 'POST', body });

// ---------- icons (inline stroke SVG) ----------
const sv = (d, s = 22, fill = false) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" ${fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'} aria-hidden="true">${d}</svg>`;
const I = {
  play: (s = 16) => `<svg width="${s}" height="${s}" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1.5v13l11-6.5z" fill="currentColor"/></svg>`,
  pause: (s) => sv('<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>', s, true),
  search: (s) => sv('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>', s),
  back: (s) => sv('<path d="M15 6l-6 6 6 6"/>', s),
  plus: (s) => sv('<path d="M12 5v14M5 12h14"/>', s),
  check: (s) => sv('<path d="M5 12l5 5 9-10"/>', s),
  gear: (s) => sv('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>', s),
  home: (s) => sv('<path d="M3 11l9-7 9 7v9H3z"/>', s),
  menu: (s) => sv('<path d="M4 6h16M4 12h16M4 18h16"/>', s),
  clips: (s) => sv('<rect x="6" y="3" width="12" height="18" rx="2"/><path d="M11 9v6l4-3z"/>', s),
  fire: (s) => sv('<path d="M12 3c1 4 5 5 5 10a5 5 0 01-10 0c0-3 2-4 2-6 2 1 3 3 3 3s1-3 0-7z"/>', s),
  user: (s) => sv('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0116 0"/>', s),
  shuffle: (s) => sv('<path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>', s),
  moon: (s) => sv('<path d="M21 13A9 9 0 1111 3a7 7 0 0010 10z"/>', s),
  bell: (s) => sv('<path d="M6 8a6 6 0 0112 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 004 0"/>', s),
  down: (s) => sv('<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>', s),
  thumbDown: (s) => sv('<path d="M7 14V3H4v11zM7 14l4 7a2 2 0 002-2v-4h5a2 2 0 002-2l-1-7a2 2 0 00-2-2H7"/>', s),
  thumbUp: (s) => sv('<path d="M7 10v11H4V10zM7 10l4-7a2 2 0 012 2v4h5a2 2 0 012 2l-1 7a2 2 0 01-2 2H7"/>', s),
  star: (s) => sv('<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>', s),
  starOn: (s) => sv('<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>', s, true),
  heart: (s) => sv('<path d="M12 20s-7-4.5-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.5-7 10-7 10z"/>', s),
  share: (s) => sv('<path d="M4 12v7h16v-7M12 3v12M7 8l5-5 5 5"/>', s),
  cast: (s) => sv('<path d="M3 8V6a2 2 0 012-2h14a2 2 0 012 2v12a2 2 0 01-2 2h-6"/><path d="M3 12a8 8 0 018 8M3 16a4 4 0 014 4"/>', s),
  full: (s) => sv('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', s),
  pip: (s) => sv('<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11" width="7" height="6" rx="1"/>', s),
  cc: (s) => sv('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 13h4M13 13h4M7 16h10"/>', s),
  eps: (s) => sv('<rect x="3" y="6" width="14" height="12" rx="1"/><path d="M20 8v10"/>', s),
  next: (s) => sv('<path d="M5 5v14l10-7z"/><rect x="16" y="5" width="3" height="14"/>', s, true),
  vol: (s) => sv('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9a4 4 0 010 6"/>', s),
  mute: (s) => sv('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l4 6M21 9l-4 6"/>', s),
  rew: (s) => sv('<path d="M4 12a8 8 0 108-8H8"/><path d="M10 1L7 4l3 3"/>', s),
  fwd: (s) => sv('<path d="M20 12a8 8 0 11-8-8h4"/><path d="M14 1l3 3-3 3"/>', s),
  mark: (s) => sv('<path d="M6 3h12v18l-6-4-6 4z"/>', s),
  repeat: (s) => sv('<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 013-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 01-3 3H3"/>', s),
  glasses: (s) => sv('<path d="M2 12h3m14 0h3M5 9h5a2 2 0 012 2v2a3 3 0 01-3 3H8a3 3 0 01-3-3zm14 0h-5a2 2 0 00-2 2v2a3 3 0 003 3h1a3 3 0 003-3z"/>', s),
  headset: (s) => sv('<path d="M3 9a2 2 0 012-2h14a2 2 0 012 2v6a2 2 0 01-2 2h-4l-2-3h-2l-2 3H5a2 2 0 01-2-2z"/>', s),
  lock: (s) => sv('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>', s),
  mic: (s) => sv('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/>', s),
  more: (s) => sv('<circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/>', s, true),
  trash: (s) => sv('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', s),
  logo: (s = 26) => `<svg width="${s}" height="${s}" viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="12" fill="none" stroke="var(--accent)" stroke-width="2"/><path d="M10 8.5v9l7.5-4.5z" fill="var(--accent)"/></svg>`
};

// ---------- helpers ----------
const PAL = [['#1F2A33', '#E3ECF2'], ['#5A2E2E', '#FBE3DA'], ['#2F4A3A', '#E0F2E6'], ['#E8C877', '#2A2210'], ['#3A2440', '#F0DDF5'], ['#D9D3C7', '#1E1C18'], ['#202A4A', '#D9E1FF'], ['#2E3B2F', '#D8E6C8'], ['#3A2A2A', '#F0C9B8'], ['#7FB8A4', '#10241D'], ['#C9553F', '#FFF1EA'], ['#2B3550', '#C8D4F5'], ['#3B3324', '#F2DFAE'], ['#F0D9E0', '#3A1B26']];
const pal = (k) => { let h = 0; for (const c of String(k)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PAL[h % PAL.length]; };
const fmtT = (s) => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
const fmtRun = (m) => !m ? '' : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60 ? (m % 60) + 'm' : ''}`.trim() : `${m}m`;
const fmtSize = (b) => !b ? '' : b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.round(b / 1e6) + ' MB';
const ago = (t) => { const d = (Date.now() - t) / 86400000; return d < 1 ? 'today' : d < 2 ? 'yesterday' : d < 7 ? `${Math.floor(d)} days ago` : new Date(t).toLocaleDateString(); };
const kindLabel = (i) => ({ movie: 'MOVIE', show: 'SERIES', video: 'HOME VIDEO', episode: 'EPISODE' }[i.type] || '');
const epCode = (i) => `S${i.season} · E${i.episode}`;
const where = (i) => i.showTitle + (i.folderPath ? ' › ' + i.folderPath : '');
const epName = (i) => i.private ? `${where(i)} · ${i.title}` : `${i.showTitle} · ${epCode(i)} · ${i.title}`;
const vidLabel = (v) => !v ? '' : (v.h >= 2000 ? '4K' : v.h >= 1000 ? '1080p' : v.h >= 700 ? '720p' : v.h ? v.h + 'p' : '') + (v.hdr ? ' HDR' : '');
let toastT; function toast(msg) { let t = $('.toast'); if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); } t.textContent = msg; clearTimeout(toastT); toastT = setTimeout(() => t.remove(), 3200); }
const imgTag = (src, alt = '') => src ? `<img src="${esc(src)}" alt="${esc(alt)}" loading="lazy" decoding="async" data-fb>` : '';
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG' && e.target.hasAttribute('data-fb')) e.target.remove(); }, true);

function dialog(html, onMount) {
  return new Promise((resolve) => {
    const d = document.createElement('div'); d.className = 'dialog'; d.innerHTML = `<div class="box" role="dialog" aria-modal="true">${html}</div>`;
    const prev = document.activeElement;
    const close = (v) => { if (d.querySelector('[aria-busy=true]')) return; d.remove(); prev?.focus?.(); resolve(v); };
    d.addEventListener('click', (e) => { if (e.target === d) close(null); const b = e.target.closest('[data-close]'); if (b) close(b.dataset.close || null); });
    d.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(null); } });
    (document.fullscreenElement || document.body).append(d);
    onMount?.(d.firstElementChild, close);
    ($('[autofocus]', d) || $('input,select,button', d))?.focus();
  });
}

// ---------- cards ----------
function posterCard(i, opts = {}) {
  const [bg, fg] = pal(i.id);
  const href = i.type === 'episode' ? `/title/${i.showId}` : `/title/${i.id}`;
  const sub = opts.sub ?? [i.year, i.type === 'show' ? `${i.seasonCount} season${i.seasonCount > 1 ? 's' : ''}` : fmtRun(i.runtime)].filter(Boolean).join(' · ');
  return `<a class="card" href="${href}" aria-label="${esc(i.title)}">
    <div class="poster" style="--c:${bg};--f:${fg}">
      <span class="ph-kind">${kindLabel(i)}</span><span class="ph-title">${esc(i.title)}</span>
      ${imgTag(i.poster)}${i.tag ? `<span class="tag tagpos">${esc(i.tag)}</span>` : ''}
      ${i.progress && !i.progress.done && i.progress.dur ? `<div class="bar"><i style="width:${Math.min(100, 100 * i.progress.pos / i.progress.dur)}%"></i></div>` : ''}
    </div>${opts.noSub ? '' : `<span class="sub">${esc(sub)}</span>`}</a>`;
}
function wideCard(i, opts = {}) {
  const [bg, fg] = pal(i.showId || i.id);
  const p = i.progress; const pct = p && p.dur && !p.done ? Math.min(100, 100 * p.pos / p.dur) : 0;
  const name = i.type === 'episode' ? i.showTitle : i.title;
  if (i.type === 'folder') return `<a class="wide" href="/folder/${i.id}" aria-label="Open folder ${esc(i.title)}"><div class="thumb" style="--c:${bg};--f:${fg}"><span class="ph-title" style="font-size:18px">${esc(i.title)}</span>${imgTag(i.thumb)}</div><div class="line"><span>${esc(i.title)}</span><span class="muted">${esc(i.where ? i.where + ' · ' : '')}${i.videoCount} video${i.videoCount === 1 ? '' : 's'}</span></div></a>`;
  const sub = i.type === 'episode' ? (i.private ? `${where(i)} · ${i.title}` : `${epCode(i)} · ${i.title}`) : i.type === 'video' ? i.album : i.type === 'show' ? `${i.episodeCount} video${i.episodeCount === 1 ? '' : 's'}` : i.year;
  const left = p && p.dur && !p.done ? `${Math.max(1, Math.round((p.dur - p.pos) / 60))}m left` : fmtRun(i.runtime);
  const href = opts.href || (i.type === 'show' ? `/title/${i.id}` : `/watch/${i.id}`);
  return `<a class="wide" href="${href}" aria-label="${esc(name)} ${esc(sub || '')}">
    <div class="thumb" style="--c:${bg};--f:${fg}"><span class="ph-title">${esc(name)}</span>${imgTag(i.thumb || i.backdrop)}
    ${pct ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}</div>
    <div class="line"><span>${esc(i.type === 'show' ? name : (sub || name))}</span><span class="muted">${esc(i.type === 'show' ? sub : (left || ''))}</span></div></a>`;
}
function topCard(i, n) {
  const [bg, fg] = pal(i.id);
  return `<a class="topcard" href="/title/${i.id}" aria-label="Number ${n}: ${esc(i.title)}"><span class="num" aria-hidden="true">${n}</span>
    <div class="poster" style="--c:${bg};--f:${fg}"><span class="ph-kind">${kindLabel(i)}</span><span class="ph-title">${esc(i.title)}</span>${imgTag(i.poster)}</div></a>`;
}
// Continue watching cards: an ✕ removes the title from the row (it comes back if you watch it again)
function removable(card, i) {
  const name = i.type === 'episode' ? i.showTitle : i.title;
  return `<div class="cwcard" data-cw="${i.id}">${card}<button class="cwx" data-cwx="${i.id}" aria-label="Remove ${esc(name)} from Continue watching" title="Remove from Continue watching">${I.plus(18).replace('<svg', '<svg style="transform:rotate(45deg)"')}</button></div>`;
}
// Favorites and ratings anywhere on the page (folder tiles, folder pages, the player)
document.addEventListener('click', async (e) => {
  const fav = e.target.closest('[data-fav]');
  if (fav) {
    e.preventDefault(); e.stopPropagation();
    try {
      const r = await post('/api/list/' + fav.dataset.fav);
      $$(`[data-fav="${fav.dataset.fav}"]`).forEach((b) => {
        b.classList.toggle('on', r.inList); b.setAttribute('aria-pressed', r.inList);
        b.innerHTML = b.dataset.favbtn ? (r.inList ? I.starOn(18) : I.star(18)) + 'Favorite' : b.classList.contains('pib') ? (r.inList ? I.starOn(24) : I.star(24)) : (r.inList ? I.starOn(18) : I.star(18));
      });
      toast(r.inList ? 'Added to Favorites' : 'Removed from Favorites');
    } catch (er) { toast(er.message); }
    return;
  }
  const fr = e.target.closest('[data-frate]');
  if (fr) {
    e.preventDefault();
    try {
      const r = await post('/api/rate/' + fr.dataset.rid, { r: +fr.dataset.frate });
      $$(`[data-frate][data-rid="${fr.dataset.rid}"]`).forEach((x) => { const on = +x.dataset.frate === r.myRating; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
      toast(r.myRating === 2 ? 'Loved it' : r.myRating === 1 ? 'Liked' : r.myRating === -1 ? 'Got it: not for you' : 'Rating removed');
    } catch (er) { toast(er.message); }
  }
}, true);
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-cwx]'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const id = b.dataset.cwx; const card = b.closest('.cwcard'); const sec = card.closest('.rowsec');
  try { await post(`/api/continue/${id}/remove`); } catch (err) { return toast(err.message); }
  const next = card.nextElementSibling || card.previousElementSibling;
  card.remove();
  if (sec && !sec.querySelector('.cwcard')) sec.remove();
  (next?.querySelector('[data-cwx]') || document.querySelector('.scroller a'))?.focus?.();
  undoToast('Removed from Your seats', async () => { await post(`/api/continue/${id}/restore`); route(); });
});
function undoToast(msg, undo) {
  let t = $('.toast'); if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
  t.innerHTML = `${esc(msg)} <button class="btn small" style="margin-left:10px;min-height:32px">Undo</button>`;
  $('button', t).onclick = () => { t.remove(); undo(); };
  clearTimeout(toastT); toastT = setTimeout(() => t.remove(), 6000);
}
function row(r) {
  const cw = /^(continue|c|lh-continue)$/.test(r.id);
  const items = r.kind === 'wide' ? r.items.map((i) => cw ? removable(wideCard(i), i) : wideCard(i)).join('') : r.kind === 'top' ? r.items.map((i, n) => topCard(i, n + 1)).join('') : r.items.map((i) => posterCard(i)).join('');
  const more = r.id.startsWith('lib:') ? '/library/' + encodeURIComponent(r.id.slice(4)) : { shows: '/shows', movies: '/movies', home: '/home-videos', list: '/my', continue: '/my', recent: '/new' }[r.id];
  return `<section class="rowsec" aria-label="${esc(r.title)}"><div class="rowhead"><h2>${esc(r.title)}</h2>${more ? `<a href="${more}">See all</a>` : ''}</div><div class="scroller">${items}</div></section>`;
}

// ---------- row arrows: ‹ › on each side of a scrolling row ----------
function enhanceScrollers(root = document) {
  for (const sc of root.querySelectorAll('.scroller:not([data-arrows])')) {
    sc.dataset.arrows = '1';
    const wrap = document.createElement('div'); wrap.className = 'rowwrap';
    sc.before(wrap); wrap.append(sc);
    for (const dir of ['left', 'right']) {
      const b = document.createElement('button');
      b.className = `rowarrow ${dir}`; b.type = 'button'; b.tabIndex = -1;   // remote/keyboard users move with arrow keys instead
      b.setAttribute('aria-label', dir === 'left' ? 'Scroll row left' : 'Scroll row right');
      b.innerHTML = dir === 'left' ? I.back(30) : I.back(30).replace('<svg', '<svg style="transform:scaleX(-1)"');
      b.onclick = () => sc.scrollBy({ left: (dir === 'left' ? -1 : 1) * Math.max(200, sc.clientWidth * 0.85), behavior: S.lite ? 'auto' : 'smooth' });
      wrap.append(b);
    }
    const update = () => {
      const max = sc.scrollWidth - sc.clientWidth - 10;
      wrap.querySelector('.rowarrow.left').hidden = sc.scrollLeft <= 10;
      wrap.querySelector('.rowarrow.right').hidden = sc.scrollLeft >= max;
    };
    sc.addEventListener('scroll', update, { passive: true });
    requestAnimationFrame(update);
  }
}
new MutationObserver(() => enhanceScrollers(app)).observe(app, { childList: true, subtree: true });
window.addEventListener('resize', () => $$('.scroller').forEach((sc) => sc.dispatchEvent(new Event('scroll'))));

// ---------- layout ----------
const BUILTIN = ['movies', 'tv shows', 'tv', 'shows', 'home videos', 'home'];
const ownLibs = () => (S.server.libraries || []).filter((l) => !BUILTIN.includes(l.name.toLowerCase()) && l.count);
const libHref = (l) => '/library/' + encodeURIComponent(l.name);
function navItems() {
  const base = NAV.filter(([h]) => h !== '/home-videos' || (S.server.libraries || []).some((l) => BUILTIN.includes(l.name.toLowerCase()) && l.type === 'home' && l.count));
  const extra = ownLibs().map((l) => [libHref(l), l.name]);
  const at = base.findIndex(([h]) => h === '/new');
  return [...base.slice(0, at), ...extra, ...base.slice(at)];
}
const NAV = [['/', 'Home'], ['/shows', 'Shows'], ['/movies', 'Movies'], ['/home-videos', 'Home Videos'], ['/new', 'New & Hot'], ['/my', 'My Lumenflix']];
// Phone menu (☰): every tab from the desktop bar, plus the places the bottom bar has no room for
function drawer(active) {
  const me = S.me; const ic = { '/': I.home, '/shows': I.eps, '/movies': I.clips, '/home-videos': I.clips, '/new': I.fire, '/my': I.user };
  const libIcon = (h) => { const l = (S.server.libraries || []).find((x) => libHref(x) === h); return l ? { private: I.lock, tv: I.eps, home: I.clips, movies: I.clips }[l.type] : null; };
  const link = ([h, t], icon) => `<a href="${h}" class="${active === h ? 'on' : ''}" ${active === h ? 'aria-current="page"' : ''}>${(icon || ic[h] || libIcon(h) || I.eps)(22)}<span>${esc(t)}</span></a>`;
  return `<div class="drawer" id="drawer" hidden><div class="drawer-bg" data-menuclose></div>
    <nav class="drawer-panel" aria-label="Menu">
      <div class="drawer-top"><a class="logo" href="/">${I.logo()}lumenflix</a><button class="iconbtn" data-menuclose aria-label="Close menu">${I.plus(22).replace('<svg', '<svg style="transform:rotate(45deg)"')}</button></div>
      <a class="drawer-me" href="/profiles"><span class="avatar" style="background:${esc(me?.color)}">${esc((me?.name || '?')[0])}</span><span><b>${esc(me?.name || '')}</b><span class="muted">Switch profile</span></span></a>
      <div class="drawer-list">${navItems().map((x) => link(x)).join('')}</div>
      <div class="drawer-list drawer-more">${[['/clips', 'Clips', I.clips], ['/search', 'Search', I.search], ['/downloads', 'Downloads', I.down], ['/settings', 'Settings', I.gear]].map(([h, t, icon]) => link([h, t], icon)).join('')}
        <button type="button" class="drawer-cast" data-cast-list data-menuclose>${I.cast(22)}<span>Cast to TV</span></button></div>
    </nav></div>`;
}
function setMenu(open) {
  const d = $('#drawer'), b = $('[data-menu]'); if (!d) return;
  d.hidden = !open; b?.setAttribute('aria-expanded', String(open));
  document.documentElement.style.overflow = open ? 'hidden' : '';
  if (open) ($('.drawer-list a.on', d) || $('.drawer-list a', d))?.focus(); else b?.focus();
}
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-menu]')) { e.preventDefault(); return setMenu($('#drawer')?.hidden); }
  if (e.target.closest('[data-menuclose]')) { e.preventDefault(); return setMenu(false); }
  if (e.target.closest('.drawer a[href]')) { document.documentElement.style.overflow = ''; }   // the page changes; the menu goes with it
});
document.addEventListener('keydown', (e) => {
  const d = $('#drawer'); if (!d || d.hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMenu(false); return; }
  if (e.key === 'Tab') { const f = $$('a,button', d); const i = f.indexOf(document.activeElement); if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); } }
}, true);
function shell(html, active) {
  const me = S.me;
  return `<header class="top"><button class="iconbtn menubtn" data-menu aria-label="Menu" aria-expanded="false" aria-controls="drawer">${I.menu(22)}</button><a class="logo" href="/">${I.logo()}lumenflix</a>
    <nav class="nav" aria-label="Main">${navItems().map(([h, t]) => `<a href="${h}" class="${active === h ? 'on' : ''}">${esc(t)}</a>`).join('')}</nav>
    <span class="spacer"></span>
    <a class="iconbtn" href="/search" aria-label="Search">${I.search(20)}</a>
    <button class="iconbtn hide-sm" data-cast-list aria-label="Cast to TV" title="Cast to TV">${I.cast(20)}</button>
    <a class="iconbtn hide-sm" href="/settings" aria-label="Settings">${I.gear(20)}</a>
    <a class="avatar" href="/profiles" aria-label="Switch profile, now ${esc(me?.name)}" style="background:${esc(me?.color)}">${esc((me?.name || '?')[0])}</a>
  </header>${drawer(active)}<main>${html}</main>
  <nav class="tabs" aria-label="Main">${[['/', 'Home', I.home], ['/clips', 'Clips', I.clips], ['/new', 'New & Hot', I.fire], ['/search', 'Search', I.search], ['/my', 'My Lumenflix', I.user]].map(([h, t, ic]) => `<a href="${h}" class="${active === h ? 'on' : ''}">${ic(22)}${esc(t)}</a>`).join('')}</nav>`;
}
// Subtitle appearance (this device): size, colour, background and font
const SUBSTYLE = {
  color: { white: '#fff', yellow: '#ffe34d', cyan: '#7fe7ff', green: '#9cff8f' },
  bg: { box: 'rgba(0,0,0,.6)', solid: 'rgba(0,0,0,.92)', none: 'transparent' },
  font: { sans: 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif', serif: 'Georgia,"Times New Roman",serif', mono: 'ui-monospace,Menlo,Consolas,monospace', casual: '"Comic Sans MS","Chalkboard SE","Comic Neue",cursive' }
};
function applySubStyle() {
  const r = document.documentElement.style, st = store.get('substyle', {});
  r.setProperty('--subcolor', SUBSTYLE.color[st.color] || '#fff');
  r.setProperty('--subbg', SUBSTYLE.bg[st.bg] || SUBSTYLE.bg.box);
  r.setProperty('--subfont', SUBSTYLE.font[st.font] || SUBSTYLE.font.sans);
  r.setProperty('--subshadow', st.bg === 'none' ? '0 0 4px #000, 0 2px 3px #000, 0 0 2px #000' : 'none');
}
applySubStyle();

// Muted preview on the home page's top banner (computers and tablets with a mouse; turn off in Settings)
let heroPrev = null;
function stopPreview() { if (heroPrev) { clearTimeout(heroPrev.t); clearTimeout(heroPrev.t2); if (heroPrev.v) { heroPrev.v.pause(); heroPrev.v.removeAttribute('src'); try { heroPrev.v.load(); } catch {} heroPrev.v.remove(); } heroPrev = null; } }
function startPreview(id) {
  stopPreview();
  if (!id || S.lite || store.get('previews', true) === false || !matchMedia('(hover: hover) and (min-width: 900px)').matches || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const me = heroPrev = { t: setTimeout(async () => {
    let pv; try { pv = await api('/api/preview/' + id); } catch { return; }
    const art = $('.hero .art'); if (heroPrev !== me || !art) return;
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.className = 'heropv'; v.setAttribute('aria-hidden', 'true');
    v.src = pv.src + '#t=' + pv.start; me.v = v;
    v.addEventListener('playing', () => v.classList.add('on'), { once: true });
    v.addEventListener('error', () => stopPreview(), { once: true });
    art.append(v); v.play().catch(() => stopPreview());
    me.t2 = setTimeout(() => { v.classList.remove('on'); setTimeout(() => { if (heroPrev === me) stopPreview(); }, 900); }, 30000);
  }, 2500) };
}

function render(html, active, title) { stopPreview(); cleanup(); app.innerHTML = shell(html, active); document.title = title ? `${title} · Lumenflix` : 'Lumenflix'; window.scrollTo(0, 0); }
let cleanups = []; function cleanup() { cleanups.forEach((f) => { try { f(); } catch {} }); cleanups = []; }
const subPrevCss = () => { const st = store.get('substyle', {}); return `color:${SUBSTYLE.color[st.color] || '#fff'};background:${SUBSTYLE.bg[st.bg] || SUBSTYLE.bg.box};font-family:${SUBSTYLE.font[st.font] || SUBSTYLE.font.sans};text-shadow:${st.bg === 'none' ? '0 0 4px #000,0 2px 3px #000' : 'none'};padding:4px 10px;border-radius:4px;font-size:20px`; };
const loading = () => `<div class="wrap"><p class="muted">Loading…</p></div>`;

// ---------- router ----------
const routes = [];
const on = (re, fn) => routes.push([re, fn]);
function go(path, replace) { if (replace) history.replaceState({}, '', path); else history.pushState({}, '', path); route(); }
async function route() {
  const u = new URL(location.href); const p = u.pathname;
  if (!S.me && p !== '/profiles') return go('/profiles', true);
  for (const [re, fn] of routes) { const m = p.match(re); if (m) { try { await fn(m, u.searchParams); } catch (e) { if (e.message !== 'Pick a profile') { render(`<div class="wrap"><div class="empty">${esc(e.message)}</div></div>`); } } return; } }
  go('/', true);
}
window.addEventListener('popstate', route);
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (a && a.origin === location.origin && !a.hasAttribute('download') && !a.target && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
    const path = a.getAttribute('href');
    if (path.startsWith('/') && !path.startsWith('/stream') && !path.startsWith('/subs')) { e.preventDefault(); go(path); }
  }
});

// ---------- profiles ----------
const COLORS = ['#3B6E8F', '#8F4F6E', '#4F8F5E', '#B07A2A', '#6A5ACD', '#C9553F', '#2F7F86', '#7A6A55'];
on(/^\/profiles$/, async (m, q) => {
  cleanup(); document.title = 'Who’s watching? · Lumenflix';
  const st = await api('/api/state'); Object.assign(S, { profiles: st.profiles, server: st }); S.me = st.profile;
  const manage = q.get('manage') === '1';
  if (!S.profiles.length) {
    app.innerHTML = `<div class="who"><span class="logo" style="font-size:30px">${I.logo(34)}lumenflix</span><h1>Welcome. Let’s make the first profile.</h1>
      <p class="muted" style="max-width:520px;margin:0">This first profile is the admin: it can change settings and add profiles for everyone else in the house.</p>
      <button class="btn primary" id="first">Create profile</button></div>`;
    $('#first').onclick = () => editProfile(null, true);
    return;
  }
  const canAdd = S.me?.admin;
  app.innerHTML = `<div class="who"><span class="logo" style="font-size:30px">${I.logo(34)}lumenflix</span>
    <h1>${manage ? 'Manage profiles' : 'Who’s watching?'}</h1>
    <div class="people">${S.profiles.map((p) => `<button class="pbtn" data-id="${p.id}"><span class="face" style="background:${esc(p.color)}">${esc(p.name[0])}${p.hasPin ? `<span class="lock" aria-label="PIN protected">${I.lock(15)}</span>` : ''}${manage ? `<span class="lock" style="left:8px;right:auto" aria-hidden="true">${I.gear(15)}</span>` : ''}</span><span class="nm">${esc(p.name)}</span><span class="muted" style="font-size:13px;min-height:16px">${p.kids ? 'Kids' : p.admin ? 'Admin' : ''}</span></button>`).join('')}
    ${canAdd ? `<button class="pbtn" id="add"><span class="face" style="border:2px dashed #3A3A40;color:var(--muted)">${I.plus(40)}</span><span class="nm muted">Add profile</span><span style="min-height:16px"></span></button>` : ''}</div>
    <div class="row-h" style="justify-content:center">${S.me ? `<a class="btn" href="${manage ? '/profiles' : '/profiles?manage=1'}">${manage ? 'Done' : 'Manage profiles'}</a>` : ''}</div>
    <p class="muted" style="margin:0;font-size:14px">Streaming from ${esc(st.serverName)} on your home network</p></div>`;
  $$('.pbtn[data-id]').forEach((b) => b.onclick = () => { const p = S.profiles.find((x) => x.id === b.dataset.id); if (manage) { if (S.me?.admin || S.me?.id === p.id) editProfile(p); else toast('Only an admin can change other profiles'); } else pick(p); });
  $('#add')?.addEventListener('click', () => editProfile(null));
  $('.pbtn')?.focus();
});
async function pick(p) {
  let pin = '';
  if (p.hasPin) {
    pin = await dialog(`<h2>Enter ${esc(p.name)}’s PIN</h2><form id="pf" class="stack"><div class="pin">${[0, 1, 2, 3].map((i) => `<input inputmode="numeric" maxlength="1" pattern="[0-9]" aria-label="PIN digit ${i + 1}" ${i ? '' : 'autofocus'}>`).join('')}</div><p class="muted" id="perr" style="margin:0;min-height:20px;text-align:center"></p><div class="row-h" style="justify-content:flex-end"><button type="button" class="btn" data-close>Cancel</button></div></form>`, (box, close) => {
      const ins = $$('.pin input', box);
      ins.forEach((inp, i) => {
        inp.addEventListener('input', () => { inp.value = inp.value.replace(/\D/g, ''); if (inp.value && ins[i + 1]) ins[i + 1].focus(); if (ins.every((x) => x.value)) close(ins.map((x) => x.value).join('')); });
        inp.addEventListener('keydown', (e) => { if (e.key === 'Backspace' && !inp.value && ins[i - 1]) ins[i - 1].focus(); });
      });
    });
    if (pin == null) return;
  }
  try { S.me = await post('/api/select', { id: p.id, pin }); await loadState(); go('/'); }
  catch (e) { toast(e.message); }
}
async function editProfile(p, first = false) {
  const isNew = !p; p = p || { name: '', color: COLORS[S.profiles.length % COLORS.length], maturity: 18, kids: false };
  const admin = first || S.me?.admin;
  const res = await dialog(`<h2>${isNew ? 'New profile' : 'Edit ' + esc(p.name)}</h2>
    <form id="ef" class="stack">
      <label class="field">Name<input name="name" required maxlength="30" value="${esc(p.name)}" autofocus></label>
      <div class="field">Colour<div class="swatches">${COLORS.map((c) => `<button type="button" class="swatch ${c === p.color ? 'on' : ''}" data-c="${c}" style="background:${c}" aria-label="Colour ${c}"></button>`).join('')}</div></div>
      ${admin && !first ? `<label class="row-h" style="font-size:15px"><input type="checkbox" name="kids" ${p.kids ? 'checked' : ''}> Kids profile (only shows titles rated 7+ and younger)</label>
      <label class="field">Maturity rating<select name="maturity">${[[7, 'Kids — 7+ and younger'], [13, 'Teens — up to 13+'], [16, 'Older teens — up to 16+'], [18, 'All ratings']].map(([v, t]) => `<option value="${v}" ${+p.maturity === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      ${!isNew && p.id !== S.me?.id ? `<label class="row-h" style="font-size:15px"><input type="checkbox" name="admin" ${p.admin ? 'checked' : ''}> Admin (can change settings and see private sections${(S.server.libraries || []).some((l) => l.type === 'private') ? ' like ' + esc(S.server.libraries.filter((l) => l.type === 'private').map((l) => l.name).join(', ')) : ''})</label>` : ''}` : ''}
      <label class="field">${isNew ? 'PIN (optional, 4 digits)' : p.hasPin ? 'New PIN (leave empty to keep, type 0000 to remove)' : 'PIN (optional, 4 digits)'}<input name="pin" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" autocomplete="off"></label>
      <p class="muted" style="margin:0;font-size:13px">Tip: put PINs on grown-up profiles so kids can’t switch out of theirs.</p>
      <div class="row-h">${!isNew && admin && p.id !== S.me?.id ? `<button type="button" class="btn" id="del">${I.trash(18)}Remove</button>` : ''}<span class="spacer"></span><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save</button></div>
    </form>`, (box, close) => {
    let color = p.color;
    $$('.swatch', box).forEach((s) => s.onclick = () => { color = s.dataset.c; $$('.swatch', box).forEach((x) => x.classList.toggle('on', x === s)); });
    $('#del', box)?.addEventListener('click', async () => { if (confirm(`Remove ${p.name}? Their list and history will be deleted.`)) { await api('/api/profiles/' + p.id, { method: 'DELETE' }); close('deleted'); } });
    $('#ef', box).onsubmit = (e) => { e.preventDefault(); const f = new FormData(e.target); const pin = f.get('pin'); if (pin && !/^\d{4}$/.test(pin)) return toast('PIN must be 4 digits'); close({ name: f.get('name'), color, kids: f.get('kids') === 'on', maturity: +(f.get('maturity') || p.maturity || 18), admin: f.get('admin') === 'on', ...(pin ? { pin: pin === '0000' ? '' : pin } : {}) }); };
  });
  if (!res) return;
  if (res !== 'deleted') {
    try { if (isNew) await post('/api/profiles', res); else await api('/api/profiles/' + p.id, { method: 'PUT', body: res }); } catch (e) { return toast(e.message); }
  }
  if (first) { await loadState(); return go('/'); }
  route();
}
async function loadState() { const st = await api('/api/state'); S.server = st; S.profiles = st.profiles; S.me = st.profile; S.prefs = st.prefs || {}; }

// ---------- home ----------
on(/^\/$/, async () => {
  render(loading(), '/');
  const h = await api('/api/home');
  const hero = h.hero;
  const heroArt = hero ? (!S.lite && hero.backdrop ? `background-image:url('${hero.backdrop}')` : '') : '';
  const lib = S.server.libraries || [];
  const empty = !h.rows.some((r) => r.items.length);
  render(`<div class="wrap">
    ${h.notices.map((n) => `<div class="notice">${I.bell(20)}<span style="flex:1"><b>${esc(n.title)}</b> is now on your server.</span><a class="btn small primary" href="/title/${n.itemId}">Take a look</a><button class="btn small" data-dismiss="${n.id}">Dismiss</button></div>`).join('')}
    ${hero ? `<section class="hero stage" aria-label="Now showing"><div class="copy"><span class="eyebrow">Now showing${hero.tag ? ' · ' + esc(hero.tag) : ''}</span><h1>${esc(hero.title)}</h1>
      <div class="meta">${[hero.year, hero.type === 'show' ? `${hero.seasonCount} season${hero.seasonCount > 1 ? 's' : ''}` : fmtRun(hero.runtime), hero.genres.slice(0, 2).join(', '), hero.rating].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('<span>·</span>')}</div>
      ${h.heroPlot ? `<p>${esc(h.heroPlot)}</p>` : ''}
      <div class="row-h"><a class="btn primary" href="/title/${hero.id}?play=1" aria-label="Play ${esc(hero.title)}">${I.play()}Curtain up</a><a class="btn" href="/title/${hero.id}">Box office</a><button class="btn" id="surprise" title="Pick something for me">${I.shuffle(18)}Surprise me</button></div></div>
      <div class="art" style="--tint:${pal(hero.id)[0]};${heroArt}"></div></section>` : ''}
    ${marquee(h)}
    ${empty ? `<div class="empty"><h2 style="color:var(--text);margin-bottom:10px">Your library is empty</h2>Lumenflix is looking in: ${lib.map((l) => `<br><code>${esc(l.path)}</code> ${l.ok ? '' : '(folder not found)'}`).join('')}<br><br>Add videos there, then use <a href="/settings" style="color:var(--accent)">Settings › Scan now</a>.</div>` : ''}
    ${h.rows.filter((r) => r.items.length).map(row).join('')}
    ${statusStrip()}
  </div>`, '/');
  $('#surprise')?.addEventListener('click', async () => { try { const r = await api('/api/surprise'); toast('Playing ' + r.title); go('/title/' + r.id + '?play=1'); } catch (e) { toast(e.message); } });
  if (hero && !hero.private) startPreview(hero.id);
  $$('[data-dismiss]').forEach((b) => b.onclick = async () => { await post('/api/remind/' + b.dataset.dismiss); b.closest('.notice').remove(); });
});
// The lit marquee under the stage: what's new tonight, in a sentence or three.
function marquee(h) {
  const all = h.rows.flatMap((r) => r.items);
  const seen = new Set(); const uniq = all.filter((i) => !seen.has(i.id) && seen.add(i.id));
  const fresh = uniq.filter((i) => i.tag === 'New' && i.type === 'movie').length;
  const eps = uniq.filter((i) => /New (episodes|season)/.test(i.tag || ''));
  const cw = h.rows.find((r) => r.id === 'continue')?.items[0];
  const bits = [
    fresh ? [`${fresh} new arrival${fresh > 1 ? 's' : ''} in Movies`, '/movies'] : null,
    eps[0] ? [`${eps[0].title}: ${eps[0].tag.toLowerCase()}`, '/title/' + eps[0].id] : null,
    cw ? [`Your seat in ${cw.type === 'episode' ? cw.showTitle : cw.title} is saved`, '/watch/' + cw.id] : null,
    S.server.live ? ['Live TV is on', '/new'] : null
  ].filter(Boolean).slice(0, 3);
  if (!bits.length) return '';
  return `<nav class="marquee" aria-label="Tonight"><b>Tonight</b>${bits.map(([t, href], n) => `${n ? '<i aria-hidden="true">◆</i>' : ''}<a href="${href}">${esc(t)}</a>`).join('')}</nav>`;
}
function statusStrip() {
  const libs = S.server.libraries || [];
  return `<footer class="panel row-h" style="padding:18px 22px;font-size:14px;justify-content:space-between"><span class="row-h"><span class="dot"></span><b>${esc(S.server.serverName || 'Lumenflix')} · online</b></span>
    <span class="muted">${libs.map((l) => `${esc(l.name)} ${l.count}`).join(' · ')}</span><span class="muted">Last library scan: ${S.server.lastScan ? new Date(S.server.lastScan).toLocaleString() : '—'}</span></footer>`;
}

// ---------- browse ----------
const BROWSE = { '/shows': ['show', 'Shows'], '/movies': ['movie', 'Movies'], '/home-videos': ['video', 'Home Videos'] };
on(/^\/(shows|movies|home-videos|library\/[^/]+)$/, async (m, q) => {
  const libName = m[1].startsWith('library/') ? decodeURIComponent(m[1].slice(8)) : null;
  const libInfo = libName && (S.server.libraries || []).find((l) => l.name === libName);
  if (libName && !libInfo) return go('/', true);   // not a section this profile has (private sections are admins-only)
  const [type, title] = libName ? [libInfo?.type === 'home' ? 'video' : libInfo?.type === 'tv' || libInfo?.type === 'private' ? 'show' : 'movie', libName] : BROWSE['/' + m[1]];
  const framed = libInfo?.type === 'private';
  render(loading(), '/' + m[1], title);
  const genre = q.get('genre') || '', sort = q.get('sort') || 'added';
  const [d, lh] = await Promise.all([
    api(libName ? `/api/browse?lib=${encodeURIComponent(libName)}&genre=${encodeURIComponent(genre)}&sort=${sort}` : `/api/browse?type=${type}&genre=${encodeURIComponent(genre)}&sort=${sort}`),
    libName ? api(`/api/libhome?lib=${encodeURIComponent(libName)}`) : null]);
  const hero = lh?.hero;
  const heroImg = hero && !S.lite ? (hero.backdrop || (hero.private ? hero.thumb : null)) : null;
  const dash = lh ? `${hero ? `<section class="hero" aria-label="Featured in ${esc(title)}"><div class="copy"><span class="eyebrow">${esc(title)}</span><h1>${esc(hero.title)}</h1>
      <div class="meta">${(hero.private ? [`${hero.episodeCount} video${hero.episodeCount === 1 ? '' : 's'}`] : [hero.year, hero.type === 'show' ? `${hero.seasonCount} season${hero.seasonCount > 1 ? 's' : ''}` : fmtRun(hero.runtime), hero.genres.slice(0, 2).join(', ')]).filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('<span>·</span>')}</div>
      ${lh.heroPlot ? `<p>${esc(lh.heroPlot)}</p>` : ''}
      <div class="row-h"><a class="btn primary" href="/title/${hero.id}?play=1">${I.play()}Play</a><a class="btn" href="/title/${hero.id}">${hero.private ? 'Open folder' : 'Details'}</a></div></div>
      <div class="art" style="--tint:${pal(hero.id)[0]};${heroImg ? `background-image:url('${heroImg}')` : ''}"></div></section>` : ''}
    ${lh.rows.filter((r) => r.items.length).map((r) => row({ ...r, id: 'lh-' + r.id })).join('')}` : '';
  const link = (g, s) => `/${m[1]}?${new URLSearchParams({ ...(g ? { genre: g } : {}), sort: s })}`;
  render(`<div class="wrap">${dash}<div class="row-h"><${lh ? 'h2' : 'h1'} style="font-size:${lh ? 28 : 36}px">${lh ? 'All in ' + esc(title) : title}</${lh ? 'h2' : 'h1'}><span class="spacer"></span>
    <label class="field" style="flex-direction:row;align-items:center;gap:10px">Sort<select id="sort" class="input"><option value="added" ${sort === 'added' ? 'selected' : ''}>Recently added</option><option value="az" ${sort === 'az' ? 'selected' : ''}>A–Z</option><option value="year" ${sort === 'year' ? 'selected' : ''}>Newest year</option></select></label></div>
    ${d.genres.length > 1 ? `<div class="row-h">${['', ...d.genres].map((g) => `<a class="chip ${g === genre ? 'on' : ''}" style="display:inline-flex;align-items:center" href="${link(g, sort)}">${esc(g || 'All')}</a>`).join('')}</div>` : ''}
    ${d.items.length ? `<div class="grid" ${framed ? 'style="grid-template-columns:repeat(auto-fill,minmax(260px,1fr))"' : ''}>${d.items.map((i) => framed ? wideCard(i, { href: '/title/' + i.id }) : type === 'video' ? wideCard(i) : posterCard(i)).join('')}</div>` : `<div class="empty">Nothing here yet.</div>`}</div>`, '/' + m[1], title);
  $('#sort').onchange = (e) => go(link(genre, e.target.value), true);
  if (hero && !hero.private) startPreview(hero.id);
});

// ---------- title ----------
on(/^\/title\/(\w+)$/, async (m, q) => {
  render(loading(), '');
  const it = await api('/api/item/' + m[1]);
  if (q.get('play') === '1') { const t = it.type === 'show' ? it.next : null; return go(it.type === 'show' ? (t ? `/watch/${t.id}${t.pos ? '?t=' + Math.floor(t.pos) : ''}` : '/title/' + it.id) : `/watch/${it.id}${it.progress && !it.progress.done && it.progress.pos > 30 ? '?t=' + Math.floor(it.progress.pos) : ''}`, true); }
  const [bg, fg] = pal(it.id);
  const resume = it.type === 'show' ? it.next : (it.progress && !it.progress.done && it.progress.pos > 30 ? { id: it.id, pos: it.progress.pos } : { id: it.id, pos: 0 });
  const playLabel = it.private ? (resume?.pos > 30 ? 'Resume' : 'Play') : it.type === 'show' ? (resume && (resume.pos > 30 || resume.season > 1 || resume.episode > 1) ? `${resume.pos > 30 ? 'Resume' : 'Play'} S${resume.season} E${resume.episode}` : 'Play S1 E1') : resume.pos ? `Resume from ${fmtT(resume.pos)}` : 'Play';
  const playHref = resume ? `/watch/${resume.id}${resume.pos > 30 ? '?t=' + Math.floor(resume.pos) + '&from=chosen' : ''}` : '#';
  const seasons = it.type === 'show' ? [...new Set(it.episodes.map((e) => e.season))] : [];
  const curSeason = +(q.get('s') || resume?.season || seasons[0] || 1);
  const v = it.video; const subs = it.subs || []; const auds = it.audio || [];
  const fileItem = it.type === 'show' ? null : it;
  const meta = it.private && it.type === 'episode' ? [it.studio, it.released, it.runtime ? fmtRun(it.runtime) : ''].filter(Boolean) : it.private ? [`${it.episodeCount} video${it.episodeCount === 1 ? '' : 's'}`] : [it.year, it.type === 'show' ? `${it.seasonCount} season${it.seasonCount > 1 ? 's' : ''}` : fmtRun(it.runtime), it.genres.slice(0, 3).join(', '), it.rating].filter(Boolean);
  const bgStyle = `--tint:${S.tint ? bg : '#141417'};${!S.lite && it.backdrop ? `background-image:url('${it.backdrop}')` : ''}`;
  render(`<section class="thero" style="${bgStyle}"><div class="in">
      ${it.private ? `<div class="thumb hide-phone" style="--c:${bg};--f:${fg};width:320px;flex:0 0 320px"><span class="ph-title">${esc(it.title)}</span>${imgTag(it.thumb)}</div>` : `<div class="poster hide-phone" style="--c:${bg};--f:${fg}"><span class="ph-kind">${kindLabel(it)}</span><span class="ph-title">${esc(it.title)}</span>${imgTag(it.poster)}</div>`}
      <div class="stack" style="flex:1 1 480px;gap:16px"><span class="eyebrow">${it.private ? 'Private screening' : 'Box office'}</span><h1>${esc(it.title)}</h1>
        <div class="meta" style="color:var(--soft)">${meta.map((x) => `<span>${esc(x)}</span>`).join('<span>·</span>')}${v ? `<span class="badge">${esc(vidLabel(v))}</span>` : ''}${it.vr?.label ? `<span class="badge" style="border-color:var(--accent);color:var(--accent)">${esc(it.vr.label)}</span>` : ''}${it.tag ? `<span class="tag">${esc(it.tag)}</span>` : ''}${it.imdb ? `<a class="badge imdb" href="https://www.imdb.com/title/${encodeURIComponent(it.imdb)}/" target="_blank" rel="noopener noreferrer" aria-label="Open on IMDb${it.imdbRating ? ', rated ' + esc(it.imdbRating) : ''}">IMDb${it.imdbRating ? ' ' + esc(it.imdbRating) : ''}</a>` : ''}${!it.private && (it.studio || it.released) ? `<span>${esc([it.studio, it.released].filter(Boolean).join(' · '))}</span>` : ''}</div>
        ${it.tagline ? `<p class="soft" style="margin:0;font-style:italic">${esc(it.tagline)}</p>` : ''}
        <div class="row-h" style="margin-top:6px">
          <a class="btn primary" href="${playHref}">${I.play()}${esc(playLabel)}</a>
          ${resume && resume.pos > 30 ? `<a class="btn" href="/watch/${resume.id}?from=chosen">Start from the beginning</a>` : ''}
          ${it.hasTrailer ? `<button class="btn" id="trailer">Trailer</button>` : ''}
          <button class="btn ${it.inList ? 'on' : ''}" id="list" aria-pressed="${it.inList}">${it.inList ? I.starOn(18) + 'Favorite' : I.star(18) + 'Favorite'}</button>
          <div class="rate" role="group" aria-label="Rate this">${[[-1, I.thumbDown(18), 'Not for me'], [1, I.thumbUp(18), 'I like this'], [2, I.heart(18), 'Love this']].map(([r, ic, l]) => `<button class="iconbtn ${it.myRating === r ? 'on' : ''}" data-rate="${r}" aria-label="${l}" aria-pressed="${it.myRating === r}" title="${l}" style="${it.myRating === r ? 'background:var(--accent);color:var(--on-accent);border-color:var(--accent)' : ''}">${ic}</button>`).join('')}</div>
          <button class="iconbtn" id="watched" aria-label="Mark as watched" title="Mark as watched">${I.check(20)}</button>
          ${fileItem ? `<a class="iconbtn" href="/stream/${it.id}?dl=1" download aria-label="Download file" title="Download to this device">${I.down(20)}</a>` : ''}
        </div></div></div></section>
    <div class="wrap"><div class="tcols"><div class="main">
      ${it.plot ? `<p style="margin:0;font-size:18px;line-height:1.6;color:var(--soft);max-width:780px">${esc(it.plot)}</p>` : ''}
      ${it.private && it.folder ? folderBody(it.folder) : it.type === 'show' ? `<section class="stack"><div class="row-h"><h2 style="font-size:24px">${it.private ? 'Videos' : 'Episodes'}</h2><span class="spacer"></span>${seasons.length > 1 && !it.private ? `<select class="input" id="season" aria-label="Season">${seasons.map((s) => `<option value="${s}" ${s === curSeason ? 'selected' : ''}>${s === 0 ? 'Specials' : 'Season ' + s}</option>`).join('')}</select>` : ''}</div>
        <div class="eps">${it.episodes.filter((e) => it.private || e.season === curSeason).map((e) => { const p = e.progress; const pct = p && p.dur ? (p.done ? 100 : 100 * p.pos / p.dur) : 0; return `<a class="ep" href="/watch/${e.id}${p && !p.done && p.pos > 30 ? '?t=' + Math.floor(p.pos) : ''}">
          <div class="thumb" style="--c:${bg};--f:${fg}"><span class="ph-title" style="font-size:16px">${it.private ? '' : 'E' + e.episode}</span>${imgTag(e.thumb)}${pct ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}</div>
          <div class="t"><b>${it.private ? '' : e.episode + '. '}${esc(e.title)}</b><span class="muted" style="font-size:13px">${esc(fmtRun(e.runtime))}${p?.done ? ' · Watched' : ''}</span>${e.plot ? `<p>${esc(e.plot)}</p>` : ''}</div></a>`; }).join('')}</div></section>` : ''}
      ${it.cast?.length ? `<section class="stack"><h2 style="font-size:22px">Cast</h2><div class="cast">${it.cast.slice(0, 10).map((c) => `<div class="person"><span class="face" aria-hidden="true">${esc(c.name.split(' ').map((x) => x[0]).slice(0, 2).join(''))}${imgTag(c.img)}</span><span>${esc(c.name)}</span>${c.role ? `<span class="muted" style="font-size:13px">${esc(c.role)}</span>` : ''}</div>`).join('')}</div></section>` : ''}
      ${S.me.admin && !it.private && (it.type === 'movie' || it.type === 'show') ? `<p class="muted" style="margin:0;font-size:14px">Wrong poster or details? Rename the ${it.type === 'show' ? 'show\u2019s folder' : 'file or its folder'} to the exact title and year, e.g. <code>${esc(it.type === 'show' ? 'Northbound (2023)' : 'The Long Harbour (2024)')}</code>, and it updates on the next scan. <button class="btn small" id="refreshinfo" style="margin-left:6px">Refresh info</button> <button class="btn small" id="playcheck">Check playback</button>${prepareCtl(it)}${it.type === 'movie' ? ' <button class="btn small" id="settitle">Set the title</button>' : ''}${it.identifiedBy ? ` <span style="font-size:13px">Title found by: ${esc(it.identifiedBy)}</span>` : ''}${S.server.translateOn && it.type === 'movie' ? ' <button class="btn small" id="trbtn">Foreign-language subtitles</button>' : ''}</p>` : ''}
      ${S.me.admin && it.private && it.type === 'episode' ? `<p class="muted" style="margin:0;font-size:14px">Wrong name or cast? <button class="btn small" id="editpriv">Edit name &amp; cast</button>${it.identifiedBy ? ` <span style="font-size:13px">Found by: ${esc(it.identifiedBy)}</span>` : ''}</p>` : ''}
      ${S.me.admin && S.profiles.length > 1 ? `<p class="muted" style="margin:0;font-size:14px">Not for everyone? <button class="btn small" id="hidefor">${I.lock(15)}Hide from profiles…</button></p>` : ''}
      ${it.similar?.length ? `<section class="rowsec"><div class="rowhead"><h2 style="font-size:22px">More like this</h2></div><div class="scroller">${it.similar.map((s) => posterCard(s)).join('')}</div></section>` : ''}
    </div>
    ${fileItem ? `<aside class="panel stack"><h2 style="font-size:18px">File info</h2><dl class="info">
      ${v ? `<dt>Video</dt><dd>${esc([vidLabel(v), (v.codec || '').toUpperCase()].filter(Boolean).join(' · '))}</dd>` : ''}
      ${auds.length ? `<dt>Audio</dt><dd>${auds.map((a) => esc(`${a.lang}${a.ch ? ' ' + (a.ch >= 6 ? '5.1' : a.ch === 2 ? '2.0' : a.ch === 1 ? 'mono' : a.ch + 'ch') : ''}${a.ad ? ' (audio description)' : ''}`)).join(', ')}</dd>` : ''}
      <dt>Subtitles</dt><dd>${subs.length ? subs.map((s) => esc(s.lang + (s.sdh ? ' [CC]' : ''))).join(', ') : 'None'}</dd>
      <dt>Size</dt><dd>${esc(fmtSize(it.size))} · ${esc((it.container || '').toUpperCase())}</dd>
      <dt>Playback</dt><dd style="color:${it.playback.mode === 'direct' ? 'var(--ok)' : 'var(--accent)'}">${it.playback.mode === 'direct' ? 'Plays straight from the file' : it.playback.mode === 'remux' ? 'Sound is converted while playing (light)' : 'Video is converted while playing (heavy)'}</dd>
    </dl>${it.playback.warn ? `<p class="muted" style="margin:0;font-size:13px">${esc(it.playback.warn)}</p>` : ''}</aside>` : ''}
    </div></div>`, '', it.title);
  $('#list').onclick = async (e) => { const r = await post('/api/list/' + it.id); const b = e.currentTarget; b.classList.toggle('on', r.inList); b.setAttribute('aria-pressed', r.inList); b.innerHTML = (r.inList ? I.starOn(18) : I.star(18)) + 'Favorite'; toast(r.inList ? 'Added to Favorites' : 'Removed from Favorites'); };
  $$('[data-rate]').forEach((b) => b.onclick = async () => { const r = await post('/api/rate/' + it.id, { r: +b.dataset.rate }); $$('[data-rate]').forEach((x) => { const onx = +x.dataset.rate === r.myRating; x.setAttribute('aria-pressed', onx); x.style.cssText = onx ? 'background:var(--accent);color:var(--on-accent);border-color:var(--accent)' : ''; }); toast(r.myRating === 2 ? 'Loved it — we’ll find more like this' : r.myRating ? 'Thanks, noted' : 'Rating removed'); });
  $('#watched').onclick = async () => { await post('/api/watched/' + it.id, { watched: true }); toast('Marked as watched'); route(); };
  $('#trbtn')?.addEventListener('click', async () => {
    try {
      const st = await api('/api/translate/' + it.id);
      if (st.status === 'done' && st.lines && !confirm(`${st.lines} lines were made (${(st.langs || []).join(', ')}). Make them again?`)) return;
      const r = await post('/api/translate/' + it.id);
      toast(r.status === 'running' ? 'Working on it now…' : `Added to the list${r.ahead ? ` (${r.ahead} ahead)` : ''}. Turn the subtitles on from the player once it’s done.`);
    } catch (e) { toast(e.message); }
  });
  $('#hidefor')?.addEventListener('click', async () => {
    const d = await api('/api/block/' + it.id);
    const picked = await dialog(`<h2>Hide “${esc(it.title)}” from…</h2><p class="muted" style="margin:0">They won’t see it anywhere: not on the home page, in search or in suggestions. You can change this any time here.</p>
      <form id="hf" class="stack" style="gap:6px">${d.profiles.map((p) => `<label class="lrow" style="cursor:pointer"><input type="checkbox" name="p" value="${p.id}" ${p.hidden ? 'checked' : ''} style="width:20px;height:20px"><span class="grow">${esc(p.name)}${p.kids ? ' <span class="muted">(Kids)</span>' : ''}</span></label>`).join('')}
      <div class="row-h" style="justify-content:flex-end"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`, (box, close) => { $('#hf', box).onsubmit = (e) => { e.preventDefault(); close([...$$('input[name=p]:checked', box)].map((x) => x.value)); }; });
    if (!Array.isArray(picked)) return;
    await api('/api/block/' + it.id, { method: 'PUT', body: { profiles: picked } });
    toast(picked.length ? `Hidden from ${picked.length} profile${picked.length > 1 ? 's' : ''}` : 'Visible to everyone again');
  });
  $('#editpriv')?.addEventListener('click', async () => {
    const t = prompt('Name of this video', it.title); if (t == null || !t.trim()) return;
    const c = prompt('Who’s in it (names separated by commas)', (it.cast || []).map((x) => x.name).join(', ')); if (c == null) return;
    await api('/api/identify/' + it.id, { method: 'POST', body: { title: t.trim(), cast: c, studio: it.studio || '' } }); toast('Saved'); setTimeout(route, 600);
  });
  $('#settitle')?.addEventListener('click', async () => {
    const t = prompt('The movie\u2019s real title (add the year in brackets if you know it, e.g. Heat (1995))', it.title); if (!t) return;
    const m = t.trim().match(/^(.*?)\s*\((\d{4})\)$/);
    await api('/api/identify/' + it.id, { method: 'POST', body: { title: m ? m[1] : t.trim(), year: m ? m[2] : '' } }); toast('Saved. Fetching its poster and cast…'); setTimeout(route, 4000);
  });
  $('#playcheck')?.addEventListener('click', () => playCheck(it));
  $$('[data-prepare]').forEach((b) => b.addEventListener('click', async () => {
    const remove = b.dataset.prepare === 'remove';
    if (remove && !confirm('Delete the phone-ready copy of this title? The original is not touched.')) return;
    try { await api('/api/prepare/' + it.id, { method: 'POST', body: { action: remove ? 'remove' : 'make' } }); toast(remove ? 'Copy deleted' : 'Preparing for phones. It carries on in the background.'); setTimeout(route, 500); } catch (e) { toast(e.message); }
  }));
  $('#refreshinfo')?.addEventListener('click', async () => { await post('/api/refresh/' + it.id); toast('Looking it up again…'); setTimeout(route, 4000); });
  bindFolder(it.folder);
  $('#season')?.addEventListener('change', (e) => go(`/title/${it.id}?s=${e.target.value}`, true));
  $('#trailer')?.addEventListener('click', () => { dialog(`<video src="/trailer/${it.id}" controls autoplay style="width:100%;border-radius:10px;background:#000"></video><div class="row-h" style="justify-content:flex-end"><button class="btn" data-close>Close</button></div>`); });
});

// ---------- private folders (Mystery-style sections) ----------
const counts = (f) => [f.videoCount ? `${f.videoCount} video${f.videoCount === 1 ? '' : 's'}` : '', f.pictureCount ? `${f.pictureCount} picture${f.pictureCount === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ') || 'Empty';
// A model's profile at the top of her folder: photo, name, note, and her own pages (opened inside the app, or a new tab).
const SITE_ICON = { Instagram: '◎', X: '𝕏', OnlyFans: '◉', Fansly: '◈', TikTok: '♪', Reddit: '◍', YouTube: '▶', Linktree: '✳', Threads: '@', Bluesky: '☁', ManyVids: '▣' };
function profileCard(f) {
  const p = f.profile; if (!p) return '';
  const [bg, fg] = pal(f.id);
  const initials = esc(p.name.split(/\s+/).map((x) => x[0]).slice(0, 2).join(''));
  const chips = p.links.map((l, i) => `<button class="sociallink" data-social="${i}"><span aria-hidden="true">${SITE_ICON[l.site] || '↗'}</span>${esc(l.site)}</button>`).join('');
  return `<section class="mprofile" aria-label="${esc(p.name)}’s profile">
    <div class="mface" style="--c:${bg};--f:${fg}"><span aria-hidden="true">${initials}</span>${imgTag(p.photo)}</div>
    <div class="stack" style="gap:10px;flex:1 1 300px;min-width:0"><span class="eyebrow">Profile</span><h2 style="font-size:30px;font-weight:700">${esc(p.name)}</h2>
      ${p.bio ? `<p class="soft" style="margin:0;max-width:640px;line-height:1.5;white-space:pre-line">${esc(p.bio)}</p>` : ''}
      <div class="row-h">${chips || `<span class="muted" style="font-size:14px">${S.me.admin ? 'No pages added yet.' : ''}</span>`}${S.me.admin ? `<button class="btn small" data-editprofile>Edit profile</button>` : ''}</div>
      ${S.me.admin && p.suggested?.length ? `<p class="muted" style="margin:0;font-size:13px">${p.suggested.length} page${p.suggested.length > 1 ? 's' : ''} published on ${esc(p.name)}’s ThePornDB profile can be added under Edit profile.</p>` : ''}
    </div></section>`;
}
const inApp = () => /LumenflixApp/.test(navigator.userAgent);
function openSocial(url) {
  if (!/^https:\/\//.test(url)) return;
  if (inApp()) location.href = '/app/social?u=' + encodeURIComponent(url);    // the Android app shows it in its own profile viewer
  else window.open(url, '_blank', 'noopener,noreferrer');
}
async function editModelProfile(f) {
  const p = f.profile || { name: f.name, bio: '', links: [], suggested: [] };
  const pics = f.pictures || [];
  const row = (u = '') => `<input class="input" data-plink value="${esc(u)}" placeholder="https://www.instagram.com/name" inputmode="url" autocomplete="off" aria-label="Profile page address">`;
  const saved = await dialog(`<h2>${esc(p.name)}’s profile</h2>
    <label class="field">Name<input class="input" id="pname" value="${esc(p.name)}" maxlength="60"></label>
    <label class="field">About (optional)<textarea class="input" id="pbio" rows="3" maxlength="600">${esc(p.bio)}</textarea></label>
    <div class="stack" style="gap:8px"><b style="font-weight:600">Her pages</b><span class="muted" style="font-size:13px">Paste full addresses: Instagram, X, OnlyFans, Fansly, TikTok or any https page.</span>
      <div class="stack" id="plinks" style="gap:8px">${(p.links.length ? p.links.map((l) => row(l.url)) : [row()]).join('')}</div>
      <button type="button" class="btn small" id="paddlink" style="align-self:flex-start">Add another page</button>
      ${p.suggested?.length ? `<div class="stack" style="gap:6px"><span class="muted" style="font-size:13px">Published on her ThePornDB profile (check they’re right before adding):</span>${p.suggested.map((l) => `<button type="button" class="btn small" data-sugg="${esc(l.url)}" style="align-self:flex-start">+ ${esc(l.site)}: ${esc(l.url.replace(/^https:\/\/(www\.)?/, '').slice(0, 40))}</button>`).join('')}</div>` : ''}</div>
    ${pics.length ? `<label class="field">Profile photo<select class="input" id="pphoto"><option value="">${p.photo && !p.photoId ? 'From ThePornDB' : 'None'}</option>${pics.map((x) => `<option value="${x.id}" ${p.photoId === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}
    <p class="muted" id="perr2" style="margin:0;min-height:18px;color:var(--live)"></p>
    <div class="row-h" style="justify-content:flex-end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="psave">Save</button></div>`, (box, close) => {
    $('#paddlink', box).onclick = () => { $('#plinks', box).insertAdjacentHTML('beforeend', row()); $$('[data-plink]', box).pop().focus(); };
    $$('[data-sugg]', box).forEach((b) => b.onclick = () => { const empty = $$('[data-plink]', box).find((i) => !i.value.trim()); if (empty) empty.value = b.dataset.sugg; else $('#plinks', box).insertAdjacentHTML('beforeend', row(b.dataset.sugg)); b.remove(); });
    $('#psave', box).onclick = async () => {
      try {
        const r = await api(`/api/folder/${f.id}/profile`, { method: 'PUT', body: { name: $('#pname', box).value, bio: $('#pbio', box).value, links: $$('[data-plink]', box).map((i) => i.value.trim()).filter(Boolean), photo: $('#pphoto', box)?.value || null } });
        close(r);
      } catch (e) { $('#perr2', box).textContent = e.message; }
    };
  });
  if (saved !== null && saved !== undefined) { toast('Profile saved'); route(); }
}
// Admins: the phone-ready copy of this title (see Settings › Playback)
function prepareCtl(it) {
  const p = it.prepare; if (!p || !S.server.hasFfmpeg) return '';
  const gb = (n) => (n / 1e9).toFixed(1) + ' GB';
  if (p.state === 'ready') return ` <span style="font-size:13px;color:var(--ok)">✓ Phone-ready copy (${p.w >= 1900 ? '1080p' : p.w + 'p wide'}, ${gb(p.size)})</span> <button class="btn small" data-prepare="remove">Delete copy</button>`;
  if (p.state === 'working' || p.state === 'paused') return ` <span style="font-size:13px">Preparing for phones… ${p.pct || 0}%${p.state === 'paused' ? ' (paused while someone watches)' : ''}</span>`;
  if (p.state === 'queued') return ' <span style="font-size:13px">Waiting to prepare for phones</span>';
  return ` <button class="btn small" data-prepare="make" title="Makes a 1080p copy in the background, so phones and the remote link play it smoothly">Prepare for phones</button>${p.state === 'failed' ? ` <span style="font-size:12px;color:var(--live)">Last try failed: ${esc(p.error || '')}</span>` : ''}`;
}
// Admins: try this title's file every way Lumenflix can play it and show what happened, in plain words.
async function playCheck(it) {
  const id = it.type === 'show' ? it.episodes?.[0]?.id || it.id : it.id;
  let closeWait = () => {};
  dialog(`<h2>Checking playback…</h2><p class="muted" style="margin:0">Trying the file each way it can be played, about 8 seconds of film each. This can take up to a minute.</p>`, (box, close) => { closeWait = close; });
  let r; try { r = await api('/api/admin/playcheck/' + id, { method: 'POST', body: {} }); } catch (e) { closeWait(null); return toast(e.message); }
  closeWait(null);
  const v = r.probe?.video;
  const row = (t) => `<div style="padding:10px 0;border-top:1px solid var(--line)"><b style="color:${t.ok ? 'var(--ok)' : 'var(--live)'}">${t.ok ? '✓' : '✕'}</b> ${esc(t.name)}<br>
    <span class="muted" style="font-size:13px">${t.ok ? `${t.speed}× real time · first picture after ${t.firstPictureAfter ?? '?'} s` + (t.speed < 1.1 ? ' · too slow to keep up, so it would stall' : '') : esc(t.error || 'failed')}</span></div>`;
  dialog(`<h2>Playback check</h2>
    <p class="muted" style="margin:0;font-size:14px">${esc(r.file || '')}<br>Picture: ${v ? esc(`${v.codec} ${v.w}×${v.h}${v.bits > 8 ? ' ' + v.bits + '-bit' : ''}`) : 'unknown'} · Sound: ${esc((r.probe?.audio || []).join(', ') || 'none')} · Plan: ${esc(r.plan?.mode || '?')}${r.plan?.why ? ' (' + esc(r.plan.why) + ')' : ''}<br>Video engine: ${esc(r.engine || '')}${r.engineNote ? ' · ' + esc(r.engineNote) : ''}</p>
    <div>${(r.tests || []).map(row).join('') || esc(r.error || '')}</div>
    <p class="muted" style="margin:0;font-size:13px">A screenshot of this tells exactly what\u2019s wrong.</p>
    <div class="row-h" style="justify-content:flex-end"><button class="btn primary" data-close>Close</button></div>`, () => {});
}
function folderBody(f) {
  const [bg, fg] = pal(f.showId);
  return `${profileCard(f)}${f.folders.length ? `<section class="stack"><h2 style="font-size:24px">Folders</h2><div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(240px,1fr))">${f.folders.map((c) => `<div class="tilewrap"><button class="favdot ${c.inList ? 'on' : ''}" data-fav="${c.id}" aria-pressed="${!!c.inList}" aria-label="${c.inList ? 'Remove from' : 'Add to'} Favorites: ${esc(c.name)}" title="Favorite">${c.inList ? I.starOn(18) : I.star(18)}</button><a class="wide" href="/folder/${c.id}" aria-label="Open folder ${esc(c.name)}">
      <div class="thumb" style="--c:${bg};--f:${fg}"><span class="ph-title" style="font-size:18px">${esc(c.name)}</span>${imgTag(c.thumb)}</div>
      <div class="line"><span>${esc(c.name)}</span><span class="muted">${esc(counts(c))}</span></div></a></div>`).join('')}</div></section>` : ''}
    ${f.videos.length ? `<section class="stack"><h2 style="font-size:24px">Videos</h2><div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(240px,1fr))">${f.videos.map((e) => { const p = e.progress; const pct = p && p.dur ? (p.done ? 100 : 100 * p.pos / p.dur) : 0; const left = p && p.dur && !p.done && p.pos > 30 ? `${Math.max(1, Math.round((p.dur - p.pos) / 60))}m left` : p?.done ? 'Watched' : fmtRun(e.runtime); return `<div class="tilewrap"><button class="favdot ${e.inList ? 'on' : ''}" data-fav="${e.id}" aria-pressed="${!!e.inList}" aria-label="${e.inList ? 'Remove from' : 'Add to'} Favorites: ${esc(e.title)}" title="Favorite">${e.inList ? I.starOn(18) : I.star(18)}</button><a class="wide" href="/title/${e.id}" aria-label="${esc(e.title)}: details and cast">
      <div class="thumb" style="--c:${bg};--f:${fg}"><span class="ph-title" style="font-size:16px">${esc(e.title)}</span>${imgTag(e.thumb)}${pct ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}</div>
      <div class="line"><span>${esc(e.title)}</span><span class="muted">${esc(left || '')}</span></div>${e.sub ? `<div class="muted" style="font-size:13px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(e.sub)}</div>` : ''}</a></div>`; }).join('')}</div></section>` : ''}
    ${f.pictures.length ? `<section class="stack"><h2 style="font-size:24px">Pictures</h2><div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px">${f.pictures.map((p, n) => `<button class="pic" data-pic="${n}" aria-label="View picture ${esc(p.name)}" style="aspect-ratio:1;border:none;padding:0;border-radius:10px;overflow:hidden;background:${bg};cursor:pointer;position:relative">${imgTag(p.thumb, p.name).replace('<img ', '<img style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover" ')}</button>`).join('')}</div></section>` : ''}
    ${!f.folders.length && !f.videos.length && !f.pictures.length ? `<div class="empty">This folder is empty.</div>` : ''}`;
}
function bindFolder(f) {
  if (!f) return;
  $$('[data-pic]').forEach((b) => b.onclick = () => viewPictures(f.pictures, +b.dataset.pic));
  $$('[data-social]').forEach((b) => b.onclick = () => openSocial(f.profile.links[+b.dataset.social].url));
  $('[data-editprofile]')?.addEventListener('click', () => editModelProfile(f));
}
// Picture viewer with zoom. The picture is the original file, and zooming resizes it (not a stretched snapshot),
// so the browser always draws it from the full-resolution original: sharp up to its real size on every device.
function viewPictures(list, i) {
  const d = document.createElement('div'); d.className = 'dialog pv'; d.style.cssText = 'background:#000;flex-direction:column;gap:10px;padding:max(10px,env(safe-area-inset-top)) 10px max(10px,env(safe-area-inset-bottom))';
  const prev = document.activeElement;
  let z = 1, x = 0, y = 0, fitW = 0, fitH = 0, img, stage, zl;
  const dpr = () => window.devicePixelRatio || 1;
  const realZ = () => img?.naturalWidth && fitW ? img.naturalWidth / (fitW * dpr()) : 1;   // zoom where one picture pixel = one screen pixel
  const MAXZ = () => Math.min(24, Math.max(4, realZ() * 2.5));
  const clamp = () => {
    const W = stage.clientWidth, H = stage.clientHeight, w = fitW * z, h = fitH * z;
    x = w <= W ? (W - w) / 2 : Math.min(0, Math.max(W - w, x));
    y = h <= H ? (H - h) / 2 : Math.min(0, Math.max(H - h, y));
  };
  const apply = () => {
    if (!img || !fitW) return; clamp();
    Object.assign(img.style, { width: fitW * z + 'px', height: fitH * z + 'px', left: x + 'px', top: y + 'px' });
    stage.style.cursor = z > 1.001 ? 'grab' : 'zoom-in';
    const real = img.naturalWidth ? Math.round(fitW * z * dpr() / img.naturalWidth * 100) : 0;
    zl.textContent = z <= 1.001 ? 'Fit' : real + '%';
    zl.title = real > 100 ? 'Past the picture’s real size: details can’t get sharper than the original' : '';
  };
  const fit = () => {
    if (!img?.naturalWidth) return;
    const W = stage.clientWidth, H = stage.clientHeight, r = Math.min(W / img.naturalWidth, H / img.naturalHeight, 1);
    fitW = img.naturalWidth * r; fitH = img.naturalHeight * r; z = 1; x = (W - fitW) / 2; y = (H - fitH) / 2; apply();
  };
  // zoom to scale nz, keeping the point (px,py) on the stage still
  const zoomAt = (nz, px, py) => {
    nz = Math.min(MAXZ(), Math.max(1, nz));
    const k = nz / z; x = px - (px - x) * k; y = py - (py - y) * k; z = nz; apply();
  };
  const center = () => [stage.clientWidth / 2, stage.clientHeight / 2];
  const draw = () => {
    const p = list[i];
    d.innerHTML = `<div class="row-h" style="width:100%;justify-content:space-between;color:#fff;flex-wrap:nowrap;gap:8px"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.name)} <span class="muted">${i + 1} of ${list.length}</span></span>
      <span class="row-h" style="gap:4px;flex-wrap:nowrap"><button class="iconbtn" data-zo aria-label="Zoom out" style="color:#fff;font-size:22px">−</button><button class="btn small" data-zr aria-label="Fit to screen" style="min-width:64px" data-zl>Fit</button><button class="iconbtn" data-zi aria-label="Zoom in" style="color:#fff;font-size:22px">+</button>
      <button class="iconbtn" data-x aria-label="Close" style="color:#fff">${I.plus(22).replace('<svg', '<svg style="transform:rotate(45deg)"')}</button></span></div>
      <div class="row-h" style="flex:1;width:100%;flex-wrap:nowrap;min-height:0;gap:6px"><button class="iconbtn hide-phone" data-p aria-label="Previous picture" style="color:#fff" ${i ? '' : 'disabled'}>${I.back(22)}</button>
      <div class="pv-stage" style="flex:1;align-self:stretch;min-width:0;position:relative;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none"><img alt="${esc(p.name)}" draggable="false" decoding="async" style="position:absolute;max-width:none;max-height:none;image-rendering:auto;-webkit-user-drag:none"></div>
      <button class="iconbtn hide-phone" data-n aria-label="Next picture" style="color:#fff;transform:scaleX(-1)" ${i < list.length - 1 ? '' : 'disabled'}>${I.back(22)}</button></div>`;
    stage = $('.pv-stage', d); img = $('img', stage); zl = $('[data-zl]', d); fitW = 0;
    img.onload = fit; img.src = p.full;
    if (img.complete && img.naturalWidth) fit();
    bindGestures(); $('[data-x]', d).focus();
  };
  // ----- mouse, touch and pen: drag to move, pinch / wheel / double-tap to zoom, swipe for next picture
  const pts = new Map(); let pinch0 = null, drag0 = null, swipe0 = null, lastTap = 0, moved = false;
  const local = (e) => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function bindGestures() {
    stage.onpointerdown = (e) => {
      stage.setPointerCapture?.(e.pointerId); pts.set(e.pointerId, local(e)); moved = false;
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = { dist: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], x, y }; drag0 = swipe0 = null; }
      else if (pts.size === 1) { const [px, py] = local(e); drag0 = { px, py, x, y }; swipe0 = z <= 1.001 ? { px, t: Date.now() } : null; if (z > 1.001) stage.style.cursor = 'grabbing'; }
    };
    stage.onpointermove = (e) => {
      if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, local(e));
      if (pinch0 && pts.size >= 2) {
        const [a, b] = [...pts.values()], dist = Math.hypot(a[0] - b[0], a[1] - b[1]), mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const nz = Math.min(MAXZ(), Math.max(1, pinch0.z * dist / pinch0.dist)), k = nz / pinch0.z;
        z = nz; x = mid[0] - (pinch0.mid[0] - pinch0.x) * k; y = mid[1] - (pinch0.mid[1] - pinch0.y) * k; moved = true; apply();
      } else if (drag0 && z > 1.001) {
        const [px, py] = local(e); x = drag0.x + px - drag0.px; y = drag0.y + py - drag0.py; if (Math.abs(px - drag0.px) + Math.abs(py - drag0.py) > 4) moved = true; apply();
      } else if (drag0) { const [px, py] = local(e); if (Math.abs(px - drag0.px) + Math.abs(py - drag0.py) > 8) moved = true; }
    };
    const up = (e) => {
      if (!pts.has(e.pointerId)) return;
      const end = local(e); pts.delete(e.pointerId);
      if (pts.size < 2) pinch0 = null;
      if (pts.size === 1) { const [q] = [...pts.values()]; drag0 = { px: q[0], py: q[1], x, y }; return; }
      if (swipe0 && !pinch0 && z <= 1.001) { const dx = end[0] - swipe0.px; if (Math.abs(dx) > 60 && Date.now() - swipe0.t < 800) { swipe0 = drag0 = null; return move(dx < 0 ? 1 : -1); } }
      drag0 = swipe0 = null; apply();
      if (!moved && e.type === 'pointerup') {   // double-tap / double-click: zoom in to real size there, or back to fit
        const now = Date.now();
        if (now - lastTap < 320) { lastTap = 0; z > 1.001 ? fit() : zoomAt(Math.max(2, realZ()), end[0], end[1]); }
        else lastTap = now;
      }
    };
    stage.onpointerup = up; stage.onpointercancel = up;
    stage.onwheel = (e) => { e.preventDefault(); const [px, py] = local(e); zoomAt(z * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0018)), px, py); };
  }
  const close = () => { d.remove(); document.removeEventListener('keydown', key, true); removeEventListener('resize', onResize); prev?.focus?.(); };
  const move = (k) => { const j = i + k; if (j >= 0 && j < list.length) { i = j; draw(); } };
  const onResize = () => { const keep = z; fit(); if (keep > 1) zoomAt(keep, ...center()); };
  const key = (e) => {
    const k = e.key, stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === 'Escape' || k === 'Backspace') { stop(); close(); }
    else if (k === '+' || k === '=') { stop(); zoomAt(z * 1.5, ...center()); }
    else if (k === '-' || k === '_') { stop(); zoomAt(z / 1.5, ...center()); }
    else if (k === '0') { stop(); fit(); }
    else if (z > 1.001 && k.startsWith('Arrow')) { stop(); const s = 80; if (k === 'ArrowLeft') x += s; if (k === 'ArrowRight') x -= s; if (k === 'ArrowUp') y += s; if (k === 'ArrowDown') y -= s; apply(); }
    else if (k === 'ArrowLeft') { stop(); move(-1); } else if (k === 'ArrowRight') { stop(); move(1); }
  };
  d.addEventListener('click', (e) => {
    if (e.target.closest('[data-x]') || e.target === d) close();
    else if (e.target.closest('[data-p]')) move(-1); else if (e.target.closest('[data-n]')) move(1);
    else if (e.target.closest('[data-zi]')) zoomAt(z * 1.5, ...center());
    else if (e.target.closest('[data-zo]')) zoomAt(z / 1.5, ...center());
    else if (e.target.closest('[data-zr]')) fit();
  });
  document.addEventListener('keydown', key, true); addEventListener('resize', onResize); document.body.append(d); draw();
}
on(/^\/app\/play\/(\w+)$/, (m) => go('/title/' + m[1]));
on(/^\/app\/social$/, () => { history.back(); });   // only seen outside the Android app
on(/^\/app\/update$/, () => { toast('Updates are checked inside the Lumenflix Android app'); go('/settings', true); });   // only seen if the Android app didn't take it
on(/^\/folder\/(\w+)$/, async (m) => {
  render(loading(), '');
  const f = await api('/api/folder/' + m[1]);
  const lib = (S.server.libraries || []).find((l) => l.name === f.lib);
  const crumbs = [lib ? `<a href="${libHref(lib)}">${esc(lib.name)}</a>` : '', ...f.crumbs.map((c, n) => n === f.crumbs.length - 1 ? `<span aria-current="page" style="color:var(--text)">${esc(c.name)}</span>` : `<a href="${c.root ? '/title/' + f.showId : '/folder/' + c.id}">${esc(c.name)}</a>`)].filter(Boolean).join('<span aria-hidden="true">›</span>');
  render(`<div class="wrap"><nav aria-label="Folder path" class="meta" style="font-size:15px">${crumbs}</nav>
    <div class="row-h" style="gap:20px"><h1 style="font-size:clamp(32px,4vw,52px);letter-spacing:-1px">${esc(f.name)}</h1><span class="muted">${esc(counts(f))}</span><span class="spacer"></span>
      ${f.firstVideo ? `<a class="btn primary" href="/watch/${f.firstVideo}">${I.play()}Play</a>` : ''}
      <button class="btn ${f.inList ? 'on' : ''}" data-fav="${f.id}" data-favbtn="1" aria-pressed="${!!f.inList}">${f.inList ? I.starOn(18) : I.star(18)}Favorite</button>
      <div class="rate" role="group" aria-label="Rate this folder">${[[-1, I.thumbDown(18), 'Not for me'], [1, I.thumbUp(18), 'I like this'], [2, I.heart(18), 'Love this']].map(([r, ic, l]) => `<button class="iconbtn ${f.myRating === r ? 'on' : ''}" data-frate="${r}" data-rid="${f.id}" aria-label="${l}" aria-pressed="${f.myRating === r}" title="${l}">${ic}</button>`).join('')}</div></div>
    ${folderBody(f)}</div>`, lib ? libHref(lib) : '', f.name);
  bindFolder(f);
});

let nextTV = null;
document.addEventListener('click', e => {
  if (!e.target.closest('[data-cast-list]')) return;
  nextTV = null;
  showScreens(navigator.userAgent.includes('LumenCastSettings'));
});

function showScreens(mirror, nativeCast, picker, onSend) {
  dialog(`<h2>Cast to TV</h2>
    <div class="stack" id="targets"></div>
    <form hidden><p id="selectedtv"></p><input aria-label="TV code" placeholder="6-digit TV code" inputmode="numeric" required pattern="[0-9]{6}" maxlength="6">
    <div class="row-h"><button class="btn primary">Connect</button><button type="button" class="btn" id="backtv">Back</button></div></form>
    <p role="status">Looking for screens…</p>
    <div class="row-h">${mirror ? '<button class="btn" id="mirror">Screen mirroring</button>' : nativeCast ? '<button class="btn" id="systemcast">Use system picker</button>' : ''}
    ${!onSend ? '<button class="btn" id="receive">Receive on this screen</button>' : ''}
    <button class="btn" data-close>Cancel</button></div>`, (box, close) => {
    const targets = $('#targets', box), form = $('form', box), input = $('input', box);
    const status = $('[role=status]', box);
    let selected, last, timer;
    $('#receive', box)?.addEventListener('click', () => { close(); go('/cast'); });
    $('#mirror', box)?.addEventListener('click', () => { close(); location.href = '/app/cast-settings'; });
    $('#systemcast', box)?.addEventListener('click', () => { close(); picker(); });
    async function discover() {
      if (!box.isConnected || selected) return;
      try {
        const { devices } = await api('/api/cast/devices');
        if (!box.isConnected || selected) return;
        status.textContent = devices.length ? (onSend ? 'Select a screen to continue on your TV.' : 'Choose a TV for the next video you play.') :
          'Searching your home network… Enable DLNA on the TV or use screen mirroring.';
        const snapshot = JSON.stringify(devices);
        if (snapshot !== last) {
          last = snapshot;
          targets.replaceChildren();
          for (const tv of devices) {
            const b = document.createElement('button');
            b.className = 'btn';
            b.textContent = tv.name + (tv.kind === 'DLNA' ? ' · DLNA' : tv.kind === 'system' ? ' · Try mirroring' : tv.locked ? ' · Code required' : ' · Connect');
            b.onclick = () => {
              if (tv.kind === 'system') {
                if (mirror) { close(); location.href = '/app/cast-settings'; }
                else if (nativeCast) { close(); picker(); }
                else toast('Use screen mirroring on your device or open a DLNA receiver on the TV.');
                return;
              }
              clearTimeout(timer);
              selected = tv;
              targets.hidden = true;
              if (!tv.locked) return send();
              $('#selectedtv', box).textContent = tv.name;
              form.hidden = false;
              status.textContent = 'Enter the code shown on this screen.';
              input.value = ''; input.focus();
            };
            targets.append(b);
          }
        }
      } catch (e) {
        if (selected) return;
        last = null; targets.replaceChildren();
        status.textContent = 'Cannot reach screens. Retrying…';
      }
      timer = setTimeout(discover, 2500);
    }
    function back() {
      selected = null; targets.hidden = false; form.hidden = true;
      timer = setTimeout(discover, 3000);
    }
    $('#backtv', box).onclick = back;
    form.onsubmit = e => { e.preventDefault(); send(); };
    async function send() {
      if (!selected || box.hasAttribute('aria-busy')) return;
      const choice = { target: selected.target, code: selected.locked ? input.value : undefined };
      if (!onSend) {
        nextTV = { choice, profile: S.me.id, until: Date.now() + 120000 };
        close();
        toast('Play a video within two minutes to cast to ' + selected.name);
        return;
      }
      box.setAttribute('aria-busy', 'true');
      $$('button', box).forEach(b => { b.disabled = true; });
      status.textContent = 'Connecting to ' + selected.name + '…';
      try {
        await onSend(choice);
        box.removeAttribute('aria-busy');
        close();
      } catch (err) {
        box.removeAttribute('aria-busy');
        $$('button', box).forEach(b => { b.disabled = false; });
        status.textContent = err.message;
        if (err.status === 403 && selected.locked) input.select();
        else back();
      }
    }
    discover();
  });
}

on(/^\/cast$/, async () => {
  const ua = navigator.userAgent;
  const model = /Silk|AFT/i.test(ua) ? 'Fire TV' : /Tizen|SMART-TV/i.test(ua) ? 'Samsung TV'
    : /Web0S|WebOS/i.test(ua) ? 'LG TV' : /Android TV/i.test(ua) ? 'Android TV' : 'Browser';
  const name = store.get('screenName', '') || model + ' ' + Math.floor(100 + Math.random() * 900);
  store.set('screenName', name);
  render(`<section class="wrap stack" style="text-align:center;align-items:center">
    <h1>Cast to this screen</h1>
    <p>In the ${esc(S.me.name)} profile, choose <b id="tvname"></b> from Cast to TV.</p>
    <strong id="tvcode" style="font-size:clamp(36px,8vw,96px);letter-spacing:.08em">…</strong>
    <p id="tvstatus" role="status">Connecting…</p>
    <div class="row-h"><button class="btn" id="locktv">Allow without a code</button>
    <button class="btn" id="renametv">Rename</button><a class="btn" href="/">Cancel</a></div>
    </section>`, '', 'Cast');
  const display = $('#tvcode'), status = $('#tvstatus'), lock = $('#locktv');
  let timer, screen, active = true, locked = true, generation = 0;
  function leave() {
    generation++;
    clearTimeout(timer);
    if (screen) post('/api/cast/screen', { ...screen, leave: true }).catch(() => {});
    screen = null;
  }
  cleanups.push(() => { active = false; leave(); });
  function register() {
    leave();
    $('#tvname').textContent = store.get('screenName', name);
    display.textContent = '…';
    lock.textContent = locked ? 'Allow without a code' : 'Require code';
    waitForVideo(generation);
  }
  lock.onclick = () => { locked = !locked; register(); };
  $('#renametv').onclick = () => {
    const label = window.prompt('Screen name', $('#tvname').textContent)?.trim();
    if (label) { store.set('screenName', label.slice(0, 40)); register(); }
  };
  async function waitForVideo(version) {
    try {
      const result = await post('/api/cast/screen', screen || { name: $('#tvname').textContent, locked });
      if (!active || generation !== version) return;
      if (result.id) {
        const item = await api('/api/item/' + encodeURIComponent(result.id));
        if (!active || generation !== version) return;
        if (result.ticket) await post('/api/cast/screen', { ...screen, ack: result.ticket });
        if (!active || generation !== version) return;
        screen = null;
        history.replaceState({}, '', '/watch/' + encodeURIComponent(result.id) + '?from=chosen&t=' + result.t);
        cleanup();
        nextTV = null;
        return mountPlayer(item, result.t, 'chosen');
      }
      if (!screen) screen = result;
      display.textContent = locked ? screen.code : 'No code needed';
      status.textContent = 'Ready for one video for five minutes. Keep this page open.';
      timer = setTimeout(() => waitForVideo(version), 1250);
    } catch (e) {
      if (!active || generation !== version) return;
      display.textContent = '—';
      if (e.status === 410) {
        locked = true;
        status.textContent = 'Session ended. Renewing with a code…';
        timer = setTimeout(register, 1500);
      } else {
        status.textContent = 'Connection interrupted. Retrying…';
        timer = setTimeout(() => waitForVideo(version), 2000);
      }
    }
  }
  register();
});

// ---------- player ----------
on(/^\/watch\/(\w+)$/, async (m, q) => { cleanup(); const it = await api('/api/item/' + m[1]); mountPlayer(it, +(q.get('t') || 0), q.get('from')); });
on(/^\/live\/(\d+)$/, async (m) => { cleanup(); const ch = (await api('/api/live'))[+m[1]]; if (!ch) return go('/new', true); mountPlayer({ id: 'live' + m[1], live: true, title: ch.name, liveIdx: +m[1], audio: [], subs: [], playback: { mode: 'live' } }, 0); });

function mountPlayer(it, startT, from) {
  document.title = `${it.type === 'episode' ? it.showTitle : it.title} · Lumenflix`;
  const plan = it.playback || { mode: 'direct' };
  const P = { repeat: 'off', mode: plan.mode === 'convert' ? 'convert' : plan.mode === 'remux' ? 'remux' : plan.mode === 'live' ? 'live' : 'direct', audio: 0, offset: 0, sub: null, speed: 1, ended: false, upnextShown: false };
  // A phone-ready copy (made in the background, see Settings › Playback) beats converting while you watch, and beats
  // pulling a 4K original through the remote link.
  const viaRemote = !!S.server.security?.remote;
  if (it.ready && !it.live && !it.vr?.label && (P.mode === 'convert' || (viaRemote && ((it.video?.w || 0) > 1920 || P.mode !== 'direct')))) P.mode = 'ready';
  const dur = () => it.duration || ((P.mode === 'direct' || P.mode === 'ready') && isFinite(v.duration) ? v.duration : 0);
  const now = () => P.offset + (v.currentTime || 0);
  const title = it.type === 'episode' ? it.showTitle : it.title;
  const sub = it.private ? it.title : it.type === 'episode' ? `${epCode(it)} · ${it.title}` : it.live ? 'Live TV' : [it.year, it.type === 'video' ? it.album : ''].filter(Boolean).join(' · ');
  const mirror = navigator.userAgent.includes('LumenCastSettings');
  const nativeCast = 'remote' in HTMLMediaElement.prototype || 'webkitShowPlaybackTargetPicker' in HTMLMediaElement.prototype;
  app.innerHTML = `<div class="player" id="pl" tabindex="-1">
    <video id="v" playsinline preload="auto" crossorigin="use-credentials"></video>
    <div class="ui">
      <div class="shade-t"></div><div class="shade-b"></div>
      <div class="ptop"><button class="pib" id="pback" aria-label="Back">${I.back(26)}</button>
        <div class="ptitle"><b>${esc(title)}</b><span class="soft" style="font-size:15px">${esc(sub)}</span></div>
        ${it.live ? '' : (() => { const fid = it.type === 'episode' && !it.private ? it.showId : it.id, on = it.type === 'episode' && !it.private ? it.showInList : it.inList; return `<button class="pib ${on ? 'on' : ''}" data-fav="${fid}" aria-pressed="${!!on}" aria-label="Favorite" title="Favorite">${on ? I.starOn(24) : I.star(24)}</button>`; })()}
        <button class="ppill" id="pzoom" hidden aria-label="Reset zoom"></button><span class="chipinfo hide-phone" id="pmode"></span></div>
      <button class="skip" id="skip" hidden>Skip intro</button>
      <div class="upnext" id="upnext" hidden></div>
      <div class="popover" id="pop" hidden></div>
      <div class="pbot">
        ${it.live ? '' : `<div class="seek"><div class="tp" id="tp" hidden aria-hidden="true"><img alt=""><span></span></div><input type="range" id="seek" min="0" max="1" step="1" value="0" aria-label="Seek"><span id="ptime">0:00</span></div>`}
        <div class="pctrl">
          <button class="pib" id="pplay" aria-label="Play">${I.play(24)}</button>
          ${it.live ? '' : `<button class="pib" id="prew" aria-label="Back 10 seconds">${I.rew(26)}</button><button class="pib" id="pfwd" aria-label="Forward 10 seconds">${I.fwd(26)}</button>`}
          <button class="pib only-touch" id="plock" aria-label="Lock screen" title="Lock the screen (stops accidental taps)">${I.lock(24)}</button>
          <span class="pvol"><button class="pib" id="pmute" aria-label="Mute">${I.vol(26)}</button><input type="range" id="pvolr" min="0" max="200" step="5" value="100" aria-label="Volume" title="Volume (↑ ↓ keys). Past 100% boosts quiet videos."><span class="pvoll hide-phone" id="pvoll">100%</span></span>
          <span class="spacer"></span>
          ${it.live ? '' : `<button class="ppill hide-phone" id="pmoment">${I.mark(18)}Save moment</button><button class="ppill" id="prepeat" aria-label="Repeat: off" title="Repeat: off › once › always">${I.repeat(18)}<span>Repeat</span></button><button class="ppill" id="pspeed" aria-label="Playback speed">1×</button>`}
          ${it.type === 'episode' ? `<button class="pib" id="peps" aria-label="${it.private ? 'All videos in this folder' : 'Episodes'}">${I.eps(26)}</button>` : ''}
          ${it.live ? '' : `<button class="pib" id="pcc" aria-label="Audio and subtitles">${I.cc(26)}</button>`}
          ${it.nextEpisode ? `<button class="pib" id="pnext" aria-label="${it.private ? 'Next video' : 'Next episode'}">${I.next(26)}</button>` : ''}
          ${!it.live || nativeCast || mirror ? `<button class="pib" id="pcast" aria-label="Cast to TV">${I.cast(24)}</button>` : ''}
          ${document.pictureInPictureEnabled ? `<button class="pib hide-phone" id="ppip" aria-label="Picture in picture">${I.pip(24)}</button>` : ''}
          ${it.live ? '' : `<button class="pib" id="pmore" aria-label="More options">${I.more(24)}</button>`}
          <button class="ppill" id="pxr" hidden>${I.headset(18)}VR headset</button><button class="pib" id="pview" aria-label="Zoom, 3D and VR view">${I.glasses(26)}</button>
          <button class="pib" id="pfull" aria-label="Full screen">${I.full(24)}</button>
        </div></div></div></div>`;
  const pl = $('#pl'), v = $('#v'), seek = $('#seek');
  const modeText = () => ({ ready: 'Phone-ready copy · no converting', direct: 'Direct play · no converting', remux: plan.why === 'container' && it.audio?.[P.audio]?.codec === 'aac' ? 'Repackaged for this browser · picture and sound unchanged' : 'Playing with converted sound', convert: S.server.convert?.hw ? `Your NAS is converting this video on its ${S.server.convert.engine.replace(/^Rockchip |^Intel /, '')}` : 'Your NAS is converting this video on its processor (slower)' + (S.me?.admin ? ' · Settings › Playback shows why' : ''), live: 'Live' }[P.mode]);
  // subtitles: we load VTT ourselves so cue times can be shifted when playing a converted stream
  let subCues = [];
  const track = v.addTextTrack('subtitles', 'Subtitles', 'en'); track.mode = 'hidden';
  function applyCues() {
    for (const c of [...(track.cues || [])]) track.removeCue(c);
    if (!P.sub) { track.mode = 'disabled'; return; }
    for (const c of subCues) { const s = c.s - P.offset, e = c.e - P.offset; if (e > 0) { try { track.addCue(new VTTCue(Math.max(0, s), e, c.t)); } catch {} } }
    track.mode = vv ? 'hidden' : 'showing';
  }
  async function setSub(key, quiet) {
    P.sub = key; subCues = [];
    if (key) {
      try {
        const txt = await (await fetch(`/subs/${it.id}/${key}.vtt`, { credentials: 'same-origin' })).text();
        const tc = (s) => { const p = s.trim().split(':').map(parseFloat); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; };
        for (const block of txt.replace(/\r/g, '').split(/\n\n+/)) {
          const lines = block.split('\n'); const i = lines.findIndex((l) => l.includes('-->')); if (i < 0) continue;
          const [a, b] = lines[i].split('-->'); subCues.push({ s: tc(a), e: tc(b.split(' ').filter(Boolean)[0]), t: lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, '') });
        }
      } catch { toast('Couldn’t load those subtitles'); P.sub = null; }
    }
    applyCues();
    if (!quiet) api('/api/prefs', { method: 'PUT', body: { subLang: key ? (it.subs.find((s) => s.key === key && !s.forced)?.lang || '') : '' } }).catch(() => {});
  }
  // Safari / iPhone / iPad: converted video arrives as HLS (Apple's streaming format) instead of one long stream
  const useHLS = /Apple/.test(navigator.vendor || '') && !!v.canPlayType('application/vnd.apple.mpegurl');
  let hlsSid = null, hlsSeq = 0;
  function startHLSPlay(url, body) {
    const my = ++hlsSeq;
    $('#pmode').textContent = 'Preparing video…';
    post(url, body).then((r) => {
      if (my !== hlsSeq) return;
      hlsSid = r.url.split('/')[2]; v.src = r.url; v.playbackRate = P.speed; v.play().catch(() => {}); $('#pmode').textContent = modeText();
    }).catch((e) => { if (my === hlsSeq) cantPlay(e.message); });
  }
  const stopHLS = () => { if (hlsSid) fetch(`/hls/${hlsSid}/stop`, { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'X-Lumenflix': '1' } }).catch(() => {}); hlsSid = null; };
  function load(t) {
    P.ended = false;
    if (P.mode === 'live') { P.offset = 0; if (useHLS) startHLSPlay(`/live/${it.liveIdx}/hls`, {}); else v.src = `/live/${it.liveIdx}`; }
    else if (P.mode === 'direct' || P.mode === 'ready') { P.offset = 0; v.src = `/stream/${it.id}${P.mode === 'ready' ? '/ready' : ''}`; if (t) v.addEventListener('loadedmetadata', () => { v.currentTime = t; }, { once: true }); }
    else {
      // Converted sound: the stream starts at the picture's keyframe just before t (the server says where), so
      // sound and picture start together and the clock stays right.
      const begin = (o) => {
        P.offset = o;
        if (useHLS) startHLSPlay(`/stream/${it.id}/hls`, { t: o, a: P.audio, full: P.mode === 'convert', w: convW(), ac: surround() });
        else v.src = `/stream/${it.id}/convert?t=${o}&a=${P.audio}&ac=${surround()}${P.mode === 'convert' ? '&full=1&w=' + convW() : ''}`;
        v.playbackRate = P.speed; v.play().catch(() => {}); applyCues();
      };
      const want = Math.max(0, t || 0);
      if (P.mode === 'remux' && want > 1) fetch(`/api/seekpoint/${it.id}?t=${want}`, { credentials: 'same-origin' }).then((r) => r.json()).then((j) => begin(Number.isFinite(+j.t) ? +j.t : Math.floor(want))).catch(() => begin(Math.floor(want)));
      else begin(Math.floor(want));
      $('#pmode').textContent = modeText(); return;
    }
    v.playbackRate = P.speed;
    v.play().catch(() => {}); applyCues(); $('#pmode').textContent = modeText();
  }
  function seekTo(t) {
    t = Math.max(0, Math.min(dur() ? dur() - 1 : t, t));
    if (P.mode === 'direct' || P.mode === 'ready') v.currentTime = t; else if (P.mode !== 'live') load(t);
  }
  // ---- when a file won't play: check what this browser supports, then try each fallback in turn ----
  const tried = new Set();
  const conv = () => S.server.convert || {};
  // In the Android app (1.13+), files the browser engine can't play go to the app's own player, which uses the
  // phone's video hardware: full quality, no conversion. VR/3D stay here (they need Lumenflix's VR viewer).
  const appV = +((navigator.userAgent.match(/LumenflixApp\/1\.(\d+)/) || [])[1] || 0);
  const nativeOK = appV >= 13 && !it.live && !it.vr?.label;
  // Use the in-app decoder before opening a relay stream or applying a browser-only conversion plan.
  const nativeFirst = nativeOK && ((appV >= 33 && conv().full && it.video?.w > 854) || S.server.security?.remote || P.mode !== 'direct' || plan.warn);
  let handedOff = false;
  function playInApp(t) {
    if (handedOff) return 'native'; handedOff = true;
    (P.sysPause = Date.now(), v.pause()); v.removeAttribute('src'); try { v.load(); } catch {}
    // Android may suspend JS immediately. A reload on return must not launch the movie again.
    const back = it.private && it.folderId ? '/folder/' + it.folderId : '/title/' + (it.showId || it.id);
    history.replaceState({}, '', back);
    const readyApp = !!it.ready && (viaRemote || P.mode === 'ready');   // the app plays the light copy over the remote link
    location.href = `/app/play/${it.id}?t=${Math.floor(t || 0)}&dur=${Math.round(dur() || 0)}&title=${encodeURIComponent(it.title || '')}&size=${readyApp ? it.ready.size : it.size || 0}&width=${readyApp ? it.ready.w : it.video?.w || 0}${readyApp ? '&ready=1' : ''}&remux=${conv().remux ? 1 : 0}&conv=${conv().full ? 1 : 0}${P.sub ? '&sub=' + P.sub : ''}`;
    setTimeout(() => { if (pl.isConnected && location.pathname === back) route(); }, 400);
    return 'native';
  }
  const details = () => [(it.container || '').toUpperCase(), it.video ? `${(it.video.codec || '').toUpperCase()}${it.video.level ? ' level ' + (it.video.codec === 'h264' ? (it.video.level / 10).toFixed(1) : it.video.codec === 'hevc' ? (it.video.level / 30).toFixed(1) : it.video.level) : ''}${it.video.bits > 8 ? ' 10-bit' : ''}${it.video.w ? ` ${it.video.w}×${it.video.h}` : ''}${it.video.fps ? ' ' + it.video.fps + 'fps' : ''}` : '', it.vr?.label || '', it.audio?.[0] ? `${(it.audio[0].codec || '').toUpperCase()} sound` : ''].filter(Boolean).join(' · ');
  // Can this browser decode the picture at its real size? (VR files are often 5760×2880 or 8K, beyond many PC decoders)
  let sizeOK = true;
  async function checkSize() {
    const vd = it.video; if (!vd?.codec || !vd.w || it.live || !navigator.mediaCapabilities) return;
    const b = vd.bits > 8, px = vd.w * vd.h;
    const lvl = px > 4096 * 2304 ? '3C' : px > 1920 * 1088 ? '33' : '28';
    const str = { h264: (b ? 'avc1.6E00' : 'avc1.6400') + lvl, hevc: `hvc1.${b ? 2 : 1}.${b ? 4 : 6}.L${px > 4096 * 2304 ? 183 : 153}.B0`, vp9: b ? 'vp09.02.51.10' : 'vp09.00.51.08', av1: b ? 'av01.0.16M.10' : 'av01.0.16M.08' }[vd.codec];
    if (!str) return;
    try {
      const r = await navigator.mediaCapabilities.decodingInfo({ type: 'file', video: { contentType: `video/${vd.codec === 'vp9' ? 'webm' : 'mp4'}; codecs="${str}"`, width: vd.w, height: vd.h, bitrate: 40e6, framerate: vd.fps || 30 } });
      sizeOK = !!r.supported;
    } catch {}
  }
  const tooBig = () => `Its picture is ${it.video.w}×${it.video.h}, bigger than this browser can decode in ${(it.video.codec || '').toUpperCase()}. ${it.vr?.label ? 'VR headsets (for example the Quest browser on the secure address) usually can. ' : ''}`;
  // Converted picture size: full HD at home, 720p through the remote link (steadier there); VR always as big as possible
  const convW = () => (it.vr?.label ? 3840 : /ugdocker\.link$|\.ug\.link$/i.test(location.hostname) ? 1280 : 1920);
  // Dolby Digital / Dolby Digital Plus: if this device plays them, the NAS passes surround sound through untouched
  const surround = () => ['ac3', 'eac3'].filter((c) => { const t = `audio/mp4; codecs="${c === 'ac3' ? 'ac-3' : 'ec-3'}"`; try { return !!window.MediaSource?.isTypeSupported?.(t) || document.createElement('audio').canPlayType(t) !== ''; } catch { return false; } }).join(',');
  function browserCanPlayVideo() {
    if (!sizeOK) return false;
    const c = it.video?.codec; if (!c || it.live) return true;
    const b = it.video.bits > 8;
    const str = { h264: b ? 'avc1.6E0028' : 'avc1.640028', hevc: b ? 'hvc1.2.4.L120.90' : 'hvc1.1.6.L120.90', vp9: b ? 'vp09.02.40.10' : 'vp09.00.40.08', av1: b ? 'av01.0.08M.10' : 'av01.0.08M.08', vp8: 'vp8' }[c];
    if (!str) return false;                                   // MPEG-4/DivX, WMV, MPEG-2…: no browser plays these
    const type = `video/${c === 'vp8' || c === 'vp9' ? 'webm' : 'mp4'}; codecs="${str}"`;
    try { if (window.MediaSource?.isTypeSupported?.(type)) return true; } catch {}
    return document.createElement('video').canPlayType(type) !== '';
  }
  function cantPlay(reason) {
    const admin = S.me.admin && S.server.hasFfmpeg && !conv().full;
    (P.sysPause = Date.now(), v.pause());
    let m = $('.msg', pl); if (!m) { m = document.createElement('div'); m.className = 'msg'; pl.append(m); }
    m.innerHTML = `<b style="font-size:18px">This video can’t play in this browser</b><p style="margin:0">${esc(reason)}</p>${details() ? `<p class="muted" style="margin:0;font-size:13px">File: ${esc(details())}${lastErr ? ` · Tried: ${esc(lastErr.tried.map((t) => ({ direct: 'as-is', remux: 'converted sound', convert: 'converted video' }[t] || t)).join(', '))} · Browser error ${lastErr.code ?? '?'} (${esc({ 1: 'stopped', 2: 'network', 3: 'decoding', 4: 'not supported' }[lastErr.code] || 'unknown')})` : ''}</p>` : ''}
      <div class="row-h" style="justify-content:center">${nativeOK ? '<button class="btn primary" id="mnative">Play in the app’s player</button>' : ''}${admin ? '<button class="btn primary" id="mconv">Turn on video conversion and play</button>' : ''}<a class="btn" href="/stream/${it.id}?dl=1" download>Download file</a><button class="btn" id="mback">Go back</button></div>
      ${admin ? `<p class="muted" style="margin:0;font-size:13px">Conversion makes ${it.vr?.label ? 'a lower-resolution VR copy' : 'a 720p copy'} while you watch${S.server.convert?.hw ? ', using the NAS’s video chip, one video at a time.' : '. It uses more of the NAS’s processor, one video at a time.'} You can turn it off again in Settings.</p>` : !S.me.admin && S.server.hasFfmpeg && !conv().full ? '<p class="muted" style="margin:0;font-size:13px">Ask an admin to turn on video conversion in Settings.</p>' : ''}`;
    $('#mback').onclick = exit;
    $('#mnative')?.addEventListener('click', () => playInApp(now()));
    $('#mconv')?.addEventListener('click', async () => {
      try { await api('/api/settings', { method: 'PUT', body: { allowFullConvert: true } }); } catch (e) { return toast(e.message); }
      S.server.convert = { ...conv(), full: true }; m.remove(); P.mode = 'convert'; tried.clear(); load(now()); toast('Converting while you watch…');
    });
  }
  // Can the file be fetched in pieces? Browsers need that to play (and seek in) big files.
  let lastErr = null;
  async function checkConnection() {
    const relay = /ugdocker\.link$|\.ugreen|quickconnect/i.test(location.hostname);
    try {
      const ac = new AbortController(); const tmo = setTimeout(() => ac.abort(), 8000);
      const r = await fetch(`/stream/${it.id}`, { headers: { Range: 'bytes=0-1' }, signal: ac.signal, credentials: 'same-origin' });
      const type = r.headers.get('content-type') || ''; ac.abort(); clearTimeout(tmo);
      if (r.status === 206 && type.startsWith('video')) return null;   // fine: not a connection problem
      if (r.status === 200) return `The connection${relay ? ' through the remote link' : ''} sends the whole file at once instead of in pieces, so the browser can\u2019t play it. ${relay ? 'Try your home address (http://NAS-IP:8787), or a VPN, for big files.' : ''}`;
      if (r.status === 401) return 'You were signed out. Reload the page and sign in again.';
      return `The connection${relay ? ' through the remote link' : ''} answered with an error (${r.status}${type && !type.startsWith('video') ? ', not a video' : ''}). ${relay ? 'Try your home address (http://NAS-IP:8787).' : ''}`;
    } catch { return `The connection${relay ? ' through the remote link' : ''} timed out while starting the video.${relay ? ' Big files may be too much for it; try your home address (http://NAS-IP:8787).' : ''}`; }
  }
  async function serverReason(url) {   // a conversion that failed usually answered with a reason (busy, turned off…)
    try { const ac = new AbortController(); const r = await fetch(url, { signal: ac.signal, credentials: 'same-origin' }); ac.abort(); if (!r.ok) { const j = await r.json().catch(() => null); return j?.error || null; } } catch {}
    return null;
  }
  v.addEventListener('error', async () => {
    if (it.live) return cantPlay('The live channel stopped or couldn’t be converted.');
    if (handedOff || !pl.isConnected) return;
    if (nativeOK) return playInApp(now() || startT);
    if (v.error?.code === 2) return cantPlay('The connection was interrupted. Check your connection and retry.');
    tried.add(P.mode);
    if (it.ready && !tried.has('ready')) { P.mode = 'ready'; toast('Playing the phone-ready copy…'); return load(now()); }
    const videoOK = browserCanPlayVideo();
    if (!tried.has('remux') && videoOK && conv().remux && P.mode === 'direct') { P.mode = 'remux'; toast('Switching to converted sound…'); return load(now()); }
    if (!tried.has('convert') && conv().full) { P.mode = 'convert'; toast('Converting this video while you watch…'); return load(now()); }
    const why = (P.mode !== 'direct' && P.mode !== 'ready' ? await serverReason(v.currentSrc || v.src) : null) || (videoOK ? await checkConnection() : null);
    lastErr = { code: v.error?.code, tried: [...tried] };
    cantPlay(why || (!sizeOK ? tooBig() : !videoOK ? `Its picture is in a format this browser doesn’t support${it.video?.codec === 'hevc' ? ' (HEVC/H.265 — Safari, Edge with the HEVC extension, and most TVs and phones can play it)' : ''}.` : !S.server.hasFfmpeg ? 'The server has no ffmpeg to convert it.' : 'The file may be damaged, or the browser doesn’t support how it’s packaged.'));
  });
  const showMsg = (t) => cantPlay(t);
  // Safety net: sound plays but no picture arrives (the browser silently skipped an unsupported video track)
  v.addEventListener('playing', () => setTimeout(() => {
    if (!it.live && it.video && !v.paused && v.readyState >= 2 && v.videoWidth === 0 && !$('.msg', pl)) {
      if (nativeOK) return playInApp(now());
      tried.add(P.mode); if (P.mode !== 'convert') tried.add('remux');
      if (!tried.has('convert') && conv().full) { P.mode = 'convert'; toast('No picture in this browser, converting the video…'); load(now()); }
      else { (P.sysPause = Date.now(), v.pause()); cantPlay(`Its picture is in a format this browser doesn\u2019t support${it.video?.codec === 'hevc' ? ' (HEVC/H.265 \u2014 Safari, Edge with the HEVC extension, and most TVs and phones can play it)' : ''}.`); }
    }
  }, 2000));
  const precheck = (t) => {
    if (!it.live && P.mode !== 'convert' && P.mode !== 'ready' && !browserCanPlayVideo() && it.ready) { P.mode = 'ready'; tried.add('direct'); return; }
    if (!it.live && P.mode !== 'convert' && P.mode !== 'ready' && !browserCanPlayVideo()) {
    if (nativeOK) return playInApp(t);
    tried.add('direct'); tried.add('remux');
    if (conv().full) { P.mode = 'convert'; setTimeout(() => toast('This browser can’t play this video’s format, so the server is converting it.'), 300); }
    else setTimeout(() => cantPlay(!sizeOK ? tooBig() : `Its picture is in a format this browser doesn’t support${it.video?.codec === 'hevc' ? ' (HEVC/H.265 — Safari, Edge with the HEVC extension, and most TVs and phones can play it)' : ''}.`), 50);
  }  };

  // progress reporting (every 10s, on pause, on leave)
  let lastSent = 0, sentToTV = false;
  v.addEventListener('playing', () => { sentToTV = false; });
  const report = (force) => { if (handedOff || sentToTV || it.live || !dur()) return; const t = now(); if (!force && Math.abs(t - lastSent) < 10) return; lastSent = t; const b = JSON.stringify({ id: it.id, pos: t, dur: dur() }); fetch('/api/progress', { method: 'POST', body: b, keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Lumenflix': '1' } }).catch(() => {}); };
  v.addEventListener('pause', () => { report(true); $('#pplay').innerHTML = I.play(24); $('#pplay').setAttribute('aria-label', 'Play'); pl.classList.remove('idle'); });
  // Intermission: a paused film raises the house lights halfway and shows where you are and when it would end.
  let interT = 0;
  const inter = document.createElement('div'); inter.className = 'intermission'; inter.hidden = true; pl.append(inter);
  const hideInter = () => { clearTimeout(interT); if (!inter.hidden) { inter.classList.remove('on'); setTimeout(() => { if (!inter.classList.contains('on')) inter.hidden = true; }, 450); } };
  const showInter = () => {
    if (it.live || P.ended || !v.paused || v.seeking || !(now() > 1) || Date.now() - (P.sysPause || 0) < 2500 || document.visibilityState !== 'visible' || !$('#pl')) return;
    const d = dur(), t = now(), left = d ? Math.max(0, d - t) : 0;
    const ends = left ? new Date(Date.now() + left * 1000 / (v.playbackRate || 1)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
    inter.innerHTML = `<div class="curtain l" aria-hidden="true"></div><div class="curtain r" aria-hidden="true"></div><div class="valance" aria-hidden="true"></div>
      <div class="ibox" role="dialog" aria-label="Intermission"><span class="eyebrow">Intermission</span><h2>${esc(title)}</h2>
      <p>${esc([`Paused at ${fmtT(t)}`, sub, left ? `${fmtT(left)} to go, ends around ${ends}` : ''].filter(Boolean).join(' · '))}</p>
      <div class="row-h"><button class="btn primary" data-i="seat">${I.play()}Back to your seat</button><button class="btn" data-i="replay">Replay last 30 s</button><button class="btn ghost" data-i="leave">Leave and save my seat</button></div></div>`;
    inter.hidden = false; requestAnimationFrame(() => inter.classList.add('on'));
    $('[data-i="seat"]', inter).focus();
  };
  inter.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]'); e.stopPropagation();
    if (!b) { v.play().catch(() => {}); return; }                          // a tap on the curtains also resumes
    if (b.dataset.i === 'seat') v.play().catch(() => {});
    else if (b.dataset.i === 'replay') { hideInter(); if (P.mode === 'direct' || P.mode === 'ready') { v.currentTime = Math.max(0, v.currentTime - 30); v.play().catch(() => {}); } else { seekTo(Math.max(0, now() - 30)); } }
    else if (b.dataset.i === 'leave') exit();
  });
  v.addEventListener('pause', () => { clearTimeout(interT); interT = setTimeout(showInter, 1600); });
  ['play', 'seeking', 'emptied'].forEach((ev) => v.addEventListener(ev, hideInter));
  cleanups.push(() => clearTimeout(interT));
  v.addEventListener('play', () => { $('#pplay').innerHTML = I.pause(26); $('#pplay').setAttribute('aria-label', 'Pause'); poke(); });
  v.addEventListener('timeupdate', () => {
    const t = now(), d = dur();
    if (seek && d) { seek.max = Math.floor(d); if (document.activeElement !== seek) seek.value = Math.floor(t); $('#ptime').textContent = `${fmtT(d - t)} left`; }
    report(false);
    const intro = it.intro; const sk = $('#skip');
    if (sk) sk.hidden = !(intro && intro.introEnd > intro.introStart && t >= intro.introStart && t < intro.introEnd - 1);
    if (it.nextEpisode && d && d - t < 25 && !P.upnextShown && P.repeat === 'off' && P.sleep !== 'ep') showUpNext();
  });
  v.addEventListener('ended', () => {
    P.ended = true; report(true);
    if (P.sleep === 'ep') { sleepNow(); return; }
    if (P.repeat !== 'off') {
      if (P.repeat === 'once') setRepeat('off');
      toast(P.repeat === 'loop' ? 'Playing again (repeat always)' : 'Playing one more time');
      if (P.mode === 'direct' || P.mode === 'ready') { v.currentTime = 0; v.play().catch(() => {}); } else load(0);
      return;
    }
    if (it.nextEpisode) showUpNext(true);
  });
  // Repeat: off → once (one more time) → always (loop)
  function setRepeat(r) {
    P.repeat = r; const b = $('#prepeat'); if (!b) return;
    const label = { off: 'Repeat', once: 'Repeat once', loop: 'Repeat always' }[r];
    $('span', b).textContent = label; b.classList.toggle('on', r !== 'off');
    b.setAttribute('aria-label', 'Repeat: ' + { off: 'off', once: 'once', loop: 'always' }[r]);
    b.style.cssText = r !== 'off' ? 'border-color:var(--accent);color:var(--accent)' : '';
  }
  if ($('#prepeat')) $('#prepeat').onclick = () => { const n = { off: 'once', once: 'loop', loop: 'off' }[P.repeat]; setRepeat(n); toast({ off: 'Repeat off', once: 'Will play one more time', loop: 'Will repeat until you turn it off' }[n]); if (n !== 'off') { clearInterval(countdown); const u = $('#upnext'); if (u) u.hidden = true; } };
  let countdown;
  function showUpNext(atEnd) {
    P.upnextShown = true; const n = it.nextEpisode; const box = $('#upnext');
    const auto = S.prefs.autoplayNext !== false; let left = 10;
    box.hidden = false;
    const draw = () => { box.innerHTML = `<span class="muted" style="font-size:13px;font-weight:600;letter-spacing:1px">UP NEXT</span><b style="font-size:17px">${it.private ? '' : `S${n.season} · E${n.episode} · `}${esc(n.title)}</b><div class="row-h"><button class="btn primary small" id="unplay">${I.play(14)}${auto && atEnd ? `Play in ${left}` : 'Play now'}</button><button class="btn small" id="unhide">Hide</button></div>`; $('#unplay').onclick = playNext; $('#unhide').onclick = () => { clearInterval(countdown); box.hidden = true; }; };
    draw();
    if (auto && atEnd) { clearInterval(countdown); countdown = setInterval(() => { left--; if (left <= 0) { clearInterval(countdown); playNext(); } else draw(); }, 1000); }
  }
  const playNext = () => { clearInterval(countdown); report(true); go(`/watch/${it.nextEpisode.id}`, true); };
  // controls
  const exit = () => { report(true); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); history.length > 1 ? history.back() : go(it.type === 'episode' ? '/title/' + it.showId : '/title/' + it.id); };
  $('#pback').onclick = exit;
  $('#pplay').onclick = () => v.paused ? v.play() : v.pause();
  $('#prew') && ($('#prew').onclick = () => seekTo(now() - 10));
  $('#pfwd') && ($('#pfwd').onclick = () => seekTo(now() + 10));
  // ----- volume: 0–100% is the video's own volume; 100–200% boosts quiet videos (not on iPhone/iPad, which only use the side buttons)
  const volR = $('#pvolr'), volL = $('#pvoll');
  let vol = Math.max(0, Math.min(200, +(store.get('vol', 100)))), boost = null;
  const canSetVolume = (() => { try { const o = v.volume; v.volume = 0.5; const ok = v.volume === 0.5; v.volume = o; return ok; } catch { return false; } })();
  const canBoost = canSetVolume && !useHLS && !!(window.AudioContext || window.webkitAudioContext);
  if (!canSetVolume) { volR.hidden = true; volL.hidden = true; }
  if (!canBoost) volR.max = 100;
  const applyVol = (show) => {
    vol = Math.max(0, Math.min(canBoost ? 200 : 100, vol));
    v.volume = Math.min(1, vol / 100);
    if (vol > 100 && canBoost && !boost) {
      try { const Ctx = window.AudioContext || window.webkitAudioContext, ctx = new Ctx(), src = ctx.createMediaElementSource(v), g = ctx.createGain(); src.connect(g).connect(ctx.destination); boost = { ctx, g }; } catch { boost = { failed: true }; }
    }
    if (boost?.g) { boost.g.gain.value = Math.max(1, vol / 100); if (boost.ctx.state === 'suspended') boost.ctx.resume().catch(() => {}); }
    volR.value = vol; volL.textContent = v.muted ? 'Muted' : vol + '%';
    volR.style.setProperty('--p', (vol / volR.max * 100) + '%');
    $('#pmute').innerHTML = v.muted || vol === 0 ? I.mute(26) : I.vol(26);
    $('#pmute').setAttribute('aria-label', v.muted ? 'Unmute' : 'Mute');
    store.set('vol', vol);   // the level is remembered; mute isn't (a new video never starts silent by surprise)
    if (show) osd(v.muted ? 'Muted' : `Volume ${vol}%`);
  };
  const osd = (t) => { let o = $('#posd', pl); if (!o) { o = document.createElement('div'); o.id = 'posd'; o.className = 'posd'; pl.append(o); } o.textContent = t; o.hidden = false; clearTimeout(o._t); o._t = setTimeout(() => { o.hidden = true; }, 1200); };
  volR.oninput = () => { vol = +volR.value; if (v.muted && vol > 0) v.muted = false; applyVol(false); };
  const nudgeVol = (d) => { if (v.muted) v.muted = false; vol += d; applyVol(true); };
  applyVol(false);
  $('#pmute').onclick = () => { v.muted = !v.muted; if (!v.muted && vol === 0) vol = 50; applyVol(true); };
  $('#skip').onclick = () => seekTo(it.intro.introEnd);
  $('#pnext') && ($('#pnext').onclick = playNext);
  $('#peps') && ($('#peps').onclick = () => { report(true); go(it.private && it.folderId ? '/folder/' + it.folderId : '/title/' + it.showId + '?s=' + it.season); });
  $('#pfull').onclick = () => { if (document.fullscreenElement || document.webkitFullscreenElement) return (document.exitFullscreen || document.webkitExitFullscreen).call(document); const req = pl.requestFullscreen || pl.webkitRequestFullscreen; if (req) Promise.resolve(req.call(pl)).catch(() => v.webkitEnterFullscreen?.()); else v.webkitEnterFullscreen?.(); };   // iPhone: its own full-screen player
  $('#ppip') && ($('#ppip').onclick = () => document.pictureInPictureElement ? document.exitPictureInPicture() : v.requestPictureInPicture().catch(() => toast('Picture in picture isn’t available')));
  $('#pcast')?.addEventListener('click', () => {
    const picker = () => {
      if (v.webkitShowPlaybackTargetPicker) v.webkitShowPlaybackTargetPicker();
      else v.remote.prompt().catch(() => toast('No device selected'));
    };
    if (it.live) {
      if (mirror) location.href = '/app/cast-settings';
      else picker();
      return;
    }
    showScreens(mirror, nativeCast, picker, async choice => {
      await post('/api/cast/send', { ...choice, id: it.id, t: now() });
      if (!pl.isConnected) return;
      report(true); sentToTV = true; v.pause();
      toast('Sent to TV. Press Play there if needed.');
    });

  });

  $('#pmoment') && ($('#pmoment').onclick = async () => { await post('/api/moments', { id: it.id, t: now() }); toast(`Saved moment at ${fmtT(now())}`); });
  if (seek) { seek.oninput = () => { $('#ptime').textContent = fmtT(+seek.value); }; seek.onchange = () => seekTo(+seek.value); }
  // ----- preview pictures above the time bar while you point at it or drag it
  const tp = $('#tp');
  if (seek && tp && !it.live && S.server.hasFfmpeg) {
    const img = $('img', tp), lab = $('span', tp); let want = -1, tpT;
    const showAt = (sec, frac) => {
      const d = +seek.max || dur(); if (!d) return;
      tp.hidden = false; lab.textContent = fmtT(sec);
      const w = seek.getBoundingClientRect().width; tp.style.left = Math.max(70, Math.min(w - 70, frac * w)) + 'px';
      const b = Math.round(sec / 10) * 10; if (b === want) return; want = b;
      clearTimeout(tpT); tpT = setTimeout(function load(tries = 0) {
        const u = `/img/${it.id}/at?t=${b}`, im = new Image();
        im.onload = () => { if (want === b) { img.src = u; img.hidden = false; } };
        im.onerror = () => { if (want === b && tries < 3) setTimeout(() => load(tries + 1), 400); };
        im.src = u;
      }, 90);
    };
    seek.addEventListener('pointermove', (e) => { if (e.pointerType !== 'mouse') return; const r = seek.getBoundingClientRect(), f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); showAt(f * (+seek.max || 0), f); });
    seek.addEventListener('input', () => { const f = +seek.value / (+seek.max || 1); showAt(+seek.value, f); });
    const hide = () => { tp.hidden = true; want = -1; };
    seek.addEventListener('pointerleave', hide); seek.addEventListener('change', hide); seek.addEventListener('pointerup', () => setTimeout(hide, 150));
  }
  // ----- phones: double-tap the left or right side to go back or forward 10 seconds
  let lastTap = { t: 0, side: '' }, tapT;
  const ripple = (side, txt) => { const r = document.createElement('div'); r.className = 'tapripple ' + side; r.textContent = txt; pl.append(r); setTimeout(() => r.remove(), 650); };
  v.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'touch' || pl.classList.contains('locked')) return;
    const w = v.getBoundingClientRect(), x = (e.clientX - w.left) / w.width, side = x < 0.35 ? 'left' : x > 0.65 ? 'right' : 'mid', nowT = Date.now();
    if (side !== 'mid' && !it.live && lastTap.side === side && nowT - lastTap.t < 320) {
      clearTimeout(tapT); lastTap = { t: 0, side: '' };
      seekTo(now() + (side === 'left' ? -10 : 10)); ripple(side, side === 'left' ? '« 10 s' : '10 s »'); return;
    }
    lastTap = { t: nowT, side };
    clearTimeout(tapT); tapT = setTimeout(() => onTap('touch'), side === 'mid' || it.live ? 0 : 300);
  });
  // ----- phones: lock the screen so pockets and little hands can't pause or skip
  const lockBtn = $('#plock');
  if (lockBtn) lockBtn.onclick = () => {
    pl.classList.add('locked'); pop.hidden = true;
    const sh = document.createElement('div'); sh.className = 'lockshield';
    sh.innerHTML = `<button class="lockbtn" aria-label="Screen locked. Tap twice to unlock">${I.lock(22)}<span>Screen locked</span></button>`;
    pl.append(sh); let armed = 0, fadeT;
    const showBtn = () => { sh.classList.add('show'); clearTimeout(fadeT); fadeT = setTimeout(() => { sh.classList.remove('show'); armed = 0; $('span', sh).textContent = 'Screen locked'; }, 2500); };
    sh.addEventListener('pointerup', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (!e.target.closest('.lockbtn')) return showBtn();
      if (armed) { sh.remove(); pl.classList.remove('locked'); poke(); return; }
      armed = 1; $('span', sh).textContent = 'Tap again to unlock'; showBtn();
    });
    showBtn();
  };
  const pop = $('#pop');
  const togglePop = (html, bind) => { if (!pop.hidden && pop.dataset.k === html.slice(0, 40)) { pop.hidden = true; return; } pop.innerHTML = html; pop.dataset.k = html.slice(0, 40); pop.hidden = false; bind?.(pop); $('button', pop)?.focus(); };
  $('#pspeed') && ($('#pspeed').onclick = () => togglePop(`<div class="colm"><b>SPEED</b>${[0.5, 0.75, 1, 1.25, 1.5, 2].map((s) => `<button class="opt ${s === P.speed ? 'on' : ''}" data-s="${s}">${s}×</button>`).join('')}</div>`, (p) => $$('[data-s]', p).forEach((b) => b.onclick = () => { P.speed = +b.dataset.s; v.playbackRate = P.speed; $('#pspeed').textContent = P.speed + '×'; pop.hidden = true; })));
  $('#pcc') && ($('#pcc').onclick = () => togglePop(`<div class="colm"><b>AUDIO</b>${(it.audio.length ? it.audio : [{ i: 0, lang: 'Default' }]).map((a) => `<button class="opt ${a.i === P.audio ? 'on' : ''}" data-a="${a.i}">${esc(a.lang)}${a.ch >= 6 ? ' 5.1' : ''}${a.ad ? ' · Audio description' : ''}${a.title && !a.ad ? ' · ' + esc(a.title) : ''}</button>`).join('')}</div>
    <div class="colm"><b>SUBTITLES</b><button class="opt ${!P.sub ? 'on' : ''}" data-sub="">Off</button>${it.subs.map((s) => `<button class="opt ${P.sub === s.key ? 'on' : ''}" data-sub="${s.key}">${esc(s.lang)}${s.sdh ? ' [CC]' : ''}${s.auto ? ' (foreign parts, made on your NAS)' : s.forced ? ' (foreign parts)' : ''}</button>`).join('')}</div>`, (p) => {
    $$('[data-a]', p).forEach((b) => b.onclick = () => { const a = +b.dataset.a; if (a === P.audio) return; if (!S.server.hasFfmpeg) return toast('Switching audio needs ffmpeg on the server'); P.audio = a; if (P.mode === 'direct') P.mode = 'remux'; if (a === 0 && plan.mode === 'direct') P.mode = 'direct'; load(now()); pop.hidden = true; });
    $$('[data-sub]', p).forEach((b) => b.onclick = () => { setSub(b.dataset.sub || null); pop.hidden = true; });
  }));
  // ----- sleep timer
  const sleepMenu = () => `<div class="colm"><b>SLEEP TIMER</b>${[['off', 'Off'], ['15', '15 minutes'], ['30', '30 minutes'], ['45', '45 minutes'], ['60', '1 hour'], ...(it.nextEpisode || it.type === 'episode' ? [['ep', 'End of this episode']] : [['ep', 'End of this video']])].map(([k, l]) => `<button class="opt ${(P.sleep || 'off') === k ? 'on' : ''}" data-sleep="${k}">${l}</button>`).join('')}${P.sleepAt ? `<span class="muted" style="font-size:13px">Stops at ${new Date(P.sleepAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>` : ''}</div>`;
  const sleepNow = () => {
    (P.sysPause = Date.now(), v.pause()); P.sleep = null; P.sleepAt = 0; clearInterval(P.sleepT);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    const box = document.createElement('div'); box.className = 'resumebox';
    box.innerHTML = `<span style="color:var(--accent)">${I.moon(36)}</span><b style="font-size:22px">Sleep timer: paused</b><span class="soft">Still watching?</span><div class="row-h" style="gap:10px;justify-content:center"><button class="btn primary" data-k="1">${I.play()}Keep watching</button><button class="btn" data-k="0">Exit</button></div>`;
    pl.append(box); $('[data-k="1"]', box).focus();
    box.onclick = (e) => { const b = e.target.closest('[data-k]'); if (!b) return; box.remove(); if (b.dataset.k === '1') v.play().catch(() => {}); else exit(); };
  };
  const setSleep = (k) => {
    clearInterval(P.sleepT); P.sleep = k === 'off' ? null : k; P.sleepAt = 0;
    if (k === 'off') { toast('Sleep timer off'); return; }
    if (k === 'ep') { toast(`Stopping at the end of this ${it.type === 'episode' && !it.private ? 'episode' : 'video'}`); return; }
    P.sleepAt = Date.now() + (+k) * 60000;
    P.sleepT = setInterval(() => { if (Date.now() >= P.sleepAt) sleepNow(); }, 5000);
    toast(`Sleep timer: ${k} minutes`);
  };
  cleanups.push(() => clearInterval(P.sleepT));
  pop.addEventListener('click', (e) => { const b = e.target.closest('[data-sleep]'); if (b) { setSleep(b.dataset.sleep); pop.hidden = true; } });
  $('#pmore') && ($('#pmore').onclick = () => togglePop(sleepMenu() + `<div class="colm"><b>INTRO</b>${S.me.kids ? '<span class="muted">Ask a grown-up to set intro marks.</span>' : `<button class="opt" data-m="start">Intro starts here (${fmtT(now())})</button><button class="opt" data-m="end">Intro ends here (${fmtT(now())})</button>${it.intro ? '<button class="opt" data-m="clear">Clear intro marks</button>' : ''}<span class="muted" style="font-size:13px;max-width:240px">${it.type === 'episode' && !it.private ? 'Applies to every episode of this show.' : it.private ? 'Applies to every video in this folder.' : 'Applies to this video.'}</span>`}</div>
    <div class="colm"><b>PLAYBACK</b><span class="muted" style="font-size:13px">${esc(modeText())}</span>${it.video ? `<span class="muted" style="font-size:13px">${esc(vidLabel(it.video) + ' ' + (it.video.codec || '').toUpperCase())}</span>` : ''}<a class="opt" href="/stream/${it.id}?dl=1" download>Download file</a></div>`, (p) => {
    $$('[data-m]', p).forEach((b) => b.onclick = async () => {
      const cur = it.intro || { introStart: 0, introEnd: 0 }; const k = b.dataset.m;
      const body = k === 'clear' ? { clear: true } : k === 'start' ? { introStart: now(), introEnd: Math.max(cur.introEnd, now() + 30) } : { introStart: Math.min(cur.introStart, now() - 1), introEnd: now() };
      const r = await post('/api/markers/' + it.id, body); it.intro = r.introEnd ? r : null; pop.hidden = true; toast(k === 'clear' ? 'Intro marks cleared' : k === 'start' ? 'Intro start saved' : 'Intro end saved — Skip intro will now appear');
    });
  }));
  // auto-hide controls
  let idleT; const poke = () => { pl.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => { if (!v.paused && pop.hidden) pl.classList.add('idle'); }, 3000); };
  pl.addEventListener('mousemove', poke); pl.addEventListener('touchstart', poke, { passive: true });
  const onTap = (type) => { if (type === 'touch') { if (pl.classList.contains('idle') || v.paused) poke(); else { clearTimeout(idleT); pl.classList.add('idle'); } } else { if (pl.classList.contains('idle')) return poke(); v.paused ? v.play() : v.pause(); poke(); } };
  let lastPtr = 'mouse'; v.addEventListener('pointerdown', (e) => { lastPtr = e.pointerType; });
  v.addEventListener('click', () => { if (lastPtr !== 'touch') onTap('mouse'); });
  const keys = (e) => {
    if (e.target.closest('.dialog')) return;
    poke();
    const k = e.key;
    if (k === ' ' || k === 'k' || k === 'MediaPlayPause' || (k === 'Enter' && (e.target === pl || e.target === v || e.target === document.body))) { if (e.target.tagName === 'BUTTON' && k === ' ') return; e.preventDefault(); v.paused ? v.play() : v.pause(); }
    else if (e.shiftKey && vv && k.startsWith('Arrow')) { e.preventDefault(); vv.panBy(k === 'ArrowLeft' ? 60 : k === 'ArrowRight' ? -60 : 0, k === 'ArrowUp' ? 60 : k === 'ArrowDown' ? -60 : 0); }
    else if (k === '+' || k === '=') zoomBy(1.25);
    else if (k === '-' || k === '_') zoomBy(0.8);
    else if (k === '0') resetZoom();
    else if (k === 'r' && vv) vv.recenter();
    else if (k === 'v' && headsetOK) $('#pxr').click();
    else if ((k === 'ArrowLeft' || k === 'ArrowRight') && (e.target === pl || e.target === v || e.target === document.body || e.target === seek)) { e.preventDefault(); seekTo(now() + (k === 'ArrowLeft' ? -10 : 10)); }
    else if (k === 'f') $('#pfull').click();
    else if (k === 'm') $('#pmute').click();
    else if ((k === 'ArrowUp' || k === 'ArrowDown') && !e.shiftKey && e.target.tagName !== 'SELECT' && !(e.target.tagName === 'INPUT' && e.target !== seek && e.target !== volR)) { e.preventDefault(); nudgeVol(k === 'ArrowUp' ? 5 : -5); }
    else if (k === 'Escape' || k === 'Backspace' && e.target.tagName !== 'INPUT') { if (!pop.hidden) { pop.hidden = true; return; } if (!document.fullscreenElement) { e.preventDefault(); exit(); } }
  };
  document.addEventListener('keydown', keys);
  const onHide = () => report(true); window.addEventListener('pagehide', onHide);
  cleanups.push(() => { report(true); clearInterval(countdown); clearTimeout(idleT); document.removeEventListener('keydown', keys); window.removeEventListener('pagehide', onHide); if (vv) { vv.destroy(); vv = null; } stopHLS(); v.pause(); v.removeAttribute('src'); v.load(); });
  // ---------- zoom, 3D and VR: Lumen VR Player's renderer, loaded only when a video needs it ----------
  const vr = it.vr || null;
  let VRmod = null, vv = null, fmt = it.live ? { projection: 'flat', stereo: 'mono', swap: false } : null, zoomWanted = false, inHeadset = false, headsetOK = false;
  const out3d = () => store.get('3dout', 'left');   // how 3D shows on a normal screen: left (2D) | anaglyph | tv
  const cueBox = document.createElement('div'); cueBox.className = 'cuebox'; cueBox.hidden = true; $('.ui', pl).before(cueBox);
  const showCues = () => { if (!vv || !P.sub) { cueBox.hidden = true; return; } const cs = [...(track.activeCues || [])]; cueBox.innerHTML = cs.map((c) => esc(c.text).replace(/\n/g, '<br>')).join('<br>'); cueBox.hidden = !cs.length; };
  track.addEventListener('cuechange', showCues);
  const loadVR = async () => VRmod || (VRmod = await import('/vr/view.js'));
  const needCanvas = () => inHeadset || zoomWanted || (fmt && (fmt.projection !== 'flat' || (fmt.stereo !== 'mono' && out3d() !== 'tv')));
  const showZoomChip = (pc) => { const z = $('#pzoom'); z.hidden = !pc || pc === 100; z.textContent = `${pc}%  ✕`; };
  async function ensureView() {
    if (needCanvas() && !vv) {
      const m = await loadVR();
      try { vv = new m.VRView(pl, v, { onTap, onZoom: showZoomChip, togglePlay: () => (v.paused ? v.play() : v.pause()), onXREnd: () => { inHeadset = false; ensureView(); toast('Left the headset'); } }); }
      catch { toast('Zoom, 3D and VR need WebGL 2, which this device doesn’t have.'); zoomWanted = false; return; }
      vv.setFormat(fmt || { projection: 'flat', stereo: 'mono' });
      track.mode = P.sub ? 'hidden' : 'disabled'; showCues();
    } else if (!needCanvas() && vv) { vv.destroy(); vv = null; applyCues(); showCues(); showZoomChip(100); }
    if (vv) { vv.output = out3d() === 'anaglyph' ? 'anaglyph' : 'left'; vv.enhance = store.get('enhance', false); }
    $('#pmode').textContent = modeText() + (fmt && vr?.label && fmt.projection + fmt.stereo !== 'flatmono' ? ' · ' + (VRmod ? VRmod.formatLabel(fmt) : vr.label) : '');
  }
  async function zoomBy(f, x, y) {
    if (fmt && fmt.projection === 'flat') zoomWanted = true;
    await ensureView(); if (!vv) return;
    vv.zoomAt(f, x, y);
    if (!vv.isVR && vv.zoom <= 1) { zoomWanted = false; ensureView(); }
  }
  function resetZoom() { if (vv) vv.resetZoom(); zoomWanted = false; ensureView(); }
  $('#pzoom').onclick = resetZoom;
  v.addEventListener('wheel', (e) => { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.2 : 0.83, e.clientX, e.clientY); }, { passive: false });
  v.addEventListener('touchstart', (e) => { if (e.touches.length === 2) { zoomWanted = true; ensureView(); } }, { passive: true });
  v.addEventListener('loadedmetadata', async () => {
    if (fmt) return ensureView();
    if (vr?.saved) fmt = vr.saved;
    else if (vr && (vr.label || vr.meta.spherical || vr.meta.stereo)) fmt = (await loadVR()).detectFormat(vr.fileName, v.videoWidth, v.videoHeight, vr.meta);
    else fmt = { projection: 'flat', stereo: 'mono', swap: false };
    ensureView();
  });
  // VR headset (WebXR): needs the secure address
  (async () => { if (!window.isSecureContext || !navigator.xr) return; const m = await loadVR(); headsetOK = await m.VRView.headsetSupported(); $('#pxr').hidden = !headsetOK; })();
  $('#pxr').onclick = async () => {
    if (vv?.xr.active) return vv.exitHeadset();
    inHeadset = true; await ensureView(); if (!vv) return;
    try { await vv.enterHeadset(); v.play(); } catch (e) { inHeadset = false; ensureView(); toast('Couldn’t start the headset: ' + e.message); }
  };
  $('#pview').onclick = async () => {
    const m = await loadVR(); const f = fmt || { projection: 'flat', stereo: 'mono' };
    const secureHint = !window.isSecureContext && S.server.httpsPort ? `<span class="muted" style="font-size:13px;max-width:260px">For VR headsets and looking around by moving your phone, open <b>https://${esc(location.hostname)}:${S.server.httpsPort}</b> (accept the certificate warning once).</span>` : '';
    const zoomPct = vv ? vv.zoomPercent() : 100;
    togglePop(`<div class="colm"><b>VIDEO TYPE</b>${m.FORMATS.map((x, n) => `<button class="opt ${x.projection === f.projection && x.stereo === f.stereo ? 'on' : ''}" data-fmt="${n}">${esc(x.label)}</button>`).join('')}
        ${f.stereo !== 'mono' ? `<button class="opt ${f.swap ? 'on' : ''}" data-swap>${f.swap ? '✓ ' : ''}Swap left/right eyes</button>` : ''}
        ${S.me.kids || it.live ? '' : `<button class="opt" data-remember>${vr?.saved ? 'Forget saved type' : 'Remember for this video'}</button>`}</div>
      ${f.stereo !== 'mono' ? `<div class="colm"><b>SHOW 3D AS</b>${[['left', 'One picture (2D)'], ['anaglyph', 'Red/cyan 3D glasses'], ...(f.projection === 'flat' ? [['tv', '3D TV (side-by-side)']] : [])].map(([k, t]) => `<button class="opt ${out3d() === k ? 'on' : ''}" data-out="${k}">${t}</button>`).join('')}
        ${out3d() === 'tv' ? '<span class="muted" style="font-size:13px;max-width:220px">Now switch your TV’s 3D mode to side-by-side.</span>' : ''}</div>` : ''}
      <div class="colm"><b>${f.projection === 'flat' ? 'ZOOM' : 'LOOK AROUND'}</b>
        <div class="row-h" style="flex-wrap:nowrap;gap:6px"><button class="pib" data-z="0.8" aria-label="Zoom out">−</button><span style="min-width:56px;text-align:center">${zoomPct}%</span><button class="pib" data-z="1.25" aria-label="Zoom in">+</button></div>
        <button class="opt" data-zreset>Reset zoom</button>
        ${f.projection !== 'flat' ? `<button class="opt" data-recenter>Recenter</button>${matchMedia('(pointer:coarse)').matches ? '<button class="opt" data-gyro>Look by moving the phone</button>' : ''}<span class="muted" style="font-size:13px;max-width:220px">Drag to look around, scroll or pinch to zoom.</span>` : '<span class="muted" style="font-size:13px;max-width:220px">Scroll or pinch to zoom, drag to move. Keys: + − 0</span>'}
        <button class="opt ${store.get('enhance', false) ? 'on' : ''}" data-enh>${store.get('enhance', false) ? '✓ ' : ''}Sharper picture</button>
        ${headsetOK ? `<button class="opt" data-xr>Watch in VR headset</button>` : ''}${secureHint}</div>`, (p) => {
      $$('[data-fmt]', p).forEach((b) => b.onclick = () => { const x = m.FORMATS[+b.dataset.fmt]; fmt = { projection: x.projection, stereo: x.stereo, swap: f.swap && x.stereo !== 'mono' }; if (vv) vv.setFormat(fmt); ensureView().then(() => vv?.setFormat(fmt)); pop.hidden = true; toast(x.label); });
      $('[data-swap]', p)?.addEventListener('click', () => { fmt = { ...f, swap: !f.swap }; vv?.setFormat(fmt); pop.hidden = true; });
      $('[data-remember]', p)?.addEventListener('click', async () => { const r = await post('/api/format/' + it.id, vr?.saved ? { clear: true } : fmt || f); it.vr = r; Object.assign(vr || {}, r); pop.hidden = true; toast(r.saved ? 'Saved for this video' : 'Saved type removed'); });
      $$('[data-out]', p).forEach((b) => b.onclick = () => { store.set('3dout', b.dataset.out); ensureView(); pop.hidden = true; });
      $$('[data-z]', p).forEach((b) => b.onclick = () => { zoomBy(+b.dataset.z); $('#pview').click(); $('#pview').click(); });
      $('[data-zreset]', p).onclick = () => { resetZoom(); pop.hidden = true; };
      $('[data-recenter]', p)?.addEventListener('click', () => { vv?.recenter(); pop.hidden = true; });
      $('[data-gyro]', p)?.addEventListener('click', async () => { if (!window.isSecureContext) return toast('Phone motion needs the secure (https) address.'); const ok = await vv?.enableGyro(); toast(ok ? 'Move your phone to look around' : 'Motion access was not allowed'); pop.hidden = true; });
      $('[data-enh]', p).onclick = () => { store.set('enhance', !store.get('enhance', false)); ensureView(); pop.hidden = true; toast(store.get('enhance', false) ? 'Sharper picture on (uses this device’s graphics)' : 'Sharper picture off'); };
      $('[data-xr]', p)?.addEventListener('click', () => { pop.hidden = true; $('#pxr').click(); });
    });
  };
  // start
  if (!nativeFirst && P.mode === 'convert') toast('This video is being converted on the server, which uses more power.');
  if (!nativeFirst && plan.warn) toast(plan.warn);
  const pref = S.prefs.subLang; const prefSub = pref && it.subs.find((x) => x.lang === pref && !x.forced);
  // Native playback handles the chosen subtitle itself. Fetching an embedded
  // track here could start a full-file FFmpeg scan before the player opens.
  const initialSub = key => { if (nativeFirst) P.sub = key; else setSub(key, true); };
  if (prefSub) initialSub(prefSub.key);
  else if (S.prefs.forcedSubs !== false) {   // English film with lines in another language: show just those lines
    const en = (x) => /^english$/i.test(x.lang) || x.lang === 'Unknown';
    const f = it.subs.find((x) => x.forced && en(x) && !x.auto) || it.subs.find((x) => x.auto) || it.subs.find((x) => x.forced && en(x));
    if (f) initialSub(f.key);
  }
  const begin = async (t) => {
    const pending = nextTV;
    nextTV = null;
    if (!it.live && pending?.profile === S.me.id && pending.until > Date.now()) {
      try {
        await post('/api/cast/send', { ...pending.choice, id: it.id, t });
        if (!pl.isConnected) return;
        sentToTV = true;
        go('/', true);
        toast('Sent to TV. Use the TV remote to control playback.');
        return;
      } catch (err) { toast(err.message); }
    }
    if (!pl.isConnected) return;
    if (nativeFirst) return playInApp(t);
    await checkSize();
    if (precheck(t) === 'native') return; if (P.mode === 'convert') toast(it.vr?.label ? 'Converting this VR video for this browser…' : 'This video is being converted on the server.'); load(t);
  };
  // Part-watched? Ask: resume or start over (unless the choice was just made, or it's a saved moment / live TV).
  const saved = it.progress && !it.progress.done && it.progress.pos > 30 ? it.progress.pos : 0;
  const resumeAt = startT > 30 ? startT : saved;
  const ask = !it.live && from !== 'chosen' && from !== 'moment' && resumeAt > 30 && (!startT || Math.abs(startT - saved) < 15 || !saved);
  if (ask) {
    const box = document.createElement('div'); box.className = 'resumebox'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Resume or start over');
    box.innerHTML = `<b style="font-size:20px">${esc(it.type === 'episode' && !it.private ? `${it.showTitle} · ${epCode(it)}` : it.title)}</b>
      <span class="soft">You stopped at ${fmtT(resumeAt)}${it.progress?.dur ? ` of ${fmtT(it.progress.dur)}` : ''}.</span>
      <div class="row-h" style="gap:10px;justify-content:center"><button class="btn primary" data-res="1">${I.play()}Resume from ${fmtT(resumeAt)}</button><button class="btn" data-res="0">Start from the beginning</button></div>`;
    pl.append(box);
    const pick = (t) => { box.remove(); document.removeEventListener('keydown', keyPick, true); begin(t); pl.focus(); poke(); };
    const keyPick = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); document.removeEventListener('keydown', keyPick, true); box.remove(); exit(); } };
    document.addEventListener('keydown', keyPick, true);
    box.onclick = (e) => { const b = e.target.closest('[data-res]'); if (b) pick(b.dataset.res === '1' ? resumeAt : 0); };
    $('[data-res="1"]', box).focus();
  } else { begin(startT); pl.focus(); poke(); }
}

// ---------- search ----------
on(/^\/search$/, async (m, q) => {
  const facets = await api('/api/facets').catch(() => ({ audio: [], subs: [], genres: [] }));
  const f = Object.fromEntries(['q', 'type', 'audio', 'subs', 'access', 'maxRating', 'maxMin', 'genre'].map((k) => [k, q.get(k) || '']));
  const sel = (name, label, opts) => `<label class="field">${label}<select name="${name}"><option value="">Any</option>${opts.map(([v, t]) => `<option value="${esc(v)}" ${f[name] === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  render(`<div class="wrap"><form id="sf" class="stack" role="search">
      <label for="q" style="font-family:var(--display);font-size:clamp(24px,3vw,32px)">What are you in the mood for?</label>
      <div class="row-h" style="flex-wrap:nowrap;min-height:64px;padding:0 18px;border-radius:16px;background:var(--panel);border:2px solid var(--accent)">${I.search(22)}
        <input id="q" name="q" value="${esc(f.q)}" placeholder="Try “something funny under 90 minutes”" autocomplete="off" style="flex:1;min-width:0;height:60px;border:none;background:transparent;font-size:18px;outline:none">
        ${'webkitSpeechRecognition' in window || 'SpeechRecognition' in window ? `<button type="button" class="iconbtn" id="mic" aria-label="Search by voice" style="border:none;background:#1E1E22">${I.mic(20)}</button>` : ''}</div>
      <div class="row-h"><span class="muted" style="font-size:14px">Try:</span>${['A dark mystery that’s not too long', 'Family movie night', 'Our videos from ' + (new Date().getFullYear() - 1), 'Shows I haven’t finished', 'Something scary'].map((s) => `<button type="button" class="chip" data-try="${esc(s)}">${esc(s)}</button>`).join('')}</div>
      <details ${['type', 'audio', 'subs', 'access', 'maxRating', 'maxMin', 'genre'].some((k) => f[k]) ? 'open' : ''}><summary class="muted" style="cursor:pointer;padding:6px 0">Filters: language, accessibility, length, rating</summary>
      <div class="row-h panel" style="margin-top:10px;align-items:flex-end">
        ${sel('type', 'Type', [['movie', 'Movies'], ['show', 'Shows'], ['video', 'Home videos']])}
        ${sel('genre', 'Genre', facets.genres.map((g) => [g, g]))}
        ${sel('audio', 'Audio in', facets.audio.map((g) => [g, g]))}
        ${sel('subs', 'Subtitles in', facets.subs.map((g) => [g, g]))}
        ${sel('access', 'Accessibility', [['ad', 'Audio description'], ['sdh', 'Subtitles for deaf & hard of hearing']])}
        ${sel('maxMin', 'Length', [[30, 'Under 30 min'], [60, 'Under 1 hour'], [90, 'Under 90 min'], [120, 'Under 2 hours']])}
        ${S.me.maturity > 7 ? sel('maxRating', 'Maturity', [[0, 'All ages'], [7, 'Up to 7+'], [13, 'Up to 13+'], [16, 'Up to 16+']].filter(([x]) => x < S.me.maturity)) : ''}
      </div></details></form>
    <section id="res" class="stack"></section></div>`, '/search', 'Search');
  const form = $('#sf'), input = $('#q');
  let t, seq = 0;
  async function run() {
    const fd = new FormData(form); const params = new URLSearchParams([...fd].filter(([, v]) => v));
    history.replaceState({}, '', '/search' + (params.toString() ? '?' + params : ''));
    const mySeq = ++seq;
    if (!params.toString()) { $('#res').innerHTML = ''; return; }
    const r = await api('/api/search?' + params); if (mySeq !== seq) return;
    $('#res').innerHTML = `<div class="rowhead" style="flex-wrap:wrap"><h2 style="font-size:22px">${r.items.length ? `${r.items.length} match${r.items.length > 1 ? 'es' : ''} in your library` : 'Nothing matched'}</h2>${r.understood.length ? `<span class="muted" style="font-size:13px">Looking for: ${r.understood.map(esc).join(' · ')}</span>` : ''}</div>
      ${r.items.length ? `<div class="grid">${r.items.map((i) => i.type === 'video' ? wideCard(i) : posterCard(i)).join('')}</div>` : `<div class="empty">Try fewer words, or ask for it in New &amp; Hot › Request a title.</div>`}`;
  }
  input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(run, 300); });
  form.addEventListener('change', run); form.addEventListener('submit', (e) => { e.preventDefault(); run(); });
  $$('[data-try]').forEach((b) => b.onclick = () => { input.value = b.dataset.try; run(); });
  $('#mic')?.addEventListener('click', () => { const R = window.SpeechRecognition || window.webkitSpeechRecognition; const r = new R(); r.lang = navigator.language || 'en-US'; r.onresult = (e) => { input.value = e.results[0][0].transcript; run(); }; r.onerror = () => toast('Voice search didn’t catch that'); r.start(); toast('Listening…'); });
  if (!matchMedia('(max-width:760px)').matches) input.focus();
  run();
});

// ---------- My Lumenflix ----------
on(/^\/my$/, async () => {
  render(loading(), '/my', 'My Lumenflix');
  const d = await api('/api/my'); const me = S.me;
  render(`<div class="wrap">
    <div class="row-h" style="gap:20px"><span class="avatar" style="width:72px;height:72px;border-radius:18px;font-size:30px;background:${esc(me.color)}">${esc(me.name[0])}</span>
      <div class="stack" style="gap:4px;flex:1"><h1 style="font-size:34px">${esc(me.name)}’s Lumenflix</h1><span class="muted" style="font-size:14px">Everything you’ve saved, started and asked to be reminded about</span></div>
      <a class="btn small" href="/downloads">${I.down(18)}Downloads</a><a class="btn small" href="/profiles">Switch profile</a><a class="btn small" href="/settings">Settings</a></div>
    ${d.continue.length ? row({ id: 'c', title: 'Continue watching', kind: 'wide', items: d.continue }) : ''}
    <section class="rowsec"><div class="rowhead"><h2>Favorites</h2></div>${d.list.length ? `<div class="scroller">${d.list.map((i) => posterCard(i)).join('')}</div>` : `<div class="empty">Add shows and movies with the <b>☆ Favorite</b> button.</div>`}</section>
    <div class="two">
      <section class="panel stack"><h2 style="font-size:20px">Remind me</h2>
        ${d.reminders.length ? d.reminders.map((r) => `<div class="lrow"><span class="grow"><b style="font-weight:500">${esc(r.title)}</b><span class="muted" style="font-size:13px">${r.status === 'arrived' ? 'Now on your server' : 'Requested ' + ago(r.at) + (r.expected ? ' · expected ' + esc(r.expected) : '')}</span></span>${r.status === 'arrived' ? `<a class="btn small primary" href="/title/${r.itemId}">Watch</a>` : ''}<button class="iconbtn" data-unremind="${r.id}" aria-label="Stop reminding me" style="color:var(--accent)">${I.bell(18)}</button></div>`).join('') : `<p class="muted" style="margin:0">Request something in <a href="/new" style="color:var(--accent)">New &amp; Hot</a> and we’ll tell you when it lands.</p>`}
      </section>
      <section class="panel stack"><h2 style="font-size:20px">Saved moments</h2>
        ${d.moments.length ? `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(150px,1fr))">${d.moments.slice(0, 12).map((mo) => { const i = mo.item; const [bg, fg] = pal(i.showId || i.id); return `<div class="stack" style="gap:6px"><a class="thumb" href="/watch/${i.id}?t=${mo.t}&from=moment" style="--c:${bg};--f:${fg};align-items:flex-end;justify-content:flex-start" aria-label="Play ${esc(i.showTitle || i.title)} from ${fmtT(mo.t)}">${imgTag(i.thumb || i.backdrop)}<span class="tag" style="position:relative">${fmtT(mo.t)}</span></a><div class="row-h" style="flex-wrap:nowrap;gap:4px"><span class="soft" style="font-size:13px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(i.type === 'episode' ? epName(i) : i.title)}</span><button class="iconbtn" style="width:32px;height:32px;border:none" data-delm="${mo.mid}" aria-label="Delete moment">${I.trash(15)}</button></div></div>`; }).join('')}</div>` : `<p class="muted" style="margin:0">Press <b>Save moment</b> while watching to bookmark a scene.</p>`}
      </section></div>
    <section class="stack" style="gap:0"><h2 style="font-size:22px;margin-bottom:8px">Watched recently — rate to tune your picks</h2>
      ${d.history.length ? d.history.map((i) => `<div class="lrow"><span class="grow"><a href="/title/${i.showId || i.id}" style="font-weight:500">${esc(i.type === 'episode' ? epName(i) : i.title)}</a><span class="muted" style="font-size:13px">Finished ${ago(i.watchedAt)}</span></span>
        <button class="iconbtn" data-hist="${i.showId || i.id}" aria-label="Remove ${esc(i.type === 'episode' ? i.showTitle : i.title)} from your viewing history" title="Remove from history">${I.trash(16)}</button>
        <div class="rate" role="group" aria-label="Rate">${[[-1, I.thumbDown(18), 'Not for me'], [1, I.thumbUp(18), 'I like this'], [2, I.heart(18), 'Love this']].map(([r, ic, l]) => `<button class="iconbtn" data-hrate="${r}" data-id="${i.showId || i.id}" aria-label="${l}" title="${l}">${ic}</button>`).join('')}</div></div>`).join('') : `<p class="muted">Nothing finished yet.</p>`}
    </section></div>`, '/my', 'My Lumenflix');
  $$('[data-hist]').forEach((b) => b.onclick = async () => { if (!confirm('Remove this from your viewing history? It also leaves Continue watching.')) return; await api('/api/history/' + b.dataset.hist, { method: 'DELETE' }); $$(`[data-hist="${b.dataset.hist}"]`).forEach((x) => x.closest('.lrow').remove()); toast('Removed from your history'); });
  $$('[data-unremind]').forEach((b) => b.onclick = async () => { await post('/api/remind/' + b.dataset.unremind); b.closest('.lrow').remove(); });
  $$('[data-delm]').forEach((b) => b.onclick = async () => { await api('/api/moments/' + b.dataset.delm, { method: 'DELETE' }); b.closest('.stack').remove(); });
  $$('[data-hrate]').forEach((b) => b.onclick = async () => { const r = await post('/api/rate/' + b.dataset.id, { r: +b.dataset.hrate }); $$(`[data-hrate][data-id="${b.dataset.id}"]`).forEach((x) => x.style.cssText = +x.dataset.hrate === r.myRating ? 'background:var(--accent);color:var(--on-accent);border-color:var(--accent)' : ''); toast(r.myRating ? 'Thanks, noted' : 'Rating removed'); });
});

// ---------- New & Hot ----------
on(/^\/new$/, async () => {
  render(loading(), '/new', 'New & Hot');
  const d = await api('/api/newhot');
  const waiting = d.requests.filter((r) => r.status !== 'arrived');
  render(`<div class="wrap">
    <div class="row-h"><h1 style="font-size:36px">New &amp; Hot</h1><span class="spacer"></span><button class="btn primary" id="req">Request a title</button></div>
    ${d.live.length ? `<section class="stack"><div class="row-h"><span class="tag" style="background:var(--live);color:#fff">LIVE</span><h2 style="font-size:22px">Live TV</h2><span class="muted" style="font-size:13px">From your TV tuner</span></div>
      <div class="livegrid">${d.live.map((c) => `<a class="livecard" href="/live/${c.i}">${c.logo ? `<img src="${esc(c.logo)}" alt="" loading="lazy" data-fb>` : ''}<span class="stack" style="gap:2px"><b style="font-weight:500">${esc(c.name)}</b><span class="muted" style="font-size:13px">${esc(c.num ? 'Channel ' + c.num : 'Watch live')}</span></span></a>`).join('')}</div></section>` : ''}
    ${d.top10.length ? `<section class="rowsec"><div class="rowhead"><h2>Top 10 in your house this week</h2></div><div class="scroller">${d.top10.map((i, n) => topCard(i, n + 1)).join('')}</div></section>` : ''}
    ${d.arrived.length ? `<section class="rowsec"><div class="rowhead"><h2>Arrived this week</h2></div><div class="scroller">${d.arrived.map((i) => i.type === 'video' ? wideCard(i) : posterCard(i)).join('')}</div></section>` : ''}
    ${d.newEpisodes.length ? row({ id: 'ne', title: 'New episodes', kind: 'wide', items: d.newEpisodes }) : ''}
    <section class="stack" style="gap:0"><h2 style="font-size:22px;margin-bottom:8px">Coming to your server</h2>
      ${waiting.length ? waiting.map((r) => { const dt = r.expected ? new Date(r.expected + 'T12:00') : null; return `<div class="lrow"><span class="cal">${dt ? `<span class="muted" style="font-size:13px">${dt.toLocaleString(undefined, { month: 'short' }).toUpperCase()}</span><b>${dt.getDate()}</b>` : `<span class="muted" style="font-size:13px">DATE</span><b>—</b>`}</span>
        <span class="grow"><b style="font-family:var(--display);font-size:19px;font-weight:500">${esc(r.title)}</b><span class="muted" style="font-size:14px">${r.type === 'show' ? 'Show' : 'Movie'} · requested by ${esc(r.byName || 'someone')} ${ago(r.at)}${r.note ? ' · ' + esc(r.note) : ''}</span></span>
        <button class="btn small ${r.remind ? 'on' : ''}" data-remind="${r.id}" aria-pressed="${r.remind}">${I.bell(18)}${r.remind ? 'Reminding you' : 'Remind me'}</button>
        ${S.me.admin || r.by === S.me.id ? `<button class="iconbtn" data-delreq="${r.id}" aria-label="Remove request">${I.trash(18)}</button>` : ''}</div>`; }).join('') : `<div class="empty">No requests yet. Ask for a movie or show and it will appear here; when the file shows up in your library, everyone who tapped Remind me gets told.</div>`}
    </section>
    ${!d.arrived.length && !d.top10.length && !d.live.length ? `<p class="muted">Nothing new this week.</p>` : ''}
  </div>`, '/new', 'New & Hot');
  $('#req').onclick = async () => {
    const r = await dialog(`<h2>Request a title</h2><form id="rf" class="stack"><label class="field">Title<input name="title" required maxlength="120" autofocus></label>
      <label class="field">Type<select name="type"><option value="movie">Movie</option><option value="show">Show</option></select></label>
      <label class="field">Expected date (optional)<input type="date" name="expected"></label>
      <label class="field">Note (optional)<input name="note" maxlength="300" placeholder="e.g. Season 3 please"></label>
      <div class="row-h" style="justify-content:flex-end"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Request</button></div></form>`, (box, close) => { $('#rf', box).onsubmit = (e) => { e.preventDefault(); close(Object.fromEntries(new FormData(e.target))); }; });
    if (r) { await post('/api/requests', r); toast('Requested. We’ll remind you when it arrives.'); route(); }
  };
  $$('[data-remind]').forEach((b) => b.onclick = async () => { const r = await post('/api/remind/' + b.dataset.remind); b.classList.toggle('on', r.remind); b.setAttribute('aria-pressed', r.remind); b.innerHTML = I.bell(18) + (r.remind ? 'Reminding you' : 'Remind me'); });
  $$('[data-delreq]').forEach((b) => b.onclick = async () => { await api('/api/requests/' + b.dataset.delreq, { method: 'DELETE' }); b.closest('.lrow').remove(); });
});

// ---------- Clips (vertical feed) ----------
on(/^\/clips$/, async (m, q) => {
  cleanup(); document.title = 'Clips · Lumenflix';
  const scope = q.get('scope') || '';
  const clips = (await api('/api/clips?scope=' + scope)).filter((c) => c.playback.mode === 'direct'); // only clips that cost the server nothing
  app.innerHTML = `<div class="clips" id="feed">${clips.length ? clips.map((c, n) => { const i = c.item; const [bg, fg] = pal(i.showId || i.id); const name = i.type === 'episode' ? i.showTitle : i.title; return `<section class="clip" data-n="${n}" style="--c:${bg}">
      <div class="cover" style="color:${fg}">${imgTag(i.thumb || i.backdrop)}<span style="font-family:var(--display);font-size:32px;font-weight:700;position:relative">${esc(name)}</span></div>
      <video muted playsinline preload="none" crossorigin="use-credentials" aria-label="Clip from ${esc(name)}"></video><div class="shade"></div>
      <div class="info">${i.tag ? `<span style="font-size:11px;font-weight:700;letter-spacing:1px;color:var(--accent)">${esc(i.tag.toUpperCase())}</span>` : ''}<b>${esc(name)}</b>
        <span style="font-size:13px;opacity:.85">${esc([i.genres?.[0], i.type === 'episode' ? 'Clip from ' + epCode(i) : i.year].filter(Boolean).join(' · '))}</span>
        <a class="btn primary small" style="align-self:flex-start;margin-top:6px" href="/watch/${i.id}?t=${c.start}">${I.play(14)}${i.type === 'episode' ? 'Watch episode' : 'Watch'}</a></div>
      <div class="acts"><button class="act ${i.myRating === 2 ? 'on' : ''}" data-love="${i.showId || i.id}"><span>${I.heart(24)}</span>Love</button>
        <button class="act ${i.inList ? 'on' : ''}" data-list="${i.showId || i.id}"><span>${i.inList ? I.starOn(24) : I.star(24)}</span>Favorite</button>
        <button class="act" data-share="${i.showId || i.id}" data-name="${esc(name)}"><span>${I.share(22)}</span>Share</button>
        <button class="act" data-sound><span>${I.mute(22)}</span>Sound</button></div>
      <div class="clipbar"><i></i></div></section>`; }).join('') : `<section class="clip"><div class="stack" style="align-items:center;text-align:center;padding:24px"><b style="font-size:22px">No clips yet</b><span class="muted">Clips come from videos that play directly in the browser. Once your library is scanned they’ll appear here.</span><a class="btn" href="/">Back home</a></div></section>`}</div>
    <a class="iconbtn clipsback" href="/" aria-label="Back home" style="background:rgba(0,0,0,.4);border:none">${I.back(22)}</a>
    <nav class="clipstabs" aria-label="Clip feeds">${[['', 'For you'], ['list', 'From your list'], ['home', 'Home videos']].map(([s, t]) => `<button class="${s === scope ? 'on' : ''}" data-scope="${s}">${t}</button>`).join('')}</nav>`;
  let muted = true, current = null;
  const start = (sec) => {
    const n = +sec.dataset.n; const c = clips[n]; if (!c) return;
    const vid = $('video', sec);
    current = sec;
    if (S.lite) return; // in Lite mode clips only play when tapped
    play(sec, c, vid);
  };
  const play = (sec, c, vid) => {
    if (!vid.src) { vid.src = `/stream/${c.item.id}#t=${c.start}`; vid.addEventListener('loadedmetadata', () => { vid.currentTime = c.start; }, { once: true }); }
    vid.muted = muted; vid.play().catch(() => {});
    vid.ontimeupdate = () => { const p = (vid.currentTime - c.start) / c.len; $('.clipbar i', sec).style.width = Math.max(0, Math.min(100, p * 100)) + '%'; if (vid.currentTime > c.start + c.len) vid.currentTime = c.start; };
    vid.onplaying = () => { $('.cover', sec).style.display = 'none'; };
  };
  const stop = (sec) => { const vid = $('video', sec); if (!vid?.src) return; vid.pause(); vid.removeAttribute('src'); vid.load(); $('.cover', sec).style.display = ''; };
  const obs = new IntersectionObserver((ents) => ents.forEach((e) => { if (e.isIntersecting) start(e.target); else stop(e.target); }), { threshold: 0.6 });
  $$('.clip[data-n]').forEach((s) => obs.observe(s));
  cleanups.push(() => { obs.disconnect(); $$('.clip[data-n]').forEach(stop); });
  $('#feed').addEventListener('click', async (e) => {
    const b = e.target.closest('button'); const sec = e.target.closest('.clip'); if (!sec) return;
    if (!b) { const vid = $('video', sec); const c = clips[+sec.dataset.n]; if (!c || e.target.closest('a')) return; if (!vid.src || vid.paused) play(sec, c, vid); else vid.pause(); return; }
    if (b.dataset.love) { const r = await post('/api/rate/' + b.dataset.love, { r: 2 }); b.classList.toggle('on', r.myRating === 2); toast(r.myRating === 2 ? 'Loved' : 'Removed'); }
    else if (b.dataset.list) { const r = await post('/api/list/' + b.dataset.list); b.classList.toggle('on', r.inList); toast(r.inList ? 'Added to Favorites' : 'Removed from Favorites'); }
    else if (b.dataset.share) { const url = location.origin + '/title/' + b.dataset.share; if (navigator.share) navigator.share({ title: b.dataset.name, url }).catch(() => {}); else { navigator.clipboard?.writeText(url); toast('Link copied — it works for anyone on your home network'); } }
    else if ('sound' in b.dataset) { muted = !muted; $$('.clip video').forEach((x) => x.muted = muted); $$('[data-sound] span').forEach((s) => s.innerHTML = muted ? I.mute(22) : I.vol(22)); }
  });
  $$('[data-scope]').forEach((b) => b.onclick = () => go('/clips' + (b.dataset.scope ? '?scope=' + b.dataset.scope : ''), true));
});

// ---------- Downloads (phone) ----------
on(/^\/downloads$/, async () => {
  render(loading(), '/my', 'Downloads');
  const d = await api('/api/my');
  const items = [...d.continue, ...d.list.filter((i) => i.type !== 'show')];
  const showsInList = d.list.filter((i) => i.type === 'show');
  render(`<div class="wrap" style="max-width:900px"><h1 style="font-size:32px">Downloads</h1>
    <div class="panel stack"><b>Take it with you</b><p class="muted" style="margin:0;font-size:14px;line-height:1.5">Downloads save the original video file to this device, so it plays offline in your phone’s video player or Files app without using the server again. Big files are best downloaded on home Wi-Fi.</p></div>
    <section class="stack" style="gap:0"><h2 style="font-size:20px;margin-bottom:8px">Up next for you</h2>
      ${items.length ? items.map((i) => `<div class="lrow"><span class="grow"><b style="font-weight:500">${esc(i.type === 'episode' ? (i.private ? i.showTitle : `${i.showTitle} · ${epCode(i)}`) : i.title)}</b><span class="muted" style="font-size:13px">${esc(i.type === 'episode' ? i.title : [i.year, fmtRun(i.runtime)].filter(Boolean).join(' · '))}</span></span><a class="btn small" href="/stream/${i.id}?dl=1" download>${I.down(18)}Download</a></div>`).join('') : `<p class="muted">Add things to Favorites or start watching something, and they’ll show up here ready to download.</p>`}
    </section>
    ${showsInList.length ? `<section class="stack" style="gap:0"><h2 style="font-size:20px;margin-bottom:8px">Shows in Favorites</h2>${showsInList.map((s) => `<div class="lrow"><span class="grow"><b style="font-weight:500">${esc(s.title)}</b><span class="muted" style="font-size:13px">${s.episodeCount} episodes</span></span><a class="btn small" href="/title/${s.id}">Pick episodes</a></div>`).join('')}</section>` : ''}
  </div>`, '/my', 'Downloads');
});

// ---------- Settings ----------
on(/^\/settings$/, async () => {
  render(loading(), '', 'Settings');
  await loadState();
  const admin = S.me.admin; const s = admin ? await api('/api/settings') : null;
  const sw = (id, on, label, help) => `<div class="lrow" style="flex-wrap:nowrap"><span class="grow"><b style="font-weight:500">${label}</b><span class="muted" style="font-size:13px">${help}</span></span><button class="switch" role="switch" aria-checked="${!!on}" aria-label="${label}" data-sw="${id}"><i></i></button></div>`;
  render(`<div class="wrap" style="max-width:1200px"><h1 style="font-size:36px">Settings</h1><div class="tcols" style="gap:28px"><div class="main" style="gap:28px">
    ${(() => { const sec = S.server.security || {}; const checks = [
        [sec.password, 'House password is set', 'No house password. Add LUMENFLIX_PASSWORD to the compose file: anyone who finds your remote link could otherwise get in.'],
        [!(sec.adminsWithoutPin || []).length, 'Every admin profile has a PIN', `Admin profile${(sec.adminsWithoutPin || []).length > 1 ? 's' : ''} without a PIN: ${(sec.adminsWithoutPin || []).join(', ')}. Add one in Manage profiles, so nobody else can change settings.`],
        [!sec.remote || location.protocol === 'https:', 'Connection is encrypted', 'You\u2019re connected from outside your home without encryption. Use the https address.']
      ]; const bad = checks.filter((c) => !c[0]); return S.me.admin ? `<section class="panel stack" style="gap:0;${bad.length ? 'border-color:var(--live)' : ''}"><h2 style="font-size:22px">Security</h2>
      ${checks.map(([ok, good, badText]) => `<div class="lrow" style="flex-wrap:nowrap"><span style="font-size:18px;color:${ok ? 'var(--ok)' : 'var(--live)'}" aria-hidden="true">${ok ? '✓' : '!'}</span><span class="grow"><b style="font-weight:500">${esc(ok ? good : badText)}</b></span></div>`).join('')}
      <p class="muted" style="margin:10px 0 0;font-size:13px">Wrong passwords and PINs are limited: after 5 tries, that device is locked out for a minute, then longer each time. Attempts are logged.</p></section>` : ''; })()}
    <section class="panel stack" id="appsec"><h2 style="font-size:22px">Lumenflix app for Android</h2><p class="muted" style="margin:0">Loading…</p></section>
    <section class="panel stack" style="gap:0"><h2 style="font-size:22px">This device</h2>
      ${sw('lite', S.lite, 'Lite mode', 'Plain backgrounds, no animations, no big background pictures. Best for older TVs and slow devices.')}
      ${sw('tint', S.tint, 'Colour-matched backgrounds', 'Tints title pages to match the poster.')}
    </section>
    <section class="panel stack" style="gap:0"><h2 style="font-size:22px">${esc(S.me.name)}’s playback</h2>
      ${sw('autoplayNext', S.prefs.autoplayNext !== false, 'Play next episode automatically', 'Shows a 10-second countdown first.')}
      ${sw('forcedSubs', S.prefs.forcedSubs !== false, 'Subtitles for foreign-language parts', 'When an English movie has a scene in another language, show English subtitles for just those lines.')}
      <div class="lrow"><label class="field grow">Subtitle size<select id="subsize" class="input"><option value="1em">Normal</option><option value="1.3em">Large</option><option value="1.6em">Extra large</option></select></label></div>
      <div class="lrow" style="flex-wrap:wrap;gap:12px"><label class="field" style="flex:1 1 150px">Subtitle colour<select id="subcolor" class="input"><option value="white">White</option><option value="yellow">Yellow</option><option value="cyan">Cyan</option><option value="green">Green</option></select></label>
        <label class="field" style="flex:1 1 150px">Background<select id="subbg" class="input"><option value="box">See-through box</option><option value="solid">Solid box</option><option value="none">None (outlined text)</option></select></label>
        <label class="field" style="flex:1 1 150px">Font<select id="subfont" class="input"><option value="sans">Standard</option><option value="serif">Serif</option><option value="mono">Typewriter</option><option value="casual">Casual</option></select></label></div>
      <div class="lrow" style="justify-content:center;background:#222 linear-gradient(135deg,#3a4a5a,#1a1a1a);border-radius:10px;min-height:90px"><span id="subprev">This is how subtitles will look.</span></div>
      <label class="lrow" style="cursor:pointer"><span class="grow"><b style="font-weight:500">Play previews on the home page</b><span class="muted" style="font-size:13px">A short, muted clip plays in the top banner on computers.</span></span><input type="checkbox" id="previews" style="width:22px;height:22px"></label>
    </section>
    ${admin ? `<section class="panel stack" style="gap:0" id="trsec"><h2 style="font-size:22px">Foreign-language subtitles</h2>
      <p class="muted" style="margin:4px 0 8px;font-size:14px">Your NAS listens to English movies and shows, finds the parts spoken in another language, and writes English subtitles for just those lines. It all happens on the NAS: nothing is sent anywhere. It works slowly in the background at the lowest priority, and waits while the NAS is converting video for someone. Movies that already come with these subtitles are skipped.</p>
      ${sw('trOn', !!s.translate?.on, 'Make subtitles for foreign-language parts', 'The first time, downloads a speech model (75–466 MB) once.')}
      ${sw('trAuto', !!s.translate?.auto, 'Do it automatically for new movies and shows', 'Otherwise use “Check my whole library” below, or the button on a movie’s page.')}
      <div class="lrow"><label class="field grow">Quality<select id="trModel" class="input"><option value="tiny">Fastest (rougher), 75 MB</option><option value="base">Balanced (recommended), 142 MB</option><option value="small">Best (about 3× slower), 466 MB</option></select></label></div>
      <div class="lrow"><span class="grow muted" id="trStatus" style="font-size:14px">…</span><button class="btn small" id="trAll">Check my whole library</button></div>
    </section>` : ''}
    ${admin ? `<section class="panel stack" style="gap:0"><h2 style="font-size:22px">Server performance</h2><p class="muted" style="margin:4px 0 8px;font-size:14px">Lumenflix plays files exactly as they are whenever it can. These control what happens when a file won’t play directly.</p>
      ${sw('allowRemux', s.allowRemux, 'Convert sound when needed', `Copies the picture as-is and only converts the audio (for Dolby/DTS files or other containers). Light on the NAS.${S.server.hasFfmpeg ? '' : ' Needs ffmpeg, which isn’t installed.'}`)}
      ${sw('allowFullConvert', s.allowFullConvert, 'Convert video when needed', S.server.convert?.hw ? `Re-encodes videos a device can\u2019t play (DivX/Xvid AVI, WMV, MPEG-2, some HEVC) while you watch, on the NAS\u2019s ${esc(S.server.convert.engine)}: fast, up to full HD, and the processor stays free.` : 'Re-encodes videos a device can\u2019t play (DivX/Xvid AVI, WMV, MPEG-2, some HEVC) to 720p while you watch, on the NAS\u2019s processor.')}
      <p class="muted" style="margin:6px 0 0;font-size:13px">Video engine: <b style="color:${S.server.convert?.hw ? 'var(--ok)' : 'var(--soft)'}">${S.server.convert?.hw ? esc(S.server.convert.engine) + (S.server.convert.engineFull ? ' (decodes, resizes and encodes)' : ' (encodes)') : 'not available, using the processor'}</b>${!S.server.convert?.hw ? '. On a UGREEN DH4300 Plus, give the container the Rockchip video devices (see the README) to convert many times faster.' : ''}${S.server.convert?.engineNote ? ` <span style="font-size:12px">(${esc(S.server.convert.engineNote)})</span>` : ''}</p>
      ${S.server.convert?.prepare ? (() => { const r = S.server.convert.prepare; return `${sw('prepareAuto', r.auto, 'Prepare phone-ready copies', 'For films too heavy to convert while you watch (4K, HEVC 10-bit, AVI/DivX…), the NAS makes a 1080p copy in the background, one at a time, pausing while anyone watches. Phones, browsers and the remote link then play the copy smoothly. About 4–5 GB per 2-hour film.')}
      <p class="muted" style="margin:6px 0 0;font-size:13px">${r.ready} cop${r.ready === 1 ? 'y' : 'ies'} ready · ${r.usedGB} GB of ${r.limitGB} GB${r.working ? ` · now preparing <b style="color:var(--soft)">${esc(r.working.title)}</b> ${r.working.pct}%${r.working.paused ? ' (paused while someone watches)' : ''}` : ''}${r.queued ? ` · ${r.queued} waiting` : ''}. Any title can also be prepared from its page.</p>`; })() : ''}
      <div class="row-h" style="padding-top:14px;border-top:1px solid var(--line)">
        <label class="field">Videos converting at once<select id="maxConverting" class="input">${[0, 1, 2, 3, 4].map((n) => `<option value="${n}" ${+s.maxConverting === n ? 'selected' : ''}>${n === 0 ? 'None' : n}</option>`).join('')}</select></label>
        <label class="field">Check for new files<select id="scanMinutes" class="input">${[[0, 'Only when I press Scan'], [15, 'Every 15 minutes'], [30, 'Every 30 minutes'], [60, 'Every hour'], [360, 'Every 6 hours'], [1440, 'Once a day']].map(([n, t]) => `<option value="${n}" ${+s.scanMinutes === n ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <button class="btn" id="scan" style="align-self:flex-end">Scan now</button></div>
    </section>
    <section class="panel stack" style="gap:0"><h2 style="font-size:22px">Posters &amp; info from the web</h2>
      ${sw('onlineMeta', s.onlineMeta !== false, 'Look up posters and details by title', 'Uses each movie or show\u2019s file or folder name. Rename a file to the right title (and year) and the poster updates on the next scan. Only titles are sent to iTunes, TVmaze, MyAnimeList (Jikan) or TMDB; nothing about you or your viewing.')}
      <div class="row-h" style="padding-top:14px;border-top:1px solid var(--line);align-items:flex-end">
        <label class="field" style="flex:1 1 300px">TMDB key (optional, for the best matches, backdrops and age ratings)<input id="tmdb" class="input" value="${esc(s.tmdbKey)}" placeholder="Paste your free TMDB API key or read access token" autocomplete="off"></label>
        <button class="btn" id="savetmdb">Save key</button><button class="btn" id="refreshall">Refresh all info</button></div>
      <p class="muted" style="margin:10px 0 0;font-size:13px">Your own <code>poster.jpg</code> and <code>.nfo</code> files always win over what\u2019s found online. Get a free key at themoviedb.org › Settings › API.</p>
    </section>
    <section class="panel stack" style="gap:0"><h2 style="font-size:22px">Finding the real title</h2>
      <p class="muted" style="margin:0 0 10px;font-size:14px">For movies whose file name is wrong. Lumenflix identifies the video itself (its file fingerprint, the title written inside the file, or the title shown on screen), then fetches the poster, cast and IMDb rating. It never recognises faces. Anything it can\u2019t find keeps its current name, and you can set a title by hand on its page.</p>
      <div class="row-h" style="padding:10px 0 14px;align-items:flex-end">
        <label class="field" style="flex:1 1 300px">OpenSubtitles key (free; exact matches by file fingerprint)<input id="oskey" class="input" value="${esc(s.osKey || '')}" placeholder="Paste your OpenSubtitles API key" autocomplete="off"></label>
        <button class="btn" id="saveos">Save key</button></div>
      ${s.ocrAvailable ? sw('ocrTitles', s.ocrTitles !== false, 'Read the title on screen', 'When nothing else works, reads the opening title cards of a few frames. Accepted only when a catalogue has that title with the same running time. Runs slowly in the background.') : ''}
      <div style="padding-top:14px;border-top:1px solid var(--line)"><h3 style="font-size:17px;margin:0 0 6px">Private sections</h3>
      ${sw('folderCast', s.folderCast !== false, 'Folder names are who\u2019s in the videos', 'Each video\u2019s folder names (like \u201cJane Doe\u201d, not \u201cFavorites\u201d or \u201c2024\u201d) are shown as its cast, the same way a movie shows its actors.')}
      ${sw('adultLookup', !!s.adultLookup, 'Look up published adult scenes and profile photos', 'Off by default. Uses ThePornDB, a list of published studio scenes and performers. A video is matched by its file fingerprint, a JAV code (like ABP-123) in its name or on screen, a scene title on screen, or a studio watermark plus its folder name and exact running time. Faces are never used. Each folder name gets the published profile photo of exactly that name. Only fingerprints, codes, on-screen text and folder names are sent, never pictures. Photos and covers are kept in memory only. Unpublished videos keep their names.')}
      <div class="row-h" style="padding-top:10px;align-items:flex-end"><label class="field" style="flex:1 1 300px">ThePornDB API token<input id="tpdbkey" class="input" value="${esc(s.tpdbKey || '')}" placeholder="Paste your ThePornDB API token" autocomplete="off"></label><button class="btn" id="savetpdb">Save token</button></div></div>
    </section>
    <section class="panel stack"><h2 style="font-size:22px">Live TV</h2><p class="muted" style="margin:0;font-size:14px">Paste the channel list (M3U) address from your TV tuner, e.g. <code>http://192.168.1.50/lineup.m3u</code> for an HDHomeRun. Live TV needs ffmpeg and plays with converted sound.</p>
      <div class="row-h"><input id="m3u" class="input" style="flex:1 1 320px" value="${esc(s.liveM3u)}" placeholder="http://…/lineup.m3u" aria-label="Live TV channel list address"><button class="btn" id="savem3u">Save</button></div></section>
    <section class="panel stack" style="gap:0"><div class="row-h"><h2 style="font-size:22px">Profiles &amp; parental controls</h2><span class="spacer"></span><a class="btn small" href="/profiles?manage=1">Manage profiles</a></div>
      ${S.profiles.map((p) => `<div class="lrow"><span class="avatar" style="background:${esc(p.color)};border-radius:12px">${esc(p.name[0])}</span><span class="grow"><b style="font-weight:500">${esc(p.name)}</b><span class="muted" style="font-size:13px">${p.kids ? 'Kids profile' : p.admin ? 'Admin' : 'Standard'}</span></span><span class="soft" style="font-size:14px">${{ 7: 'Up to 7+', 13: 'Up to 13+', 16: 'Up to 16+', 18: 'All ratings' }[p.maturity]}</span><span class="soft" style="font-size:14px;min-width:90px">${p.hasPin ? 'PIN lock on' : 'No PIN'}</span></div>`).join('')}
    </section>
    <section class="panel stack" style="gap:0"><h2 style="font-size:22px">Libraries</h2>${S.server.libraries.map((l) => `<div class="lrow"><span class="grow"><b style="font-weight:500">${esc(l.name)}</b><code class="muted" style="font-size:13px">${esc(l.path)}</code></span><span style="color:${l.ok ? 'var(--ok)' : 'var(--live)'};font-size:14px">${l.ok ? l.count + ' titles' : 'Folder not found'}</span></div>`).join('')}
      <p class="muted" style="font-size:13px;margin:12px 0 0">Change folders in your Docker setup (see README).</p></section>` : `<p class="muted">Server settings can only be changed from an admin profile.</p>`}
    </div>
    <aside class="panel stack" id="srv"><h2 style="font-size:18px">Server right now</h2><p class="muted">Loading…</p></aside></div></div>`, '', 'Settings');
  // ---- Lumenflix app: download, connect this phone in one tap, connected phones ----
  (async () => {
    const box = $('#appsec'); if (!box) return;
    const inApp = /LumenflixApp/.test(navigator.userAgent);
    const info = await api('/api/app/info').catch(() => null); if (!info) return box.remove();
    const devs = S.me.admin ? await api('/api/devices').catch(() => []) : [];
    const adr = info.addresses;
    box.innerHTML = `<h2 style="font-size:22px">Lumenflix app for Android</h2>
      ${inApp ? `<p style="margin:0">You're using the Lumenflix app. It finds your server at home and uses your remote link when you're out.</p><div class="row-h"><a class="btn primary" href="/app/update">Check for app updates</a><a class="btn" href="/app/signout">Sign out of this app</a></div><p class="muted" style="margin:0;font-size:13px">This app: version ${esc((navigator.userAgent.match(/LumenflixApp\/([\d.]+)/) || [])[1] || '?')}. It also checks by itself every few hours and asks before installing.</p>` : `
      <p class="muted" style="margin:0;line-height:1.5">The app connects by itself: at home it finds this server on your Wi-Fi, and away from home it uses your remote link. Nothing to type except your password the first time.</p>
      <div class="row-h"><a class="btn" href="${esc(info.download)}" target="_blank" rel="noopener noreferrer">${I.down(18)}Download the app (APK)</a>
      ${S.me.kids ? '' : '<button class="btn primary" id="appconnect">Connect the app on this phone</button>'}</div>
      <div id="applink"></div>`}
      <p class="muted" style="margin:0;font-size:13px">Addresses the app will use · home: ${esc(adr.local.join(', ') || 'not seen yet. Open Lumenflix once at home')} · away: ${esc(adr.remote.join(', ') || 'not seen yet. Open your remote link once')}</p>
      ${S.me.admin ? `<label class="field" style="margin-top:6px">Remote address (optional, if it isn't detected)<span class="row-h"><input id="remoteaddr" class="input" style="flex:1 1 280px" placeholder="https://app-8787-yourname.us14.ugdocker.link" value="${esc(S.server.remoteAddress || '')}"><button class="btn small" id="saveremote">Save</button></span></label>
      <div class="stack" style="gap:0;margin-top:6px"><b style="font-weight:500">Connected phones</b>${devs.length ? devs.map((d) => `<div class="lrow"><span class="grow"><b style="font-weight:500">${esc(d.name)}${d.current ? ' (this one)' : ''}</b><span class="muted" style="font-size:13px">Connected ${ago(d.created)} · last used ${ago(d.lastSeen)}${d.lastIP ? ' from ' + esc(d.lastIP) : ''}</span></span><button class="btn small" data-revoke="${d.id}">Sign out</button></div>`).join('') : '<p class="muted" style="margin:6px 0 0;font-size:14px">None yet.</p>'}</div>` : ''}`;
    if (!inApp && S.server.house) {
      box.insertAdjacentHTML('beforeend', `<div class="lrow" style="margin-top:8px"><span class="grow"><b style="font-weight:500">This browser</b><span class="muted" style="font-size:13px">Signed in with your Lumenflix password</span></span><button class="btn small" id="houseout">Sign out</button></div>`);
      $('#houseout').onclick = async () => { if (!confirm('Sign this browser out of Lumenflix?')) return; await post('/api/logout').catch(() => {}); location.href = '/login?e=out'; };
    }
    $('#appconnect')?.addEventListener('click', async () => {
      const r = await post('/api/app/code').catch((e) => toast(e.message)); if (!r) return;
      $('#applink').innerHTML = `<div class="panel stack" style="background:var(--bg)"><b>On your Android phone:</b><span class="muted" style="font-size:14px">With the app installed, tap the button below. The link works once and expires in 10 minutes.</span><a class="btn primary" href="${esc(r.link)}" style="align-self:flex-start">Open in the Lumenflix app</a></div>`;
    });
    $('#saveremote')?.addEventListener('click', async () => { try { await api('/api/settings', { method: 'PUT', body: { remoteAddress: $('#remoteaddr').value } }); toast('Saved'); } catch (e) { toast(e.message); } });
    $$('[data-revoke]', box).forEach((b) => b.onclick = async () => { if (!confirm('Sign this phone out? It will need to connect again.')) return; await api('/api/devices/' + b.dataset.revoke, { method: 'DELETE' }); b.closest('.lrow').remove(); toast('Signed out'); });
  })();
  const subsize = store.get('subsize', '1em'); $('#subsize').value = subsize;
  async function trRefresh() {
    const el = $('#trStatus'); if (!el) return;
    try {
      const t = await api('/api/translate');
      $('#trModel').value = t.model;
      el.textContent = !t.available ? 'Update Lumenflix (redeploy) to use this: this version doesn’t include the speech tool.'
        : !t.on ? 'Off.'
        : t.download?.error ? `Couldn’t download the speech model: ${t.download.error}. It will try again in a few minutes.`
        : t.download ? `Downloading the ${t.download.model} speech model… ${t.download.pct}%`
        : t.running ? `${t.paused ? 'Paused while the NAS converts video · ' : ''}Working on “${t.running.title}” ${t.running.pct}% · ${t.queued} waiting · ${t.withLines} with subtitles so far`
        : `${t.queued ? t.queued + ' waiting · ' : ''}${t.done} checked, ${t.withLines} had foreign-language parts${t.failed ? ` · ${t.failed} couldn’t be done${t.lastError ? ' (' + t.lastError + ')' : ''}` : ''}.`;
    } catch { el.textContent = ''; }
  }
  if ($('#trsec')) { trRefresh(); const iv = setInterval(() => { if (!document.body.contains($('#trsec'))) return clearInterval(iv); trRefresh(); }, 5000); }
  $('#trModel')?.addEventListener('change', async (e) => { try { await api('/api/translate', { method: 'PUT', body: { model: e.target.value } }); toast('Saved'); trRefresh(); } catch (er) { toast(er.message); } });
  $('#trAll')?.addEventListener('click', async () => { try { const r = await post('/api/translate-all'); toast(r.added ? `Added ${r.added} to the list` : 'Nothing new to check'); trRefresh(); } catch (e) { toast(e.message); } });
  $('#subsize').onchange = (e) => { store.set('subsize', e.target.value); document.documentElement.style.setProperty('--subsize', e.target.value); };
  const sst = store.get('substyle', {}); ['color', 'bg', 'font'].forEach((k) => { const el = $('#sub' + k); if (!el) return; el.value = sst[k] || el.options[0].value; el.onchange = () => { const cur = store.get('substyle', {}); cur[k] = el.value; store.set('substyle', cur); applySubStyle(); $('#subprev').style.cssText = subPrevCss(); }; });
  if ($('#subprev')) $('#subprev').style.cssText = subPrevCss();
  $('#previews') && ($('#previews').checked = store.get('previews', true) !== false, $('#previews').onchange = (e) => { store.set('previews', e.target.checked); toast(e.target.checked ? 'Previews on' : 'Previews off'); });
  $$('[data-sw]').forEach((b) => b.onclick = async () => {
    const k = b.dataset.sw; const val = b.getAttribute('aria-checked') !== 'true';
    if (k === 'lite') { S.lite = val; store.set('lite', val); document.documentElement.classList.toggle('lite', val); }
    else if (k === 'tint') { S.tint = val; store.set('tint', val); }
    else if (k === 'autoplayNext' || k === 'forcedSubs') { S.prefs = await api('/api/prefs', { method: 'PUT', body: { [k]: val } }); }
    else if (k === 'trOn' || k === 'trAuto') { try { await api('/api/translate', { method: 'PUT', body: { [k === 'trOn' ? 'on' : 'auto']: val } }); } catch (e) { return toast(e.message); } S.server.translateOn = k === 'trOn' ? val : S.server.translateOn; trRefresh(); }
    else await api('/api/settings', { method: 'PUT', body: { [k]: val } });
    b.setAttribute('aria-checked', val);
  });
  for (const id of ['maxConverting', 'scanMinutes']) $('#' + id)?.addEventListener('change', async (e) => { await api('/api/settings', { method: 'PUT', body: { [id]: +e.target.value } }); toast('Saved'); });
  $('#scan')?.addEventListener('click', async () => { await post('/api/scan'); toast('Scanning your folders…'); setTimeout(loadState, 3000); });
  $('#saveos')?.addEventListener('click', async () => { await api('/api/settings', { method: 'PUT', body: { osKey: $('#oskey').value } }); toast('Saved. Checking file fingerprints…'); });
  $('#savetpdb')?.addEventListener('click', async () => { await api('/api/settings', { method: 'PUT', body: { tpdbKey: $('#tpdbkey').value } }); toast('Saved'); });
  $('#savetmdb')?.addEventListener('click', async () => { await api('/api/settings', { method: 'PUT', body: { tmdbKey: $('#tmdb').value } }); toast('Saved. Looking titles up again with TMDB…'); });
  $('#refreshall')?.addEventListener('click', async () => { await post('/api/refresh-all'); toast('Looking up every title again. Posters will update over the next few minutes.'); });
  $('#savem3u')?.addEventListener('click', async () => { await api('/api/settings', { method: 'PUT', body: { liveM3u: $('#m3u').value } }); toast('Saved. Channels appear in New & Hot.'); });
  const meters = async () => {
    const r = await api('/api/server').catch(() => null); const el = $('#srv'); if (!r || !el) return;
    const gb = (b) => (b / 1073741824).toFixed(1);
    const m = (name, val, pct) => `<div class="stack" style="gap:6px"><div class="row-h" style="justify-content:space-between;font-size:14px"><span>${name}</span><span class="muted">${val}</span></div><div class="meter"><i style="width:${Math.min(100, pct)}%"></i></div></div>`;
    el.innerHTML = `<h2 style="font-size:18px">Server right now</h2>${m('Processor', r.cpu + '%', r.cpu)}${m('Memory', `${gb(r.memUsed)} of ${gb(r.memTotal)} GB`, 100 * r.memUsed / r.memTotal)}
      <p class="muted" style="margin:0;font-size:13px;line-height:1.5">Lumenflix itself is using ${Math.round(r.appMem / 1048576)} MB.<br>${r.streams} direct stream${r.streams === 1 ? '' : 's'} · ${r.converting.length ? r.converting.length + ' converting' : 'nothing being converted'}${r.queue.probe || r.queue.thumbs ? `<br>Reading new files: ${r.queue.probe + r.queue.thumbs} left` : ''}${r.queue.online ? `<br>Looking up posters: ${r.queue.online} left` : ''}${r.online && r.online.on ? `<br>Posters this session: ${r.online.found} found, ${r.online.missed} not found${r.online.failed ? `, ${r.online.failed} failed` : ''}${r.online.lastError ? `<br><span style="color:var(--live)">Last problem: ${esc(r.online.lastError)}</span>` : ''}` : ''}<br>${r.scanning ? 'Scanning now…' : 'Last scan ' + (r.lastScan ? new Date(r.lastScan).toLocaleTimeString() : '—')}</p>`;
  };
  meters(); const t = setInterval(meters, 5000); cleanups.push(() => clearInterval(t));
});

// ---------- TV remote: arrow keys move focus between things on screen ----------
document.addEventListener('keydown', (e) => {
  const dir = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
  if (!dir || $('#pl') || $('.dialog') || $('#feed')) return;
  const a = document.activeElement;
  if (a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
  const from = a && a !== document.body ? a.getBoundingClientRect() : { left: innerWidth / 2, top: 0, width: 0, height: 0 };
  const cx = from.left + from.width / 2, cy = from.top + from.height / 2;
  let best = null, bestScore = Infinity;
  for (const el of $$('a[href],button:not([disabled]),select,input,[tabindex="0"]')) {
    if (el === a || el.closest('[hidden]')) continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const x = r.left + r.width / 2, y = r.top + r.height / 2, dx = x - cx, dy = y - cy;
    const along = dx * dir[0] + dy * dir[1]; if (along <= 4) continue;
    const across = Math.abs(dx * dir[1] + dy * dir[0]);
    const score = along + across * 2.5;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  if (best) { e.preventDefault(); best.focus({ preventScroll: true }); best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: S.lite ? 'auto' : 'smooth' }); }
});

// ---------- start ----------
document.documentElement.style.setProperty('--subsize', store.get('subsize', '1em'));
(async () => { try { await loadState(); } catch {} route(); })();
})();
