// Keyboard + touch/mouse swipe input. Produces a queue of actions the game drains each frame:
// 'left' | 'right' | 'jump' | 'slide' | 'pause'

const SWIPE_PX = 28;        // movement that counts as a swipe
const TAP_MAX_MS = 260;
const TAP_MAX_PX = 14;

const KEYS = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'jump', KeyW: 'jump', Space: 'jump',
  ArrowDown: 'slide', KeyS: 'slide',
  Escape: 'pause', KeyP: 'pause',
};

function isUiTarget(el) {
  return !!(el && el.closest && el.closest('button, a, input, select, [data-ui], .ui-btn, .ui-interactive'));
}

export class Input {
  constructor(target = window) {
    this.queue = [];
    this.enabled = false;
    this.onAnyGesture = null; // called on the first key/pointer (used to unlock audio)
    this._ptr = null;

    window.addEventListener('keydown', (e) => {
      this.onAnyGesture?.();
      const a = KEYS[e.code];
      if (!a) return;
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (e.repeat && a !== 'slide') return;
      if (this.enabled || a === 'pause') this.queue.push(a);
    });

    target.addEventListener('pointerdown', (e) => {
      this.onAnyGesture?.();
      if (!this.enabled || isUiTarget(e.target)) { this._ptr = null; return; }
      this._ptr = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), fired: false };
    }, { passive: true });

    target.addEventListener('pointermove', (e) => {
      const p = this._ptr;
      if (!p || p.id !== e.pointerId || p.fired) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_PX) return;
      p.fired = true; // one action per swipe; fire as soon as the threshold is crossed (snappy)
      if (Math.abs(dx) > Math.abs(dy)) this.queue.push(dx < 0 ? 'left' : 'right');
      else this.queue.push(dy < 0 ? 'jump' : 'slide');
    }, { passive: true });

    const end = (e) => {
      const p = this._ptr;
      if (!p || p.id !== e.pointerId) return;
      this._ptr = null;
      if (p.fired || !this.enabled) return;
      const moved = Math.hypot(e.clientX - p.x, e.clientY - p.y);
      if (moved <= TAP_MAX_PX && performance.now() - p.t <= TAP_MAX_MS) this.queue.push('jump'); // tap = jump
    };
    target.addEventListener('pointerup', end, { passive: true });
    target.addEventListener('pointercancel', () => { this._ptr = null; }, { passive: true });

    // stop iOS rubber-banding / double-tap zoom
    // (only while playing — menus may need to scroll their level strip)
    document.addEventListener('touchmove', (e) => { if (this.enabled) e.preventDefault(); }, { passive: false });
    document.addEventListener('dblclick', (e) => e.preventDefault());
  }

  drain() {
    const q = this.queue;
    this.queue = [];
    return q;
  }

  clear() { this.queue.length = 0; this._ptr = null; }
}
