for (const b of document.querySelectorAll('[data-share]')) b.addEventListener('click', async () => {
  const url = b.dataset.share, note = document.querySelector('[data-share-status]');
  try { if (navigator.share) return await navigator.share({ url, title: document.title }); await navigator.clipboard.writeText(url); note.textContent = 'Link copied'; }
  catch { note.textContent = url; }
});
