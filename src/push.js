const webpush = require('web-push');
function setupPush(app, db) {
  let keys = db.getSetting('vapid');
  if (!keys) { keys = JSON.stringify(webpush.generateVAPIDKeys()); db.setSetting('vapid', keys); }
  const { publicKey, privateKey } = JSON.parse(keys);
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', publicKey, privateKey);
  app.get('/api/push/key', (req,res) => res.json({ publicKey }));
  app.post('/api/push/subscribe', (req,res) => {
    const sub = req.body;
    let endpoint;
    try { endpoint = new URL(sub?.endpoint); } catch { return res.status(400).json({ error: 'Invalid push endpoint.' }); }
    // Accept common browser push services only; never use arbitrary URLs for outbound requests.
    const allowed = ['fcm.googleapis.com','android.googleapis.com','updates.push.services.mozilla.com','push.services.mozilla.com','web.push.apple.com','notify.windows.com','push.apple.com'];
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.port || !allowed.some(host => endpoint.hostname === host || endpoint.hostname.endsWith('.'+host)) || typeof sub.keys?.p256dh !== 'string' || typeof sub.keys?.auth !== 'string' || sub.keys.p256dh.length > 200 || sub.keys.auth.length > 100) return res.status(400).json({ error: 'Invalid or unsupported browser push subscription.' });
    db.saveSubscription(sub); res.status(201).json({ ok: true });
  });
  app.delete('/api/push/subscribe', (req,res) => {
    if (typeof req.body?.endpoint !== 'string') return res.status(400).json({ error: 'Endpoint is required.' });
    db.deleteSubscription(req.body.endpoint); res.status(204).end();
  });
  let running = false, stopped = false;
  async function scan() {
    if (running || stopped) return;
    running = true;
    try {
      for (const item of db.pendingDeliveries(new Date().toISOString())) {
        if (stopped) break;
        try {
          await webpush.sendNotification(JSON.parse(item.payload), JSON.stringify({ title: 'Service reminder', body: `${item.vehicle_name}: ${item.title} is due.`, tag: `service-${item.id}`, url: '/' }), { TTL: 3600, timeout: 10000 });
          if (!stopped) db.markDelivered(item.id, item.endpoint);
        } catch (err) {
          if (stopped) break;
          if (err.statusCode === 404 || err.statusCode === 410) db.deleteSubscription(item.endpoint);
          else console.warn('Push delivery failed:', err.statusCode || err.message);
        }
      }
    } catch (err) { if (!stopped) console.error('Reminder scan failed:', err.message); }
    finally { running = false; }
  }
  const timer = setInterval(scan, 30000); timer.unref(); void scan();
  return () => { stopped = true; clearInterval(timer); };
}
module.exports = { setupPush };
