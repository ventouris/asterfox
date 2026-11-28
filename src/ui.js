// Asterfox — all DOM screens + HUD.  Pure DOM/CSS, no frameworks.
//
// Every interactive element carries the class `ui-interactive` (buttons also `ui-btn`).
// Pointer / touch / mouse events that start on such an element are stopped at the #ui root,
// so window/document-level gameplay listeners never see UI taps.  A capture-phase listener can
// also test `e.target.closest('.ui-interactive')` (or `UI.isUIEvent(e)`) to ignore them.
// Buttons fire on `click` (a real user gesture: safe for AudioContext.resume()); a pointerup
// fallback fires if the browser swallowed the click.

import { t, setLang as i18nSetLang, getLang, levelName, levelFact } from './i18n.js';
import { LIVES } from './config.js';
import { ART, art } from './art.js';

const ICON = {
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 4.6v14.8c0 .9 1 1.4 1.7.9l10.6-7.4c.6-.4.6-1.3 0-1.8L9.2 3.7c-.7-.5-1.7 0-1.7.9z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="4" width="4.6" height="16" rx="2" fill="currentColor"/><rect x="13.9" y="4" width="4.6" height="16" rx="2" fill="currentColor"/></svg>',
  retry: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19.4 14.6A7.8 7.8 0 1 1 17.6 6.4"/><path d="M19.6 3.2v4.6h-4.6"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H6"/><path d="M11.5 5.5 5 12l6.5 6.5"/></svg>',
  heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="h-fill" d="M12 20.6s-7.6-4.6-9.5-9.3C1.2 8 3.1 4.4 6.7 4.4c2.2 0 3.9 1.3 5.3 3.2 1.4-1.9 3.1-3.2 5.3-3.2 3.6 0 5.5 3.6 4.2 6.9-1.9 4.7-9.5 9.3-9.5 9.3z"/><path class="h-shine" d="M6.2 7.6c-1.1.3-1.8 1.3-1.8 2.5"/><path class="h-crack" d="M12.3 7.9 10.6 11l2.4 1.7-1.6 3.4"/></svg>',
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.4l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.2l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z" stroke-linejoin="round"/></svg>',
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}

