// Illustrative only: how many months of subscription one job's profit would cover.
for (const box of document.querySelectorAll('[data-calc]')) {
  const input = box.querySelector('input'), out = box.querySelector('output'), price = Number(box.dataset.calc) / 100;
  const show = () => { const n = Math.floor(Number(input.value) / price); out.textContent = n > 0 ? `${n.toLocaleString('en-GB')} month${n === 1 ? '' : 's'} of Pro` : '—'; };
  input.addEventListener('input', show); show();
}
