// Tiny scheduled Worker: asks the site to do whatever is due. Holds no data or secrets and serves nothing.
export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        const r = await fetch(env.SITE_URL + '/api/tick', { method: 'POST' });
        if (!r.ok) console.error('tick', r.status);
      } catch (e) { console.error('tick', e.message); }
    })());
  }
};
