// Travel Z Office Inventory — server version (Muse-independent)
// Node 22+ (node:sqlite), Express, bcryptjs. Shared SQLite DB.
// Run: npm install && npm start  (default http://localhost:3000)
'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'inventory.db');
const SEED_PATH = path.join(__dirname, 'data', 'seed.json');
const SESSION_DAYS = 7;

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
db.exec(`
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('Owner','Manager','Staff')),
  password_hash TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admins(id),
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  cat TEXT NOT NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'pcs',
  qty INTEGER,
  min_qty INTEGER NOT NULL DEFAULT 2,
  opening INTEGER,
  remarks TEXT,
  transfer_in INTEGER NOT NULL DEFAULT 0,
  transfer_out INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  type TEXT NOT NULL,
  item_id TEXT,
  name TEXT NOT NULL,
  qty INTEGER,
  person TEXT,
  note TEXT,
  by_admin TEXT,
  by_email TEXT
);
CREATE TABLE IF NOT EXISTS requisitions (
  id TEXT PRIMARY KEY,
  ref TEXT NOT NULL,
  date TEXT NOT NULL,
  person TEXT NOT NULL,
  item_id TEXT NOT NULL,
  name TEXT NOT NULL,
  qty INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending'
);
`);

// ---- seed: 377 items + 3 admins (passwords NOT set; first-login set-password) ----
const ADMINS = [
  { email: 'travelz.asif@gmail.com', name: 'Mr Asif', role: 'Owner' },
  { email: 'travelz.zahid@gmail.com', name: 'Mr Zahid', role: 'Manager' },
  { email: 'travelz.acc@gmail.com', name: 'Accounts', role: 'Staff' },
];
function seedIfEmpty() {
  const n = db.prepare('SELECT COUNT(*) c FROM items').get().c;
  if (n === 0) {
    const seed = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'));
    const ins = db.prepare(
      'INSERT INTO items (id,cat,name,unit,qty,min_qty,opening,remarks,transfer_in,transfer_out) VALUES (?,?,?,?,?,?,?,?,?,?)');
    for (const x of seed.items) {
      ins.run(x.id, x.cat, x.name, x.unit, x.qty ?? null, x.min ?? 2,
        x.opening ?? null, x.remarks ?? null, x.transferIn || 0, x.transferOut || 0);
    }
    console.log(`Seeded ${seed.items.length} items.`);
  }
  const a = db.prepare('SELECT COUNT(*) c FROM admins').get().c;
  if (a === 0) {
    const ins = db.prepare('INSERT INTO admins (email,name,role,password_hash,active) VALUES (?,?,?,NULL,1)');
    for (const ad of ADMINS) ins.run(ad.email, ad.name, ad.role);
    console.log('Seeded 3 admins (no passwords set).');
  }
}
seedIfEmpty();

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const today = () => new Date().toLocaleDateString('en-GB');
function newToken(adminId) {
  const token = crypto.randomBytes(32).toString('hex');
  const exp = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  db.prepare('INSERT INTO sessions (token,admin_id,expires_at) VALUES (?,?,?)').run(token, adminId, exp);
  return token;
}
function authFrom(req) {
  const h = req.headers.authorization || '';
  const m = h.match(/^Bearer\s+(.+)$/);
  if (!m) return null;
  const row = db.prepare(
    `SELECT a.* FROM sessions s JOIN admins a ON a.id=s.admin_id
     WHERE s.token=? AND s.expires_at > datetime('now') AND a.active=1`).get(m[1]);
  return row || null;
}
function requireAuth(req, res, next) {
  const admin = authFrom(req);
  if (!admin) return res.status(401).json({ error: 'Login korun age' });
  req.admin = admin; next();
}
function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.admin.role)) {
      return res.status(403).json({ error: 'Ei kajer permission apnar role-e nei' });
    }
    next();
  };
}
function logRow(type, item, qty, person, note, admin) {
  db.prepare(`INSERT INTO logs (date,type,item_id,name,qty,person,note,by_admin,by_email)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(
    today(), type, item ? item.id : null, item ? item.name : '', qty ?? null,
    person || '', note || '', admin ? admin.name : '', admin ? admin.email : '');
}
function norm(s) { return String(s || '').trim().toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, ' '); }
function matching(item, toCat) {
  return db.prepare('SELECT * FROM items WHERE cat=?').all(toCat).filter(y =>
    norm(y.name) === norm(item.name) &&
    norm(y.unit).replace(' (assumed)', '') === norm(item.unit).replace(' (assumed)', ''));
}
function applyTransfer(item, toCat, qty, note, admin) {
  if (!item || !qty || !Number.isInteger(qty) || qty < 1 || qty > (item.qty ?? 0)) {
    throw new Error('Invalid transfer or insufficient stock');
  }
  if (item.qty === null) throw new Error('Verify destination stock first');
  const m = matching(item, toCat);
  if (m.length > 1 || m[0]?.qty === null) throw new Error('Verify destination stock or duplicate records first');
  let dest = m[0];
  if (!dest) {
    const id = uid();
    db.prepare(`INSERT INTO items (id,cat,name,unit,qty,min_qty,opening,remarks,transfer_in,transfer_out)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id, toCat, item.name, item.unit, 0, item.min_qty, 0, null, 0, 0);
    dest = db.prepare('SELECT * FROM items WHERE id=?').get(id);
  }
  db.prepare('UPDATE items SET qty=qty-?, transfer_out=transfer_out+? WHERE id=?').run(qty, qty, item.id);
  db.prepare('UPDATE items SET qty=qty+?, transfer_in=transfer_in+? WHERE id=?').run(qty, qty, dest.id);
  logRow('Transfer', item, qty, `${item.cat} → ${toCat}`, `${item.id} → ${dest.id} | ${note || ''}`, admin);
  return dest;
}

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ---- Auth (public: status, set-password, login) ----
app.get('/api/auth/status', (req, res) => {
  const rows = db.prepare('SELECT email,name,role,active,(password_hash IS NOT NULL) AS hasPassword FROM admins ORDER BY id').all();
  res.json({ admins: rows });
});
app.post('/api/auth/set-password', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password || String(password).length < 6) {
    return res.status(400).json({ error: 'Password minimum 6 character hote hobe' });
  }
  const admin = db.prepare('SELECT * FROM admins WHERE email=? AND active=1').get(String(email).toLowerCase().trim());
  if (!admin) return res.status(404).json({ error: 'Admin pawa jayni' });
  if (admin.password_hash) return res.status(409).json({ error: 'Password already set. Login korun, ba Owner ke reset korte bolun.' });
  const hash = bcrypt.hashSync(String(password), 10);
  db.prepare('UPDATE admins SET password_hash=? WHERE id=?').run(hash, admin.id);
  const token = newToken(admin.id);
  res.json({ token, admin: { email: admin.email, name: admin.name, role: admin.role } });
});
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  const admin = db.prepare('SELECT * FROM admins WHERE email=? AND active=1').get(String(email || '').toLowerCase().trim());
  if (!admin || !admin.password_hash) {
    return res.status(401).json({ error: 'Wrong email/password, ba password ekhono set hoyni (prothom bar Set password korun)' });
  }
  if (!bcrypt.compareSync(String(password || ''), admin.password_hash)) {
    return res.status(401).json({ error: 'Wrong email/password' });
  }
  const token = newToken(admin.id);
  res.json({ token, admin: { email: admin.email, name: admin.name, role: admin.role } });
});
app.get('/api/auth/me', requireAuth, (req, res) => {
  const a = req.admin;
  res.json({ admin: { email: a.email, name: a.name, role: a.role } });
});
app.post('/api/auth/logout', requireAuth, (req, res) => {
  const h = req.headers.authorization || '';
  const token = h.replace(/^Bearer\s+/, '');
  db.prepare('DELETE FROM sessions WHERE token=?').run(token);
  res.json({ ok: true });
});
app.post('/api/auth/change-password', requireAuth, (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 6) return res.status(400).json({ error: 'New password minimum 6 character' });
  if (!bcrypt.compareSync(String(oldPassword || ''), req.admin.password_hash)) {
    return res.status(401).json({ error: 'Old password vul' });
  }
  db.prepare('UPDATE admins SET password_hash=? WHERE id=?').run(bcrypt.hashSync(String(newPassword), 10), req.admin.id);
  res.json({ ok: true });
});
app.post('/api/auth/reset-password', requireAuth, requireRole('Owner'), (req, res) => {
  const { email } = req.body || {};
  const t = db.prepare('SELECT * FROM admins WHERE email=?').get(String(email || '').toLowerCase().trim());
  if (!t) return res.status(404).json({ error: 'Admin pawa jayni' });
  db.prepare('UPDATE admins SET password_hash=NULL WHERE id=?').run(t.id);
  db.prepare('DELETE FROM sessions WHERE admin_id=?').run(t.id);
  res.json({ ok: true, message: 'Password reset. Admin prothom barer moto abar Set password korbe.' });
});

