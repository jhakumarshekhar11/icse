// Responsive mobile menu:
// - Laptops & PCs (>1000px): existing top bar stays unchanged (display: contents).
// - Tablets (641px–1000px): polished glass popover anchored under the top bar over a dimmed scrim.
// - Phones (<=640px): thumb-friendly bottom sheet drawer with drag handle, scroll lock, and swipe-down to dismiss.
(() => {
  'use strict';
  const nav = document.querySelector('.nav');
  const btn = document.getElementById('navToggle');
  const panel = document.getElementById('navLinks');
  if (!nav || !btn || !panel) return;

  const anchorParent = panel.parentNode;
  const mqWide = window.matchMedia('(min-width: 1001px)');
  const mqPhone = window.matchMedia('(max-width: 640px)');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Backdrop scrim on body so it always covers the full viewport
  const scrim = document.createElement('div');
  scrim.className = 'nav-scrim';
  scrim.setAttribute('aria-hidden', 'true');
  document.body.appendChild(scrim);

  // Sheet header (drag handle + title + close button), shown only in phone bottom-sheet mode
  const head = document.createElement('div');
  head.className = 'nav-sheet-head';
  head.innerHTML = '<i class="nav-handle" aria-hidden="true"></i><div class="nav-sheet-bar"><span class="nav-sheet-title">Menu</span><button class="ib nav-sheet-x" type="button" aria-label="Close menu"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>';
  panel.insertBefore(head, panel.firstChild);

  // Sync a right-aligned Dark/Light status pill on the Theme button inside the menu
  const themeBtn = panel.querySelector('#themeBtn');
  if (themeBtn) {
    const modeBadge = document.createElement('span');
    modeBadge.className = 'nav-mode';
    themeBtn.appendChild(modeBadge);
    const syncThemeLabel = () => {
      const light = document.documentElement.getAttribute('data-theme') === 'light';
      modeBadge.textContent = light ? 'Light' : 'Dark';
    };
    syncThemeLabel();
    new MutationObserver(syncThemeLabel).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  let isOpen = false, closeTimer = 0, portaled = false;

  function restorePanel() {
    if (!portaled) return;
    portaled = false;
    panel.classList.remove('nav-sheet', 'is-open', 'dragging');
    panel.style.transform = '';
    if (anchorParent && btn.parentNode === anchorParent) anchorParent.insertBefore(panel, btn);
    else if (anchorParent) anchorParent.appendChild(panel);
  }

  function set(on) {
    if (on === isOpen) return;
    clearTimeout(closeTimer);
    isOpen = !!on;
    btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    btn.setAttribute('aria-label', isOpen ? 'Close menu' : 'Open menu');

    const phone = mqPhone.matches;
    if (isOpen) {
      if (phone) {
        portaled = true;
        panel.classList.add('nav-sheet');
        document.body.appendChild(panel);
        document.documentElement.classList.add('nav-sheet-lock');
        scrim.classList.add('is-sheet');
      } else {
        restorePanel();
        scrim.classList.remove('is-sheet');
      }
      nav.classList.add('nav-open');
      scrim.classList.add('on');
      requestAnimationFrame(() => { if (isOpen) panel.classList.add('is-open'); });
    } else {
      nav.classList.remove('nav-open');
      panel.classList.remove('is-open', 'dragging');
      panel.style.transform = '';
      scrim.classList.remove('on');
      document.documentElement.classList.remove('nav-sheet-lock');
      closeTimer = setTimeout(() => {
        if (!isOpen) {
          scrim.classList.remove('is-sheet');
          restorePanel();
        }
      }, reduced ? 0 : 260);
    }
  }

  btn.addEventListener('click', () => set(!isOpen));
  scrim.addEventListener('click', () => set(false));
  const closeBtn = head.querySelector('.nav-sheet-x');
  if (closeBtn) closeBtn.addEventListener('click', () => { set(false); btn.focus(); });

  // Swipe-down to dismiss on phones
  let dragY = 0, startY = 0, startT = 0, dragging = false;
  panel.addEventListener('touchstart', (e) => {
    if (!isOpen || !portaled || e.touches.length !== 1 || panel.scrollTop > 0) return;
    startY = e.touches[0].clientY;
    startT = Date.now();
    dragY = 0;
    dragging = true;
  }, { passive: true });

  panel.addEventListener('touchmove', (e) => {
    if (!dragging) return;
    const dy = e.touches[0].clientY - startY;
    if (dy <= 0) {
      if (dragY > 0) { dragY = 0; panel.style.transform = ''; }
      return;
    }
    if (e.cancelable) e.preventDefault();
    dragY = dy;
    panel.classList.add('dragging');
    panel.style.transform = `translate3d(0, ${dy}px, 0)`;
  }, { passive: false });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    panel.classList.remove('dragging');
    const velocity = dragY / Math.max(1, Date.now() - startT);
    if (dragY > 70 || (dragY > 28 && velocity > 0.45)) {
      set(false);
    } else {
      panel.style.transform = '';
    }
    dragY = 0;
  };
  panel.addEventListener('touchend', endDrag, { passive: true });
  panel.addEventListener('touchcancel', endDrag, { passive: true });

  document.addEventListener('pointerdown', (e) => {
    if (isOpen && !panel.contains(e.target) && !btn.contains(e.target) && e.target !== scrim) set(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen) { set(false); btn.focus(); }
  });
  document.addEventListener('click', (e) => {
    if (isOpen && panel.contains(e.target) && e.target.closest('a, #savedBtn, #histBtn')) set(false);
  }, true);

  const onBreakpoint = () => { if (isOpen) set(false); else restorePanel(); };
  if (mqWide.addEventListener) {
    mqWide.addEventListener('change', onBreakpoint);
    mqPhone.addEventListener('change', onBreakpoint);
  } else if (mqWide.addListener) {
    mqWide.addListener(onBreakpoint);
    mqPhone.addListener(onBreakpoint);
  }
})();