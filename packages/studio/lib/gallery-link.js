// Injected by @lusil/studio/astro only during development.
(() => {
  const url = '__STUDIO_URL__';
  function mount() {
    // Older galleries have a fixed localhost link on the empty state.
    for (const link of document.querySelectorAll('.empty-gallery a[href="http://127.0.0.1:4322/"]')) {
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    const existing = document.querySelector('a.open-studio');
    if (existing) {
      existing.href = url;
      return;
    }
    const nav = document.querySelector('.site-nav') || document.querySelector('.site-header');
    const button = document.createElement('a');
    button.className = 'open-studio';
    button.href = url;
    button.target = '_blank';
    button.rel = 'noopener noreferrer';
    button.setAttribute('aria-label', 'Open Studio (new tab)');
    button.textContent = 'Open Studio ↗';
    button.style.cssText = 'display:inline-flex;align-items:center;padding:.5rem .85rem;border-radius:999px;background:var(--ink,#222);color:var(--paper,#fff);opacity:1;font:600 13px/1.35 system-ui,sans-serif;letter-spacing:normal;text-transform:none;text-decoration:none;white-space:nowrap';
    if (!nav) button.style.cssText += ';position:fixed;top:12px;right:12px;z-index:1000';
    (nav || document.body).append(button);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
  document.addEventListener('astro:page-load', mount);
})();
