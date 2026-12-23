// Small progressive enhancements. Every link and form works without this file.
(() => {
  // Sticky buy bar: only once the page's own buy buttons are off screen, and never while typing.
  const bar = document.querySelector('[data-sticky]');
  if (bar && 'IntersectionObserver' in window) {
    const visible = new Set(), buttons = [...document.querySelectorAll('main a.btn[href^="/checkout"], main a.btn[href^="/coverage"], main [data-cta$="-buy"]')].filter(el => !bar.contains(el));
    let typing = false, passed = false;
    const paint = () => bar.classList.toggle('show', passed && !visible.size && !typing);
    const seen = new IntersectionObserver(entries => { for (const e of entries) visible[e.isIntersecting ? 'add' : 'delete'](e.target); paint(); });
    buttons.forEach(b => seen.observe(b));
    const first = buttons[0];
    const onScroll = () => { passed = first ? first.getBoundingClientRect().bottom < 0 : scrollY > 400; paint(); };
    addEventListener('scroll', onScroll, { passive: true }); onScroll();
    document.addEventListener('focusin', e => { typing = e.target.matches('input, select, textarea'); paint(); });
    document.addEventListener('focusout', () => { typing = false; paint(); });
  }
  // Filter pills update the search as soon as they change.
  for (const form of document.querySelectorAll('form[data-autosubmit]')) {
    form.classList.add('js');
    form.querySelector('.ppills')?.addEventListener('change', () => form.requestSubmit());
  }
  // Switch the free examples in place.
  const box = document.getElementById('examples');
  if (box) document.addEventListener('click', async e => {
    const link = e.target.closest('.switch a');
    if (!link || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    box.setAttribute('aria-busy', 'true');
    try {
      const res = await fetch('/examples?' + new URLSearchParams({ trade: link.dataset.trade, area: link.dataset.area }));
      if (!res.ok) throw new Error(res.status);
      box.innerHTML = await res.text();
      link.parentElement.querySelectorAll('a').forEach(a => a.removeAttribute('aria-current'));
      link.setAttribute('aria-current', 'true');
    } catch { location.href = link.href; }
    box.removeAttribute('aria-busy');
  });
})();
