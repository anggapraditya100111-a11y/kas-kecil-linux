import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'kas-kecil-eom-v15-'));
const port = '18092';
const baseUrl = `http://127.0.0.1:${port}`;
const env = { ...process.env, PORT: port, DATA_DIR: path.join(runtime, 'data'), UPLOAD_DIR: path.join(runtime, 'uploads'),
  BACKUP_DIR: path.join(runtime, 'backups'), APP_PEPPER: 'eom-integration-secret-v15-1234567890',
  INITIAL_ADMIN_PASSWORD: 'Admin12345', APP_TIMEZONE: 'UTC', NODE_ENV: 'test' };
const child = spawn(process.execPath, ['src/server.js'], { cwd: path.resolve('.'), env, stdio: ['ignore', 'pipe', 'pipe'] });

async function waitForHealth() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try { if ((await fetch(`${baseUrl}/api/health`)).ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('EOM test server did not become healthy');
}

async function request(route, cookie, body, method = body === undefined ? 'GET' : 'POST', expected = 200) {
  const response = await fetch(`${baseUrl}${route}`, { method,
    headers: { Cookie: cookie, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const payload = await response.json();
  assert.equal(response.status, expected, payload.error);
  return payload;
}

async function authenticate(username, password) {
  const response = await fetch(`${baseUrl}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }) });
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}

async function transact(cookie, date, direction, amount, expected = 201) {
  const form = new FormData();
  Object.entries({ type: direction, transactionDate: date, accountId: 'ACC-BUDGET', amount: String(amount), description: 'Tes kas ' + amount })
    .forEach(([key, value]) => form.set(key, value));
  const response = await fetch(baseUrl + '/api/transactions', { method: 'POST', headers: { Cookie: cookie }, body: form });
  const data = await response.json();
  assert.equal(response.status, expected, data.error);
  return data;
}

try {
  await waitForHealth();
  const admin = await authenticate('admin', 'Admin12345');
  const now = new Date();
  const currentMonth = now.toISOString().slice(0, 7);
  const previousMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const closedLegacy = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1)).toISOString().slice(0, 7);
  const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 7);
  const create = async (username, role) => (await request('/api/admin/users', admin,
    { name: username, username, role, password: 'Pegawai12345' }, 'POST', 201)).userId;
  const [a, b, s1, s2] = [await create('staff.a', 'STAFF'), await create('staff.b', 'STAFF'),
    await create('spv.satu', 'SPV'), await create('spv.dua', 'SPV')];
  const staffA = await authenticate('staff.a', 'Pegawai12345');
  const staffB = await authenticate('staff.b', 'Pegawai12345');
  const spvA = await authenticate('spv.satu', 'Pegawai12345');
  const spvB = await authenticate('spv.dua', 'Pegawai12345');
  const owners = (spv, ownerIds, session = admin, expected = 200) =>
    request('/api/admin/users/' + spv + '/cash-owners', session, { ownerIds }, 'PUT', expected);
  const budget = (session, ownerId = '', periodMonth = '') => request('/api/budgets/current?' + new URLSearchParams({ ownerId, ...(periodMonth ? { periodMonth } : {}) }), session);
  const eom = (ownerId, session = admin, expected = 200) => request('/api/periods/eom', session, { ownerId, periodMonth: previousMonth }, 'POST', expected);
  const target = (month, ownerId, totalBudget, targetAmount, session = admin, expected = 200) => request('/api/budgets/' + month, session,
    { ownerId, totalBudget, allocationMethod: 'NOMINAL', allocations: [{ accountId: 'ACC-BUDGET', targetAmount }] }, 'PUT', expected);

  assert.deepEqual((await request('/api/users/options', spvA)).users, []);
  await owners(s1, [a]); await owners(s2, [b]);
  await owners(s1, [a,b], spvA, 403);
  await owners(s1, [a,a], admin, 400);
  await request('/api/admin/users/' + s1 + '/approval-pin', admin, { pin: '27011111' }, 'PUT');
  await request('/api/admin/users/' + s2 + '/approval-pin', admin, { pin: '27022222' }, 'PUT');
  assert.deepEqual((await request('/api/users/options', spvA)).users.map(row=>row.userId), [a]);

  // Simulasikan migrasi: satu periode global terbuka, dan satu periode lama yang sudah ditutup.
  const db = new DatabaseSync(path.join(env.DATA_DIR, 'kas-kecil.sqlite'));
  db.prepare("UPDATE accounting_periods SET period_month=? WHERE status='OPEN'").run(previousMonth);
  db.prepare('UPDATE users SET created_at=? WHERE id IN (?,?)').run(previousMonth + '-01T00:00:00.000Z', a, b);
  db.prepare("INSERT INTO accounting_periods(id,period_month,status,opened_at,opened_by) VALUES('PER-OLD',?,'CLOSED',?,'SYSTEM')").run(closedLegacy, now.toISOString());
  db.prepare("INSERT INTO period_balances(period_id,user_id,opening_balance,closing_balance) VALUES('PER-OLD',?,0,0)").run(a);
  db.prepare(`INSERT INTO accounts(id,code,name,transaction_scope,approval_limit,receipt_required,created_at,updated_at)
    VALUES ('ACC-BUDGET','OPS','Operasional','BOTH',500,0,?,?)`).run(now.toISOString(), now.toISOString());

  const oldA = await budget(staffA);
  assert.equal(oldA.openPeriodMonth, previousMonth);
  assert(oldA.periods.some(row => row.legacy && row.periodMonth === closedLegacy));
  await target(previousMonth, '', 3000, 1500);
  await target(previousMonth, a, 3000, 1500, spvA, 403);
  const firstDate = previousMonth + '-05';
  await transact(staffA, firstDate, 'MASUK', 1000);
  await transact(staffB, firstDate, 'MASUK', 2000);
  const openB = await transact(staffB, firstDate, 'KELUAR', 600);
  assert.equal(openB.status, 'PENDING');
  assert.equal((await budget(staffA)).totals.pendingAmount, 0);
  assert.equal((await budget(staffA)).globalRemainingAmount, null);
  assert.equal((await budget(admin, '', previousMonth)).totals.pendingAmount, 600);
  assert.equal((await request('/api/dashboard?startDate=' + firstDate, spvA)).totalIn, 1000);
  assert.equal((await request('/api/account-summary', spvA)).totals.totalIn, 1000);
  await request('/api/ledger?userId='+b, spvA, undefined, 'GET', 403);
  await request('/api/mutations?userId='+b, spvA, undefined, 'GET', 403);
  const exported = await fetch(baseUrl + '/api/reports/ledger.xlsx?userId=' + b, { headers: { Cookie: spvA } });
  assert.equal(exported.status, 403);
  await exported.text();
  await request('/api/budgets/current?ownerId='+b, spvA, undefined, 'GET', 403);
  await eom(b, spvA, 403);
  await eom(b, spvB, 400);
  assert.equal((await eom(a, spvA)).openPeriodMonth, currentMonth);
  assert.equal((await budget(staffB)).openPeriodMonth, previousMonth);
  const transfer = await request('/api/transfers', staffB,
    { recipientUserId: a, amount: 50, transferDate: firstDate, description: 'Tujuan sudah EOM' }, 'POST', 400);
  assert.match(transfer.error, /Tanggal transfer penerima/);
  const historyA = (await budget(staffA)).periods;
  assert.equal(historyA.find(row => row.periodMonth === previousMonth).closingBalance, 1000);
  assert.equal(historyA.find(row => row.periodMonth === currentMonth).openingBalance, 1000);
  await target(previousMonth, '', 9999, 9999, admin, 400);
  const reopen = () => request('/api/periods/' + previousMonth + '/reopen', admin,
    { ownerId: a, currentPassword: 'Admin12345', reason: 'Uji buka kembali' });
  assert.match((await reopen()).backupFileName, /^kas-kecil-before-clear-.*\.sqlite$/);
  await eom(a);

  const token = new URL(openB.approvalUrl).searchParams.get('approval');
  const pub = '/api/public/approvals/' + token;
  await request(pub, '', undefined, 'GET', 401);
  await request(pub, spvA, undefined, 'GET', 403);
  await request(pub + '/unlock', '', { pin: '27011111' }, 'POST', 403);
  await request(pub + '/decision', '', { pin: '27011111', decision: 'APPROVED' }, 'POST', 403);
  assert.equal((await request('/api/bootstrap', spvB)).approvalCount, 1);
  const approvalId = (await request('/api/approvals', spvB)).rows[0].approvalId;
  await request('/api/approvals/' + approvalId + '/link', spvA, {}, 'POST', 403);
  await request('/api/approvals/' + approvalId + '/receipt', spvA, undefined, 'GET', 403);
  await request('/api/approvals/' + approvalId + '/decision', spvA, { decision: 'APPROVED' }, 'POST', 403);
  const unlock = await fetch(baseUrl + pub + '/unlock', { method:'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: '27022222' }) });
  assert.equal(unlock.status, 200);
  const proof = unlock.headers.get('set-cookie').split(';')[0];
  assert.equal((await request(pub, proof)).decision, 'PENDING');
  await owners(s1, [a,b]); // Tugas dipindahkan; link lama juga ikut penugasan baru.
  assert.equal((await request('/api/bootstrap', spvB)).approvalCount, 0);
  await request(pub, proof, undefined, 'GET', 403);
  assert.equal((await request('/api/bootstrap', spvA)).approvalCount, 1);
  await request(pub + '/decision', '', { pin: '27011111', decision: 'APPROVED' });
  await owners(s2, [b]);
  await eom(b, spvB);

  const sameMonth = await budget(admin);
  assert.equal(sameMonth.mode, 'GLOBAL');
  await request('/api/admin/budget-mode', spvA, { mode: 'PER_OWNER', startsAt: nextMonth }, 'PUT', 403);
  await request('/api/admin/budget-mode', admin, { mode: 'PER_OWNER', startsAt: currentMonth }, 'PUT', 409);
  await request('/api/admin/budget-mode', admin, { mode: 'PER_OWNER', startsAt: nextMonth }, 'PUT');
  assert.equal((await budget(staffA)).mode, 'GLOBAL');
  assert.equal((await budget(admin, a, nextMonth)).mode, 'PER_OWNER');
  await target(nextMonth, a, 1000, 100, spvA);
  await target(nextMonth, b, 2000, 250, spvB);
  await target(nextMonth, b, 2000, 250, spvA, 403);
  assert.equal((await budget(admin, a, nextMonth)).allocations[0].targetAmount, 100);
  assert.equal((await budget(admin, b, nextMonth)).allocations[0].targetAmount, 250);

  // Simulasikan aktivasi mode pada periode berjalan, tanpa menunggu pergantian kalender.
  db.prepare('UPDATE cash_budget_modes SET period_month=? WHERE period_month=?').run(currentMonth, nextMonth);
  db.prepare('UPDATE owner_cash_budgets SET period_month=? WHERE period_month=?').run(currentMonth, nextMonth);
  db.close();
  const today = now.toISOString().slice(0, 10);
  assert.equal((await transact(staffA, today, 'KELUAR', 60)).status, 'APPROVED');
  const pendingA = await transact(staffA, today, 'KELUAR', 50);
  assert.deepEqual(pendingA.expenseApproval.reasons, ['MONTHLY_ACCOUNT_TARGET']);
  assert.equal(pendingA.expenseApproval.accounts[0].projectedAmount, 110);
  assert.equal((await transact(staffB, today, 'KELUAR', 120)).status, 'APPROVED');
  assert.equal((await budget(staffA)).totals.usedAmount, 60);
  assert.equal((await budget(staffB)).totals.usedAmount, 120);
  assert.equal((await budget(staffB)).totals.pendingAmount, 0);
  assert.equal((await budget(admin, a, nextMonth)).totalBudget, 1000);
  await transact(staffA, firstDate, 'KELUAR', 1, 400);
  await request('/api/periods/' + previousMonth + '/reopen', admin,
    { ownerId: a, currentPassword: 'Admin12345', reason: 'Periode baru sudah ada transaksi' }, 'POST', 400);
  await owners(s1, []);
  const pendingId = (await request('/api/approvals', admin)).rows.find(row => row.entityId === pendingA.transactionId).approvalId;
  assert.equal((await request('/api/approvals', spvA)).rows.length, 0);
  await request('/api/approvals/' + pendingId + '/decision', admin, { decision: 'APPROVED' });
  console.log(JSON.stringify({ checks: 'passed', ownerBudgets: true, effectiveMode: true, independentEom: true,
    supervisorScope: true, reassignPending: true, publicPinScope: true, fallbackSuperUser: true }, null, 2));
} finally {
  if (child.exitCode === null) {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('exit', resolve));
  }
  fs.rmSync(runtime, { recursive: true, force: true });
}
