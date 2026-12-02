const { db, nowIso, audit } = require('./db');
const { newId, cleanText, assertPassword, hashPassword } = require('./security');

function findDelegation(id) {
  return db.prepare(`SELECT d.*,u.name,u.username,u.active,p.name AS staff_name,p.active AS staff_active
    FROM staff_delegations d JOIN users u ON u.id=d.delegate_user_id JOIN users p ON p.id=d.staff_user_id
    WHERE d.delegate_user_id=?`).get(id);
}

// Delegate wallets are allocations of the staff ledger, not a second company ledger.
function walletSummary(delegateId) {
  const funds = db.prepare(`SELECT COALESCE(SUM(CASE WHEN direction='TOPUP' THEN amount ELSE -amount END),0) AS total
    FROM delegation_movements WHERE delegate_user_id=?`).get(delegateId).total;
  const row = db.prepare(`SELECT COALESCE(SUM(CASE WHEN status='APPROVED' THEN amount ELSE 0 END),0) AS spent,
    COALESCE(SUM(CASE WHEN status='PENDING' THEN amount ELSE 0 END),0) AS reserved
    FROM transactions WHERE delegate_user_id=? AND status IN ('APPROVED','PENDING')`).get(delegateId);
  const balance = Number(funds) - Number(row.spent);
  const reserved = Number(row.reserved);
  return { balance, reserved, available: balance - reserved };
}

function allocatedToDelegates(staffId) {
  const row = db.prepare(`
    SELECT
      (SELECT COALESCE(SUM(CASE WHEN m.direction='TOPUP' THEN m.amount ELSE -m.amount END),0)
        FROM delegation_movements m JOIN staff_delegations d ON d.delegate_user_id=m.delegate_user_id WHERE d.staff_user_id=?)
      -
      (SELECT COALESCE(SUM(amount),0) FROM transactions WHERE created_by=? AND delegate_user_id IS NOT NULL AND status='APPROVED')
      AS allocated`).get(staffId, staffId);
  return Number(row.allocated);
}

function canUseAccount(delegateId, accountId) {
  return Boolean(db.prepare('SELECT 1 FROM delegation_accounts WHERE delegate_user_id=? AND account_id=? AND staff_enabled=1').get(delegateId, accountId));
}

