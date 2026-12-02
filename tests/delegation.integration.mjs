import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';

const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'kas-kecil-delegasi-'));
const env = {
  ...process.env, NODE_ENV: 'test', PORT: '18093', APP_TIMEZONE: 'Asia/Jakarta', ACCESS_HANDOFF_ENABLED: 'false',
  LOCAL_SUPER_USER_LOGIN_ENABLED: 'true', INITIAL_ADMIN_PASSWORD: 'Admin12345', APP_PEPPER: 'test-delegasi-29a5423d25bc',
  DATA_DIR: path.join(runtime, 'data'), UPLOAD_DIR: path.join(runtime, 'uploads'), BACKUP_DIR: path.join(runtime, 'backups')
};
const base = 'http://127.0.0.1:' + env.PORT;
const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', dateStyle: 'short' }).format(new Date());
const month = date.slice(0, 7);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
let child;
let accessStub;

async function start() {
  child = spawn(process.execPath, ['src/server.js'], { env, stdio: 'inherit' });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(base + '/api/health')).ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 90));
  }
  throw new Error('Server tes delegasi tidak sehat.');
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  await exited;
}
async function call(route, { cookie, method = 'GET', body, form, expect = 200, key } = {}) {
  const response = await fetch(base + route, {
    method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
    body: form || (body ? JSON.stringify(body) : undefined)
  });
  const type = response.headers.get('content-type') || '';
  const value = type.includes('application/json') ? await response.json() : Buffer.from(await response.arrayBuffer());
  assert.equal(response.status, expect, `${method} ${route}: ${value.error || '(tanpa pesan)'}`);
  return { value, cookie: response.headers.get('set-cookie')?.split(';')[0] || '' };
}
const get = async (route, cookie, expect = 200) => (await call(route, { cookie, expect })).value;
const post = async (route, cookie, body, expect = 200, key) => (await call(route, { cookie, method: 'POST', expect, body, key })).value;
const put = async (route, cookie, body, expect = 200) => (await call(route, { cookie, method: 'PUT', expect, body })).value;
const patch = async (route, cookie, body, expect = 200) => (await call(route, { cookie, method: 'PATCH', expect, body })).value;
const login = (username, password, mode = 'LOCAL', expect = 200) => call('/api/auth/login', { method: 'POST', body: { username, password, loginMode: mode }, expect });
function tx({ session, accountId, amount, label = 'Pengeluaran delegasi', type = 'KELUAR', expect = 201, key, proofs = false }) {
  const form = new FormData();
  for (const [k, v] of Object.entries({ type, accountId, amount: String(amount), transactionDate: date, description: label })) form.set(k, v);
  if (proofs) for (const filename of ['bukti-1.png','bukti-2.png']) form.append('receipt', new Blob([png], { type: 'image/png' }), filename);
  return call('/api/transactions', { cookie: session, method: 'POST', form, expect, key }).then(result => result.value);
}

