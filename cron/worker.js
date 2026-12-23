// Tiny scheduled Worker: calls the site's cron endpoints. Holds no data and serves nothing.
export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      for (const path of ['/api/cron/email?step=schedule', '/api/cron/email?step=deliver', '/api/cron/reconcile']) {
        try {
          const r = await fetch(env.SITE_URL + path, { method: 'POST', headers: { Authorization: 'Bearer ' + env.CRON_TOKEN } });
          if (!r.ok) console.error(path, r.status);
        } catch (e) { console.error(path, e.message); }
      }
    })());
  }
};