function registerDelegations(app, deps) {
  const { AppError, authMiddleware, localToday, assertOpenTransactionDate, userBalance, staffAvailable,
    readDelegateTransactions, decideDelegateTransaction, revokeUserSessions, toAmount, toBoolean, cleanUsername,
    idempotencyContext, findIdempotentRequest, rememberIdempotentRequest, canSeeOwner, managedOwnerIds } = deps;
  const isDelegate = req => req.auth.user.auth_source === 'DELEGATE';
  const isManager = req => !isDelegate(req) && ['SPV','SUPER_USER'].includes(req.auth.user.role);
  const manager = (req, _res, next) => isManager(req)
    ? next() : next(new AppError('Pembuatan dan pengaturan user delegasi hanya untuk SPV atau Super User.', 403));
  const owner = (req, _res, next) => (!isDelegate(req) && (req.auth.user.role === 'STAFF' ||
    db.prepare('SELECT 1 FROM staff_delegations WHERE staff_user_id=? LIMIT 1').get(req.auth.user.id)))
    ? next() : next(new AppError('Menu ini hanya untuk staf induk.', 403));
  const route = fn => (req, res, next) => {
    try { fn(req, res); } catch (error) { next(error); }
  };
  const membersSql = `SELECT d.*,u.name,u.username,u.active,p.name AS staff_name,p.active AS staff_active
    FROM staff_delegations d JOIN users u ON u.id=d.delegate_user_id JOIN users p ON p.id=d.staff_user_id`;
  const movements = id => db.prepare(`SELECT id,direction,amount,note,movement_date AS movementDate,created_at AS createdAt
    FROM delegation_movements WHERE delegate_user_id=? ORDER BY created_at DESC,id DESC LIMIT 100`).all(id);
  const accountRows = id => db.prepare(`SELECT a.id AS accountId,a.code AS accountCode,a.name AS accountName,a.active,a.transaction_scope AS transactionScope,
    da.staff_enabled AS staffEnabled
    FROM delegation_accounts da JOIN accounts a ON a.id=da.account_id WHERE da.delegate_user_id=? ORDER BY a.code`).all(id);
  const memberPublic = d => ({
    delegateId: d.delegate_user_id, name: d.name, username: d.username, active: Boolean(d.active),
    staffId: d.staff_user_id, staffName: d.staff_name, staffActive: Boolean(d.staff_active), canTransact: Boolean(d.can_transact),
    staffPaused: Boolean(d.staff_paused),
    accounts: accountRows(d.delegate_user_id), wallet: walletSummary(d.delegate_user_id)
  });
  const memberFor = (id, staffId) => {
    const d = findDelegation(id);
    if (!d || (staffId && d.staff_user_id !== staffId)) throw new AppError('User delegasi tidak ditemukan.', 404);
    return d;
  };
  const normalizeAccounts = ids => {
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) throw new AppError('Pilihan akun kas tidak valid.');
    const list = [...new Set(ids)];
    const get = db.prepare("SELECT 1 FROM accounts WHERE id=? AND active=1 AND transaction_scope IN ('KELUAR','BOTH')");
    if (list.some(id => !get.get(id))) throw new AppError('Pilih akun Kas Keluar yang aktif.');
    return list;
  };
  const setAccounts = (id, accounts) => {
    const previous = new Map(accountRows(id).map(row => [row.accountId, row.staffEnabled]));
    db.prepare('DELETE FROM delegation_accounts WHERE delegate_user_id=?').run(id);
    const insert = db.prepare('INSERT INTO delegation_accounts(delegate_user_id,account_id,staff_enabled) VALUES(?,?,?)');
    for (const accountId of accounts) insert.run(id, accountId, previous.get(accountId) ?? 1);
  };

  app.get('/api/delegations/admin', authMiddleware, manager, route((req, res) => {
    const scope = managedOwnerIds(req.auth.user);
    res.json({
      delegates: db.prepare(`${membersSql} ORDER BY p.name,u.name`).all().filter(row => scope === null || scope.includes(row.staff_user_id)).map(memberPublic),
      staff: db.prepare("SELECT id AS staffId,name,username FROM users WHERE role='STAFF' AND auth_source<>'DELEGATE' AND active=1 ORDER BY name").all().filter(row => scope === null || scope.includes(row.staffId)),
      accounts: db.prepare("SELECT id AS accountId,code AS accountCode,name AS accountName FROM accounts WHERE active=1 AND transaction_scope IN ('KELUAR','BOTH') ORDER BY code").all()
    });
  }));

  app.post('/api/delegations/admin', authMiddleware, manager, route((req, res) => {
    const staffId = String(req.body.staffId || '');
    if (!canSeeOwner(req, staffId)) throw new AppError('Staf ini bukan dalam cakupan penugasan Anda.', 403);
    const name = cleanText(req.body.name, 120);
    const username = cleanUsername(req.body.username);
    if (!name || !/^[a-z0-9._-]{3,40}$/.test(username)) throw new AppError('Nama pegawai atau username delegasi tidak valid.');
    assertPassword(req.body.password);
    const password = hashPassword(req.body.password);
    const delegateId = newId('DLG');
    db.transaction(() => {
      const staff = db.prepare("SELECT id FROM users WHERE id=? AND role='STAFF' AND auth_source<>'DELEGATE' AND active=1").get(staffId);
      if (!staff) throw new AppError('Pilih staf induk yang aktif.');
      if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) throw new AppError('Username sudah digunakan.', 409);
      const accounts = normalizeAccounts(req.body.accountIds);
      const canTransact = req.body.canTransact === undefined || toBoolean(req.body.canTransact);
      if (canTransact && !accounts.length) throw new AppError('Pilih minimal satu akun kas jika transaksi diizinkan.');
      const now = nowIso();
      db.prepare(`INSERT INTO users(id,name,username,password_hash,password_salt,role,active,auth_source,must_change_password,created_at,updated_at)
        VALUES (?,?,?,?,?,'STAFF',1,'DELEGATE',1,?,?)`).run(delegateId, name, username, password.hash, password.salt, now, now);
      db.prepare('INSERT INTO staff_delegations(delegate_user_id,staff_user_id,can_transact,created_by,created_at) VALUES(?,?,?,?,?)')
        .run(delegateId, staffId, Number(canTransact), req.auth.user.id, now);
      setAccounts(delegateId, accounts);
      audit(req.auth.user.id, 'CREATE_DELEGATE', 'DELEGATION', delegateId, '', { staffId, name, username, canTransact, accountIds: accounts }, 'User delegasi dibuat');
    })();
    res.status(201).json({ ok: true, delegateId });
  }));

  app.patch('/api/delegations/admin/:id', authMiddleware, manager, route((req, res) => {
    if (Object.hasOwn(req.body, 'staffId')) throw new AppError('Staf induk user delegasi tidak dapat dipindah. Buat user delegasi baru untuk staf lain.', 409);
    const resetPassword = req.body.password !== undefined;
    if (resetPassword) assertPassword(req.body.password);
    const data = resetPassword ? hashPassword(req.body.password) : null;
    db.transaction(() => {
      const d = memberFor(req.params.id);
      if (!canSeeOwner(req, d.staff_user_id)) throw new AppError('Staf ini bukan dalam cakupan penugasan Anda.', 403);
      const active = req.body.active === undefined ? Boolean(d.active) : toBoolean(req.body.active);
      const canTransact = req.body.canTransact === undefined ? Boolean(d.can_transact) : toBoolean(req.body.canTransact);
      const accounts = req.body.accountIds === undefined ? null : normalizeAccounts(req.body.accountIds);
      const name = req.body.name === undefined ? d.name : cleanText(req.body.name, 120);
      if (!name) throw new AppError('Nama pegawai wajib diisi.');
      if (canTransact && active && !(accounts ? accounts.length : accountRows(d.delegate_user_id).some(a => a.active && ['KELUAR','BOTH'].includes(a.transactionScope)))) {
        throw new AppError('Pilih minimal satu akun kas aktif jika transaksi diizinkan.');
      }
      const before = memberPublic(d);
      db.prepare('UPDATE staff_delegations SET can_transact=? WHERE delegate_user_id=?').run(Number(canTransact), d.delegate_user_id);
      db.prepare('UPDATE users SET name=?,active=?,updated_at=? WHERE id=?').run(name, Number(active), nowIso(), d.delegate_user_id);
      if (data) db.prepare('UPDATE users SET password_hash=?,password_salt=?,must_change_password=1 WHERE id=?')
        .run(data.hash, data.salt, d.delegate_user_id);
      if (!active || resetPassword) revokeUserSessions(d.delegate_user_id);
      if (accounts) setAccounts(d.delegate_user_id, accounts);
      audit(req.auth.user.id, 'UPDATE_DELEGATE', 'DELEGATION', d.delegate_user_id, before,
        { name, active, canTransact, passwordReset: resetPassword, accountIds: accounts }, 'Pengaturan user delegasi diperbarui');
    })();
    res.json({ ok: true });
  }));

  app.get('/api/delegations/staff', authMiddleware, owner, route((req, res) => {
    const staffId = req.auth.user.id;
    const delegates = db.prepare(`${membersSql} WHERE d.staff_user_id=? ORDER BY u.name`).all(staffId).map(memberPublic);
    res.json({ totalBalance: userBalance(staffId), staffBalance: staffAvailable(staffId), delegates,
      transactions: readDelegateTransactions({ staffId }) });
  }));

  app.get('/api/delegations/self', authMiddleware, route((req, res) => {
    if (!isDelegate(req)) throw new AppError('Menu ini hanya untuk user delegasi.', 403);
    const id = req.auth.user.id;
    const d = memberFor(id);
    // Do not expose the parent's balance, other delegates, or unrelated account configuration.
    res.json({ staffName: d.staff_name, canTransact: Boolean(d.can_transact) && !d.staff_paused, wallet: walletSummary(id),
      movements: movements(id), transactions: readDelegateTransactions({ delegateId: id, self: true }) });
  }));

  app.get('/api/delegations/staff/:id/movements', authMiddleware, owner, route((req, res) => {
    const d = memberFor(req.params.id, req.auth.user.id);
    res.json({ movements: movements(d.delegate_user_id) });
  }));

  app.patch('/api/delegations/staff/:id/access', authMiddleware, owner, route((req, res) => {
    const actor = req.auth.user.id;
    db.transaction(() => {
      const d = memberFor(req.params.id, actor);
      const accounts = normalizeAccounts(req.body.accountIds);
      const granted = new Set(accountRows(d.delegate_user_id).map(row => row.accountId));
      if (accounts.some(id => !granted.has(id))) throw new AppError('Akun ini belum diizinkan SPV atau Super User.', 403);
      const paused = toBoolean(req.body.paused);
      if (!paused && !accounts.length) throw new AppError('Pilih minimal satu akun kas atau jeda hak input.');
      const before = memberPublic(d);
      db.prepare('UPDATE staff_delegations SET staff_paused=? WHERE delegate_user_id=?').run(Number(paused), d.delegate_user_id);
      db.prepare('UPDATE delegation_accounts SET staff_enabled=0 WHERE delegate_user_id=?').run(d.delegate_user_id);
      const enable = db.prepare('UPDATE delegation_accounts SET staff_enabled=1 WHERE delegate_user_id=? AND account_id=?');
      for (const id of accounts) enable.run(d.delegate_user_id, id);
      audit(actor, 'ADJUST_DELEGATE_ACCESS', 'DELEGATION', d.delegate_user_id, before, { paused, accountIds: accounts },
        'Staf memperbarui penggunaan akun kas delegasi');
    })();
    res.json({ ok: true });
  }));

  app.post('/api/delegations/staff/:id/funds', authMiddleware, owner, route((req, res) => {
    const actor = req.auth.user.id;
    const direction = String(req.body.direction || '').toUpperCase();
    const amount = toAmount(req.body.amount);
    const note = cleanText(req.body.note, 300);
    if (!['TOPUP', 'RETURN'].includes(direction) || amount <= 0 || !note) throw new AppError('Jenis transfer, nominal, dan keterangan wajib diisi.');
    const context = idempotencyContext(req, 'DELEGATE_FUNDS', { delegateId: req.params.id, direction, amount, note });
    const result = db.transaction(() => {
      const d = memberFor(req.params.id, actor);
      const replay = findIdempotentRequest(actor, context);
      if (replay) return { movementId: replay.entity_id, duplicate: true };
      const movementDate = assertOpenTransactionDate(localToday(), 'Tanggal transfer internal', actor);
      if (direction === 'TOPUP' && !d.active) throw new AppError('User delegasi nonaktif tidak bisa menerima dana.');
      if (direction === 'TOPUP' && staffAvailable(actor) < amount) throw new AppError('Saldo di tangan staf tidak mencukupi.');
      if (direction === 'RETURN' && walletSummary(d.delegate_user_id).available < amount) throw new AppError('Saldo tersedia delegasi tidak mencukupi. Dana yang masih pending tidak dapat ditarik.');
      const movementId = newId('DFD');
      db.prepare('INSERT INTO delegation_movements(id,delegate_user_id,direction,amount,note,movement_date,created_at) VALUES(?,?,?,?,?,?,?)')
        .run(movementId, d.delegate_user_id, direction, amount, note, movementDate, nowIso());
      audit(actor, direction === 'TOPUP' ? 'FUND_DELEGATE' : 'RETURN_DELEGATE_FUNDS', 'DELEGATION', d.delegate_user_id, '',
        { movementId, direction, amount, note }, 'Perpindahan dana internal kas staf');
      rememberIdempotentRequest(actor, context, 'DELEGATION_FUNDS', movementId);
      return { movementId, duplicate: false };
    })();
    res.status(result.duplicate ? 200 : 201).json({ ok: true, ...result });
  }));

  app.post('/api/delegations/staff/transactions/:id/decision', authMiddleware, owner, route((req, res) => {
    res.json({ ok: true, ...decideDelegateTransaction(req) });
  }));
}

module.exports = { registerDelegations, findDelegation, walletSummary, allocatedToDelegates, canUseAccount };