function fmtTime(sec) {
  sec = Math.max(0, sec || 0);
  const dec = getLang() === 'el' ? ',' : '.';
  if (sec < 60) return sec.toFixed(1).replace('.', dec);
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1).replace('.', dec)}`;
}

function starsHTML(n, cls = '') {
  let s = '';
  for (let i = 0; i < 3; i++) s += `<span class="ui-star ${cls} ${i < n ? 'on' : ''}">${ICON.star}</span>`;
  return s;
}

const isTouchDevice = () =>
  (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches) || 'ontouchstart' in window;

let hintShownThisSession = false;

export class UI {
  static isUIEvent(e) {
    return !!(e && e.target && e.target.closest && e.target.closest('.ui-interactive'));
  }

  constructor(root, handlers = {}) {
    this.root = root;
    this.handlers = handlers;
    this.muted = false;
    this._layers = {};
    this._visible = new Set();
    this._timers = {};
    root.classList.add('ui-root');

    for (const name of ['title', 'select', 'intro', 'hud', 'damage', 'hint', 'countdown', 'pause', 'results', 'gameover']) {
      const layer = el('div', `ui-layer ui-${name}`);
      layer.hidden = true;
      root.appendChild(layer);
      this._layers[name] = layer;
    }
    this._layers.damage.hidden = false; // always present, invisible until pulsed

    this._buildHUD();
    this._bindInput();
  }

  // ------------------------------------------------------------------ plumbing
  _call(name, ...args) {
    const fn = this.handlers && this.handlers[name];
    if (typeof fn === 'function') fn(...args);
  }

  _btn({ cls = '', icon = '', label = '', action, aria, data }) {
    const b = el('button', `ui-btn ui-interactive ${cls}`);
    b.type = 'button';
    b.dataset.action = action;
    if (data) for (const k in data) b.dataset[k] = data[k];
    if (aria || label) b.setAttribute('aria-label', aria || label);
    b.innerHTML = (icon ? `<span class="ui-btn-icon">${icon}</span>` : '') + (label ? `<span class="ui-btn-label">${esc(label)}</span>` : '');
    return b;
  }

  _bindInput() {
    const root = this.root;
    const stop = (e) => { if (e.target.closest && e.target.closest('.ui-interactive')) e.stopPropagation(); };
    for (const ev of ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'touchend', 'mousedown', 'mouseup', 'wheel']) {
      root.addEventListener(ev, stop, { passive: true });
    }

    let press = null;     // { el, id }
    let pending = null;   // { el, timer }
    const unpress = () => { if (press) press.el.classList.remove('is-pressed'); press = null; };

    root.addEventListener('pointerdown', (e) => {
      const b = e.target.closest('.ui-btn');
      if (!b || b.disabled) return;
      unpress();
      press = { el: b, id: e.pointerId };
      b.classList.add('is-pressed');
    });
    root.addEventListener('pointerup', (e) => {
      if (!press || press.id !== e.pointerId) return;
      const b = press.el;
      unpress();
      if (this._dragged) return;
      const r = b.getBoundingClientRect();
      if (e.clientX < r.left - 8 || e.clientX > r.right + 8 || e.clientY < r.top - 8 || e.clientY > r.bottom + 8) return;
      // fallback in case the click event never arrives (e.g. touch default prevented)
      if (pending) clearTimeout(pending.timer);
      pending = { el: b, timer: setTimeout(() => { pending = null; this._activate(b); }, 380) };
    });
    root.addEventListener('pointercancel', unpress);
    window.addEventListener('pointerup', () => setTimeout(unpress, 0));
    window.addEventListener('blur', unpress);

    root.addEventListener('click', (e) => {
      const b = e.target.closest('.ui-btn');
      if (!b || b.disabled) return;
      if (pending) {
        clearTimeout(pending.timer);
        const same = pending.el === b;
        pending = null;
        if (!same) return;
        this._activate(b);
      } else if (e.detail === 0 || !this._dragged) {
        // keyboard (detail 0) or a click without a tracked pointer press
        if (e.detail !== 0 && Date.now() - (this._lastActivate || 0) < 450) return;
        this._activate(b);
      }
    });
  }

  _activate(b) {
    if (!b.isConnected) return;
    this._lastActivate = Date.now();
    // never keep focus on a button: Space/Enter are gameplay keys (jump) and must not re-click it
    if (document.activeElement === b) b.blur();
    const a = b.dataset.action;
    switch (a) {
      case 'start': this._call('onStart'); break;
      case 'lang': this._call('onToggleLang'); break;
      case 'mute': this._call('onToggleMute'); break;
      case 'badge': this._tapBadge(b); break;
      case 'play': this._call('onPlay', b.dataset.id); break;
      case 'pause': this._call('onPause'); break;
      case 'resume': this._hide('pause'); this._call('onResume'); break;
      case 'retry': this._call('onRetry'); break;
      case 'menu': this._call('onMenu'); break;
      case 'next': this._call('onNext'); break;
      case 'title-back': this.showTitle(); this._call('onBack'); break;   // onBack is optional
    }
  }

  _show(name) {
    const L = this._layers[name];
    if (L.hidden) {
      L.hidden = false;
      L.classList.remove('is-in');
      // restart the entrance animation without forcing a layout read
      requestAnimationFrame(() => L.classList.add('is-in'));
    }
    this._visible.add(name);
  }

  _hide(name) {
    const L = this._layers[name];
    if (!L || L.hidden) return;
    L.hidden = true;
    L.classList.remove('is-in');
    this._visible.delete(name);
  }

  _only(...names) {
    for (const n of Object.keys(this._layers)) {
      if (n === 'damage') continue;
      if (!names.includes(n)) this._hide(n);
    }
    for (const n of names) this._show(n);
  }

  _toggles() {
    const wrap = el('div', 'ui-toggles');
    const lang = getLang();
    const lb = this._btn({ cls: 'ui-round ui-lang', action: 'lang', aria: t('common.lang') });
    lb.innerHTML = `<span class="flag ${lang === 'el' ? 'on' : ''}">${ART.flagGR}</span><span class="flag ${lang === 'en' ? 'on' : ''}">${ART.flagGB}</span>`;
    wrap.appendChild(lb);
    wrap.appendChild(this._muteBtn());
    return wrap;
  }

  _muteBtn() {
    const b = this._btn({ cls: 'ui-round ui-mute', action: 'mute', aria: t('common.mute') });
    b.innerHTML = `<span class="ui-btn-icon">${this.muted ? ART.speakerOff : ART.speaker}</span>`;
    return b;
  }

  // ------------------------------------------------------------------ public API
  setMuted(m) {
    this.muted = !!m;
    for (const b of this.root.querySelectorAll('.ui-mute .ui-btn-icon')) b.innerHTML = this.muted ? ART.speakerOff : ART.speaker;
    for (const b of this.root.querySelectorAll('.ui-mute')) b.classList.toggle('is-muted', this.muted);
  }

  setLang(l) {
    i18nSetLang(l);
    // re-render whatever is on screen
    if (this._visible.has('title')) this._renderTitle();
    if (this._visible.has('select') && this._sel) this._renderSelect(true);
    if (this._visible.has('intro') && this._introData) this._renderIntro();
    if (this._visible.has('pause')) this._renderPause();
    if (this._visible.has('results') && this._resultsData) this._renderResults(this._resultsData, true);
    if (this._visible.has('gameover') && this._goData) this._renderGameOver(this._goData);
    if (this._visible.has('hint')) this._renderHint();
    if (this._visible.has('countdown') && this._cdN === 0) this._layers.countdown.querySelector('.cd-num').textContent = t('countdown.go');
    this._hudLabels();
    this._hudCache.time = null; // decimal separator may change
  }

  hideAll() {
    for (const n of Object.keys(this._layers)) if (n !== 'damage') this._hide(n);
    for (const k in this._timers) clearTimeout(this._timers[k]);
  }

  // ------------------------------------------------------------------ title
  showTitle() {
    this._only('title');
    this._renderTitle();
  }

  _renderTitle() {
    const L = this._layers.title;
    L.innerHTML = '';
    const top = el('div', 'ui-topbar');
    top.appendChild(el('div', 'ui-spacer'));
    top.appendChild(this._toggles());
    L.appendChild(top);

    const logo = el('div', 'title-logo');
    const word = t('title.logo');
    const letters = [...word].map((c, i) => `<span class="lt" style="--i:${i}">${esc(c)}</span>`).join('');
    logo.innerHTML = `
      <div class="title-sparkles" aria-hidden="true">
        <span class="sp s1">${ART.sparkle}</span><span class="sp s2">${ART.starBare}</span><span class="sp s3">${ART.sparkle}</span>
        <span class="sp s4">${ART.starBare}</span><span class="sp s5">${ART.sparkle}</span><span class="sp s6">${ART.sparkle}</span>
      </div>
      <div class="title-fox" aria-hidden="true">${art('fox', 'fx')}${art('star', 'st')}</div>
      <h1 class="title-word" aria-label="${esc(word)}">${letters}</h1>
      <div class="title-sub">${esc(t('title.sub'))}</div>`;
    L.appendChild(logo);

    const mid = el('div', 'title-actions');
    mid.appendChild(this._btn({ cls: 'ui-big ui-go title-play', icon: ICON.play, label: t('title.play'), action: 'start' }));
    L.appendChild(mid);
  }

  // ------------------------------------------------------------------ level select
  showLevelSelect(levels, save, selectedId) {
    levels = levels || [];
    save = save || { unlocked: 1, levels: {} };
    const unlocked = Math.max(1, Math.min(levels.length, save.unlocked || 1));
    let sel = selectedId;
    const idx = levels.findIndex((l) => l.id === sel);
    if (idx < 0 || idx >= unlocked) sel = levels[unlocked - 1] && levels[unlocked - 1].id;
    const sameSet = this._sel && this._sel.levels === levels && this._visible.has('select');
    this._sel = { levels, save, unlocked, selectedId: sel };
    this._only('select');
    this._renderSelect(sameSet);
  }

  _renderSelect(keepScroll) {
    const L = this._layers.select;
    const { levels, save, unlocked } = this._sel;
    const prevScroll = keepScroll && this._strip ? this._strip.scrollLeft : null;
    L.innerHTML = '';

    // top bar
    const top = el('div', 'ui-topbar');
    top.appendChild(this._btn({ cls: 'ui-round ui-back', icon: ICON.back, action: 'title-back', aria: t('common.back') }));
    let total = 0;
    for (const l of levels) total += (save.levels && save.levels[l.id] && save.levels[l.id].stars) || 0;
    const head = el('div', 'sel-head');
    head.innerHTML = `<h2 class="sel-title">${esc(t('select.title'))}</h2>
      <div class="sel-total"><span class="ui-star on">${ICON.star}</span><b>${total}</b><span class="of">/ ${levels.length * 3}</span></div>`;
    top.appendChild(head);
    top.appendChild(this._toggles());
    L.appendChild(top);

    // info card
    const card = el('div', 'sel-card ui-interactive');
    L.appendChild(card);
    this._card = card;

    // the journey strip
    const strip = el('div', 'sel-strip ui-interactive');
    const track = el('div', 'sel-track');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'sel-path');
    svg.setAttribute('aria-hidden', 'true');
    track.appendChild(svg);
    strip.appendChild(track);
    L.appendChild(strip);
    this._strip = strip;
    this._track = track;
    this._pathSvg = svg;

    let group = null;
    levels.forEach((lv, i) => {
      const isSub = (lv.kind === 'moon' || lv.kind === 'sky') && group;
      if (!isSub) {
        group = el('div', 'sel-group');
        track.appendChild(group);
      } else {
        group.classList.add('multi');
      }
      group.appendChild(this._badge(lv, i, i < unlocked, (save.levels && save.levels[lv.id]) || null));
    });

    this._bindStripDrag(strip);
    this._fillCard();

    requestAnimationFrame(() => {
      this._drawPath();
      if (prevScroll != null) strip.scrollLeft = prevScroll;
      this._scrollToSelected(prevScroll == null ? 'auto' : 'smooth');
    });
    if (!this._ro && typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => { if (this._visible.has('select')) { this._drawPath(); this._scrollToSelected('auto'); } });
    }
    if (this._ro) { this._ro.disconnect(); this._ro.observe(strip); }
  }

  _badge(lv, i, unlocked, rec) {
    const item = el('div', `sel-item kind-${lv.kind || 'planet'} ${unlocked ? 'unlocked' : 'locked'}`);
    item.style.setProperty('--wave', Math.sin(i * 0.8 + 0.6).toFixed(3));
    item.dataset.id = lv.id;
    const [c1, c2] = lv.uiColors && lv.uiColors.length ? [lv.uiColors[0], lv.uiColors[1] || lv.uiColors[0]] : ['#9ad', '#558'];
    const rings = lv.id === 'saturn' || (lv.planet && lv.planet.rings);
    const ringCols = (lv.planet && lv.planet.rings && lv.planet.rings.colors) || [c1, c2];
    const b = this._btn({ cls: 'sel-badge', action: 'badge', aria: levelName(lv) + (unlocked ? '' : ' — ' + t('select.locked')), data: { id: lv.id } });
    b.style.setProperty('--c1', c1);
    b.style.setProperty('--c2', c2);
    b.style.setProperty('--r1', ringCols[0]);
    b.style.setProperty('--r2', ringCols[1] || ringCols[0]);
    b.innerHTML = `
      ${rings ? `<span class="b-ring back ${lv.id === 'saturn' ? 'big' : ''}"></span>` : ''}
      <span class="b-planet">${lv.kind === 'sky' ? art('cloud', 'b-cloud') : ''}</span>
      ${rings ? `<span class="b-ring front ${lv.id === 'saturn' ? 'big' : ''}"></span>` : ''}
      ${unlocked ? '' : art('lock', 'b-lock')}
      ${art('fox', 'b-fox')}`;
    item.appendChild(b);
    const st = el('div', 'b-stars', starsHTML(unlocked && rec ? rec.stars || 0 : 0));
    if (!unlocked) st.classList.add('dim');
    item.appendChild(st);
    const nm = el('div', 'b-name', esc(levelName(lv)));
    item.appendChild(nm);
    if (lv.id === this._sel.selectedId) item.classList.add('selected');
    if (unlocked && i === this._sel.unlocked - 1 && !(rec && rec.stars)) item.classList.add('next');
    return item;
  }

  _tapBadge(b) {
    const id = b.dataset.id;
    const item = b.closest('.sel-item');
    if (item.classList.contains('locked')) {
      if (item.animate) item.animate(
        [{ transform: 'translateX(0) rotate(0)' }, { transform: 'translateX(-8px) rotate(-6deg)' }, { transform: 'translateX(8px) rotate(6deg)' },
          { transform: 'translateX(-6px) rotate(-4deg)' }, { transform: 'translateX(5px) rotate(3deg)' }, { transform: 'translateX(0) rotate(0)' }],
        { duration: 480, easing: 'ease-out', composite: 'add' });
      return;
    }
    if (this._sel.selectedId !== id) {
      this._sel.selectedId = id;
      for (const it of this._track.querySelectorAll('.sel-item')) it.classList.toggle('selected', it.dataset.id === id);
      this._fillCard(true);
      this._scrollToSelected('smooth');
      this._call('onSelect', id);
    } else {
      // tapping the selected one again: little bounce on the card
      if (this._card.animate) this._card.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.04)' }, { transform: 'scale(1)' }], { duration: 300 });
    }
  }

  _fillCard(animate) {
    const { levels, save, selectedId } = this._sel;
    const i = levels.findIndex((l) => l.id === selectedId);
    const lv = levels[i];
    const card = this._card;
    if (!lv) { card.hidden = true; return; }
    card.hidden = false;
    this._cardContent(card, lv, i, (save.levels && save.levels[lv.id]) || null);
    if (animate && card.animate) {
      card.animate([{ transform: 'translateY(10px) scale(.96)', opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.3,1.6,.5,1)' });
    }
  }

  // planet info card (menu + "next stop" screen): kind, name, fun fact, best result, play button
  _cardContent(card, lv, i, rec) {
    const kindIcon = art(lv.kind === 'moon' ? 'moon' : lv.kind === 'sky' ? 'cloud' : 'planet', 'inl');
    const c1 = (lv.uiColors && lv.uiColors[0]) || '#9ad';
    const c2 = (lv.uiColors && lv.uiColors[1]) || c1;
    const best = rec && rec.bestTime != null
      ? `<div class="card-best"><span class="stars">${starsHTML(rec.stars || 0)}</span><span class="time">${art('stopwatch', 'inl')} ${esc(fmtTime(rec.bestTime))}</span></div>`
      : `<div class="card-best new">${art('sparkles', 'inl')} ${esc(t('select.new'))}</div>`;
    const fact = levelFact(lv);
    card.innerHTML = `
      <div class="card-head">
        <span class="card-orb" style="--c1:${esc(c1)};--c2:${esc(c2)}"></span>
        <div class="card-titles">
          <div class="card-kind">${kindIcon} ${esc(t('kind.' + (lv.kind || 'planet')))} · ${esc(t('select.level', { n: i + 1 }))}</div>
          <h3 class="card-name">${esc(levelName(lv))}</h3>
        </div>
      </div>
      ${fact ? `<p class="card-fact"><b>${art('bulb', 'inl')} ${esc(t('select.fact'))}</b> ${esc(fact)}</p>` : ''}
      <div class="card-foot">${best}</div>`;
    const play = this._btn({ cls: 'ui-big ui-go card-play', icon: ICON.play, label: t('select.play'), action: 'play', data: { id: lv.id } });
    play.classList.add('icon-after');
    card.querySelector('.card-foot').appendChild(play);
  }

  // ------------------------------------------------------------------ "next stop" (after Next on the results)
  showIntro(level, index, rec) {
    this._introData = { level, index, rec: rec || null };
    this._only('intro');
    this._renderIntro();
  }

  _renderIntro() {
    const L = this._layers.intro;
    const { level, index, rec } = this._introData;
    L.innerHTML = '';
    const top = el('div', 'ui-topbar');
    top.appendChild(this._btn({ cls: 'ui-round ui-back', icon: ART.house, action: 'menu', aria: t('pause.menu') }));
    top.appendChild(el('h2', 'sel-title intro-title', esc(t('intro.title'))));
    top.appendChild(this._toggles());
    L.appendChild(top);
    const card = el('div', 'sel-card intro-card ui-interactive');
    this._cardContent(card, level, index, rec);
    L.appendChild(card);
  }

  _scrollToSelected(behavior) {
    const strip = this._strip;
    if (!strip || !this._sel) return;
    const item = this._track.querySelector('.sel-item.selected');
    if (!item) return;
    const sr = strip.getBoundingClientRect();
    const ir = item.getBoundingClientRect();
    const target = strip.scrollLeft + (ir.left + ir.width / 2) - (sr.left + sr.width / 2);
    try { strip.scrollTo({ left: target, behavior }); } catch { strip.scrollLeft = target; }
  }

  _drawPath() {
    const track = this._track, svg = this._pathSvg;
    if (!track || !svg) return;
    const tr = track.getBoundingClientRect();
    const pts = [];
    for (const p of track.querySelectorAll('.b-planet')) {
      const r = p.getBoundingClientRect();
      pts.push([r.left - tr.left + r.width / 2, r.top - tr.top + r.height / 2]);
    }
    const w = track.scrollWidth, h = track.clientHeight;
    svg.setAttribute('width', w);
    svg.setAttribute('height', h);
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const seg = (a, b) => {
      const mx = (a[0] + b[0]) / 2;
      return `C${mx.toFixed(1)} ${a[1].toFixed(1)} ${mx.toFixed(1)} ${b[1].toFixed(1)} ${b[0].toFixed(1)} ${b[1].toFixed(1)}`;
    };
    const u = Math.max(1, Math.min(pts.length, this._sel.unlocked));
    let dOn = '', dOff = '';
    if (pts.length) {
      dOn = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
      for (let i = 1; i < u; i++) dOn += seg(pts[i - 1], pts[i]);
      if (u < pts.length) {
        dOff = `M${pts[u - 1][0].toFixed(1)} ${pts[u - 1][1].toFixed(1)}`;
        for (let i = u; i < pts.length; i++) dOff += seg(pts[i - 1], pts[i]);
      }
    }
    svg.innerHTML = `<path class="p-off" d="${dOff}"/><path class="p-on-shadow" d="${dOn}"/><path class="p-on" d="${dOn}"/>`;
  }

  _bindStripDrag(strip) {
    // mouse drag-to-scroll + vertical wheel → horizontal scroll (touch scrolls natively)
    let drag = null;
    this._dragged = false;
    strip.addEventListener('pointerdown', (e) => {
      this._dragged = false;
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      drag = { x: e.clientX, s: strip.scrollLeft, moved: false };
    });
    strip.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      if (!drag.moved && Math.abs(dx) > 7) { drag.moved = true; this._dragged = true; strip.classList.add('dragging'); }
      if (drag.moved) strip.scrollLeft = drag.s - dx;
    });
    const end = () => {
      if (drag && drag.moved) setTimeout(() => { this._dragged = false; }, 0);
      drag = null;
      strip.classList.remove('dragging');
    };
    strip.addEventListener('pointerup', end);
    strip.addEventListener('pointerleave', end);
    strip.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { strip.scrollLeft += e.deltaY; e.preventDefault(); }
    }, { passive: false });
  }

  // ------------------------------------------------------------------ HUD
  _buildHUD() {
    const L = this._layers.hud;
    L.innerHTML = `
      <div class="hud-shake">
        <div class="hud-left">
          <div class="hud-hearts"></div>
          <div class="hud-counters">
            <div class="hud-pill coins"><span class="coin-ico" aria-hidden="true">${ART.starBare}</span><b class="v">0</b></div>
            <div class="hud-pill fruits">${art('strawberry', 'fruit-ico')}<b class="v">0</b></div>
          </div>
        </div>
        <div class="hud-center">
          <div class="hud-progress">
            <div class="pg-bar"><div class="pg-fill"></div></div>
            <div class="pg-runner">${art('fox', 'pg-fox')}</div>
            ${art('finish', 'pg-flag')}
          </div>
          <div class="hud-timer">${art('stopwatch', 'tm-ico')}<b class="v">0,0</b></div>
        </div>
        <div class="hud-right">
          <div class="hud-power" hidden>
            <svg viewBox="0 0 64 64" class="pw-ring" aria-hidden="true">
              <circle class="pw-bg" cx="32" cy="32" r="27"/>
              <circle class="pw-arc" cx="32" cy="32" r="27" pathLength="100"/>
            </svg>
            <span class="pw-star">${ICON.star}</span>
            <span class="pw-tag"></span>
            <b class="pw-secs">0</b>
          </div>
        </div>
      </div>`;
    const pauseBtn = this._btn({ cls: 'ui-round hud-pause', icon: ICON.pause, action: 'pause', aria: t('hud.pause') });
    pauseBtn.tabIndex = -1;
    L.querySelector('.hud-right').prepend(pauseBtn);
    const q = (s) => L.querySelector(s);
    this._hud = {
      shake: q('.hud-shake'), hearts: q('.hud-hearts'), coins: q('.coins .v'), coinsPill: q('.coins'),
      fruits: q('.fruits .v'), fruitsPill: q('.fruits'), fill: q('.pg-fill'), runner: q('.pg-runner'),
      timer: q('.hud-timer .v'), power: q('.hud-power'), pwArc: q('.pw-arc'), pwSecs: q('.pw-secs'), pwTag: q('.pw-tag'),
      pause: pauseBtn, heartEls: [],
    };
    this._hudCache = { lives: null, maxLives: null, coins: null, fruits: null, time: null, progress: null, powerType: undefined, powerArc: null, powerSecs: null };
    this._setHearts(LIVES, LIVES);
  }

  _hudLabels() {
    const h = this._hud;
    h.pause.setAttribute('aria-label', t('hud.pause'));
    h.coinsPill.title = t('hud.coins');
    h.fruitsPill.title = t('hud.fruits');
    h.hearts.title = t('hud.lives');
  }

  _setHearts(lives, maxLives) {
    const h = this._hud, c = this._hudCache;
    if (maxLives !== c.maxLives) {
      h.hearts.innerHTML = '';
      h.heartEls = [];
      for (let i = 0; i < maxLives; i++) {
        const s = el('span', 'heart', ICON.heart);
        h.hearts.appendChild(s);
        h.heartEls.push(s);
      }
      c.maxLives = maxLives;
      c.lives = null;
    }
    const prev = c.lives == null ? lives : c.lives;
    h.heartEls.forEach((s, i) => {
      const alive = i < lives;
      if (!alive && i < prev && s.animate) {
        s.animate([
          { transform: 'scale(1)', filter: 'none' },
          { transform: 'scale(1.45) rotate(-12deg)', filter: 'brightness(1.4)' },
          { transform: 'scale(1.1) rotate(10deg) translateY(2px)' },
          { transform: 'scale(1) rotate(0)' }], { duration: 600, easing: 'ease-out' });
      } else if (alive && i >= prev && s.animate) {
        s.animate([{ transform: 'scale(.4)' }, { transform: 'scale(1.3)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' });
      }
      s.classList.toggle('lost', !alive);
    });
    c.lives = lives;
  }

  showHUD() {
    const keep = this._visible.has('countdown') ? ['hud', 'countdown'] : ['hud'];
    this._only(...keep);
    this._hudLabels();
    if (!hintShownThisSession) {
      hintShownThisSession = true;
      this._renderHint();
      this._show('hint');
      clearTimeout(this._timers.hint);
      this._timers.hint = setTimeout(() => {
        const L = this._layers.hint;
        L.classList.add('is-out');
        this._timers.hint = setTimeout(() => { this._hide('hint'); L.classList.remove('is-out'); }, 450);
      }, 3600);
    }
  }

  _renderHint() {
    const L = this._layers.hint;
    if (isTouchDevice()) {
      L.innerHTML = `<div class="hint-pill">${art('hand', 'hint-hand')}<b>${esc(t('hint.touch'))}</b><span class="arrows">${art('arrowLeft')}${art('arrowRight')}${art('arrowUp')}${art('arrowDown')}</span></div>`;
    } else {
      L.innerHTML = `<div class="hint-pill"><b>${esc(t('hint.keys'))}</b>
        <span class="keys"><kbd>${ART.keyLeft}</kbd><kbd>${ART.keyRight}</kbd><kbd>${ART.keyUp}</kbd><kbd>${ART.keyDown}</kbd><span class="slash">/</span><kbd class="wide">${esc(t('hint.space'))}</kbd></span></div>`;
    }
  }

  updateHUD(s) {
    if (!s) return;
    const h = this._hud, c = this._hudCache;
    const maxLives = s.maxLives != null ? s.maxLives : LIVES;
    if (s.lives != null && (s.lives !== c.lives || maxLives !== c.maxLives)) this._setHearts(Math.max(0, s.lives), maxLives);

    if (s.coins != null && s.coins !== c.coins) {
      const up = c.coins != null && s.coins > c.coins;
      h.coins.textContent = s.coins;
      c.coins = s.coins;
      if (up && h.coinsPill.animate) h.coinsPill.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.22)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' });
    }
    if (s.fruits != null && s.fruits !== c.fruits) {
      const up = c.fruits != null && s.fruits > c.fruits;
      h.fruits.textContent = s.fruits;
      c.fruits = s.fruits;
      if (up && h.fruitsPill.animate) h.fruitsPill.animate([{ transform: 'scale(1) rotate(0)' }, { transform: 'scale(1.35) rotate(-8deg)' }, { transform: 'scale(1) rotate(0)' }], { duration: 360, easing: 'ease-out' });
    }
    if (s.time != null) {
      const tt = Math.floor(s.time * 10);
      if (tt !== c.time) { c.time = tt; h.timer.textContent = fmtTime(tt / 10); }
    }
    if (s.progress != null) {
      const p = Math.round(Math.max(0, Math.min(1, s.progress)) * 1000) / 1000;
      if (p !== c.progress) {
        c.progress = p;
        h.fill.style.transform = `scaleX(${p})`;
        h.runner.style.transform = `translateX(${(p * 100).toFixed(1)}%)`;
      }
    }
    const pw = s.power;
    const type = pw && pw.remaining > 0 ? pw.type : null;
    if (type !== c.powerType) {
      c.powerType = type;
      h.power.hidden = !type;
      if (type) {
        h.power.className = `hud-power ${type === 'ghost' ? 'ghost' : 'boost'}`;
        h.pwTag.innerHTML = art(type === 'ghost' ? 'ghost' : 'bolt');
        h.power.title = t(type === 'ghost' ? 'power.ghost' : 'power.boost');
        if (h.power.animate) h.power.animate([{ transform: 'scale(.2) rotate(-90deg)' }, { transform: 'scale(1.2) rotate(10deg)' }, { transform: 'scale(1)' }], { duration: 450, easing: 'ease-out' });
      }
      c.powerArc = null; c.powerSecs = null;
    }
    if (type) {
      const frac = Math.max(0, Math.min(1, pw.remaining / (pw.total || 1)));
      const arc = Math.round(frac * 200) / 2;
      if (arc !== c.powerArc) { c.powerArc = arc; h.pwArc.style.strokeDashoffset = String(100 - arc); }
      const secs = Math.ceil(pw.remaining);
      if (secs !== c.powerSecs) {
        c.powerSecs = secs;
        h.pwSecs.textContent = secs;
        h.power.classList.toggle('ending', pw.remaining <= 2.5);
      }
    }
  }

  flashDamage() {
    const d = this._layers.damage;
    if (d.animate) {
      d.animate([{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 0 }], { duration: 650, easing: 'ease-out' });
      this._hud.shake.animate([
        { transform: 'translate(0,0)' }, { transform: 'translate(-9px,4px)' }, { transform: 'translate(8px,-5px)' },
        { transform: 'translate(-6px,-3px)' }, { transform: 'translate(5px,3px)' }, { transform: 'translate(0,0)' }], { duration: 420, easing: 'ease-out' });
    }
  }

  // ------------------------------------------------------------------ countdown
  showCountdown(n) {
    const L = this._layers.countdown;
    this._cdN = n;
    this._hide('pause');
    this._show('countdown');
    const colors = ['go', 'c1', 'c2', 'c3'];
    L.innerHTML = '';
    const num = el('div', `cd-num ${n <= 0 ? 'go' : colors[Math.min(3, n)]}`);
    num.textContent = n <= 0 ? t('countdown.go') : String(n);
    L.appendChild(num);
    clearTimeout(this._timers.cd);
    this._timers.cd = setTimeout(() => this._hide('countdown'), n <= 0 ? 850 : 1300);
  }

  // ------------------------------------------------------------------ pause
  showPause() {
    this._hide('countdown');
    this._hide('hint');
    this._show('pause');
    this._renderPause();
  }

  _renderPause() {
    const L = this._layers.pause;
    L.innerHTML = '';
    const card = el('div', 'ui-card pause-card ui-interactive');
    card.innerHTML = `<div class="pause-mute"></div><h2 class="card-title">${esc(t('pause.title'))}</h2>`;
    card.querySelector('.pause-mute').appendChild(this._muteBtn());
    const row = el('div', 'btn-col');
    row.appendChild(this._btn({ cls: 'ui-big ui-go', icon: ICON.play, label: t('pause.resume'), action: 'resume' }));
    const sub = el('div', 'btn-row');
    sub.appendChild(this._btn({ cls: 'ui-mid ui-pink', icon: ICON.retry, label: t('pause.retry'), action: 'retry' }));
    sub.appendChild(this._btn({ cls: 'ui-mid ui-blue', icon: ART.house, label: t('pause.menu'), action: 'menu' }));
    row.appendChild(sub);
    card.appendChild(row);
    L.appendChild(card);
  }

  // ------------------------------------------------------------------ results
  showResults(data) {
    this._resultsData = data || {};
    this._only('results');
    this._renderResults(this._resultsData, false);
  }

  _renderResults(d, quiet) {
    const L = this._layers.results;
    L.innerHTML = '';
    const stars = Math.max(0, Math.min(3, d.stars || 0));
    const wrap = el('div', 'res-wrap');
    const card = el('div', `ui-card res-card ui-interactive ${quiet ? 'quiet' : ''}`);
    let bigStars = '';
    for (let i = 0; i < 3; i++) {
      bigStars += `<span class="res-star ${i < stars ? 'on' : ''} s${i}" style="--d:${0.35 + i * 0.45}s">${ICON.star}${i < stars ? '<i class="burst"></i>' : ''}</span>`;
    }
    const c1 = (d.level && d.level.uiColors && d.level.uiColors[0]) || '#9ad';
    const c2 = (d.level && d.level.uiColors && d.level.uiColors[1]) || c1;
    let extra = '';
    if (d.newBest) extra += `<div class="res-badge best">${art('trophy', 'inl')} ${esc(t('results.newBest'))}</div>`;
    if (d.isLast) extra += `<div class="res-badge last">${art('rocket', 'inl')} ${esc(t('results.allDone'))}</div>`;
    else if (d.unlockedNext) {
      extra += `<div class="res-badge unlock">${art('unlock', 'inl')} ${esc(d.nextLevel ? t('results.unlocked', { name: levelName(d.nextLevel) }) : t('results.unlockedGeneric'))}</div>`;
    }
    card.innerHTML = `
      <div class="res-a">
        <div class="res-head">
          <span class="card-orb" style="--c1:${esc(c1)};--c2:${esc(c2)}"></span>
          <div>
            <div class="res-bravo">${esc(t('results.bravo'))}</div>
            <h2 class="res-name">${esc(levelName(d.level))}</h2>
          </div>
        </div>
        <div class="res-stars">${bigStars}</div>
      </div>
      <div class="res-b">
        <div class="res-stats">
          <div class="stat">${art('stopwatch', 'ic')}<b>${esc(fmtTime(d.time))}</b></div>
          <div class="stat"><span class="coin-ico" aria-hidden="true">${ART.starBare}</span><b>${d.coins || 0}</b></div>
          <div class="stat">${art('strawberry', 'ic')}<b>${d.fruits || 0}</b></div>
        </div>
        ${extra ? `<div class="res-extra">${extra}</div>` : ''}
        <div class="res-buttons"></div>
      </div>`;
    const btns = card.querySelector('.res-buttons');
    const sub = el('div', 'btn-row');
    // whenever the next level is open, "Next" is the big button (it leads to the next planet's info card)
    if ((d.hasNext || d.unlockedNext) && !d.isLast) {
      btns.appendChild(this._btn({ cls: 'ui-big ui-go icon-after res-next', icon: ICON.play, label: t('results.next'), action: 'next' }));
      sub.appendChild(this._btn({ cls: 'ui-mid ui-pink', icon: ICON.retry, label: t('results.retry'), action: 'retry' }));
      sub.appendChild(this._btn({ cls: 'ui-mid ui-blue', icon: ART.house, label: t('results.menu'), action: 'menu' }));
    } else {
      btns.appendChild(this._btn({ cls: 'ui-big ui-go', icon: ART.house, label: t('results.menu'), action: 'menu' }));
      sub.appendChild(this._btn({ cls: 'ui-mid ui-pink', icon: ICON.retry, label: t('results.retry'), action: 'retry' }));
    }
    btns.appendChild(sub);
    wrap.appendChild(card);
    if (!quiet) {
      const conf = el('div', 'res-confetti');
      const glyphs = [ART.starBare, ART.sparkle, ART.heart, ART.starBare, ART.sparkle, ART.flower];
      const cols = ['#ffd23f', '#ff5fa2', '#3ee6b0', '#4cc9ff', '#b388ff', '#ff8a3d'];
      let html = '';
      for (let i = 0; i < 26; i++) {
        html += `<i style="left:${(i * 37) % 100}%;color:${cols[i % cols.length]};--dl:${((i * 0.23) % 2.4).toFixed(2)}s;--du:${(2.6 + (i % 5) * 0.4).toFixed(1)}s;--sz:${(0.9 + (i % 3) * 0.5).toFixed(1)}em;--dx:${((i % 7) - 3) * 14}px">${glyphs[i % glyphs.length]}</i>`;
      }
      conf.innerHTML = html;
      L.appendChild(conf);
    }
    L.appendChild(wrap);
  }

  // ------------------------------------------------------------------ game over
  showGameOver(data) {
    this._goData = data || {};
    this._only('gameover');
    this._renderGameOver(this._goData);
  }

  _renderGameOver(d) {
    const L = this._layers.gameover;
    L.innerHTML = '';
    const p = Math.max(0, Math.min(1, d.progress || 0));
    const pct = Math.round(p * 100);
    const card = el('div', 'ui-card go-card ui-interactive');
    card.innerHTML = `
      <div class="go-fox" aria-hidden="true">${art('foxSad', 'fox')}${art('tear', 'tear')}</div>
      <div class="go-text">
        <h2 class="card-title">${esc(t('gameover.title'))}</h2>
        <div class="go-level">${esc(levelName(d.level))}</div>
        <div class="go-progress">
          <div class="pg-bar"><div class="pg-fill" style="transform:scaleX(${p})"></div></div>
          <div class="pg-runner" style="transform:translateX(${pct}%)">${art('fox', 'pg-fox')}</div>
          ${art('finish', 'pg-flag')}
        </div>
        <div class="go-pct">${esc(t('gameover.progress', { pct }))}</div>
        <div class="res-stats small">
          <div class="stat"><span class="coin-ico" aria-hidden="true">${ART.starBare}</span><b>${d.coins || 0}</b></div>
          <div class="stat">${art('strawberry', 'ic')}<b>${d.fruits || 0}</b></div>
        </div>
        <p class="go-cheer">${art('heartInk', 'inl')} ${esc(t('gameover.cheer'))}</p>
        <div class="go-buttons"></div>
      </div>`;
    const btns = card.querySelector('.go-buttons');
    btns.appendChild(this._btn({ cls: 'ui-big ui-go', icon: ICON.retry, label: t('gameover.retry'), action: 'retry' }));
    btns.appendChild(this._btn({ cls: 'ui-mid ui-blue', icon: ART.house, label: t('gameover.menu'), action: 'menu' }));
    L.appendChild(card);
  }
}