try {
  await start();
  const admin = (await login('admin', 'Admin12345')).cookie;
  assert((await get('/api/bootstrap', admin)).permissions.includes('delegates.manage'));
  const createUser = (name, role) => post('/api/admin/users', admin, { name, username: name.toLowerCase(), role, password: 'Pegawai12345' }, 201);
  const { userId: staffId } = await createUser('StaffSatu', 'STAFF');
  const { userId: otherStaffId } = await createUser('StaffDua', 'STAFF');
  const { userId: spvId } = await createUser('Spv', 'SPV');
  const staff = (await login('staffsatu', 'Pegawai12345')).cookie;
  const other = (await login('staffdua', 'Pegawai12345')).cookie;
  const spv = (await login('spv', 'Pegawai12345')).cookie;
  await put(`/api/admin/users/${spvId}/approval-pin`, admin, { pin: '82736490' });
  await put(`/api/admin/users/${spvId}/cash-owners`, admin, { ownerIds: [staffId] });
  const { coaId } = await post('/api/admin/coa', admin, { accountNumber: '8123', accountName: 'Delegasi Uji' }, 201);
  const account = (accountCode, transactionScope, approvalLimit = 9999) => post('/api/admin/accounts', admin, {
    accountCode, accountName: accountCode, transactionScope, coaId, approvalLimit, receiptRequired: false
  }, 201);
  const { accountId: incoming } = await account('ISI', 'MASUK');
  const { accountId: allowed } = await account('ATK', 'KELUAR', 500);
  const { accountId: denied } = await account('BENSIN', 'KELUAR');
  const grants = await get('/api/delegations/admin', spv);
  assert(grants.staff.some(row => row.staffId === staffId));
  assert(grants.staff.every(row => row.staffId !== spvId));
  const config = { staffId, name: 'Pegawai Delegasi', username: 'delegasi.satu', password: 'PasswordAwal123', canTransact: true, accountIds: [allowed] };
  await post('/api/delegations/admin', staff, config, 403);
  await post('/api/delegations/admin', spv, { ...config, staffId: spvId }, 403);
  const { delegateId } = await post('/api/delegations/admin', spv, config, 201);
  const accountRoute = '/api/delegations/admin/' + delegateId;
  await post('/api/delegations/admin', admin, { ...config, staffId: otherStaffId }, 409);
  const { delegateId: otherDelegateId } = await post('/api/delegations/admin', admin, { ...config, username: 'delegasi.dua', staffId: otherStaffId }, 201);
  await patch(accountRoute, spv, { staffId: otherStaffId }, 409);
  await patch('/api/admin/users/' + delegateId, admin, { role: 'SUPER_USER' }, 403);
  const db = new DatabaseSync(path.join(env.DATA_DIR, 'kas-kecil.sqlite'));
  assert.throws(() => db.prepare('UPDATE staff_delegations SET staff_user_id=? WHERE delegate_user_id=?').run(otherStaffId, delegateId), /tidak boleh diganti/);

  await login(config.username, config.password, 'LOCAL', 403);
  await post('/api/mobile/auth/login', '', { username: config.username, password: config.password }, 403);
  const { cookie: temporary } = await login(config.username, config.password, 'DELEGATE');
  assert.deepEqual((await get('/api/help', temporary)).articles.map(row => row.id), ['delegasi-masuk']);
  const setup = await get('/api/bootstrap', temporary);
  assert.equal(setup.user.role, 'DELEGATE');
  assert.equal(setup.user.mustChangePassword, true);
  assert.deepEqual(setup.accounts, []);
  await get('/api/delegations/self', temporary, 403);
  await post('/api/auth/change-password', temporary, { oldPassword: config.password, newPassword: config.password }, 400);
  const newPassword = 'DelegasiPribadi126';
  await post('/api/auth/change-password', temporary, { oldPassword: config.password, newPassword });
  await get('/api/bootstrap', temporary, 401);
  const delegate = (await login(config.username, newPassword, 'DELEGATE')).cookie;
  assert((await get('/api/help', delegate)).articles.some(row => row.id === 'delegasi-input'));
  const delegateBootstrap = await get('/api/bootstrap', delegate);
  assert.deepEqual(delegateBootstrap.permissions, ['delegates.self']);
  assert.deepEqual(delegateBootstrap.accounts.map(row => row.accountId), [allowed]);
  for (const route of ['/api/dashboard', '/api/ledger', '/api/approvals', '/api/users/options', '/api/umo', '/api/transfers', '/api/delegations/admin']) {
    await get(route, delegate, 403);
  }
  assert(!(await get('/api/transfers', staff)).recipients.some(row => row.userId === delegateId));
  await post('/api/transfers', staff, { recipientUserId: delegateId, amount: 100, description: 'Transfer biasa dilarang' }, 400);
  await tx({ session: delegate, accountId: incoming, amount: 100, type: 'MASUK', expect: 403 });
  await tx({ session: delegate, accountId: denied, amount: 100, expect: 403 });
  await tx({ session: staff, accountId: incoming, amount: 3000, type: 'MASUK', label: 'Saldo awal staf' });
  const funds = '/api/delegations/staff/' + delegateId + '/funds';
  await post(funds, other, { direction: 'TOPUP', amount: 100, note: 'Bukan induk' }, 404);
  const fundData = { direction: 'TOPUP', amount: 1500, note: 'Serah terima' };
  const first = await post(funds, staff, fundData, 201, 'kas-delegasi-topup-0001');
  assert.equal((await post(funds, staff, fundData, 200, 'kas-delegasi-topup-0001')).movementId, first.movementId);
  assert.equal((await get('/api/delegations/staff', other)).delegates[0].delegateId, otherDelegateId);
  const stocked = await get('/api/delegations/staff', staff);
  assert.deepEqual([stocked.totalBalance, stocked.staffBalance, stocked.delegates[0].wallet.balance], [3000, 1500, 1500]);
  assert.deepEqual((await get('/api/dashboard', staff)).delegateBalances, { staffBalance: 1500, delegatedBalance: 1500 });
  assert.equal((await get('/api/mutations', staff)).count, 1, 'Transfer internal tidak dicatat sebagai biaya atau penghasilan');
  await tx({ session: staff, accountId: denied, amount: 1600, expect: 400 });
  await patch('/api/delegations/staff/' + delegateId + '/access', staff, { accountIds: [denied], paused: false }, 403);
  await patch('/api/delegations/staff/' + delegateId + '/access', staff, { accountIds: [allowed], paused: true });
  assert(!(await get('/api/help', delegate)).articles.some(row => row.id === 'delegasi-input'));
  await tx({ session: delegate, accountId: allowed, amount: 100, expect: 403 });
  await patch('/api/delegations/staff/' + delegateId + '/access', staff, { accountIds: [allowed], paused: false });

  const review = id => '/api/delegations/staff/transactions/' + id + '/decision';
  const races = await Promise.allSettled([
    tx({ session: delegate, accountId: allowed, amount: 900, label: 'Ajukan serentak A' }),
    tx({ session: delegate, accountId: allowed, amount: 900, label: 'Ajukan serentak B' })
  ]);
  assert.equal(races.filter(row => row.status === 'fulfilled').length, 1);
  assert.equal(races.find(row => row.status === 'rejected').reason.actual, 409);
  await post(review(races.find(row => row.status === 'fulfilled').value.transactionId), staff, { decision: 'REJECTED', note: 'Selesai tes reservasi' });

  const evidence = { session: delegate, accountId: allowed, amount: 150, proofs: true, key: 'kas-delegasi-spend-0001' };
  const draft = await tx(evidence);
  assert.deepEqual([draft.status, draft.delegationStage, draft.approvalUrl], ['PENDING','STAFF','']);
  assert.equal((await tx({ ...evidence, expect: 200 })).transactionId, draft.transactionId);
  const proofRoute = '/api/receipts/' + draft.transactionId;
  assert.equal((await get(proofRoute + '/files', delegate)).receipts.length, 2);
  assert.deepEqual(await get(proofRoute + '/2', staff), png);
  await get(proofRoute + '/files', other, 403);
  assert.deepEqual((await get('/api/delegations/self', delegate)).wallet, { balance: 1500, reserved: 150, available: 1350 });
  await post(funds, staff, { direction: 'RETURN', amount: 1400, note: 'Melewati saldo tersedia' }, 400);
  assert(!(await get('/api/ledger', staff)).rows.some(row => row.transactionId === draft.transactionId));
  assert(!(await get('/api/approvals', spv)).rows.some(row => row.entityId === draft.transactionId));
  await post(review(draft.transactionId), other, { decision: 'APPROVED' }, 404);
  await post(review(draft.transactionId), delegate, { decision: 'APPROVED' }, 403);
  assert.equal((await post(review(draft.transactionId), staff, { decision: 'APPROVED' })).status, 'APPROVED');
  await post(review(draft.transactionId), staff, { decision: 'APPROVED' }, 409);
  let ledgerRow = (await get('/api/ledger', staff)).rows.find(row => row.transactionId === draft.transactionId);
  assert.deepEqual([ledgerRow.createdBy, ledgerRow.enteredByName, ledgerRow.approvedByName], [staffId, config.name, 'StaffSatu']);
  assert.deepEqual((await get('/api/delegations/self', delegate)).wallet, { balance: 1350, reserved: 0, available: 1350 });
  assert.equal((await get('/api/delegations/staff', staff)).totalBalance, 2850);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ledger_entries WHERE source_id=?').get(draft.transactionId).n, 1);

  const adminId = (await get('/api/bootstrap', admin)).user.userId;
  db.prepare("INSERT INTO cash_budget_modes(period_month,mode,updated_by,updated_at) VALUES(?,'PER_OWNER',?,?)").run(month, adminId, new Date().toISOString());
  await put('/api/budgets/' + month, admin, { ownerId: staffId, totalBudget: 9999, allocationMethod: 'NOMINAL', allocations: [{ accountId: allowed, targetAmount: 275 }] });
  const onTarget = await tx({ session: delegate, accountId: allowed, amount: 125, label: 'Tepat pada batas' });
  assert.equal((await post(review(onTarget.transactionId), staff, { decision: 'APPROVED' })).status, 'APPROVED', 'Pengajuan sendiri hanya dihitung sekali');
  const exceeds = await tx({ session: delegate, accountId: allowed, amount: 100, label: 'Melampaui target' });
  const escalated = await post(review(exceeds.transactionId), staff, { decision: 'APPROVED' });
  assert.equal(escalated.status, 'PENDING');
  assert.deepEqual(escalated.expenseApproval.reasons, ['MONTHLY_ACCOUNT_TARGET']);
  const queued = (await get('/api/approvals', spv)).rows.find(row => row.entityId === exceeds.transactionId);
  assert.equal(queued.enteredByName, config.name);
  assert.equal(queued.expenseApproval.accounts[0].pendingAmount, 0);
  assert.equal((await get('/api/budgets/current', other)).configured, false);
  assert(!(await get('/api/ledger', staff)).rows.some(row => row.transactionId === exceeds.transactionId));
  const token = new URL(escalated.approvalUrl).searchParams.get('approval');
  await post('/api/public/approvals/' + token + '/decision', '', { decision: 'APPROVED', note: '', pin: '82736490' });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ledger_entries WHERE source_id=?').get(exceeds.transactionId).n, 1);
  await put('/api/budgets/' + month, admin, { ownerId: staffId, totalBudget: 9999, allocationMethod: 'NOMINAL', allocations: [{ accountId: allowed, targetAmount: 9999 }] });
  const limitOnly = await tx({ session: delegate, accountId: allowed, amount: 501, label: 'Melampaui limit' });
  const limitReview = await post(review(limitOnly.transactionId), staff, { decision: 'APPROVED' });
  assert.deepEqual(limitReview.expenseApproval.reasons, ['TRANSACTION_LIMIT']);
  const limitToken = new URL(limitReview.approvalUrl).searchParams.get('approval');
  await post('/api/public/approvals/' + limitToken + '/decision', '', { decision: 'REJECTED', note: 'Tes limit', pin: '82736490' });

  const rejected = await tx({ session: delegate, accountId: allowed, amount: 35, label: 'Pengajuan ditolak' });
  await post(review(rejected.transactionId), staff, { decision: 'REJECTED' }, 400);
  await post(review(rejected.transactionId), staff, { decision: 'REJECTED', note: 'Nota tidak sah' });
  let own = await get('/api/delegations/self', delegate);
  assert.equal(own.wallet.reserved, 0);
  assert.equal(own.transactions.find(row => row.transactionId === rejected.transactionId).rejectionReason, 'Nota tidak sah');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ledger_entries WHERE source_id=?').get(rejected.transactionId).n, 0);

  const correctionForm = new FormData();
  for (const [k,v] of Object.entries({ originalTransactionId: draft.transactionId, correctionType: 'REPLACEMENT', reason: 'Salah nominal',
    transactionDate: date, amount: '120', type: 'KELUAR', accountId: allowed, description: 'Pengeluaran setelah koreksi' })) correctionForm.set(k,v);
  const correction = (await call('/api/corrections', { cookie: staff, method: 'POST', form: correctionForm, expect: 201 })).value;
  await post('/api/public/approvals/' + new URL(correction.approvalUrl).searchParams.get('approval') + '/decision', '', { decision: 'APPROVED', pin: '82736490' });
  own = await get('/api/delegations/self', delegate);
  assert.equal(own.wallet.balance, 1155);
  const replacement = own.transactions.find(row => row.correctedFromId === draft.transactionId);
  assert.equal((await get('/api/receipts/' + replacement.transactionId + '/files', delegate)).receipts.length, 2);
  assert.equal((await get('/api/delegations/staff', staff)).totalBalance, 2655);
  await patch(accountRoute, spv, { active: false });
  await get('/api/delegations/self', delegate, 401);
  await post(funds, staff, { direction: 'RETURN', amount: 200, note: 'Pengembalian dana' }, 201);
  await patch(accountRoute, admin, { active: true, password: 'ResetSementara147' });
  assert.equal((await login(config.username, 'ResetSementara147', 'DELEGATE')).value.user.mustChangePassword, true);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);

  await post('/api/admin/database/clear', admin, { currentPassword: 'Admin12345', confirmation: 'HAPUS DATA TRANSAKSI' });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM staff_delegations').get().n, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM delegation_movements').get().n, 0);
  assert.equal((await get('/api/delegations/staff', staff)).delegates[0].wallet.balance, 0);
  db.close();

  await stop();
  accessStub = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = JSON.parse(Buffer.concat(chunks).toString());
    assert.equal(req.url, '/api/auth/handoff/exchange');
    assert.equal(request.audience, 'kas-kecil');
    assert.equal(request.code, 'c'.repeat(42));
    assert.equal(request.verifier, 'v'.repeat(44));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      audience: 'kas-kecil', identity: { subject: 'test-super-axindo', email: 'super@example.test', username: 'sso.super', name: 'Admin AXINDO' },
      groups: ['AXINDO - KAS KECIL - SUPER USER']
    }));
  }).listen(0, '127.0.0.1');
  await once(accessStub, 'listening');
  env.ACCESS_HANDOFF_ENABLED = 'true';
  env.ACCESS_PORTAL_INTERNAL_URL = 'http://127.0.0.1:' + accessStub.address().port;
  await start();
  await login('staffsatu', 'Pegawai12345', 'LOCAL', 403);
  await login('admin', 'Admin12345', 'LOCAL', 403);
  await login('admin', 'Admin12345', 'PERSONAL', 403);
  await get('/api/bootstrap', admin, 401);
  await post('/api/mobile/auth/login', '', { username: 'admin', password: 'Admin12345' }, 403);
  const personal = await login(config.username, 'ResetSementara147', 'PERSONAL');
  assert.equal(personal.value.user.authSource, 'DELEGATE');
  await post('/api/admin/full-backup/export', personal.cookie, { approvalPin: '52984631', backupPassword: 'Backup1234' }, 403);
  const axi = await call('/api/auth/access/complete', { method: 'POST', body: { code: 'c'.repeat(42), verifier: 'v'.repeat(44) } });
  const ssoAdmin = axi.cookie;
  assert.equal(axi.value.user.authSource, 'ACCESS');
  assert.equal(axi.value.user.role, 'SUPER_USER');
  assert.equal((await get('/api/bootstrap', ssoAdmin)).config.auth.localLoginEnabled, false);
  await post('/api/admin/users', ssoAdmin, { name: 'Non SSO', username: 'nonsso', role: 'SUPER_USER', password: 'Admin12345' }, 403);
  await post('/api/admin/full-backup/export', ssoAdmin, { currentPassword: 'Admin12345', backupPassword: 'Backup1234' }, 409);
  const pinRoute = '/api/admin/users/' + axi.value.user.userId + '/approval-pin';
  await put(pinRoute, ssoAdmin, { pin: '52984631' });
  await put(pinRoute, ssoAdmin, { pin: '84375016' }, 403);
  await put(pinRoute, ssoAdmin, { pin: '84375016', approvalPin: '52984631' });
  await post('/api/admin/full-backup/export', ssoAdmin, { approvalPin: '00000000', backupPassword: 'Backup1234' }, 403);
  const backup = await post('/api/admin/full-backup/export', ssoAdmin, { approvalPin: '84375016', backupPassword: 'Backup1234' });
  assert.match(backup.subarray(0, 10).toString(), /^KKBACKUP/);
  await post('/api/admin/database/clear', ssoAdmin, { approvalPin: '84375016', confirmation: 'HAPUS DATA TRANSAKSI' });
  console.log(JSON.stringify({ checks: 'passed', delegations: true, staffScoped: true, balanceConserved: true, secondApproval: true,
    personalLoginWithSso: true, emergencyLoginBlocked: true, adminMaintenanceWithSsoAndPin: true }));
} finally {
  await stop();
  if (accessStub) await new Promise(resolve => accessStub.close(resolve));
  fs.rmSync(runtime, { recursive: true, force: true });
}
