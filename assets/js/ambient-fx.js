// Futuristic Living Background Engine — Shared across Admin, ICSE, ISC & CBSE.
// Upgrades <div class="ambient"> with:
//  - Architectural dot-matrix + cursor spotlight mask
//  - Concentric Orbital Telemetry Rings (SVG) + radar sweep
//  - Lightweight HiDPI Neural Constellation Mesh (<canvas>)
//  - Radial energy pulse wave on board switch (adm:board) & theme toggle (data-theme)
// Automatically pauses when the tab is hidden and respects prefers-reduced-motion.
(() => {
  'use strict';
  const ambient = document.querySelector('.ambient');
  if (!ambient || ambient.dataset.fxReady === '1') return;
  ambient.dataset.fxReady = '1';

  const root = document.documentElement;
  const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isTouch = window.matchMedia && matchMedia('(pointer: coarse)').matches;

  // Inject layered markup inside existing .ambient (keeps .orb.o1/o2/o3 intact!)
  const NS = 'http://www.w3.org/2000/svg';
  const mk = (tag, cls) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    return el;
  };

  const grid = mk('div', 'amb-grid');
  const gridHi = mk('div', 'amb-grid-hi');
  const spotlight = mk('div', 'amb-spotlight');
  const radar = mk('div', 'amb-radar');

  const orbital = mk('div', 'amb-orbital');
  orbital.innerHTML = `
    <svg viewBox="0 0 1000 1000" aria-hidden="true">
      <circle class="amb-ring-static" cx="500" cy="500" r="190"/>
      <circle class="amb-ring-static" cx="500" cy="500" r="300"/>
      <circle class="amb-ring-static" cx="500" cy="500" r="420"/>
      <g class="amb-orbit-fast">
        <circle class="amb-ring-dash" cx="500" cy="500" r="190" stroke-dasharray="4 14"/>
        <path class="amb-ring-arc" d="M 500 310 A 190 190 0 0 1 671 416"/>
        <circle class="amb-orbit-dot" cx="500" cy="310" r="3.2"/>
      </g>
      <g class="amb-orbit-ccw">
        <circle class="amb-ring-dash" cx="500" cy="500" r="300" stroke-dasharray="2 12"/>
        <path class="amb-ring-arc" d="M 200 500 A 300 300 0 0 1 350 240"/>
        <path class="amb-ring-arc" d="M 800 500 A 300 300 0 0 1 650 760"/>
        <circle class="amb-orbit-dot" cx="350" cy="240" r="3.8"/>
        <circle class="amb-orbit-dot" cx="650" cy="760" r="2.8"/>
      </g>
      <g class="amb-orbit-cw">
        <circle class="amb-ring-dash" cx="500" cy="500" r="420" stroke-dasharray="1 18"/>
        <path class="amb-ring-arc" d="M 500 80 A 420 420 0 0 1 834 246"/>
        <path class="amb-ring-arc" d="M 500 920 A 420 420 0 0 1 166 754"/>
        <circle class="amb-orbit-dot" cx="834" cy="246" r="3.4"/>
      </g>
    </svg>`;

  const canvas = mk('canvas', 'amb-canvas');
  const pulseEl = mk('div', 'amb-pulse');

  ambient.append(grid, orbital, radar, canvas, gridHi, spotlight, pulseEl);

  /* ---------- Color helper (tracks live --fx-rgb smoothly!) ---------- */
  function readRgb() {
    const raw = getComputedStyle(root).getPropertyValue('--fx-rgb').trim();
    const parts = raw.split(',').map((n) => parseInt(n.trim(), 10));
    if (parts.length === 3 && parts.every((n) => !isNaN(n))) return parts;
    return root.dataset.theme === 'light' ? [51, 65, 85] : [226, 232, 240];
  }
  let rgb = readRgb();
  let targetRgb = rgb.slice();

  function syncColor() {
    targetRgb = readRgb();
  }

  /* ---------- Energy pulse wave ---------- */
  function pulse() {
    if (reduced) return;
    pulseEl.classList.remove('is-go');
    // Force reflow so rapid switches replay cleanly
    void pulseEl.offsetWidth;
    pulseEl.classList.add('is-go');
  }

  window.AmbientFX = { pulse, syncColor };

  window.addEventListener('adm:board', () => {
    setTimeout(() => { syncColor(); pulse(); }, 16);
  });
  new MutationObserver(() => {
    setTimeout(() => { syncColor(); pulse(); }, 16);
  }).observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-board'] });

  /* ---------- Smooth cursor tracking (desktop) ---------- */
  const ptr = { x: window.innerWidth * 0.5, y: window.innerHeight * 0.35, tx: window.innerWidth * 0.5, ty: window.innerHeight * 0.35, active: false };
  if (!reduced && !isTouch) {
    window.addEventListener('pointermove', (e) => {
      ptr.tx = e.clientX;
      ptr.ty = e.clientY;
      if (!ptr.active) {
        ptr.active = true;
        ambient.style.setProperty('--fx-active', '1');
      }
    }, { passive: true });
    document.addEventListener('pointerleave', () => {
      ptr.active = false;
      ambient.style.setProperty('--fx-active', '0');
    });
  }

  /* ---------- Neural Constellation Mesh (<canvas>) ---------- */
  const ctx = canvas.getContext('2d', { alpha: true });
  let W = 0, H = 0, dpr = 1, nodes = [], rafId = 0;

  function buildNodes() {
    const mobile = W < 680;
    const count = mobile ? 24 : Math.min(58, Math.max(32, Math.floor((W * H) / 28000)));
    nodes = [];
    for (let i = 0; i < count; i++) {
      nodes.push({
        x: Math.random() * W,
        y: Math.random() * H,
        vx: (Math.random() - 0.5) * (mobile ? 0.2 : 0.3),
        vy: (Math.random() - 0.5) * (mobile ? 0.2 : 0.3),
        r: Math.random() * 1.5 + 1.0,
        phase: Math.random() * Math.PI * 2
      });
    }
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    buildNodes();
    if (reduced) drawFrame(0, true);
  }

  function drawFrame(t, staticOnly) {
    // Ease active RGB toward target RGB for silky board/theme transitions
    for (let i = 0; i < 3; i++) rgb[i] += (targetRgb[i] - rgb[i]) * 0.08;
    const cr = Math.round(rgb[0]), cg = Math.round(rgb[1]), cb = Math.round(rgb[2]);
    const isLight = root.dataset.theme === 'light';

    // Ease cursor spotlight CSS vars
    if (!staticOnly && !isTouch) {
      ptr.x += (ptr.tx - ptr.x) * 0.14;
      ptr.y += (ptr.ty - ptr.y) * 0.14;
      ambient.style.setProperty('--fx-mx', ptr.x.toFixed(1) + 'px');
      ambient.style.setProperty('--fx-my', ptr.y.toFixed(1) + 'px');
    }

    ctx.clearRect(0, 0, W, H);
    const linkDist = W < 680 ? 115 : 155;
    const linkDistSq = linkDist * linkDist;
    const ptrDist = 200;
    const ptrDistSq = ptrDist * ptrDist;

    // Move nodes
    if (!staticOnly) {
      for (const n of nodes) {
        n.x += n.vx;
        n.y += n.vy;
        if (n.x < -20) n.x = W + 20; else if (n.x > W + 20) n.x = -20;
        if (n.y < -20) n.y = H + 20; else if (n.y > H + 20) n.y = -20;

        // Subtle attraction toward cursor without clumping
        if (ptr.active && !isTouch) {
          const dx = ptr.x - n.x, dy = ptr.y - n.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < ptrDistSq && d2 > 900) {
            n.x += dx * 0.0022;
            n.y += dy * 0.0022;
          }
        }
      }
    }

    // Draw hairline constellation filaments
    const lineAlphaBase = isLight ? 0.15 : 0.24;
    ctx.lineWidth = 0.85;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const dx = a.x - b.x, dy = a.y - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < linkDistSq) {
          const f = 1 - d2 / linkDistSq;
          ctx.strokeStyle = `rgba(${cr},${cg},${cb},${(f * lineAlphaBase).toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }

      // Connect nearby nodes softly to the pointer
      if (ptr.active && !isTouch) {
        const dx = a.x - ptr.x, dy = a.y - ptr.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < ptrDistSq) {
          const f = 1 - d2 / ptrDistSq;
          ctx.strokeStyle = `rgba(${cr},${cg},${cb},${(f * (isLight ? 0.26 : 0.42)).toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(ptr.x, ptr.y);
          ctx.stroke();
        }
      }
    }

    // Draw gently breathing node dots
    const dotBase = isLight ? 0.3 : 0.52;
    for (const n of nodes) {
      const breath = staticOnly ? 1 : 0.72 + 0.28 * Math.sin(t * 0.0018 + n.phase);
      ctx.fillStyle = `rgba(${cr},${cg},${cb},${(dotBase * breath).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r * (0.9 + 0.14 * breath), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function loop(t) {
    if (document.hidden) { rafId = 0; return; }
    drawFrame(t, false);
    rafId = requestAnimationFrame(loop);
  }

  function start() {
    if (reduced || rafId || document.hidden) return;
    rafId = requestAnimationFrame(loop);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    } else {
      syncColor();
      start();
    }
  });

  window.addEventListener('resize', () => {
    clearTimeout(resize._t);
    resize._t = setTimeout(resize, 160);
  }, { passive: true });

  resize();
  syncColor();
  start();
})();
