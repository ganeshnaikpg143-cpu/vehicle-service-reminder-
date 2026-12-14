const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
function fail(message, status = 400) { const error = new Error(message); error.status = status; throw error; }
function integer(value, label, min = 0, max = 10000000) {
  if (value === '' || value === null || value === undefined || !['number', 'string'].includes(typeof value) || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) fail(`${label} must be a whole number between ${min} and ${max}.`);
  return Number(value);
}
function optionalInteger(value, label, min = 0, max = 10000000) { return value === '' || value === null || value === undefined ? null : integer(value, label, min, max); }
function str(value, label, max, required = true) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') fail(`${label} must be text.`);
  const result = value.trim();
  if ((required && !result) || result.length > max) fail(`${label} ${required ? 'is required and ' : ''}must be at most ${max} characters.`);
  return result;
}
function date(value) {
  if (value === '' || value === null || value === undefined) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) || !Number.isFinite(Date.parse(value))) fail('Invalid service date and time.');
  return new Date(value).toISOString();
}
function openDatabase(directory) {
  fs.mkdirSync(directory, { recursive: true });
  const sql = new Database(path.join(directory, 'vehicle-service.sqlite'));
  sql.pragma('journal_mode = WAL');
  sql.pragma('foreign_keys = ON');
  sql.exec(`
    CREATE TABLE IF NOT EXISTS vehicles (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, registration TEXT NOT NULL,
      type TEXT NOT NULL, odometer INTEGER NOT NULL CHECK(odometer >= 0)
    );
    CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT, vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
      title TEXT NOT NULL, due_at TEXT, due_km INTEGER, notes TEXT NOT NULL DEFAULT '',
      repeat_days INTEGER, repeat_km INTEGER, status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','completed')),
      completed_at TEXT, completed_km INTEGER, CHECK(due_at IS NOT NULL OR due_km IS NOT NULL)
    );
    CREATE TABLE IF NOT EXISTS subscriptions (endpoint TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS deliveries (
      reminder_id INTEGER NOT NULL REFERENCES reminders(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL REFERENCES subscriptions(endpoint) ON DELETE CASCADE,
      PRIMARY KEY(reminder_id, endpoint)
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS reminder_vehicle_status ON reminders(vehicle_id, status);
  `);
  const vehicle = id => { const row = sql.prepare('SELECT * FROM vehicles WHERE id = ?').get(integer(id, 'Vehicle ID', 1)); if (!row) fail('Vehicle not found.', 404); return row; };
  const reminder = id => { const row = sql.prepare('SELECT * FROM reminders WHERE id = ?').get(integer(id, 'Reminder ID', 1)); if (!row) fail('Reminder not found.', 404); return row; };
  const editable = id => { const row = reminder(id); if (row.status === 'completed') fail('Completed services cannot be edited.', 409); return row; };
  function vehicleInput(body) {
    body = body || {};
    const type = str(body.type, 'Vehicle type', 20);
    if (!['Car','Motorcycle','Scooter','Truck','Other'].includes(type)) fail('Choose a valid vehicle type.');
    return { name: str(body.name, 'Vehicle name', 60), registration: str(body.registration, 'Registration', 25).toUpperCase(), type, odometer: integer(body.odometer, 'Odometer') };
  }
  function reminderInput(body) {
    body = body || {};
    const due_at = date(body.due_at);
    const due_km = optionalInteger(body.due_km, 'Service kilometre');
    const repeat_days = optionalInteger(body.repeat_days, 'Repeat days', 1, 3650);
    const repeat_km = optionalInteger(body.repeat_km, 'Repeat kilometres', 1);
    if (due_at === null && due_km === null) fail('Enter a service date or kilometre threshold.');
    if (repeat_days !== null && !due_at) fail('A date is required for repeating by days.');
    if (repeat_km !== null && due_km === null) fail('A kilometre threshold is required for repeating by distance.');
    return { vehicle_id: vehicle(body.vehicle_id).id, title: str(body.title, 'Service name', 80), due_at, due_km, notes: str(body.notes, 'Notes', 500, false), repeat_days, repeat_km };
  }
  const insertReminder = sql.prepare('INSERT INTO reminders(vehicle_id,title,due_at,due_km,notes,repeat_days,repeat_km) VALUES(@vehicle_id,@title,@due_at,@due_km,@notes,@repeat_days,@repeat_km)');
  return {
    dashboard() {
      return { vehicles: sql.prepare('SELECT * FROM vehicles ORDER BY id DESC').all(), reminders: sql.prepare('SELECT * FROM reminders ORDER BY id DESC').all() };
    },
    createVehicle(body) {
      const result = sql.prepare('INSERT INTO vehicles(name,registration,type,odometer) VALUES(@name,@registration,@type,@odometer)').run(vehicleInput(body));
      return vehicle(Number(result.lastInsertRowid));
    },
    updateVehicle(id, body) {
      const old = vehicle(id); const input = vehicleInput(body);
      sql.prepare('UPDATE vehicles SET name=@name,registration=@registration,type=@type,odometer=@odometer WHERE id=@id').run({ ...input, id: old.id });
      return vehicle(old.id);
    },
    deleteVehicle(id) { sql.prepare('DELETE FROM vehicles WHERE id=?').run(vehicle(id).id); },
    createReminder(body) { return reminder(Number(insertReminder.run(reminderInput(body)).lastInsertRowid)); },
    updateReminder: sql.transaction((id, body) => {
      const old = editable(id); const input = reminderInput(body);
      sql.prepare('UPDATE reminders SET vehicle_id=@vehicle_id,title=@title,due_at=@due_at,due_km=@due_km,notes=@notes,repeat_days=@repeat_days,repeat_km=@repeat_km WHERE id=@id').run({ ...input, id: old.id });
      sql.prepare('DELETE FROM deliveries WHERE reminder_id=?').run(old.id);
      return reminder(old.id);
    }),
    setStatus(id, status) {
      const old = editable(id); if (!['active','paused'].includes(status)) fail('Invalid reminder status.');
      sql.prepare('UPDATE reminders SET status=? WHERE id=?').run(status, old.id); return reminder(old.id);
    },
    completeReminder: sql.transaction(id => {
      const old = editable(id); const current = vehicle(old.vehicle_id); const now = new Date();
      sql.prepare("UPDATE reminders SET status='completed',completed_at=?,completed_km=? WHERE id=?").run(now.toISOString(), current.odometer, old.id);
      let next = null;
      if (old.repeat_days || old.repeat_km) {
        const input = { vehicle_id: old.vehicle_id, title: old.title, notes: old.notes, repeat_days: old.repeat_days, repeat_km: old.repeat_km,
          due_at: old.repeat_days ? new Date(now.getTime() + old.repeat_days * 86400000).toISOString() : null,
          due_km: old.repeat_km ? current.odometer + old.repeat_km : null };
        next = reminder(Number(insertReminder.run(input).lastInsertRowid));
      }
      return { completed: reminder(old.id), next };
    }),
    deleteReminder(id) { sql.prepare('DELETE FROM reminders WHERE id=?').run(reminder(id).id); },
    getSetting(key) { return sql.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value; },
    setSetting(key, value) { sql.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value); },
    saveSubscription(sub) { sql.prepare('INSERT INTO subscriptions(endpoint,payload) VALUES(?,?) ON CONFLICT(endpoint) DO UPDATE SET payload=excluded.payload').run(sub.endpoint, JSON.stringify(sub)); },
    deleteSubscription(endpoint) { sql.prepare('DELETE FROM subscriptions WHERE endpoint=?').run(endpoint); },
    pendingDeliveries(now) {
      return sql.prepare(`SELECT r.id,r.title,r.due_at,r.due_km,v.name AS vehicle_name,s.endpoint,s.payload FROM reminders r JOIN vehicles v ON v.id=r.vehicle_id CROSS JOIN subscriptions s
        WHERE r.status='active' AND ((r.due_at IS NOT NULL AND r.due_at<=?) OR (r.due_km IS NOT NULL AND r.due_km<=v.odometer))
        AND NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.reminder_id=r.id AND d.endpoint=s.endpoint) ORDER BY r.id LIMIT 100`).all(now);
    },
    markDelivered(id, endpoint) { sql.prepare('INSERT OR IGNORE INTO deliveries(reminder_id,endpoint) SELECT ?,? WHERE EXISTS(SELECT 1 FROM reminders WHERE id=?) AND EXISTS(SELECT 1 FROM subscriptions WHERE endpoint=?)').run(id, endpoint, id, endpoint); },
    close() { sql.close(); }
  };
}
module.exports = { openDatabase };
