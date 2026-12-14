const express = require('express');
const path = require('node:path');
const { openDatabase } = require('./src/db');
const { setupPush } = require('./src/push');
const app = express();
const db = openDatabase(process.env.DATA_DIR || path.join(__dirname, 'data'));
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.get('/api/dashboard', (req, res) => res.json(db.dashboard()));
app.post('/api/vehicles', (req, res) => res.status(201).json(db.createVehicle(req.body)));
app.put('/api/vehicles/:id', (req, res) => res.json(db.updateVehicle(req.params.id, req.body)));
app.delete('/api/vehicles/:id', (req, res) => { db.deleteVehicle(req.params.id); res.status(204).end(); });
app.post('/api/reminders', (req, res) => res.status(201).json(db.createReminder(req.body)));
app.put('/api/reminders/:id', (req, res) => res.json(db.updateReminder(req.params.id, req.body)));
app.patch('/api/reminders/:id/status', (req, res) => res.json(db.setStatus(req.params.id, req.body?.status)));
app.post('/api/reminders/:id/complete', (req, res) => res.json(db.completeReminder(req.params.id)));
app.delete('/api/reminders/:id', (req, res) => { db.deleteReminder(req.params.id); res.status(204).end(); });
const stopPush = setupPush(app, db);
app.use('/api', (req, res) => res.status(404).json({ error: 'API route not found.' }));
app.use(express.static(path.join(__dirname, 'public'), { setHeaders(res, file) {
  if (file.endsWith('sw.js') || file.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
}}));
app.use((req, res) => res.status(404).send('Page not found'));
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error(err);
  res.status(status).json({ error: status === 500 ? 'Internal server error.' : err.message });
});
const server = app.listen(port, host, () => console.log(`Vehicle Service Reminder running at http://${host}:${port}`));
server.on('error', (error) => { console.error(error.message); stopPush(); db.close(); process.exitCode = 1; });
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  stopPush();
  server.close(() => db.close());
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