// ---- Admin team (Owner only for changes) ----
app.get('/api/admins', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT email,name,role,active,(password_hash IS NOT NULL) AS hasPassword FROM admins ORDER BY id').all();
  res.json({ admins: rows });
});
app.post('/api/admins', requireAuth, requireRole('Owner'), (req, res) => {
  const { email, name, role } = req.body || {};
  if (!email || !name || !['Owner', 'Manager', 'Staff'].includes(role)) {
    return res.status(400).json({ error: 'email, name, role (Owner/Manager/Staff) lagbe' });
  }
  try {
    db.prepare('INSERT INTO admins (email,name,role,password_hash,active) VALUES (?,?,?,NULL,1)')
      .run(String(email).toLowerCase().trim(), String(name).trim(), role);
    res.json({ ok: true });
  } catch { res.status(409).json({ error: 'Ei email already ache' }); }
});
app.patch('/api/admins', requireAuth, requireRole('Owner'), (req, res) => {
  const { email, name, role, active } = req.body || {};
  const t = db.prepare('SELECT * FROM admins WHERE email=?').get(String(email || '').toLowerCase().trim());
  if (!t) return res.status(404).json({ error: 'Admin pawa jayni' });
  db.prepare('UPDATE admins SET name=COALESCE(?,name), role=COALESCE(?,role), active=COALESCE(?,active) WHERE id=?')
    .run(name ?? null, role ?? null, active === undefined ? null : (active ? 1 : 0), t.id);
  res.json({ ok: true });
});

