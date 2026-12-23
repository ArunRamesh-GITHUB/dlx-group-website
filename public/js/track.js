// Counts which button was pressed. Sends only the button's name, first-party; /cookies opt-out applies on the server.
addEventListener('click', e => {
  const b = e.target.closest?.('[data-cta]');
  if (b) navigator.sendBeacon?.('/api/cta', b.dataset.cta);
}, true);
