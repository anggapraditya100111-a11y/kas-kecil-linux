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

try {
  await waitForHealth();
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'Admin12345' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const current = new Date();
  const currentMonth = `${current.getUTCFullYear()}-${String(current.getUTCMonth() + 1).padStart(2, '0')}`;
  const previous = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - 1, 1));
  const previousMonth = `${previous.getUTCFullYear()}-${String(previous.getUTCMonth() + 1).padStart(2, '0')}`;

  const database = new DatabaseSync(path.join(env.DATA_DIR, 'kas-kecil.sqlite'));
  database.prepare("UPDATE accounting_periods SET period_month=? WHERE status='OPEN'").run(previousMonth);
  database.prepare(`INSERT INTO accounts(id,code,name,transaction_scope,created_at,updated_at)
    VALUES ('ACC-BUDGET','OPS','Operasional','BOTH',?,?)`).run(current.toISOString(), current.toISOString());
  database.close();

  const legacyTarget = { totalBudget: 3000, allocations: [{ accountId: 'ACC-BUDGET', percentageBps: 10000 }] };
  const legacy = await request(`/api/budgets/${previousMonth}`, cookie, legacyTarget, 'PUT');
  assert.equal(legacy.allocations[0].targetAmount, 3000);
  const eom = await request('/api/periods/eom', cookie, { note: 'Tes penutupan bulanan' });
  assert.equal(eom.closedPeriodMonth, previousMonth);
  assert.equal(eom.openPeriodMonth, currentMonth);
  const inherited = await request('/api/budgets/current', cookie);
  assert.equal(inherited.totalBudget, 3000);
  assert.equal(inherited.effectiveFrom, previousMonth);
  assert.equal(inherited.allocations[0].targetAmount, 3000);
  assert.equal(inherited.allocations[0].projectedRemainingAmount, 3000);
  await request(`/api/budgets/${previousMonth}`, cookie, legacyTarget, 'PUT', 400);
  const reopened = await request(`/api/periods/${previousMonth}/reopen`, cookie, { currentPassword: 'Admin12345', reason: 'Tes koreksi EOM' });
  assert.equal(reopened.openPeriodMonth, previousMonth);
  assert.match(reopened.backupFileName, /^kas-kecil-before-clear-.*\.sqlite$/);
  const budget = await request('/api/budgets/current', cookie);
  assert.equal(budget.openPeriodMonth, previousMonth);
  assert(budget.periods.some(period => period.periodMonth === currentMonth && period.status === 'SCHEDULED'));
  const next = await request(`/api/budgets/${currentMonth}`, cookie, {
    totalBudget: 4500, allocationMethod: 'NOMINAL', allocations: [{ accountId: 'ACC-BUDGET', targetAmount: 0 }]
  }, 'PUT');
  assert.equal(next.periodStatus, 'SCHEDULED');
  assert.equal(next.allocations[0].targetConfigured, true);
  assert.equal(next.allocations[0].targetAmount, 0);
  await request('/api/periods/eom', cookie, { note: 'Tes target efektif periode depan' });
  assert.equal((await request('/api/budgets/current', cookie)).totalBudget, 4500);
  assert.equal((await request(`/api/budgets/current?periodMonth=${previousMonth}`, cookie)).totalBudget, 3000);
  console.log(JSON.stringify({ checks: 'passed', eom: true, reopenWithBackup: true, recurringTargets: true, scheduledTargetChanges: true }, null, 2));
} finally {
  if (child.exitCode === null) {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('exit', resolve));
  }
  fs.rmSync(runtime, { recursive: true, force: true });
}