// ---- Stats + Items ----
app.get('/api/stats', requireAuth, (req, res) => {
  const items = db.prepare('SELECT * FROM items').all();
  res.json({
    total: items.length,
    out: items.filter(x => x.qty === 0).length,
    low: items.filter(x => x.qty !== null && x.qty > 0 && x.qty <= x.min_qty).length,
    verify: items.filter(x => x.qty === null).length,
    pending: db.prepare("SELECT COUNT(*) c FROM requisitions WHERE status='Pending'").get().c,
  });
});
app.get('/api/items', requireAuth, (req, res) => {
  const { category, search } = req.query;
  let rows = db.prepare('SELECT * FROM items ORDER BY cat, name').all();
  if (category && category !== 'All') rows = rows.filter(x => x.cat === category);
  if (search) rows = rows.filter(x => x.name.toLowerCase().includes(String(search).toLowerCase()));
  res.json({ items: rows });
});
app.post('/api/items', requireAuth, (req, res) => {
  const { cat, name, unit, qty, min } = req.body || {};
  if (!cat || !name) return res.status(400).json({ error: 'Category ar name lagbe' });
  const id = uid();
  db.prepare('INSERT INTO items (id,cat,name,unit,qty,min_qty,opening,remarks,transfer_in,transfer_out) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(id, cat, String(name).trim(), unit || 'pcs', qty === undefined ? 0 : qty, min ?? 2, qty ?? 0, null, 0, 0);
  res.json({ ok: true, id });
});
app.put('/api/items/:id', requireAuth, (req, res) => {
  const x = db.prepare('SELECT * FROM items WHERE id=?').get(req.params.id);
  if (!x) return res.status(404).json({ error: 'Item pawa jayni' });
  const { name, min, qty } = req.body || {};
  if (name !== undefined) db.prepare('UPDATE items SET name=? WHERE id=?').run(String(name).trim(), x.id);
  if (min !== undefined) db.prepare('UPDATE items SET min_qty=? WHERE id=?').run(Number(min), x.id);
  if (qty !== undefined && x.qty === null) {
    db.prepare('UPDATE items SET qty=? WHERE id=?').run(Number(qty), x.id);
    logRow('Verified', { ...x, qty: Number(qty) }, Number(qty), 'Admin', 'Physical count', req.admin);
  }
  res.json({ ok: true });
});
app.delete('/api/items/:id', requireAuth, requireRole('Owner'), (req, res) => {
  const x = db.prepare('SELECT * FROM items WHERE id=?').get(req.params.id);
  if (!x) return res.status(404).json({ error: 'Item pawa jayni' });
  if (x.qty === null || x.qty) return res.status(400).json({ error: 'Clear stock and pending requests first' });
  const pend = db.prepare("SELECT COUNT(*) c FROM requisitions WHERE item_id=? AND status='Pending'").get(x.id).c;
  if (pend) return res.status(400).json({ error: 'Pending request ache age' });
  db.prepare('DELETE FROM items WHERE id=?').run(x.id);
  res.json({ ok: true });
});

// ---- Transactions / Transfer / Requisitions / History ----
app.post('/api/transactions', requireAuth, (req, res) => {
  const { type, itemId, qty, person, note } = req.body || {};
  const x = db.prepare('SELECT * FROM items WHERE id=?').get(itemId);
  if (!x) return res.status(404).json({ error: 'Item pawa jayni' });
  const q = Number(qty);
  if (!Number.isInteger(q) || q < 1) return res.status(400).json({ error: 'Qty minimum 1' });
  if (type === 'Issue' && (x.qty === null || q > x.qty)) return res.status(400).json({ error: 'Insufficient stock' });
  if (x.qty === null && type !== 'Receive') return res.status(400).json({ error: 'Age Verify korun' });
  const delta = type === 'Issue' ? -q : q;
  db.prepare('UPDATE items SET qty=qty+? WHERE id=?').run(delta, x.id);
  logRow(type, x, q, person || '', note || '', req.admin);
  res.json({ ok: true });
});
app.post('/api/transfers', requireAuth, (req, res) => {
  const { fromId, to, qty, note } = req.body || {};
  const x = db.prepare('SELECT * FROM items WHERE id=?').get(fromId);
  if (!x) return res.status(404).json({ error: 'Item pawa jayni' });
  try {
    const dest = applyTransfer(x, to, Number(qty), note || '', req.admin);
    res.json({ ok: true, destId: dest.id });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.get('/api/requisitions', requireAuth, (req, res) => {
  res.json({ reqs: db.prepare('SELECT * FROM requisitions ORDER BY id DESC').all() });
});
app.post('/api/requisitions', requireAuth, (req, res) => {
  const { person, itemId, qty } = req.body || {};
  const x = db.prepare('SELECT * FROM items WHERE id=?').get(itemId);
  if (!x) return res.status(404).json({ error: 'Item pawa jayni' });
  const id = uid();
  const count = db.prepare('SELECT COUNT(*) c FROM requisitions').get().c;
  const ref = 'TZ' + String(count + 1).padStart(4, '0');
  db.prepare('INSERT INTO requisitions (id,ref,date,person,item_id,name,qty,status) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, ref, today(), person, itemId, x.name, Number(qty), 'Pending');
  res.json({ ok: true, id, ref });
});
app.post('/api/requisitions/:id/approve', requireAuth, requireRole('Owner', 'Manager'), (req, res) => {
  const r = db.prepare('SELECT * FROM requisitions WHERE id=?').get(req.params.id);
  if (!r || r.status !== 'Pending') return res.status(400).json({ error: 'Request pending na' });
  const x = db.prepare('SELECT * FROM items WHERE id=?').get(r.item_id);
  if (!x || x.qty === null || x.qty < r.qty) return res.status(400).json({ error: 'Insufficient stock' });
  try {
    applyTransfer(x, r.person, r.qty, r.ref, req.admin);
    db.prepare("UPDATE requisitions SET status='Issued' WHERE id=?").run(r.id);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post('/api/requisitions/:id/reject', requireAuth, requireRole('Owner', 'Manager'), (req, res) => {
  const r = db.prepare('SELECT * FROM requisitions WHERE id=?').get(req.params.id);
  if (!r || r.status !== 'Pending') return res.status(400).json({ error: 'Request pending na' });
  db.prepare("UPDATE requisitions SET status='Rejected' WHERE id=?").run(r.id);
  res.json({ ok: true });
});
app.get('/api/logs', requireAuth, (req, res) => {
  res.json({ logs: db.prepare('SELECT * FROM logs ORDER BY id DESC LIMIT 500').all() });
});
app.get('/api/logs.csv', requireAuth, (req, res) => {
  const safe = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const rows = db.prepare('SELECT * FROM logs ORDER BY id').all();
  const csv = '\uFEFF' + [['Date', 'Action', 'Item', 'Quantity', 'Person', 'Note', 'By Admin']]
    .concat(rows.map(l => [l.date, l.type, l.name, l.qty, l.person, l.note, l.by_admin]))
    .map(r => r.map(safe).join(',')).join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="Travel_Z_transactions.csv"');
  res.send(csv);
});
app.get('/api/backup', requireAuth, requireRole('Owner'), (req, res) => {
  res.json({
    items: db.prepare('SELECT * FROM items').all(),
    logs: db.prepare('SELECT * FROM logs').all(),
    req: db.prepare('SELECT * FROM requisitions').all(),
    exportedAt: new Date().toISOString(),
  });
});
app.post('/api/restore', requireAuth, requireRole('Owner'), (req, res) => {
  const d = req.body || {};
  if (!Array.isArray(d.items) || !Array.isArray(d.logs) || !Array.isArray(d.req)) {
    return res.status(400).json({ error: 'Invalid backup file' });
  }
  db.exec('DELETE FROM items; DELETE FROM logs; DELETE FROM requisitions;');
  const ins = db.prepare('INSERT INTO items (id,cat,name,unit,qty,min_qty,opening,remarks,transfer_in,transfer_out) VALUES (?,?,?,?,?,?,?,?,?,?)');
  for (const x of d.items) ins.run(x.id, x.cat, x.name, x.unit, x.qty ?? null, x.min_qty ?? x.min ?? 2, x.opening ?? null, x.remarks ?? null, x.transferIn || x.transfer_in || 0, x.transferOut || x.transfer_out || 0);
  const li = db.prepare('INSERT INTO logs (date,type,item_id,name,qty,person,note,by_admin,by_email) VALUES (?,?,?,?,?,?,?,?,?)');
  for (const l of d.logs) li.run(l.date, l.type, l.item_id, l.name, l.qty, l.person, l.note, l.by_admin, l.by_email);
  const ri = db.prepare('INSERT INTO requisitions (id,ref,date,person,item_id,name,qty,status) VALUES (?,?,?,?,?,?,?,?)');
  for (const r of d.req) ri.run(r.id, r.ref, r.date, r.person, r.item_id, r.name, r.qty, r.status);
  res.json({ ok: true });
});

app.get('/api/health', (req, res) => res.json({ ok: true, items: db.prepare('SELECT COUNT(*) c FROM items').get().c }));

app.listen(PORT, HOST, () => {
  console.log(`Travel Z Inventory running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log('Admins: travelz.asif@gmail.com (Owner), travelz.zahid@gmail.com (Manager), travelz.acc@gmail.com (Staff) — first login: Set password.');
});
