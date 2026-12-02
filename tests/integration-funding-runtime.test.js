const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'kas-kecil-integration-runtime-'));
process.env.DATA_DIR = path.join(temp, 'data');
process.env.BACKUP_DIR = path.join(temp, 'backups');
process.env.APP_PEPPER = 'integration-runtime-test-pepper';
process.env.INITIAL_ADMIN_PASSWORD = 'TestAdmin123';
process.env.KAS_BESAR_INTEGRATION_KEY = 'integration-runtime-test-key';

const dbmod = require('../src/db');
const { createFunding } = require('../src/integration-server');

test('pendanaan Kas Besar membuat satu transaksi dan satu ledger entry', () => {
  const recipient = dbmod.db.prepare("SELECT * FROM users WHERE active=1 ORDER BY created_at LIMIT 1").get();
  const period = dbmod.db.prepare("SELECT * FROM accounting_periods WHERE status='OPEN' ORDER BY period_month DESC LIMIT 1").get();
  assert.ok(recipient);
  assert.ok(period);

  const integrationId = 'KB-TEST-000001';
  const transactionDate = `${period.period_month}-01`;
  const first = createFunding({
    integrationId,
    transactionDate,
    amount: 100000,
    recipientUserId: recipient.id,
    description: 'Test pendanaan Kas Kecil',
    counterparty: 'Kas Besar',
    referenceNo: 'TRF-TEST-000001'
  });

  assert.equal(first.ok, true);
  assert.equal(first.duplicate, false);

  const txCount = dbmod.db.prepare("SELECT COUNT(*) AS total FROM transactions WHERE source_type='KAS_BESAR' AND source_id=?").get(integrationId).total;
  const ledgerCount = dbmod.db.prepare("SELECT COUNT(*) AS total FROM ledger_entries WHERE source_type='TRANSACTION' AND source_id=?").get(first.transactionId).total;
  assert.equal(Number(txCount), 1);
  assert.equal(Number(ledgerCount), 1);

  const second = createFunding({
    integrationId,
    transactionDate,
    amount: 100000,
    recipientUserId: recipient.id,
    description: 'Test pendanaan Kas Kecil',
    counterparty: 'Kas Besar',
    referenceNo: 'TRF-TEST-000001'
  });

  assert.equal(second.duplicate, true);
  const txCountAfterRetry = dbmod.db.prepare("SELECT COUNT(*) AS total FROM transactions WHERE source_type='KAS_BESAR' AND source_id=?").get(integrationId).total;
  const ledgerCountAfterRetry = dbmod.db.prepare("SELECT COUNT(*) AS total FROM ledger_entries WHERE source_type='TRANSACTION' AND source_id=?").get(first.transactionId).total;
  assert.equal(Number(txCountAfterRetry), 1);
  assert.equal(Number(ledgerCountAfterRetry), 1);
});

test.after(() => {
  try { dbmod.db.close(); } catch {}
  fs.rmSync(temp, { recursive: true, force: true });
});

test('pendanaan mengikuti periode penerima, bukan periode global lama', () => {
  const owner = dbmod.db.prepare("SELECT * FROM users WHERE active=1 ORDER BY created_at LIMIT 1").get();
  const open = dbmod.openOwnerPeriod(owner.id);
  dbmod.db.prepare("UPDATE owner_accounting_periods SET status='CLOSED' WHERE owner_id=? AND period_month=?").run(owner.id, open.period_month);
  const [y, m] = open.period_month.split('-').map(Number);
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
  dbmod.db.prepare("INSERT INTO owner_accounting_periods(owner_id,period_month,status,opening_balance,opened_at,opened_by) VALUES(?,?,'OPEN',100000,?,'SYSTEM')")
    .run(owner.id, next, dbmod.nowIso());
  const data = { recipientUserId: owner.id, amount: 50, transactionDate: open.period_month + '-01' };
  assert.throws(() => createFunding({ ...data, integrationId: 'KB-TEST-CLOSED' }), { status: 409 });
  assert.equal(createFunding({ ...data, integrationId: 'KB-TEST-000001' }).duplicate, true);
  assert.equal(createFunding({ ...data, integrationId: 'KB-TEST-OPEN', transactionDate: next + '-01' }).status, 'APPROVED');
});
