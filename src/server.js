const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { DatabaseSync } = require('node:sqlite');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const { rateLimit } = require('express-rate-limit');
const multer = require('multer');
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const cron = require('node-cron');

const {
  db,
  DB_PATH,
  DATA_DIR,
  BACKUP_DIR,
  PERMISSION_CATALOG,
  nowIso,
  getSetting,
  setSetting,
  publicUser,
  upsertAccessUser,
  getUserPermissions,
  audit,
  cleanupExpiredSessions,
  backupDatabase,
  listDatabaseBackups,
  ensureAccountingPeriod,
  openOwnerPeriod,
  ownerBalanceBefore,
  localPeriodMonth
} = require('./db');
const { ROLE_DEFAULTS } = require('./permissions');
const { helpTopics } = require('./help');
const { registerDelegations, findDelegation, walletSummary, allocatedToDelegates, canUseAccount } = require('./delegation');
const access = require('./access');
const {
  randomToken,
  hashToken,
  encryptSecret,
  decryptSecret,
  hashPassword,
  verifyPassword,
  assertPassword,
  hashApprovalPin,
  verifyApprovalPin,
  approvalPinFingerprint,
  assertApprovalPin,
  appPepperForBackup,
  installRestoredAppPepper,
  RESTORED_PEPPER_PATH,
  newId,
  cleanText
} = require('./security');

const PORT = Number(process.env.PORT || 8090);
const APP_VERSION = '1.9.1';
const MAX_TRANSACTION_RECEIPTS = 5;
const APPROVAL_NO_EXPIRY = '9999-12-31T23:59:59.999Z';
const SERVICE_NAME = process.env.SERVICE_NAME || 'kas-kecil';
const DEFAULT_APP_NAME = process.env.DEFAULT_APP_NAME || 'Aplikasi Kas Kecil';
const DEFAULT_COMPANY_NAME = process.env.DEFAULT_COMPANY_NAME || 'Nama Perusahaan';
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads');
const COOKIE_NAME = 'kk_session';
const SESSION_HOURS = () => Number(getSetting('SESSION_HOURS', 8)) || 8;
const MOBILE_SESSION_DAYS = Math.max(1, Math.min(365, Number(process.env.MOBILE_SESSION_DAYS || 30) || 30));
const APP_TIMEZONE = () => String(getSetting('TIMEZONE', 'Asia/Jakarta'));
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

class AppError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function cleanUsername(value) {
  return String(value || '').trim().toLowerCase();
}

function toBoolean(value) {
  return value === true || ['1', 'true', 'TRUE', 'yes', 'YA'].includes(String(value || ''));
}

function toAmount(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : 0;
  const raw = String(value ?? '').trim();
  const digits = raw.replace(/\D/g, '');
  const number = Number(digits) * (raw.startsWith('-') ? -1 : 1);
  return Number.isSafeInteger(number) ? number : 0;
}

function localToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIMEZONE(), year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
}

function monthBounds(periodMonth) {
  if (!/^\d{4}-\d{2}$/.test(String(periodMonth || ''))) throw new AppError('Periode bulan tidak valid.');
  const [year, month] = String(periodMonth).split('-').map(Number);
  if (month < 1 || month > 12) throw new AppError('Periode bulan tidak valid.');
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { startDate: `${periodMonth}-01`, endDate: `${periodMonth}-${String(lastDay).padStart(2, '0')}` };
}

function nextPeriodMonth(periodMonth) {
  const [year, month] = String(periodMonth).split('-').map(Number);
  const date = new Date(Date.UTC(year, month, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getOpenPeriod() {
  return db.prepare("SELECT * FROM accounting_periods WHERE status='OPEN' ORDER BY period_month DESC LIMIT 1").get() || ensureAccountingPeriod();
}



function walletOwner(req) {
  return req.auth.delegation?.staff_user_id || req.auth.user.id;
}

function managedOwnerIds(user) {
  if (user.role !== 'SPV') return null;
  return db.prepare(`SELECT s.owner_id FROM supervisor_cash_owners s JOIN users u ON u.id=s.owner_id
    WHERE s.supervisor_id=? AND u.role='STAFF' AND u.auth_source<>'DELEGATE'`).all(user.id).map(row => row.owner_id);
}

function canSeeOwner(req, ownerId) {
  const ids = managedOwnerIds(req.auth.user);
  return ids === null || ids.includes(ownerId);
}

function scopedOwners(req, canAll, requested = '') {
  const ids = managedOwnerIds(req.auth.user);
  const allowed = ids !== null ? (canAll ? ids : []) : (canAll ? null : [walletOwner(req)]);
  if (!requested || requested === 'ALL' || (!canAll && ids === null)) return allowed;
  if (allowed && !allowed.includes(String(requested))) throw new AppError('Pemegang kas ini bukan dalam cakupan akses Anda.', 403);
  return [String(requested)];
}

function ownerPredicate(column, ids, params) {
  if (ids === null) return '1=1';
  if (!ids.length) return '1=0';
  params.push(...ids);
  return `${column} IN (${ids.map(() => '?').join(',')})`;
}

function walletOptions(req, staffOnly = false, activeOnly = true) {
  const params = [];
  const filter = ownerPredicate('id', managedOwnerIds(req.auth.user), params);
  return db.prepare(`SELECT id AS userId,name,username,role,active FROM users WHERE auth_source<>'DELEGATE'
    ${activeOnly ? 'AND active=1' : ''} ${staffOnly ? "AND role='STAFF'" : ''} AND ${filter} ORDER BY active DESC,name`).all(...params);
}

function assertOpenTransactionDate(value, label = 'Tanggal transaksi', ownerId) {
  const date = validatedDate(value, label);
  if (date > localToday()) throw new AppError(`${label} tidak boleh melebihi hari ini.`);
  const open = openOwnerPeriod(ownerId);
  const bounds = monthBounds(open.period_month);
  if (date < bounds.startDate || date > bounds.endDate) {
    throw new AppError(`${label} wajib berada pada periode terbuka ${open.period_month}. Selesaikan End of Month bila akan berpindah bulan.`);
  }
  return date;
}

function safeFileName(value) {
  return String(value || 'bukti').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
}

function requestFile(req, field) {
  if (req.file && req.file.fieldname === field) return req.file;
  return Array.isArray(req.files?.[field]) ? req.files[field][0] : null;
}

function cleanupRequestUploads(req) {
  const uploaded = [req.file, ...Object.values(req.files || {}).flat()].filter(Boolean);
  for (const file of uploaded) {
    if (file.path && fs.existsSync(file.path)) {
      try { fs.unlinkSync(file.path); } catch (ignored) {}
    }
  }
}

function fileFingerprint(file) {
  if (!file) return null;
  return {
    name: safeFileName(file.originalname),
    mime: String(file.mimetype || '').toLowerCase(),
    size: Number(file.size || 0)
  };
}

async function multiReceiptFingerprint(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file.path)) hash.update(chunk);
  return { ...fileFingerprint(file), sha256: hash.digest('hex') };
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, UPLOAD_DIR),
    filename: (_req, file, callback) => {
      const extension = path.extname(safeFileName(file.originalname)).slice(0, 10);
      callback(null, `${crypto.randomUUID()}${extension}`);
    }
  }),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    if (!allowed.includes(String(file.mimetype).toLowerCase())) return callback(new AppError('Bukti harus berformat JPG, PNG, WEBP, atau PDF.'));
    callback(null, true);
  }
});

const logoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, UPLOAD_DIR),
    filename: (_req, file, callback) => {
      const extension = String(file.mimetype).toLowerCase() === 'image/png' ? '.png' : '.jpg';
      callback(null, `brand-${crypto.randomUUID()}${extension}`);
    }
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!['image/jpeg', 'image/png'].includes(String(file.mimetype).toLowerCase())) {
      return callback(new AppError('Logo harus berformat JPG atau PNG.'));
    }
    callback(null, true);
  }
});

const app = express();
app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);
app.disable('x-powered-by');
app.use(helmet({
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", 'blob:', 'data:'],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: null
    }
  }
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());

app.use((req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !req.headers.origin) return next();
  try {
    const originHost = new URL(req.headers.origin).host;
    if (originHost !== req.headers.host) return next(new AppError('Origin permintaan tidak diizinkan.', 403));
  } catch {
    return next(new AppError('Origin permintaan tidak valid.', 403));
  }
  next();
});

const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Terlalu banyak kesalahan login. Tunggu maksimal 1 menit lalu coba kembali.' }
});

function requestSessionToken(req) {
  const authorization = String(req.get('authorization') || '').trim();
  const bearer = authorization.match(/^Bearer\s+([^\s]+)$/i);
  return bearer?.[1] || req.cookies[COOKIE_NAME] || '';
}

function createUserSession(user, durationMs, authSource = user.auth_source || 'LOCAL') {
  const rawToken = randomToken();
  const now = new Date();
  const expires = new Date(now.getTime() + durationMs);
  db.prepare('INSERT INTO sessions(token_hash,user_id,created_at,expires_at,last_seen_at,auth_source) VALUES(?,?,?,?,?,?)')
    .run(hashToken('SESSION', rawToken), user.id, now.toISOString(), expires.toISOString(), now.toISOString(), authSource);
  db.prepare('UPDATE users SET last_login=?, updated_at=? WHERE id=?').run(now.toISOString(), now.toISOString(), user.id);
  return { rawToken, expiresAt: expires.toISOString() };
}

function authenticateCredentials(usernameValue, passwordValue) {
  const username = cleanUsername(usernameValue);
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !user.active || !verifyPassword(String(passwordValue || ''), user.password_salt, user.password_hash)) {
    throw new AppError('Username atau password salah.', 401);
  }
  return user;
}

function authMiddleware(req, _res, next) {
  const rawToken = requestSessionToken(req);
  if (!rawToken) return next(new AppError('Silakan login kembali.', 401));
  const session = db.prepare(`
    SELECT s.*, s.auth_source AS session_auth_source, u.id AS uid, u.name, u.username, u.email,
      u.role, u.active, u.last_login, u.auth_source AS user_auth_source, u.approval_pin_hash, u.must_change_password
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(hashToken('SESSION', rawToken));
  if (!session || session.revoked_at || !session.active || session.expires_at < nowIso()) {
    return next(new AppError('Sesi berakhir. Silakan login kembali.', 401));
  }
  if (access.enabled && session.role === 'SUPER_USER' &&
      (session.user_auth_source !== 'ACCESS' || session.session_auth_source !== 'ACCESS')) {
    return next(new AppError('Akun Super User harus masuk melalui AXINDO Access.', 401));
  }
  if (Date.now() - new Date(session.last_seen_at).getTime() > 5 * 60 * 1000) {
    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(nowIso(), session.token_hash);
  }
  const user = {
    id: session.uid,
    name: session.name,
    username: session.username,
    email: session.email || '',
    role: session.role,
    active: session.active,
    last_login: session.last_login,
    auth_source: session.user_auth_source || session.session_auth_source || 'LOCAL',
    session_auth_source: session.session_auth_source || 'LOCAL',
    approval_pin_hash: session.approval_pin_hash,
    must_change_password: session.must_change_password
  };
  const delegation = user.auth_source === 'DELEGATE' ? findDelegation(user.id) : null;
  if (user.auth_source === 'DELEGATE') {
    if (!delegation?.staff_active) return next(new AppError('Sesi delegasi tidak tersedia. Hubungi SPV atau Super User.', 401));
    const route = req.path;
    const get = ['GET','HEAD'].includes(req.method);
    const management = (get && ['/api/bootstrap','/api/help'].includes(route)) ||
      (req.method === 'POST' && ['/api/auth/logout','/api/auth/change-password'].includes(route));
    const scoped = (get && (route === '/api/delegations/self' || /^\/api\/(?:receipts|underlying-documents)\//.test(route))) ||
      (req.method === 'POST' && route === '/api/transactions');
    if (!management && (!scoped || user.must_change_password)) {
      return next(new AppError(user.must_change_password ? 'Ganti password awal terlebih dahulu.' : 'Menu tidak tersedia untuk user delegasi.', 403));
    }
  }
  const permissions = new Set(getUserPermissions(user.id, user.role));
  if (!delegation && ['SPV','SUPER_USER'].includes(user.role)) permissions.add('delegates.manage');
  if (!delegation && (user.role === 'STAFF' || db.prepare('SELECT 1 FROM staff_delegations WHERE staff_user_id=? LIMIT 1').get(user.id))) {
    permissions.add('delegates.own');
  }
  req.auth = { user, permissions, delegation, sessionHash: session.token_hash, sessionCreatedAt: session.created_at };
  next();
}

function requirePermission(code) {
  return (req, _res, next) => {
    if (!req.auth.permissions.has(code)) return next(new AppError('Anda tidak memiliki hak akses ke menu atau tindakan ini.', 403));
    next();
  };
}

function requireSuperUser(req, _res, next) {
  if (req.auth.user.role !== 'SUPER_USER' || !req.auth.permissions.has('database.manage')) {
    return next(new AppError('Tindakan ini hanya dapat dilakukan oleh Super User.', 403));
  }
  next();
}

const superUserVerificationLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 5,
  keyGenerator: req => req.auth.user.id,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Terlalu banyak percobaan verifikasi admin. Tunggu hingga 10 menit lalu coba lagi.' }
});

function hasPermission(req, code) {
  return req.auth.permissions.has(code);
}

function revokeUserSessions(userId) {
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso(), userId);
}

function setWebSessionCookie(res, rawToken) {
  res.cookie(COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: process.env.COOKIE_SECURE === 'true',
    sameSite: 'strict',
    maxAge: SESSION_HOURS() * 60 * 60 * 1000,
    path: '/'
  });
}

function assertLocalPasswordUser(user, message = 'Password lokal tidak tersedia untuk akun AXINDO ID.') {
  if (!user || (user.auth_source || 'LOCAL') !== 'LOCAL') throw new AppError(message, 403);
  return user;
}

function accountPublic(row) {
  return {
    accountId: row.id,
    accountCode: row.code,
    accountName: row.name,
    coaId: row.coa_id || '',
    coaNumber: row.coa_number || '',
    coaName: row.coa_name || '',
    transactionScope: row.transaction_scope,
    approvalLimit: Number(row.approval_limit),
    receiptRequired: Boolean(row.receipt_required),
    underlyingRequired: Boolean(row.underlying_required),
    active: Boolean(row.active)
  };
}

function coaUsage(coaId) {
  const linkedAccounts = db.prepare(`SELECT id,code,name,active FROM accounts WHERE coa_id=? ORDER BY code`).all(coaId).map(row => ({
    accountId: row.id,
    accountCode: row.code,
    accountName: row.name,
    active: Boolean(row.active)
  }));
  return {
    linkedAccounts,
    linkedCount: linkedAccounts.length,
    activeLinkedCount: linkedAccounts.filter(account => account.active).length
  };
}

function coaAdminPublic(row) {
  const usage = coaUsage(row.id);
  return {
    coaId: row.id,
    accountNumber: row.account_number,
    accountName: row.account_name,
    active: Boolean(row.active),
    ...usage,
    canDelete: usage.linkedCount === 0
  };
}

function accountUsage(accountId) {
  const transactions = Number(db.prepare('SELECT COUNT(*) AS total FROM transactions WHERE account_id=?').get(accountId).total);
  const ledgerEntries = Number(db.prepare('SELECT COUNT(*) AS total FROM ledger_entries WHERE account_id=?').get(accountId).total);
  const umoAllocations = Number(db.prepare('SELECT COUNT(*) AS total FROM umo_allocations WHERE account_id=?').get(accountId).total);
  const corrections = Number(db.prepare('SELECT COUNT(*) AS total FROM transaction_corrections WHERE proposed_account_id=?').get(accountId).total);
  const budgetAllocations = Number(db.prepare(`SELECT (SELECT COUNT(*) FROM cash_budget_allocations WHERE account_id=?) +
    (SELECT COUNT(*) FROM owner_cash_budget_allocations WHERE account_id=?) AS total`).get(accountId, accountId).total);
  const financialReferences = transactions + ledgerEntries + umoAllocations + corrections;
  return {
    transactions,
    ledgerEntries,
    umoAllocations,
    corrections,
    budgetAllocations,
    financialReferences,
    totalReferences: financialReferences + budgetAllocations
  };
}

function accountAdminPublic(row) {
  const usage = accountUsage(row.id);
  return { ...accountPublic(row), canDelete: usage.totalReferences === 0 };
}

function transactionPublic(row) {
  return {
    transactionId: row.id,
    transactionNo: row.transaction_no,
    transactionDate: row.transaction_date,
    type: row.type,
    accountId: row.account_id,
    accountCode: row.account_code || '',
    accountName: row.account_name,
    coaId: row.coa_id || '',
    coaNumber: row.coa_number || '',
    coaName: row.coa_name || '',
    amount: Number(row.amount),
    description: row.description,
    counterparty: row.counterparty || '',
    status: row.status,
    receiptAvailable: Boolean(row.receipt_path),
    receiptCount: transactionReceipts(row).length,
    receiptMime: row.receipt_mime || '',
    underlyingAvailable: Boolean(row.underlying_path),
    underlyingMime: row.underlying_mime || '',
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    enteredByName: row.delegate_user_id ? db.prepare('SELECT name FROM users WHERE id=?').get(row.delegate_user_id)?.name || '' : (row.created_by_name || ''),
    delegated: Boolean(row.delegate_user_id),
    delegationStage: row.delegate_user_id && row.status === 'PENDING' ? (row.delegate_reviewed_at ? 'SPV' : 'STAFF') : '',
    delegateReviewedAt: row.delegate_reviewed_at || '',
    approvedByName: row.approved_by_name || '',
    rejectionReason: row.rejection_reason || '',
    createdAt: row.created_at,
    correctedFromId: row.corrected_from_id || '',
    cashEffect: row.cash_effect === undefined ? true : Boolean(row.cash_effect),
    sourceType: row.source_type || 'DIRECT',
    sourceId: row.source_id || '',
    approvalId: row.approval_id || ''
  };
}

function nextDocumentNo(prefix, actorId = 'SYSTEM') {
  const dateKey = localToday().replace(/-/g, '');
  const row = db.prepare('SELECT * FROM sequences WHERE prefix=?').get(prefix);
  const sources = {
    KSK: ['transactions', 'transaction_no'],
    TRF: ['cash_transfers', 'transfer_no'],
    UMO: ['operational_advances', 'umo_no'],
    KOR: ['transaction_corrections', 'correction_no']
  };
  const source = sources[prefix];
  let existingSequence = 0;
  if (source) {
    const [table, column] = source;
    const latest = db.prepare(`SELECT ${column} AS document_no FROM ${table}
      WHERE ${column} LIKE ? ORDER BY ${column} DESC LIMIT 1`).get(`${prefix}-${dateKey}-%`);
    const match = String(latest?.document_no || '').match(/-(\d+)$/);
    existingSequence = match ? Number(match[1]) : 0;
  }
  const storedSequence = row && row.last_date === dateKey ? Number(row.last_sequence) : 0;
  const sequence = Math.max(storedSequence, existingSequence) + 1;
  db.prepare(`INSERT INTO sequences(prefix,last_date,last_sequence) VALUES(?,?,?)
    ON CONFLICT(prefix) DO UPDATE SET last_date=excluded.last_date,last_sequence=excluded.last_sequence`)
    .run(prefix, dateKey, sequence);
  audit(actorId, 'NEXT_NUMBER', 'SEQUENCE', prefix, row || '', { dateKey, sequence, existingSequence }, 'Nomor dokumen dibuat');
  return `${prefix}-${dateKey}-${String(sequence).padStart(4, '0')}`;
}

function userBalance(userId) {
  const row = db.prepare(`SELECT COALESCE(SUM(CASE WHEN direction='IN' THEN amount ELSE -amount END),0) AS balance
    FROM ledger_entries WHERE user_id=?`).get(userId);
  return Number(row.balance || 0);
}

function staffAvailable(userId) {
  return userBalance(userId) - allocatedToDelegates(userId);
}

function postLedger({ userId, entryDate, direction, amount, sourceType, sourceId, referenceNo, description, accountId = null, counterpartUserId = null, createdBy }) {
  const value = toAmount(amount);
  if (value <= 0) throw new AppError('Nominal mutasi harus lebih dari nol.');
  db.prepare(`INSERT OR IGNORE INTO ledger_entries
    (id,user_id,entry_date,direction,amount,source_type,source_id,reference_no,description,account_id,counterpart_user_id,created_by,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    newId('LED'), userId, entryDate, direction, value, sourceType, sourceId, referenceNo,
    cleanText(description, 500), accountId, counterpartUserId, createdBy, nowIso()
  );
}

function postTransactionLedger(tx, actorId) {
  if (!tx || tx.status !== 'APPROVED' || !Boolean(tx.cash_effect)) return;
  postLedger({
    userId: tx.created_by,
    entryDate: tx.transaction_date,
    direction: tx.type === 'MASUK' ? 'IN' : 'OUT',
    amount: tx.amount,
    sourceType: 'TRANSACTION',
    sourceId: tx.id,
    referenceNo: tx.transaction_no,
    description: tx.description,
    accountId: tx.account_id,
    createdBy: actorId
  });
}

function createApprovalRequest(entityType, entityId, expenseContext = null) {
  const rawToken = randomToken();
  db.prepare(`INSERT INTO approval_requests(id,entity_type,entity_id,token_hash,token_ciphertext,expires_at,decision,created_at,expense_context_json)
    VALUES(?,?,?,?,?,?,'PENDING',?,?)`).run(
    newId('APR'), entityType, entityId, hashToken('APPROVAL', rawToken), encryptSecret(rawToken),
    APPROVAL_NO_EXPIRY, nowIso(), expenseContext ? JSON.stringify(expenseContext) : null
  );
  return rawToken;
}

function recoverOrRotateApprovalToken(approval, actorId = 'SYSTEM') {
  if (!approval || approval.decision !== 'PENDING') throw new AppError('Approval sudah tidak menunggu keputusan.');
  if (approval.token_ciphertext) {
    try {
      const rawToken = decryptSecret(approval.token_ciphertext);
      if (hashToken('APPROVAL', rawToken) === approval.token_hash) return rawToken;
    } catch (ignored) {}
  }
  const rawToken = randomToken();
  db.prepare('UPDATE approval_requests SET token_hash=?,token_ciphertext=? WHERE id=?')
    .run(hashToken('APPROVAL', rawToken), encryptSecret(rawToken), approval.id);
  audit(actorId, 'ROTATE_LINK', 'APPROVAL', approval.id, '', '', 'Tautan approval lama dibuat ulang secara aman');
  return rawToken;
}

function canAccessApprovalLink(req, approval) {
  if (req.auth.user.role === 'SPV' || hasPermission(req, 'approvals.view')) {
    return hasPermission(req, 'approvals.view') && canApproveOwner(req.auth.user, approval);
  }
  if (approval.entity_type === 'TRANSACTION') {
    return Boolean(db.prepare('SELECT 1 FROM transactions WHERE id=? AND created_by=?').get(approval.entity_id, req.auth.user.id));
  }
  if (approval.entity_type === 'TRANSFER') {
    return Boolean(db.prepare('SELECT 1 FROM cash_transfers WHERE id=? AND (sender_user_id=? OR recipient_user_id=?)')
      .get(approval.entity_id, req.auth.user.id, req.auth.user.id));
  }
  if (['UMO_ISSUE', 'UMO_SETTLEMENT'].includes(approval.entity_type)) {
    return Boolean(db.prepare('SELECT 1 FROM operational_advances WHERE id=? AND user_id=?').get(approval.entity_id, req.auth.user.id));
  }
  if (approval.entity_type === 'CORRECTION') {
    return Boolean(db.prepare('SELECT 1 FROM transaction_corrections WHERE id=? AND created_by=?').get(approval.entity_id, req.auth.user.id));
  }
  return false;
}

function approvalOwner(approval) {
  const columns = {
    TRANSACTION: 'SELECT created_by AS owner FROM transactions WHERE id=?',
    TRANSFER: 'SELECT sender_user_id AS owner FROM cash_transfers WHERE id=?',
    UMO_ISSUE: 'SELECT user_id AS owner FROM operational_advances WHERE id=?',
    UMO_SETTLEMENT: 'SELECT user_id AS owner FROM operational_advances WHERE id=?',
    CORRECTION: 'SELECT t.created_by AS owner FROM transaction_corrections c JOIN transactions t ON t.id=c.original_transaction_id WHERE c.id=?'
  };
  return Object.hasOwn(columns, approval?.entity_type) ? db.prepare(columns[approval.entity_type]).get(approval.entity_id)?.owner || '' : '';
}

function canApproveOwner(user, approval) {
  const owner = approvalOwner(approval);
  return Boolean(owner) && (user.role === 'SUPER_USER' || (user.role === 'SPV' && managedOwnerIds(user).includes(owner)));
}

function assertApprovalOwner(user, approval) {
  if (!canApproveOwner(user, approval)) throw new AppError('Pengajuan ini bukan dalam cakupan penugasan approval Anda.', 403);
}

function approvalUrl(req, rawToken) {
  return rawToken ? `${req.protocol}://${req.get('host')}/?approval=${encodeURIComponent(rawToken)}` : '';
}

function idempotencyContext(req, operation, payload) {
  const requestId = String(req.get('Idempotency-Key') || req.body?.clientRequestId || '').trim();
  if (!requestId) return null;
  if (!/^[A-Za-z0-9._:-]{16,128}$/.test(requestId)) {
    throw new AppError('ID permintaan tidak valid. Muat ulang halaman lalu coba lagi.', 400);
  }
  return {
    operation,
    requestId,
    requestHash: crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex')
  };
}

function findIdempotentRequest(userId, context) {
  if (!context) return null;
  const row = db.prepare('SELECT * FROM request_idempotency WHERE user_id=? AND operation=? AND request_id=?')
    .get(userId, context.operation, context.requestId);
  if (row && row.request_hash !== context.requestHash) {
    throw new AppError('ID permintaan sudah digunakan untuk data berbeda. Muat ulang formulir lalu coba lagi.', 409);
  }
  return row || null;
}

function rememberIdempotentRequest(userId, context, entityType, entityId) {
  if (!context) return;
  db.prepare('INSERT INTO request_idempotency(user_id,operation,request_id,request_hash,entity_type,entity_id,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(userId, context.operation, context.requestId, context.requestHash, entityType, entityId, nowIso());
}

function pendingApprovalUrl(req, entityType, entityId) {
  const approval = db.prepare("SELECT * FROM approval_requests WHERE entity_type=? AND entity_id=? AND decision='PENDING'")
    .get(entityType, entityId);
  if (!approval) return '';
  return approvalUrl(req, recoverOrRotateApprovalToken(approval, req.auth?.user?.id || 'SYSTEM'));
}

function idempotentEntityResponse(req, entityType, entityId, duplicate = false) {
  if (entityType === 'TRANSACTION') {
    const row = db.prepare('SELECT id,transaction_no,status,delegate_user_id,delegate_reviewed_at FROM transactions WHERE id=?').get(entityId);
    if (!row) throw new AppError('Referensi transaksi duplikat tidak ditemukan.', 409);
    const showApproval = !req.auth.delegation && row.status === 'PENDING' && (!row.delegate_user_id || Boolean(row.delegate_reviewed_at));
    const approval = showApproval
      ? db.prepare("SELECT expense_context_json FROM approval_requests WHERE entity_type='TRANSACTION' AND entity_id=? AND decision='PENDING'").get(row.id)
      : null;
    return { ok: true, transactionId: row.id, transactionNo: row.transaction_no, status: row.status,
      approvalUrl: showApproval ? pendingApprovalUrl(req, 'TRANSACTION', row.id) : '', expenseApproval: expenseApprovalContext(approval, req.auth.user.role === 'SUPER_USER'),
      delegationStage: row.delegate_user_id && row.status === 'PENDING' ? (row.delegate_reviewed_at ? 'SPV' : 'STAFF') : '', duplicate };
  }
  if (entityType === 'TRANSFER') {
    const row = db.prepare('SELECT id,transfer_no,status FROM cash_transfers WHERE id=?').get(entityId);
    if (!row) throw new AppError('Referensi transfer duplikat tidak ditemukan.', 409);
    return { ok: true, transferId: row.id, transferNo: row.transfer_no, status: row.status,
      approvalUrl: pendingApprovalUrl(req, 'TRANSFER', row.id), duplicate };
  }
  if (entityType === 'UMO') {
    const row = db.prepare('SELECT id,umo_no,status FROM operational_advances WHERE id=?').get(entityId);
    if (!row) throw new AppError('Referensi UMO duplikat tidak ditemukan.', 409);
    return { ok: true, umoId: row.id, umoNo: row.umo_no, status: row.status,
      approvalUrl: pendingApprovalUrl(req, 'UMO_ISSUE', row.id),
      receiptPdfUrl: row.status === 'OPEN' ? '/api/umo/' + encodeURIComponent(row.id) + '/disbursement-receipt.pdf' : '',
      duplicate };
  }
  if (entityType === 'UMO_SETTLEMENT') {
    const row = db.prepare('SELECT id,umo_no,status,settled_amount,returned_amount,extra_amount FROM operational_advances WHERE id=?').get(entityId);
    if (!row) throw new AppError('Referensi pertanggungjawaban UMO duplikat tidak ditemukan.', 409);
    return { ok: true, umoId: row.id, umoNo: row.umo_no, status: row.status,
      settledAmount: Number(row.settled_amount || 0), returnedAmount: Number(row.returned_amount || 0),
      extraAmount: Number(row.extra_amount || 0), approvalUrl: pendingApprovalUrl(req, 'UMO_SETTLEMENT', row.id), duplicate };
  }
  if (entityType === 'CORRECTION') {
    const row = db.prepare('SELECT id,correction_no,status FROM transaction_corrections WHERE id=?').get(entityId);
    if (!row) throw new AppError('Referensi koreksi duplikat tidak ditemukan.', 409);
    return { ok: true, correctionId: row.id, correctionNo: row.correction_no, status: row.status,
      approvalUrl: pendingApprovalUrl(req, 'CORRECTION', row.id), duplicate };
  }
  throw new AppError('Jenis referensi duplikat tidak dikenal.', 409);
}

function publicAppConfig() {
  const logoFile = path.basename(String(getSetting('COMPANY_LOGO_FILE', '') || ''));
  const themeColor = String(getSetting('THEME_COLOR', '#1d4ed8'));
  return {
    appName: String(getSetting('APP_NAME', DEFAULT_APP_NAME)),
    companyName: String(getSetting('COMPANY_NAME', DEFAULT_COMPANY_NAME)),
    themeColor: /^#[0-9a-f]{6}$/i.test(themeColor) ? themeColor : '#1d4ed8',
    logoUrl: logoFile ? `/api/branding/logo?v=${encodeURIComponent(logoFile)}` : '',
    appVersion: APP_VERSION,
    auth: access.publicAuth()
  };
}

function resolveLedgerScope(req, query = {}, exportMode = false) {
  const allCode = exportMode ? 'reports.export_all' : 'ledger.view_all';
  const selfCode = exportMode ? 'reports.export_self' : 'ledger.view_self';
if (hasPermission(req, allCode) || hasPermission(req, selfCode)) return scopedOwners(req, hasPermission(req, allCode), query.userId);
  throw new AppError('Anda tidak memiliki akses ke data buku kas.', 403);
}

function queryLedger(req, query = {}, limit = 500, exportMode = false) {
  const userScope = resolveLedgerScope(req, query, exportMode);
  const where = ["(t.delegate_user_id IS NULL OR t.status IN ('APPROVED','CORRECTED'))"];
  const params = [];
where.push(ownerPredicate('t.created_by', userScope, params));
  if (query.startDate) { where.push('t.transaction_date >= ?'); params.push(String(query.startDate)); }
  if (query.endDate) { where.push('t.transaction_date <= ?'); params.push(String(query.endDate)); }
  if (query.status) { where.push('t.status = ?'); params.push(String(query.status).toUpperCase()); }
  if (query.type) { where.push('t.type = ?'); params.push(String(query.type).toUpperCase()); }
  if (query.accountId) { where.push('t.account_id = ?'); params.push(String(query.accountId)); }
  if (query.search) {
    where.push(`(LOWER(t.transaction_no || ' ' || t.description || ' ' || COALESCE(t.counterparty,'') || ' ' || a.code || ' ' || a.name || ' ' ||
      COALESCE(c.account_number,'') || ' ' || COALESCE(c.account_name,'') || ' ' || COALESCE((SELECT name FROM users WHERE id=t.delegate_user_id),'')) LIKE ?)`);
    params.push(`%${String(query.search).trim().toLowerCase()}%`);
  }
  params.push(limit);
  const sql = `
    SELECT t.*, a.code AS account_code,a.name AS account_name,a.coa_id,
      c.account_number AS coa_number,c.account_name AS coa_name,
      cu.name AS created_by_name, au.name AS approved_by_name,
      (SELECT ar.id FROM approval_requests ar WHERE ar.entity_type='TRANSACTION' AND ar.entity_id=t.id AND ar.decision='PENDING' LIMIT 1) AS approval_id
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    LEFT JOIN chart_of_accounts c ON c.id=a.coa_id
    JOIN users cu ON cu.id = t.created_by
    LEFT JOIN users au ON au.id = t.approved_by
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY t.transaction_date DESC, t.transaction_no DESC
    LIMIT ?
  `;
  return db.prepare(sql).all(...params).map(transactionPublic);
}

function dashboardData(req, requestedUserId, requestedStartDate = '', requestedEndDate = '') {
  if (!hasPermission(req, 'dashboard.view')) throw new AppError('Anda tidak memiliki akses dashboard.', 403);
  const canViewAll = hasPermission(req, 'dashboard.view_all_users');
  const ownerIds = scopedOwners(req, canViewAll, requestedUserId);
  const scopeUserId = ownerIds?.length === 1 ? ownerIds[0] : '';
  const today = localToday();
  const defaultStart = `${today.slice(0, 7)}-01`;
  const startDate = validatedDate(requestedStartDate || defaultStart, 'Tanggal awal');
  const endDate = validatedDate(requestedEndDate || today, 'Tanggal akhir');
  if (startDate > endDate) throw new AppError('Tanggal awal tidak boleh melebihi tanggal akhir.');
  if (endDate > today) throw new AppError('Tanggal akhir tidak boleh melebihi hari ini.');
  const filters = ['t.transaction_date>=?', 't.transaction_date<=?'];
  const params = [startDate, endDate];
filters.push(ownerPredicate('t.created_by', ownerIds, params));
  const filter = ` AND ${filters.join(' AND ')}`;
  const summary = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN t.status='APPROVED' AND t.type='MASUK' THEN t.amount ELSE 0 END),0) AS total_in,
      COALESCE(SUM(CASE WHEN t.status='APPROVED' AND t.type='KELUAR' THEN t.amount ELSE 0 END),0) AS total_out,
      COALESCE(SUM(CASE WHEN t.status='APPROVED' AND t.type='PENYESUAIAN' THEN t.amount ELSE 0 END),0) AS adjustment,
      SUM(CASE WHEN t.status='PENDING' THEN 1 ELSE 0 END) AS pending_count,
      SUM(CASE WHEN t.status='REJECTED' THEN 1 ELSE 0 END) AS rejected_count,
      COUNT(*) AS transaction_count
    FROM transactions t WHERE 1=1 ${filter}
  `).get(...params);
const opening = ownerIds === null ? Number(getSetting('OPENING_BALANCE', 0)) : 0;

  const recent = db.prepare(`
    SELECT t.*,a.code AS account_code,a.name AS account_name,a.coa_id,c.account_number AS coa_number,c.account_name AS coa_name,
      cu.name AS created_by_name,au.name AS approved_by_name
    FROM transactions t JOIN accounts a ON a.id=t.account_id LEFT JOIN chart_of_accounts c ON c.id=a.coa_id
    JOIN users cu ON cu.id=t.created_by LEFT JOIN users au ON au.id=t.approved_by
    WHERE 1=1 ${filter}
    ORDER BY t.created_at DESC LIMIT 10
  `).all(...params).map(transactionPublic);

  let perUser = [];
  let userOptions = [];
  if (canViewAll) {
    userOptions = walletOptions(req);
    const userParams = [startDate, endDate];
    const userFilter = ownerPredicate('u.id', ownerIds, userParams);
    perUser = db.prepare(`
      SELECT u.id AS userId, u.name, u.username, u.role,
        COUNT(t.id) AS transactionCount,
        COALESCE(SUM(CASE WHEN t.status='APPROVED' AND t.type='MASUK' THEN t.amount ELSE 0 END),0) AS totalIn,
        COALESCE(SUM(CASE WHEN t.status='APPROVED' AND t.type='KELUAR' THEN t.amount ELSE 0 END),0) AS totalOut,
        SUM(CASE WHEN t.status='PENDING' THEN 1 ELSE 0 END) AS pendingCount,
        SUM(CASE WHEN t.status='REJECTED' THEN 1 ELSE 0 END) AS rejectedCount
      FROM users u LEFT JOIN transactions t ON t.created_by=u.id AND t.transaction_date>=? AND t.transaction_date<=?
      WHERE u.active=1 AND u.auth_source<>'DELEGATE' AND ${userFilter}
      GROUP BY u.id ORDER BY u.name
    `).all(...userParams);
    const balanceParams = [endDate];
    const balanceFilter = ownerPredicate('user_id', ownerIds, balanceParams);
    const balances = db.prepare(`SELECT user_id,
      COALESCE(SUM(CASE WHEN direction='IN' THEN amount ELSE -amount END),0) AS balance
      FROM ledger_entries WHERE entry_date<=? AND ${balanceFilter} GROUP BY user_id`).all(...balanceParams);
    const balanceMap = Object.fromEntries(balances.map(row => [row.user_id, Number(row.balance)]));
    const outstanding = db.prepare(`SELECT user_id,COALESCE(SUM(advance_amount),0) AS total
      FROM operational_advances WHERE status IN ('OPEN','SETTLEMENT_PENDING') GROUP BY user_id`).all();
    const outstandingMap = Object.fromEntries(outstanding.map(row => [row.user_id, Number(row.total)]));
    perUser = perUser.map(row => ({ ...row, cashBalance: balanceMap[row.userId] || 0, umoOutstanding: outstandingMap[row.userId] || 0 }));
  }


  const ledgerParams = [endDate];
  const ledgerFilter = ownerPredicate('user_id', ownerIds, ledgerParams);
  const balanceRow = db.prepare(`SELECT COALESCE(SUM(CASE WHEN direction='IN' THEN amount ELSE -amount END),0) AS balance
    FROM ledger_entries WHERE entry_date<=? AND ${ledgerFilter}`).get(...ledgerParams);
  const umoParams = [];
  const umoFilter = ownerPredicate('user_id', ownerIds, umoParams);
  const umoRow = db.prepare(`SELECT COALESCE(SUM(advance_amount),0) AS total FROM operational_advances
    WHERE status IN ('OPEN','SETTLEMENT_PENDING') AND ${umoFilter}`).get(...umoParams);

  return {
    scope: scopeUserId || 'ALL',
    canViewAll,
    startDate,
    endDate,
    userOptions,
    openingBalance: opening,
    totalIn: Number(summary.total_in),
    totalOut: Number(summary.total_out),
    adjustment: Number(summary.adjustment),
    balance: opening + Number(summary.total_in) - Number(summary.total_out) + Number(summary.adjustment),
    pendingCount: Number(summary.pending_count),
    rejectedCount: Number(summary.rejected_count),
    transactionCount: Number(summary.transaction_count),
    cashBalance: Number(balanceRow.balance || 0),
    delegateBalances: scopeUserId && endDate === localToday() ? (() => {
      const delegatedBalance = allocatedToDelegates(scopeUserId);
      return { staffBalance: Number(balanceRow.balance || 0) - delegatedBalance, delegatedBalance };
    })() : null,
    umoOutstanding: Number(umoRow.total || 0),
    recent,
    perUser
  };
}

// ---------- Public/auth routes ----------

app.get('/api/health', (_req, res) => res.json({ ok: true, service: SERVICE_NAME, version: APP_VERSION }));

app.get('/api/public/config', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(publicAppConfig());
});

app.get('/api/branding/logo', (_req, res, next) => {
  try {
    const logoFile = path.basename(String(getSetting('COMPANY_LOGO_FILE', '') || ''));
    if (!logoFile) throw new AppError('Logo perusahaan belum diatur.', 404);
    const fullPath = path.join(UPLOAD_DIR, logoFile);
    if (!fs.existsSync(fullPath)) throw new AppError('File logo perusahaan tidak tersedia.', 404);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.sendFile(fullPath);
  } catch (error) { next(error); }
});

access.register(app, {
  rateLimit,
  completeLogin: async ({ identity, groups, role }, req, res) => {
    const provisioned = upsertAccessUser(identity, groups, role);
    const user = db.prepare('SELECT * FROM users WHERE id=?').get(provisioned.userId);
    const { rawToken } = createUserSession(user, SESSION_HOURS() * 60 * 60 * 1000, 'ACCESS');
    audit(user.id, 'ACCESS_HANDOFF_LOGIN', 'SESSION', '', '', { role, groups }, 'Login melalui AXINDO Access');
    setWebSessionCookie(res, rawToken);
    return { user: publicUser(user), permissions: getUserPermissions(user.id, user.role) };
  }
});

app.post('/api/auth/login', loginLimiter, (req, res, next) => {
  try {
    const user = authenticateCredentials(req.body.username, req.body.password);
    const mode = String(req.body.loginMode || 'LOCAL').toUpperCase();
    if (mode === 'PERSONAL' || mode === 'DELEGATE') {
      if (user.auth_source !== 'DELEGATE' || !findDelegation(user.id)?.staff_active) throw new AppError('Akun delegasi tidak tersedia.', 403);
    } else if (user.auth_source === 'DELEGATE' || !access.allowLocalUser(user)) {
      throw new AppError('Gunakan pilihan login yang sesuai dengan akun Anda.', 403);
    }
    const { rawToken } = createUserSession(user, SESSION_HOURS() * 60 * 60 * 1000);
    audit(user.id, 'LOGIN', 'SESSION', '', '', '', 'Login berhasil');
    setWebSessionCookie(res, rawToken);
    res.json({ user: publicUser(user), permissions: getUserPermissions(user.id, user.role) });
  } catch (error) { next(error); }
});

app.post('/api/mobile/auth/login', loginLimiter, (req, res, next) => {
  try {
    const user = authenticateCredentials(req.body.username, req.body.password);
    if (user.auth_source === 'DELEGATE') throw new AppError('User delegasi masuk melalui versi web Kas Kecil.', 403);
    if (access.enabled && user.role === 'SUPER_USER') throw new AppError('Akun Super User harus masuk melalui AXINDO Access di versi web.', 403);
    const deviceName = cleanText(req.body.deviceName || 'Perangkat Android', 120);
    const { rawToken, expiresAt } = createUserSession(user, MOBILE_SESSION_DAYS * 24 * 60 * 60 * 1000);
    audit(user.id, 'LOGIN_MOBILE', 'SESSION', '', '', { deviceName }, `Login Android: ${deviceName}`);
    res.json({
      tokenType: 'Bearer',
      accessToken: rawToken,
      expiresAt,
      user: publicUser(user),
      permissions: getUserPermissions(user.id, user.role)
    });
  } catch (error) { next(error); }
});

app.post('/api/auth/logout', authMiddleware, (req, res, next) => {
  const scope = String(req.body?.scope || 'local').trim().toLowerCase();
  if (!['local', 'axindo'].includes(scope)) return next(new AppError('Pilihan keluar tidak valid.'));
  if (req.auth.delegation && scope !== 'local') return next(new AppError('User delegasi hanya memiliki sesi lokal.', 403));
  db.prepare('UPDATE sessions SET revoked_at=? WHERE token_hash=?').run(nowIso(), req.auth.sessionHash);
  audit(req.auth.user.id, scope === 'axindo' ? 'LOGOUT_AXINDO' : 'LOGOUT', 'SESSION', '', '', '', scope === 'axindo' ? 'Logout Kas Kecil dan AXINDO Access' : 'Logout Kas Kecil');
  res.clearCookie(COOKIE_NAME, { path: '/' });
  res.json({ ok: true, scope, logoutUrl: scope === 'axindo' ? access.logoutUrl() : '' });
});

app.post('/api/mobile/auth/logout', authMiddleware, (req, res) => {
  db.prepare('UPDATE sessions SET revoked_at=? WHERE token_hash=?').run(nowIso(), req.auth.sessionHash);
  audit(req.auth.user.id, 'LOGOUT_MOBILE', 'SESSION', '', '', '', 'Logout Android');
  res.json({ ok: true });
});

app.post('/api/auth/change-password', authMiddleware, (req, res, next) => {
  try {
    const current = db.prepare('SELECT * FROM users WHERE id=?').get(req.auth.user.id);
    const fullUser = req.auth.delegation ? current : assertLocalPasswordUser(current, 'Password AXINDO ID dikelola melalui menu Keamanan di AXINDO Access.');
    if (!verifyPassword(String(req.body.oldPassword || ''), fullUser.password_salt, fullUser.password_hash)) throw new AppError('Password lama tidak sesuai.');
    assertPassword(req.body.newPassword);
    if (req.auth.delegation && String(req.body.newPassword) === String(req.body.oldPassword)) throw new AppError('Password baru harus berbeda dari password lama.');
    const passwordData = hashPassword(req.body.newPassword);
    db.prepare('UPDATE users SET password_hash=?, password_salt=?, must_change_password=0, updated_at=? WHERE id=?')
      .run(passwordData.hash, passwordData.salt, nowIso(), fullUser.id);
    revokeUserSessions(fullUser.id);
    audit(fullUser.id, 'CHANGE_PASSWORD', 'USER', fullUser.id, '', '', 'Password diubah dan sesi dicabut');
    res.clearCookie(COOKIE_NAME, { path: '/' });
    res.json({ ok: true, logoutRequired: true });
  } catch (error) { next(error); }
});

app.get('/api/bootstrap', authMiddleware, (req, res) => {
  const delegation = req.auth.delegation;
  const accounts = delegation && req.auth.user.must_change_password ? [] : db.prepare(`SELECT a.*,c.account_number AS coa_number,c.account_name AS coa_name
    FROM accounts a LEFT JOIN chart_of_accounts c ON c.id=a.coa_id WHERE a.active=1
    ${delegation ? "AND a.transaction_scope IN ('KELUAR','BOTH') AND EXISTS (SELECT 1 FROM delegation_accounts da WHERE da.account_id=a.id AND da.delegate_user_id=? AND da.staff_enabled=1)" : ''}
    ORDER BY a.code`).all(...(delegation ? [req.auth.user.id] : [])).map(accountPublic);
  const openPeriod = req.auth.user.role === 'SPV' ? { period_month: localPeriodMonth(), status: 'OPEN' } : openOwnerPeriod(walletOwner(req));
  const approvalCount = hasPermission(req, 'approvals.view')
    ? pendingApprovals(req, true)
    : 0;
  res.json({
    user: publicUser(req.auth.user),
    permissions: [...req.auth.permissions].sort(),
    config: {
      ...publicAppConfig(),
      maxUploadMb: Number(getSetting('MAX_UPLOAD_MB', 5)),
      maxTransactionReceipts: MAX_TRANSACTION_RECEIPTS,
      umoApprovalLimit: Number(getSetting('UMO_APPROVAL_LIMIT', 500000)),
      umoDueDays: Number(getSetting('UMO_DUE_DAYS', 3)),
    timezone: APP_TIMEZONE(),
    appVersion: APP_VERSION
    },
    accounts,
    openPeriod: { periodMonth: openPeriod.period_month, status: openPeriod.status },
    budget: hasPermission(req, 'budgets.view') && req.auth.user.role === 'STAFF' ? budgetData(openPeriod.period_month, openPeriod.period_month,
      walletOwner(req), [walletOwner(req)], budgetMode(openPeriod.period_month) === 'PER_OWNER') : null,
    cashBalance: delegation ? (req.auth.user.must_change_password ? 0 : walletSummary(req.auth.user.id).balance) : userBalance(req.auth.user.id),
    delegationCanTransact: Boolean(delegation?.can_transact) && !delegation?.staff_paused && !req.auth.user.must_change_password,
    approvalCount,
    delegationReviewCount: hasPermission(req, 'delegates.own') ? db.prepare(`SELECT COUNT(*) AS total FROM transactions
      WHERE created_by=? AND delegate_user_id IS NOT NULL AND status='PENDING' AND delegate_reviewed_at IS NULL`).get(req.auth.user.id).total : 0
  });
});

app.get('/api/help', authMiddleware, (req, res) => {
  const { delegation, user } = req.auth;
  const delegateCanTransact = Boolean(delegation?.can_transact) && !delegation?.staff_paused && !user.must_change_password &&
    Boolean(db.prepare(`SELECT 1 FROM delegation_accounts da JOIN accounts a ON a.id=da.account_id
      WHERE da.delegate_user_id=? AND da.staff_enabled=1 AND a.active=1 AND a.transaction_scope IN ('KELUAR','BOTH') LIMIT 1`).get(user.id));
  res.set('Cache-Control', 'private, no-store').json({ articles: helpTopics(req.auth, { delegateCanTransact }) });
});

app.get('/api/users/options', authMiddleware, (req, res, next) => {
  const allowed = ['dashboard.view_all_users', 'ledger.view_all', 'mutations.view_all', 'reports.export_all', 'approvals.view', 'transfers.create', 'umo.create'].some(code => hasPermission(req, code));
  if (!allowed) return next(new AppError('Anda tidak memiliki akses daftar pengguna.', 403));
  res.json({ users: walletOptions(req) });
});

// ---------- Dashboard, ledger, transactions ----------

app.get('/api/dashboard', authMiddleware, requirePermission('dashboard.view'), (req, res) => {
  res.json(dashboardData(req, req.query.userId, req.query.startDate, req.query.endDate));
});

app.get('/api/ledger', authMiddleware, (req, res, next) => {
  try {
    const rows = queryLedger(req, req.query, 500, false);
    res.json({ rows, count: rows.length });
  } catch (error) { next(error); }
});

app.post('/api/transactions', authMiddleware, (req, res, next) => {
  if (!req.auth.delegation) return requirePermission('transactions.create')(req, res, next);
  if (!req.auth.delegation.can_transact || req.auth.delegation.staff_paused) return next(new AppError('Hak input transaksi delegasi sedang dinonaktifkan.', 403));
  next();
}, upload.fields([
  { name: 'receipt', maxCount: MAX_TRANSACTION_RECEIPTS },
  { name: 'underlyingDocument', maxCount: 1 }
]), async (req, res, next) => {
  try {
    const actorId = req.auth.user.id;
    const delegateId = req.auth.delegation ? actorId : null;
    const receiptFiles = req.files?.receipt || [];
    const [receiptFile, ...additionalReceipts] = receiptFiles;
    const underlyingFile = requestFile(req, 'underlyingDocument');
    const typeInput = String(req.body.type || '').toUpperCase();
    const idempotency = idempotencyContext(req, 'CREATE_TRANSACTION', {
      type: typeInput,
      transactionDate: String(req.body.transactionDate || ''),
      accountId: String(req.body.accountId || ''),
      amount: String(req.body.amount || ''),
      description: String(req.body.description || ''),
      counterparty: String(req.body.counterparty || ''),
      receipt: fileFingerprint(receiptFile),
      underlyingDocument: fileFingerprint(underlyingFile),
      ...(additionalReceipts.length ? {
        receiptFiles: await Promise.all(receiptFiles.map(multiReceiptFingerprint))
      } : {})
    });
    const replay = findIdempotentRequest(req.auth.user.id, idempotency);
    if (replay) {
      cleanupRequestUploads(req);
      return res.status(200).json(idempotentEntityResponse(req, replay.entity_type, replay.entity_id, true));
    }

    if (!['MASUK', 'KELUAR'].includes(typeInput)) throw new AppError('Jenis transaksi tidak valid.');
    if (delegateId && typeInput !== 'KELUAR') throw new AppError('User delegasi hanya dapat mencatat Kas Keluar.', 403);
    const transactionDate = assertOpenTransactionDate(req.body.transactionDate, 'Tanggal transaksi', walletOwner(req));
    const amount = toAmount(req.body.amount);
    if (amount <= 0) throw new AppError('Nominal transaksi harus lebih dari nol.');
    const account = db.prepare('SELECT * FROM accounts WHERE id=? AND active=1').get(String(req.body.accountId || ''));
    if (!account) throw new AppError('Akun transaksi tidak ditemukan.');
    if (account.transaction_scope !== 'BOTH' && account.transaction_scope !== typeInput) throw new AppError('Akun tidak sesuai dengan jenis transaksi.');
    const description = cleanText(req.body.description, 500);
    if (!description) throw new AppError('Keterangan transaksi wajib diisi.');
    if (typeInput === 'KELUAR' && account.receipt_required && !receiptFile) throw new AppError('Bukti transaksi wajib untuk akun ini.');
    if (typeInput === 'KELUAR' && account.underlying_required && !underlyingFile) throw new AppError('Underlying document wajib untuk akun ini.');
    const maxUploadBytes = Number(getSetting('MAX_UPLOAD_MB', 5)) * 1024 * 1024;
    if ([...receiptFiles, underlyingFile].some(file => file && file.size > maxUploadBytes)) {
      throw new AppError('Ukuran lampiran melebihi batas ' + getSetting('MAX_UPLOAD_MB', 5) + ' MB per file.');
    }
    if (receiptFiles.filter(file => file.mimetype.toLowerCase() === 'application/pdf').length > 1) {
      throw new AppError('Bukti transaksi dapat berisi beberapa foto dan maksimal satu PDF.');
    }

    const result = db.transaction(() => {
      const concurrentReplay = findIdempotentRequest(actorId, idempotency);
      if (concurrentReplay) return { duplicate: true, entityType: concurrentReplay.entity_type, entityId: concurrentReplay.entity_id };
      assertOpenTransactionDate(transactionDate, 'Tanggal transaksi', walletOwner(req));
      const currentAccount = db.prepare('SELECT * FROM accounts WHERE id=? AND active=1').get(account.id);
      if (!currentAccount || ![typeInput, 'BOTH'].includes(currentAccount.transaction_scope)) throw new AppError('Akun tidak sesuai dengan jenis transaksi.');
      const delegation = delegateId ? findDelegation(delegateId) : null;
      if (delegateId && (!delegation?.active || !delegation.staff_active || !delegation.can_transact || delegation.staff_paused || !canUseAccount(delegateId, currentAccount.id))) {
        throw new AppError('User delegasi tidak memiliki hak untuk akun kas ini.', 403);
      }
      if (delegation && walletSummary(delegateId).available < amount) throw new AppError('Saldo tersedia delegasi tidak mencukupi.', 409);
      const ownerId = delegation?.staff_user_id || actorId;
      if (typeInput === 'KELUAR' && currentAccount.receipt_required && !receiptFile) throw new AppError('Bukti transaksi wajib untuk akun ini.');
      if (typeInput === 'KELUAR' && currentAccount.underlying_required && !underlyingFile) throw new AppError('Underlying document wajib untuk akun ini.');
      const expenseApproval = !delegation && typeInput === 'KELUAR'
        ? expenseApprovalFor(transactionDate.slice(0, 7), ownerId, [{ account: currentAccount, amount }]) : null;
      const status = delegation || expenseApproval?.reasons.length ? 'PENDING' : 'APPROVED';
      if (status === 'APPROVED' && typeInput === 'KELUAR' && staffAvailable(ownerId) < amount) {
        throw new AppError('Saldo kas tidak mencukupi untuk transaksi ini.');
      }
      const transactionId = newId('TRX');
      const transactionNo = nextDocumentNo('KSK', actorId);
      const now = nowIso();
      db.prepare('INSERT INTO transactions(id,transaction_no,transaction_date,type,account_id,amount,approval_limit_snapshot,description,counterparty,receipt_path,receipt_original_name,receipt_mime,underlying_path,underlying_original_name,underlying_mime,status,created_by,created_at,approved_by,approved_at,additional_receipts_json,delegate_user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(transactionId, transactionNo, transactionDate, typeInput, currentAccount.id, amount, Number(currentAccount.approval_limit), description,
          cleanText(req.body.counterparty, 150), receiptFile ? receiptFile.filename : '', receiptFile ? safeFileName(receiptFile.originalname) : '',
          receiptFile ? receiptFile.mimetype : '', underlyingFile ? underlyingFile.filename : '',
          underlyingFile ? safeFileName(underlyingFile.originalname) : '', underlyingFile ? underlyingFile.mimetype : '',
          status, ownerId, now, status === 'APPROVED' ? actorId : null, status === 'APPROVED' ? now : null,
          additionalReceipts.length ? JSON.stringify(additionalReceipts.map(file => ({
            path: file.filename, name: safeFileName(file.originalname), mime: file.mimetype.toLowerCase()
          }))) : null, delegateId);
      if (status === 'PENDING' && !delegation) createApprovalRequest('TRANSACTION', transactionId, expenseApproval);
      else if (status === 'APPROVED') postTransactionLedger(db.prepare('SELECT * FROM transactions WHERE id=?').get(transactionId), actorId);
      rememberIdempotentRequest(actorId, idempotency, 'TRANSACTION', transactionId);
      audit(actorId, delegation ? 'CREATE_DELEGATED_EXPENSE' : 'CREATE', 'TRANSACTION', transactionId, '',
        { transactionNo, amount, type: typeInput, status, staffId: ownerId, delegateId, receiptCount: receiptFiles.length,
          approvalReasons: expenseApproval?.reasons || [] }, delegation ? 'Pengeluaran delegasi menunggu persetujuan staf' : 'Transaksi dibuat');
      return { duplicate: false, entityType: 'TRANSACTION', entityId: transactionId };
    })();

    if (result.duplicate) cleanupRequestUploads(req);
    else req.transactionUploadsCommitted = true;
    return res.status(result.duplicate ? 200 : 201)
      .json(idempotentEntityResponse(req, result.entityType, result.entityId, result.duplicate));
  } catch (error) { next(error); }
});

function transactionReceipts(row) {
  if (!row?.receipt_path) return [];
  const primary = { path: row.receipt_path, name: row.receipt_original_name, mime: row.receipt_mime };
  const extra = row.additional_receipts_json ? JSON.parse(row.additional_receipts_json) : [];
  return [primary, ...extra];
}

function receiptMetadata(receipts, baseUrl) {
  return receipts.filter(file => file?.path).map((file, index) => ({
    name: file.name || `Bukti ${index + 1}`,
    mime: file.mime || 'application/octet-stream',
    url: index === 0 ? baseUrl : `${baseUrl}/${index + 1}`
  }));
}

function storedReceipt(receipts, receiptIndex) {
  if (receiptIndex === undefined) return receipts[0];
  if (!/^[1-9]\d*$/.test(receiptIndex)) return null;
  return receipts[Number(receiptIndex) - 1];
}

function getAuthorizedTransactionReceipts(req) {
  const row = db.prepare(`SELECT created_by,delegate_user_id,receipt_path,receipt_original_name,receipt_mime,additional_receipts_json
    FROM transactions WHERE id=?`).get(req.params.transactionId);
  if (!row) throw new AppError('Transaksi tidak ditemukan.', 404);
  const canView = canViewTransactionReceipt(req, row);
  if (!canView) throw new AppError('Anda tidak memiliki akses ke bukti ini.', 403);
  return transactionReceipts(row);
}

function canViewTransactionReceipt(req, row) {
  if (req.auth.delegation) return row.delegate_user_id === req.auth.user.id;
  return (hasPermission(req, 'receipts.view_all') && canSeeOwner(req, row.created_by)) ||
    (row.created_by === req.auth.user.id && (hasPermission(req, 'receipts.view_self') || Boolean(row.delegate_user_id)));
}

function readDelegateTransactions({ staffId, delegateId, self = false }) {
  const rows = db.prepare(`SELECT t.*,a.code AS account_code,a.name AS account_name,cu.name AS created_by_name,au.name AS approved_by_name,
    (SELECT ar.id FROM approval_requests ar WHERE ar.entity_type='TRANSACTION' AND ar.entity_id=t.id AND ar.decision='PENDING' LIMIT 1) AS approval_id
    FROM transactions t JOIN accounts a ON a.id=t.account_id JOIN users cu ON cu.id=t.created_by
    LEFT JOIN users au ON au.id=t.approved_by
    WHERE t.delegate_user_id IS NOT NULL AND t.${self ? 'delegate_user_id' : 'created_by'}=?
    ORDER BY (t.status='PENDING' AND t.delegate_reviewed_at IS NULL) DESC,t.created_at DESC,t.id DESC LIMIT 200`).all(self ? delegateId : staffId);
  return rows.map(row => ({ ...transactionPublic(row), approvalId: self ? '' : (row.approval_id || ''), delegateId: row.delegate_user_id }));
}

function decideDelegateTransaction(req) {
  const actor = req.auth.user.id;
  const { decision, note } = validateDecision(req.body);
  const result = db.transaction(() => {
    const tx = db.prepare('SELECT * FROM transactions WHERE id=? AND created_by=? AND delegate_user_id IS NOT NULL')
      .get(req.params.id, actor);
    if (!tx) throw new AppError('Transaksi delegasi tidak ditemukan.', 404);
    if (tx.status !== 'PENDING' || tx.delegate_reviewed_at) throw new AppError('Pengajuan ini sudah diproses oleh staf.', 409);
    let status = decision;
    let expenseApproval = null;
    if (decision === 'APPROVED') {
      assertOpenTransactionDate(tx.transaction_date, 'Tanggal transaksi delegasi', actor);
      const account = db.prepare("SELECT * FROM accounts WHERE id=? AND active=1 AND transaction_scope IN ('KELUAR','BOTH')").get(tx.account_id);
      if (!account || !canUseAccount(tx.delegate_user_id, tx.account_id)) throw new AppError('Akun kas tidak lagi tersedia untuk delegasi ini. Tolak pengajuan atau pulihkan akses akun.', 409);
      if (walletSummary(tx.delegate_user_id).balance < Number(tx.amount) || userBalance(actor) < Number(tx.amount)) {
        throw new AppError('Saldo kas delegasi tidak mencukupi.', 409);
      }
      expenseApproval = expenseApprovalFor(tx.transaction_date.slice(0, 7), actor, [{ account, amount: Number(tx.amount) }], false, tx.id);
      if (expenseApproval.reasons.length) status = 'PENDING';
    }
    const now = nowIso();
    db.prepare(`UPDATE transactions SET delegate_reviewed_by=?,delegate_reviewed_at=?,delegate_review_note=?,
      status=?,approved_by=?,approved_at=?,rejection_reason=? WHERE id=?`)
      .run(actor, now, note, status, status === 'APPROVED' ? actor : null, status === 'APPROVED' ? now : null, status === 'REJECTED' ? note : '', tx.id);
    if (status === 'PENDING') createApprovalRequest('TRANSACTION', tx.id, expenseApproval);
    if (status === 'APPROVED') postTransactionLedger(db.prepare('SELECT * FROM transactions WHERE id=?').get(tx.id), actor);
    audit(actor, decision === 'APPROVED' ? 'APPROVE_DELEGATE' : 'REJECT_DELEGATE', 'TRANSACTION', tx.id, { status: 'PENDING' },
      { status, delegateId: tx.delegate_user_id, note, nextApprovalReasons: expenseApproval?.reasons || [] }, 'Persetujuan staf atas transaksi delegasi');
    return { status, transactionNo: tx.transaction_no, expenseApproval: visibleExpenseApproval(expenseApproval) };
  })();
  return { ...result, approvalUrl: result.status === 'PENDING' ? pendingApprovalUrl(req, 'TRANSACTION', req.params.id) : '' };
}

registerDelegations(app, { AppError, authMiddleware, localToday, assertOpenTransactionDate, userBalance, staffAvailable,
  readDelegateTransactions, decideDelegateTransaction, revokeUserSessions, toAmount, toBoolean, cleanUsername,
  idempotencyContext, findIdempotentRequest, rememberIdempotentRequest, canSeeOwner, managedOwnerIds });

app.get('/api/receipts/:transactionId/files', authMiddleware, (req, res, next) => {
  try {
    const receipts = getAuthorizedTransactionReceipts(req);
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ receipts: receiptMetadata(receipts, `/api/receipts/${encodeURIComponent(req.params.transactionId)}`) });
  } catch (error) { next(error); }
});

app.get(['/api/receipts/:transactionId', '/api/receipts/:transactionId/:receiptIndex'], authMiddleware, (req, res, next) => {
  try {
    sendStoredReceipt(res, storedReceipt(getAuthorizedTransactionReceipts(req), req.params.receiptIndex));
  } catch (error) { next(error); }
});

app.get('/api/underlying-documents/:transactionId', authMiddleware, (req, res, next) => {
  try {
    const row = db.prepare(`SELECT id,created_by,delegate_user_id,underlying_path,underlying_original_name,underlying_mime
      FROM transactions WHERE id=?`).get(req.params.transactionId);
    if (!row || !row.underlying_path) throw new AppError('Underlying document tidak ditemukan.', 404);
    const canView = canViewTransactionReceipt(req, row);
    if (!canView) throw new AppError('Anda tidak memiliki akses ke dokumen ini.', 403);
    sendStoredReceipt(res, { path: row.underlying_path, name: row.underlying_original_name, mime: row.underlying_mime });
  } catch (error) { next(error); }
});

// ---------- Approval ----------

function approvalEntityDetail(approval, approver) {
  const base = {
    approvalId: approval.id,
    entityType: approval.entity_type,
    entityId: approval.entity_id,
    decision: approval.decision,
    decisionAt: approval.decision_at || '',
    note: approval.note || '',
    expenseApproval: expenseApprovalContext(approval, approver.role === 'SUPER_USER')
  };
  if (approval.entity_type === 'TRANSACTION') {
    const row = db.prepare(`SELECT t.*,a.code AS account_code,a.name AS account_name,a.coa_id,c.account_number AS coa_number,c.account_name AS coa_name,
      cu.name AS created_by_name,au.name AS approved_by_name
      FROM transactions t JOIN accounts a ON a.id=t.account_id LEFT JOIN chart_of_accounts c ON c.id=a.coa_id
      JOIN users cu ON cu.id=t.created_by LEFT JOIN users au ON au.id=t.approved_by WHERE t.id=?`).get(approval.entity_id);
    if (!row) return null;
    return { ...transactionPublic(row), ...base, title: 'Transaksi Kas', referenceNo: row.transaction_no, accountCode: row.account_code };
  }
  if (approval.entity_type === 'TRANSFER') {
    const row = db.prepare(`SELECT tr.*,su.name AS sender_name,ru.name AS recipient_name,cu.name AS created_by_name
      FROM cash_transfers tr JOIN users su ON su.id=tr.sender_user_id JOIN users ru ON ru.id=tr.recipient_user_id
      JOIN users cu ON cu.id=tr.created_by WHERE tr.id=?`).get(approval.entity_id);
    if (!row) return null;
    return { ...base, title: 'Transfer Kas Antar-Staff', referenceNo: row.transfer_no, transactionNo: row.transfer_no,
      transactionDate: row.transfer_date, createdByName: row.created_by_name, amount: Number(row.amount),
      accountName: `${row.sender_name} → ${row.recipient_name}`, description: row.description,
      counterparty: row.recipient_name, status: row.status, receiptAvailable: false, receiptMime: '' };
  }
  if (approval.entity_type === 'CORRECTION') {
    const row = db.prepare(`SELECT c.*,t.transaction_no,t.transaction_date,t.amount,t.description AS original_description,t.receipt_path,t.receipt_mime,
      a.name AS account_name,u.name AS created_by_name
      FROM transaction_corrections c JOIN transactions t ON t.id=c.original_transaction_id
      JOIN accounts a ON a.id=t.account_id JOIN users u ON u.id=c.created_by WHERE c.id=?`).get(approval.entity_id);
    if (!row) return null;
    return { ...base, title: row.correction_type === 'REVERSAL' ? 'Reversal Transaksi' : 'Koreksi dan Penggantian Transaksi',
      referenceNo: row.correction_no, transactionNo: row.correction_no, transactionDate: row.transaction_date,
      createdByName: row.created_by_name, amount: Number(row.proposed_amount || row.amount), accountName: row.account_name,
      description: `${row.reason} — transaksi asal ${row.transaction_no}`, counterparty: row.proposed_counterparty || '',
      status: row.status, receiptAvailable: Boolean(row.proposed_receipt_path || row.receipt_path), receiptMime: row.proposed_receipt_mime || row.receipt_mime || '' };
  }
  if (['UMO_ISSUE', 'UMO_SETTLEMENT'].includes(approval.entity_type)) {
    const row = db.prepare(`SELECT uo.*,u.name AS created_by_name FROM operational_advances uo JOIN users u ON u.id=uo.user_id WHERE uo.id=?`).get(approval.entity_id);
    if (!row) return null;
    const settlement = approval.entity_type === 'UMO_SETTLEMENT';
    return { ...base, title: settlement ? 'Pertanggungjawaban UMO' : 'Pencairan Uang Muka Operasional (UMO)',
      referenceNo: row.umo_no, transactionNo: row.umo_no, transactionDate: settlement ? (row.settlement_date || row.advance_date) : row.advance_date,
      createdByName: row.created_by_name, amount: Number(settlement ? row.settled_amount : row.advance_amount),
      accountName: 'Uang Muka Operasional', description: row.purpose, counterparty: row.bearer_name,
      status: row.status, receiptAvailable: Boolean(settlement && row.settlement_receipt_path),
      receiptMime: settlement ? (row.settlement_receipt_mime || '') : '', dueDate: row.due_date,
      advanceAmount: Number(row.advance_amount), settledAmount: Number(row.settled_amount),
      returnedAmount: Number(row.returned_amount), extraAmount: Number(row.extra_amount) };
  }
  return null;
}

function approvalReceipts(approval) {
  if (approval.entity_type === 'TRANSACTION') {
    return transactionReceipts(db.prepare(`SELECT receipt_path,receipt_original_name,receipt_mime,additional_receipts_json
      FROM transactions WHERE id=?`).get(approval.entity_id));
  }
  if (approval.entity_type === 'CORRECTION') {
    const row = db.prepare(`SELECT c.proposed_receipt_path,c.proposed_receipt_name,c.proposed_receipt_mime,
      t.receipt_path,t.receipt_original_name,t.receipt_mime,t.additional_receipts_json
      FROM transaction_corrections c JOIN transactions t ON t.id=c.original_transaction_id WHERE c.id=?`).get(approval.entity_id);
    if (row?.proposed_receipt_path) return [{ path: row.proposed_receipt_path, name: row.proposed_receipt_name, mime: row.proposed_receipt_mime }];
    return transactionReceipts(row);
  }
  if (approval.entity_type === 'UMO_SETTLEMENT') {
    const file = db.prepare(`SELECT settlement_receipt_path AS path,settlement_receipt_name AS name,settlement_receipt_mime AS mime
      FROM operational_advances WHERE id=?`).get(approval.entity_id);
    return file?.path ? [file] : [];
  }
  return [];
}

function approvalUnderlying(approval) {
  if (approval.entity_type !== 'TRANSACTION') return null;
  return db.prepare(`SELECT underlying_path AS path,underlying_original_name AS name,underlying_mime AS mime
    FROM transactions WHERE id=?`).get(approval.entity_id);
}

function sendStoredReceipt(res, descriptor) {
  if (!descriptor || !descriptor.path) throw new AppError('Bukti transaksi tidak tersedia.', 404);
  const fullPath = path.join(UPLOAD_DIR, path.basename(descriptor.path));
  if (!fs.existsSync(fullPath)) throw new AppError('File bukti tidak tersedia di penyimpanan.', 404);
  res.type(descriptor.mime || 'application/octet-stream');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `inline; filename="${safeFileName(descriptor.name || 'bukti')}"`);
  res.sendFile(fullPath);
}

function processApproval(approvalId, approverId, decision, note) {
  let orphanReceipt = '';
  const result = db.transaction(() => {
    const approval = db.prepare('SELECT * FROM approval_requests WHERE id=?').get(approvalId);
    if (!approval) throw new AppError('Approval tidak ditemukan.', 404);
    const approver = db.prepare('SELECT id,role FROM users WHERE id=? AND active=1').get(approverId);
    if (!approver || !getUserPermissions(approver.id, approver.role).includes('approvals.decide')) throw new AppError('Anda tidak memiliki hak approval.', 403);
    assertApprovalOwner(approver, approval);
    if (approval.decision !== 'PENDING') throw new AppError('Approval sudah diproses.');
    const now = nowIso();
    let referenceNo = '';
    if (approval.entity_type === 'TRANSACTION') {
      const tx = db.prepare('SELECT * FROM transactions WHERE id=?').get(approval.entity_id);
      if (!tx || tx.status !== 'PENDING') throw new AppError('Transaksi sudah tidak berstatus Pending.');
      if (tx.delegate_user_id && (!tx.delegate_reviewed_at || tx.created_by === approverId)) {
        throw new AppError('Approval lanjutan delegasi harus dilakukan oleh penyetuju selain staf induk.', 403);
      }
      if (decision === 'APPROVED') assertOpenTransactionDate(tx.transaction_date, 'Tanggal transaksi', tx.created_by);
      if (decision === 'APPROVED' && tx.type === 'KELUAR') {
        const enough = tx.delegate_user_id
          ? walletSummary(tx.delegate_user_id).balance >= Number(tx.amount) && userBalance(tx.created_by) >= Number(tx.amount)
          : staffAvailable(tx.created_by) >= Number(tx.amount);
        if (!enough) throw new AppError('Saldo kas tidak mencukupi.');
      }
      db.prepare('UPDATE transactions SET status=?,approved_by=?,approved_at=?,rejection_reason=? WHERE id=?')
        .run(decision, decision === 'APPROVED' ? approverId : null, now, decision === 'REJECTED' ? note : '', tx.id);
      if (decision === 'APPROVED') postTransactionLedger(db.prepare('SELECT * FROM transactions WHERE id=?').get(tx.id), approverId);
      referenceNo = tx.transaction_no;
    } else if (approval.entity_type === 'TRANSFER') {
      const transfer = db.prepare('SELECT * FROM cash_transfers WHERE id=?').get(approval.entity_id);
      if (!transfer || transfer.status !== 'PENDING') throw new AppError('Transfer sudah tidak berstatus Pending.');
      if (decision === 'APPROVED') {
        assertOpenTransactionDate(transfer.transfer_date, 'Tanggal transfer pengirim', transfer.sender_user_id);
        assertOpenTransactionDate(transfer.transfer_date, 'Tanggal transfer penerima', transfer.recipient_user_id);
        if (staffAvailable(transfer.sender_user_id) < Number(transfer.amount)) throw new AppError('Saldo pengirim tidak mencukupi.');
        db.prepare("UPDATE cash_transfers SET status='APPROVED',approved_by=?,approved_at=? WHERE id=?").run(approverId, now, transfer.id);
        postLedger({ userId: transfer.sender_user_id, entryDate: transfer.transfer_date, direction: 'OUT', amount: transfer.amount,
          sourceType: 'TRANSFER', sourceId: transfer.id, referenceNo: transfer.transfer_no, description: transfer.description,
          counterpartUserId: transfer.recipient_user_id, createdBy: approverId });
        postLedger({ userId: transfer.recipient_user_id, entryDate: transfer.transfer_date, direction: 'IN', amount: transfer.amount,
          sourceType: 'TRANSFER', sourceId: transfer.id, referenceNo: transfer.transfer_no, description: transfer.description,
          counterpartUserId: transfer.sender_user_id, createdBy: approverId });
      } else db.prepare("UPDATE cash_transfers SET status='REJECTED',rejection_reason=? WHERE id=?").run(note, transfer.id);
      referenceNo = transfer.transfer_no;
    } else if (approval.entity_type === 'UMO_ISSUE') {
      const umo = db.prepare('SELECT * FROM operational_advances WHERE id=?').get(approval.entity_id);
      if (!umo || umo.status !== 'PENDING') throw new AppError('UMO sudah tidak berstatus Pending.');
      if (decision === 'APPROVED') {
        assertOpenTransactionDate(umo.advance_date, 'Tanggal UMO', umo.user_id);
        if (staffAvailable(umo.user_id) < Number(umo.advance_amount)) throw new AppError('Saldo staff tidak mencukupi untuk pencairan UMO.');
        db.prepare("UPDATE operational_advances SET status='OPEN',approved_by=?,approved_at=? WHERE id=?").run(approverId, now, umo.id);
        postLedger({ userId: umo.user_id, entryDate: umo.advance_date, direction: 'OUT', amount: umo.advance_amount,
          sourceType: 'UMO_ISSUE', sourceId: umo.id, referenceNo: umo.umo_no, description: umo.purpose, createdBy: approverId });
      } else db.prepare("UPDATE operational_advances SET status='REJECTED',rejection_reason=? WHERE id=?").run(note, umo.id);
      referenceNo = umo.umo_no;
    } else if (approval.entity_type === 'UMO_SETTLEMENT') {
      const umo = db.prepare('SELECT * FROM operational_advances WHERE id=?').get(approval.entity_id);
      if (!umo || umo.status !== 'SETTLEMENT_PENDING') throw new AppError('Pertanggungjawaban UMO sudah tidak menunggu approval.');
      if (decision === 'APPROVED') finalizeUmoSettlement(umo, approverId);
      else {
        orphanReceipt = umo.settlement_receipt_path || '';
        db.prepare('DELETE FROM umo_allocations WHERE umo_id=? AND transaction_id IS NULL').run(umo.id);
        db.prepare(`UPDATE operational_advances SET status='OPEN',settlement_date=NULL,settlement_note=NULL,settlement_receipt_path=NULL,
          settlement_receipt_name=NULL,settlement_receipt_mime=NULL,settled_amount=0,returned_amount=0,extra_amount=0,rejection_reason=? WHERE id=?`).run(note, umo.id);
      }
      referenceNo = umo.umo_no;
    } else if (approval.entity_type === 'CORRECTION') {
      const correction = db.prepare('SELECT * FROM transaction_corrections WHERE id=?').get(approval.entity_id);
      if (!correction || correction.status !== 'PENDING') throw new AppError('Koreksi sudah tidak berstatus Pending.');
      if (decision === 'APPROVED') finalizeCorrection(correction, approverId);
      else db.prepare("UPDATE transaction_corrections SET status='REJECTED',approved_by=?,approved_at=?,rejection_reason=? WHERE id=?")
        .run(approverId, now, note, correction.id);
      referenceNo = correction.correction_no;
    }
    db.prepare('UPDATE approval_requests SET decision=?,decision_by=?,decision_at=?,note=?,attempt_count=attempt_count+1 WHERE id=?')
      .run(decision, approverId, now, note, approval.id);
    audit(approverId, decision, 'APPROVAL', approval.id, { status: 'PENDING' }, { status: decision, note, entityType: approval.entity_type }, 'Keputusan approval');
    return { referenceNo, entityType: approval.entity_type };
  })();
  if (orphanReceipt) {
    const fullPath = path.join(UPLOAD_DIR, path.basename(orphanReceipt));
    try { if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath); } catch (ignored) {}
  }
  return result;
}

function validateDecision(body) {
  const decision = String(body.decision || '').toUpperCase();
  const note = cleanText(body.note, 500);
  if (!['APPROVED', 'REJECTED'].includes(decision)) throw new AppError('Keputusan approval tidak valid.');
  if (decision === 'REJECTED' && !note) throw new AppError('Alasan penolakan wajib diisi.');
  return { decision, note };
}

function pendingApprovals(req, countOnly = false) {
  const { user } = req.auth;
  if (!['SUPER_USER','SPV'].includes(user.role)) return countOnly ? 0 : [];
  const params = [];
  const ownerScope = ownerPredicate('COALESCE(tx.created_by,tr.sender_user_id,uo.user_id,original.created_by)', managedOwnerIds(user), params);
  const rows = db.prepare(`SELECT ar.* FROM approval_requests ar
    LEFT JOIN transactions tx ON ar.entity_type='TRANSACTION' AND tx.id=ar.entity_id
    LEFT JOIN cash_transfers tr ON ar.entity_type='TRANSFER' AND tr.id=ar.entity_id
    LEFT JOIN operational_advances uo ON ar.entity_type IN ('UMO_ISSUE','UMO_SETTLEMENT') AND uo.id=ar.entity_id
    LEFT JOIN transaction_corrections corr ON ar.entity_type='CORRECTION' AND corr.id=ar.entity_id
    LEFT JOIN transactions original ON original.id=corr.original_transaction_id
    WHERE ar.decision='PENDING' AND COALESCE(tx.created_by,tr.sender_user_id,uo.user_id,original.created_by) IS NOT NULL
    AND ${ownerScope} ORDER BY ar.created_at ASC`).all(...params);
  if (countOnly) return rows.length;
  return rows.map(approval => {
      const detail = approvalEntityDetail(approval, req.auth.user);
      if (!detail) return null;
      return { ...detail, receipts: receiptMetadata(approvalReceipts(approval), `/api/approvals/${encodeURIComponent(approval.id)}/receipt`) };
    }).filter(Boolean);
}

const approvalPinLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Terlalu banyak kesalahan PIN. Tunggu maksimal 1 menit lalu coba kembali.' }
});

app.get('/api/approvals', authMiddleware, requirePermission('approvals.view'), (req, res) => res.json({ rows: pendingApprovals(req) }));

app.post('/api/approvals/:approvalId/link', authMiddleware, (req, res, next) => {
  try {
    const approval = db.prepare('SELECT * FROM approval_requests WHERE id=?').get(req.params.approvalId);
    if (!approval) throw new AppError('Approval tidak ditemukan.', 404);
    if (!canAccessApprovalLink(req, approval)) throw new AppError('Anda tidak memiliki akses tautan approval ini.', 403);
    const rawToken = recoverOrRotateApprovalToken(approval, req.auth.user.id);
    res.json({ ok: true, approvalUrl: approvalUrl(req, rawToken) });
  } catch (error) { next(error); }
});

app.get(['/api/approvals/:approvalId/receipt', '/api/approvals/:approvalId/receipt/:receiptIndex'], authMiddleware, requirePermission('approvals.view'), (req, res, next) => {
  try {
    const approval = db.prepare('SELECT * FROM approval_requests WHERE id=?').get(req.params.approvalId);
    if (!approval) throw new AppError('Approval tidak ditemukan.', 404);
    assertApprovalOwner(req.auth.user, approval);
    sendStoredReceipt(res, storedReceipt(approvalReceipts(approval), req.params.receiptIndex));
  } catch (error) { next(error); }
});

app.get('/api/approvals/:approvalId/underlying', authMiddleware, requirePermission('approvals.view'), (req, res, next) => {
  try {
    const approval = db.prepare('SELECT * FROM approval_requests WHERE id=?').get(req.params.approvalId);
    if (!approval) throw new AppError('Approval tidak ditemukan.', 404);
    assertApprovalOwner(req.auth.user, approval);
    sendStoredReceipt(res, approvalUnderlying(approval));
  } catch (error) { next(error); }
});

app.post('/api/approvals/:approvalId/decision', authMiddleware, requirePermission('approvals.decide'), (req, res, next) => {
  try {
    const { decision, note } = validateDecision(req.body);
    const result = processApproval(req.params.approvalId, req.auth.user.id, decision, note);
    res.json({ ok: true, ...result, decision });
  } catch (error) { next(error); }
});

function publicApprovalSession(req, res) {
  if (!requestSessionToken(req)) return null;
  let current = null;
  authMiddleware(req, res, error => { if (!error) current = req.auth.user; });
  return current;
}

function approverFromPin(pin, approval) {
  assertApprovalPin(pin);
  const user = db.prepare('SELECT * FROM users WHERE approval_pin_fingerprint=? AND active=1').get(approvalPinFingerprint(pin));
  if (!user || !getUserPermissions(user.id, user.role).includes('approvals.decide') ||
      !verifyApprovalPin(pin, user.approval_pin_salt, user.approval_pin_hash)) {
    db.prepare('UPDATE approval_requests SET attempt_count=attempt_count+1 WHERE id=?').run(approval.id);
    audit('SYSTEM', 'PIN_FAILED', 'APPROVAL', approval.id, '', '', 'PIN approval tidak valid');
    throw new AppError('PIN approval tidak valid.', 401);
  }
  assertApprovalOwner(user, approval);
  return user;
}

function approvalByPublicToken(req) {
  const approval = db.prepare('SELECT * FROM approval_requests WHERE token_hash=?').get(hashToken('APPROVAL', req.params.token));
  if (!approval) throw new AppError('Tautan approval tidak valid.', 404);
  return approval;
}

function userWithApprovalPreview(req, res, approval) {
  const signed = publicApprovalSession(req, res);
  if (signed) {
    if (!getUserPermissions(signed.id, signed.role).includes('approvals.view')) throw new AppError('Gunakan akun SPV yang ditugaskan atau Super User.', 403);
    assertApprovalOwner(signed, approval);
    return signed;
  }
  let proof;
  try { proof = JSON.parse(decryptSecret(String(req.cookies.kk_approval_preview || ''))); } catch {}
  if (proof?.approvalId === approval.id && proof?.until > Date.now()) {
    const user = db.prepare('SELECT * FROM users WHERE id=? AND active=1').get(proof.userId);
    if (user && user.approval_pin_hash && user.approval_pin_hash === proof.pinVersion && getUserPermissions(user.id, user.role).includes('approvals.decide')) {
      assertApprovalOwner(user, approval);
      return user;
    }
  }
  throw new AppError('Masukkan PIN approval untuk melihat rincian.', 401);
}

app.post('/api/public/approvals/:token/unlock', approvalPinLimiter, (req, res, next) => {
  try {
    const approval = approvalByPublicToken(req);
    const user = approverFromPin(String(req.body.pin || ''), approval);
    const signed = publicApprovalSession(req, res);
    if (signed && signed.id !== user.id) throw new AppError('PIN harus milik akun yang sedang login.', 403);
    const maxAge = 10 * 60 * 1000;
    res.cookie('kk_approval_preview', encryptSecret(JSON.stringify({
      approvalId: approval.id, userId: user.id, until: Date.now() + maxAge, pinVersion: user.approval_pin_hash
    })), { path: '/api/public/approvals/' + encodeURIComponent(req.params.token), maxAge,
      secure: req.secure, httpOnly: true, sameSite: 'strict' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.get('/api/public/approvals/:token', (req, res, next) => {
  try {
    const approval = approvalByPublicToken(req);
    const approver = userWithApprovalPreview(req, res, approval);
    const detail = approvalEntityDetail(approval, approver);
    if (!detail) throw new AppError('Data approval tidak ditemukan.', 404);
    res.setHeader('Cache-Control', 'no-store');
    const receipts = receiptMetadata(approvalReceipts(approval), `/api/public/approvals/${encodeURIComponent(req.params.token)}/receipt`);
    res.json({
      ...detail,
      receipts,
      receiptUrl: receipts[0]?.url || '',
      underlyingUrl: detail.underlyingAvailable ? `/api/public/approvals/${encodeURIComponent(req.params.token)}/underlying` : ''
    });
  } catch (error) { next(error); }
});

app.get(['/api/public/approvals/:token/receipt', '/api/public/approvals/:token/receipt/:receiptIndex'], (req, res, next) => {
  try {
    const approval = approvalByPublicToken(req);
    userWithApprovalPreview(req, res, approval);
    sendStoredReceipt(res, storedReceipt(approvalReceipts(approval), req.params.receiptIndex));
  } catch (error) { next(error); }
});

app.get('/api/public/approvals/:token/underlying', (req, res, next) => {
  try {
    const approval = approvalByPublicToken(req);
    userWithApprovalPreview(req, res, approval);
    sendStoredReceipt(res, approvalUnderlying(approval));
  } catch (error) { next(error); }
});

app.post('/api/public/approvals/:token/decision', approvalPinLimiter, (req, res, next) => {
  try {
    const { decision, note } = validateDecision(req.body);
    const pin = String(req.body.pin || '');
    const approval = approvalByPublicToken(req);
    const approver = approverFromPin(pin, approval);
    const signed = publicApprovalSession(req, res);
    if (signed && signed.id !== approver.id) throw new AppError('PIN harus milik akun yang sedang login.', 403);
    const result = processApproval(approval.id, approver.id, decision, note);
    res.json({ ok: true, ...result, decision, approvedByName: approver.name });
  } catch (error) { next(error); }
});

// ---------- Mutasi kas per pengguna ----------

function resolveMutationScope(req, requestedUserId) {
  if (hasPermission(req, 'mutations.view_all') || hasPermission(req, 'mutations.view_self')) {
    return scopedOwners(req, hasPermission(req, 'mutations.view_all'), requestedUserId);
  }
  throw new AppError('Anda tidak memiliki akses mutasi kas.', 403);
}

function queryMutations(req, query = {}) {
  const scope = resolveMutationScope(req, query.userId);
  const params = [];
  const where = [];
  where.push(ownerPredicate('le.user_id', scope, params));
  if (query.endDate) { where.push('le.entry_date<=?'); params.push(String(query.endDate)); }
  const rows = db.prepare(`SELECT le.*,u.name AS user_name,a.code AS account_code,a.name AS account_name,a.coa_id,
      c.account_number AS coa_number,c.account_name AS coa_name,cu.name AS counterpart_name
    FROM ledger_entries le JOIN users u ON u.id=le.user_id LEFT JOIN accounts a ON a.id=le.account_id
    LEFT JOIN chart_of_accounts c ON c.id=a.coa_id
    LEFT JOIN users cu ON cu.id=le.counterpart_user_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY le.user_id,le.entry_date,le.created_at,le.id`).all(...params);
  const balances = {};
  const start = query.startDate ? String(query.startDate) : '';
  const sourceType = query.sourceType ? String(query.sourceType).toUpperCase() : '';
  const accountId = query.accountId ? String(query.accountId) : '';
  const search = cleanText(query.search, 120).toLowerCase();
  const visible = [];
  for (const row of rows) {
    balances[row.user_id] = Number(balances[row.user_id] || 0) + (row.direction === 'IN' ? Number(row.amount) : -Number(row.amount));
    const item = { entryId: row.id, userId: row.user_id, userName: row.user_name, entryDate: row.entry_date,
      direction: row.direction, amount: Number(row.amount), sourceType: row.source_type, sourceId: row.source_id,
      referenceNo: row.reference_no, description: row.description, accountId: row.account_id || '',
      accountCode: row.account_code || '', accountName: row.account_name || '', coaId: row.coa_id || '',
      coaNumber: row.coa_number || '', coaName: row.coa_name || '', counterpartName: row.counterpart_name || '',
      createdAt: row.created_at, balanceAfter: balances[row.user_id] };
    if (start && row.entry_date < start) continue;
    if (sourceType && row.source_type !== sourceType) continue;
    if (accountId && row.account_id !== accountId) continue;
    if (search && !`${row.reference_no} ${row.description} ${row.user_name} ${row.account_name || ''} ${row.coa_number || ''} ${row.coa_name || ''} ${row.counterpart_name || ''}`.toLowerCase().includes(search)) continue;
    visible.push(item);
  }
  visible.sort((a, b) => `${b.entryDate}|${b.createdAt}|${b.entryId}`.localeCompare(`${a.entryDate}|${a.createdAt}|${a.entryId}`));
  return { scope: scope?.length === 1 ? scope[0] : 'ALL', rows: visible.slice(0, 2000), count: visible.length,
    balance: scope?.length === 1 ? userBalance(scope[0]) : Object.values(balances).reduce((sum, value) => sum + Number(value), 0) };
}

app.get('/api/mutations', authMiddleware, (req, res, next) => {
  try { res.json(queryMutations(req, req.query)); } catch (error) { next(error); }
});

// ---------- Rekap dana per akun ----------

function validatedDate(value, label) {
  if (!value) return '';
  const text = String(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || new Date(`${text}T00:00:00.000Z`).toISOString().slice(0, 10) !== text) {
    throw new AppError(`${label} tidak valid.`);
  }
  return text;
}

function queryAccountSummary(req, query = {}) {
  const startDate = validatedDate(query.startDate, 'Tanggal awal');
  const endDate = validatedDate(query.endDate, 'Tanggal akhir');
  if (startDate && endDate && startDate > endDate) throw new AppError('Tanggal awal tidak boleh melebihi tanggal akhir.');
  const accountId = String(query.accountId || '').trim();
  const coaId = String(query.coaId || '').trim();
  const joinConditions = ["t.account_id=a.id", "t.status='APPROVED'"];
  const params = [];
  joinConditions.push(ownerPredicate('t.created_by', scopedOwners(req, true, query.userId), params));
  if (startDate) { joinConditions.push('t.transaction_date>=?'); params.push(startDate); }
  if (endDate) { joinConditions.push('t.transaction_date<=?'); params.push(endDate); }
  const where = [];
  if (accountId) { where.push('a.id=?'); params.push(accountId); }
  if (coaId) { where.push('a.coa_id=?'); params.push(coaId); }
  const rows = db.prepare(`
    SELECT a.id AS account_id,a.code AS account_code,a.name AS account_name,a.coa_id,a.transaction_scope,a.active,
      c.account_number AS coa_number,c.account_name AS coa_name,c.active AS coa_active,
      COUNT(t.id) AS transaction_count,
      COALESCE(SUM(CASE WHEN t.type='MASUK' THEN t.amount ELSE 0 END),0) AS total_in,
      COALESCE(SUM(CASE WHEN t.type='KELUAR' THEN t.amount ELSE 0 END),0) AS total_out,
      COALESCE(SUM(CASE WHEN t.type='PENYESUAIAN' THEN t.amount ELSE 0 END),0) AS total_adjustment
    FROM accounts a
    LEFT JOIN chart_of_accounts c ON c.id=a.coa_id
    LEFT JOIN transactions t ON ${joinConditions.join(' AND ')}
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    GROUP BY a.id,a.code,a.name,a.coa_id,a.transaction_scope,a.active,c.account_number,c.account_name,c.active
    ORDER BY COALESCE(c.account_number,'~'),a.code
  `).all(...params).map(row => ({
    accountId: row.account_id,
    accountCode: row.account_code,
    accountName: row.account_name,
    coaId: row.coa_id || '',
    coaNumber: row.coa_number || '',
    coaName: row.coa_name || '',
    coaActive: row.coa_active === null || row.coa_active === undefined ? false : Boolean(row.coa_active),
    transactionScope: row.transaction_scope,
    active: Boolean(row.active),
    transactionCount: Number(row.transaction_count),
    totalIn: Number(row.total_in),
    totalOut: Number(row.total_out),
    totalAdjustment: Number(row.total_adjustment),
    netAmount: Number(row.total_in) - Number(row.total_out) + Number(row.total_adjustment)
  }));
  const totals = rows.reduce((sum, row) => ({
    transactionCount: sum.transactionCount + row.transactionCount,
    totalIn: sum.totalIn + row.totalIn,
    totalOut: sum.totalOut + row.totalOut,
    totalAdjustment: sum.totalAdjustment + row.totalAdjustment,
    netAmount: sum.netAmount + row.netAmount
  }), { transactionCount: 0, totalIn: 0, totalOut: 0, totalAdjustment: 0, netAmount: 0 });
  const coaMap = new Map();
  for (const row of rows) {
    const key = row.coaId || 'UNMAPPED';
    if (!coaMap.has(key)) coaMap.set(key, {
      coaId: row.coaId,
      coaNumber: row.coaNumber || 'BELUM DIPETAKAN',
      coaName: row.coaName || 'Akun kas belum terhubung ke COA',
      active: row.coaId ? row.coaActive : false,
      accountCount: 0, transactionCount: 0, totalIn: 0, totalOut: 0, totalAdjustment: 0, netAmount: 0,
      accounts: []
    });
    const coa = coaMap.get(key);
    coa.accountCount += 1;
    coa.transactionCount += row.transactionCount;
    coa.totalIn += row.totalIn;
    coa.totalOut += row.totalOut;
    coa.totalAdjustment += row.totalAdjustment;
    coa.netAmount += row.netAmount;
    coa.accounts.push({ accountId: row.accountId, accountCode: row.accountCode, accountName: row.accountName, active: row.active });
  }
  const coaRows = [...coaMap.values()].sort((a, b) => a.coaNumber.localeCompare(b.coaNumber, 'id', { numeric: true }));
  const coas = db.prepare('SELECT id,account_number,account_name,active FROM chart_of_accounts ORDER BY account_number').all().map(row => ({
    coaId: row.id, accountNumber: row.account_number, accountName: row.account_name, active: Boolean(row.active)
  }));
  return { startDate, endDate, accountId, coaId, coas, rows, coaRows, totals };
}

app.get('/api/account-summary', authMiddleware, requirePermission('account_summary.view'), (req, res, next) => {
  try { res.json(queryAccountSummary(req, req.query)); } catch (error) { next(error); }
});

function previousPeriodMonth(periodMonth) {
  const [year, month] = String(periodMonth).split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function queryAccountComparison(req, query = {}) {
  const currentMonth = localPeriodMonth();
  const month1 = String(query.month1 || previousPeriodMonth(currentMonth));
  const month2 = String(query.month2 || currentMonth);
  monthBounds(month1); monthBounds(month2);
  const canViewAll = hasPermission(req, 'account_comparison.view_all_users');
  const owners = scopedOwners(req, canViewAll, String(query.userId || '').trim());
  const userId = owners?.length === 1 ? owners[0] : '';
  if (userId && !db.prepare('SELECT 1 FROM users WHERE id=?').get(userId)) throw new AppError('Pengguna tidak ditemukan.', 404);
  const join = ["t.account_id=a.id", "t.status='APPROVED'", "substr(t.transaction_date,1,7) IN (?,?)"];
  const params = [month1, month2];
  join.push(ownerPredicate('t.created_by', owners, params));
  const rows = db.prepare(`
    SELECT a.id AS account_id,a.code AS account_code,a.name AS account_name,a.coa_id,
      c.account_number AS coa_number,c.account_name AS coa_name,
      COALESCE(SUM(CASE WHEN substr(t.transaction_date,1,7)=? THEN t.amount ELSE 0 END),0) AS month_1,
      COALESCE(SUM(CASE WHEN substr(t.transaction_date,1,7)=? THEN t.amount ELSE 0 END),0) AS month_2
    FROM accounts a LEFT JOIN chart_of_accounts c ON c.id=a.coa_id
    LEFT JOIN transactions t ON ${join.join(' AND ')}
    GROUP BY a.id,a.code,a.name,a.coa_id,c.account_number,c.account_name ORDER BY COALESCE(c.account_number,'~'),a.code
  `).all(month1, month2, ...params).map(row => ({
    accountId: row.account_id,
    accountCode: row.account_code,
    accountName: row.account_name,
    coaId: row.coa_id || '',
    coaNumber: row.coa_number || '',
    coaName: row.coa_name || '',
    month1Amount: Number(row.month_1),
    month2Amount: Number(row.month_2),
    difference: Number(row.month_2) - Number(row.month_1)
  }));
  const users = canViewAll ? walletOptions(req) : [];
  return { month1, month2, canViewAll, userId: userId || 'ALL', users, rows };
}

app.get('/api/account-comparison', authMiddleware, requirePermission('account_comparison.view'), (req, res, next) => {
  try { res.json(queryAccountComparison(req, req.query)); } catch (error) { next(error); }
});

// ---------- Pagu kas dan periode bulanan ----------

function budgetMode(month) {
  return db.prepare('SELECT mode FROM cash_budget_modes WHERE period_month<=? ORDER BY period_month DESC LIMIT 1').get(month)?.mode || 'GLOBAL';
}

function effectiveBudget(month, ownerId = null) {
  if (budgetMode(month) === 'PER_OWNER') return ownerId ? db.prepare(
    'SELECT * FROM owner_cash_budgets WHERE owner_id=? AND period_month<=? ORDER BY period_month DESC LIMIT 1').get(ownerId, month) : null;
  return db.prepare('SELECT * FROM cash_budgets WHERE period_month<=? ORDER BY period_month DESC LIMIT 1').get(month);
}

function budgetSelection(req, requested) {
  const role = req.auth.user.role;
  const ownerOptions = ['SPV', 'SUPER_USER'].includes(role) ? walletOptions(req, role === 'SPV', false) : [];
  if (requested && (role === 'STAFF' ? requested !== walletOwner(req) : !ownerOptions.some(row => row.userId === requested))) {
    throw new AppError('Pemegang kas ini bukan dalam cakupan akses Anda.', 403);
  }
  return { ownerOptions, ownerId: role === 'SPV' ? (requested || ownerOptions[0]?.userId || null)
    : role === 'SUPER_USER' ? (requested || null) : walletOwner(req) };
}

function ownerPeriodHistory(ownerId) {
  return db.prepare(`SELECT * FROM (
    SELECT period_month,status,opening_balance,closing_balance,opened_at,closed_at,0 AS legacy FROM owner_accounting_periods WHERE owner_id=?
    UNION ALL
    SELECT p.period_month,p.status,b.opening_balance,b.closing_balance,p.opened_at,p.closed_at,1 AS legacy
      FROM accounting_periods p JOIN period_balances b ON b.period_id=p.id AND b.user_id=? WHERE p.status='CLOSED'
  ) ORDER BY period_month DESC LIMIT 24`).all(ownerId, ownerId);
}

function budgetWriteAllowed(month, ownerId) {
  if (month > nextPeriodMonth(localPeriodMonth())) return false;
  if (ownerId) return month >= openOwnerPeriod(ownerId).period_month;
  if (db.prepare("SELECT 1 FROM owner_accounting_periods WHERE period_month=? AND status='CLOSED' LIMIT 1").get(month)) return false;
  return month >= localPeriodMonth() || (month >= getOpenPeriod().period_month &&
    Boolean(db.prepare("SELECT 1 FROM owner_accounting_periods WHERE period_month=? AND status='OPEN' LIMIT 1").get(month)));
}

function budgetTargets(budget) {
  if (!budget) return new Map();
  return new Map(db.prepare(`SELECT account_id,percentage_bps,allocated_amount FROM ${budget.owner_id ? 'owner_cash_budget_allocations' : 'cash_budget_allocations'} WHERE budget_id=?
    AND (?='NOMINAL' OR percentage_bps>0 OR allocated_amount>0)`).all(budget.id, budget.allocation_method)
    .map(row => [row.account_id, row]));
}

function budgetUsage(periodMonth, openMonth, excludeTransactionId = '', ownerIds = null) {
  const { startDate, endDate } = monthBounds(periodMonth);
  const txParams = [startDate, endDate, excludeTransactionId];
  const txScope = ownerPredicate('created_by', ownerIds, txParams);
  const rows = db.prepare(`SELECT account_id,
      SUM(CASE WHEN status='APPROVED' THEN amount ELSE 0 END) AS approved,
      SUM(CASE WHEN status='PENDING' THEN amount ELSE 0 END) AS pending
    FROM transactions WHERE type='KELUAR' AND status IN ('APPROVED','PENDING') AND transaction_date BETWEEN ? AND ? AND id<>? AND ${txScope}
    GROUP BY account_id`).all(...txParams);
  const usage = new Map(rows.map(row => [row.account_id, { approved: Number(row.approved), pending: Number(row.pending) }]));
  const settlementParams = [startDate, endDate, periodMonth, openMonth];
  const settlementScope = ownerPredicate('u.user_id', ownerIds, settlementParams);
  const settlements = db.prepare(`SELECT ua.account_id,SUM(ua.amount) AS pending FROM umo_allocations ua
    JOIN operational_advances u ON u.id=ua.umo_id
    WHERE ua.transaction_id IS NULL AND u.status='SETTLEMENT_PENDING'
      AND (u.settlement_date BETWEEN ? AND ? OR (u.settlement_date IS NULL AND ?=?)) AND ${settlementScope}
    GROUP BY ua.account_id`).all(...settlementParams);
  for (const row of settlements) {
    const item = usage.get(row.account_id) || { approved: 0, pending: 0 };
    item.pending += Number(row.pending);
    usage.set(row.account_id, item);
  }
  return usage;
}

function visibleExpenseApproval(context, includeGlobalUsage = false) {
  if (!context || includeGlobalUsage || context.mode === 'PER_OWNER') return context;
  return { ...context, accounts: context.accounts.map(row => ({ ...row, approvedAmount: null, pendingAmount: null,
    projectedAmount: null, excessAmount: null })) };
}

function expenseApprovalContext(approval, includeGlobalUsage = false) {
  return visibleExpenseApproval(approval?.expense_context_json ? JSON.parse(approval.expense_context_json) : null, includeGlobalUsage);
}

function expenseApprovalFor(periodMonth, ownerId, items, additionalAmount = false, excludeTransactionId = '') {
  const mode = budgetMode(periodMonth);
  const targets = budgetTargets(effectiveBudget(periodMonth, ownerId));
  const usage = targets.size ? budgetUsage(periodMonth, periodMonth, excludeTransactionId, mode === 'PER_OWNER' ? [ownerId] : null) : new Map();
  const groups = new Map();
  for (const { account, amount } of items) {
    const item = groups.get(account.id) || { account, amount: 0 };
    item.amount += amount;
    groups.set(account.id, item);
  }
  const accounts = [...groups.values()].map(({ account, amount }) => {
    const { approved, pending } = usage.get(account.id) || { approved: 0, pending: 0 };
    const target = targets.get(account.id);
    const targetAmount = target ? Number(target.allocated_amount) : null;
    const projectedAmount = approved + pending + amount;
    const limitAmount = Number(account.approval_limit);
    return {
      accountId: account.id, accountCode: account.code, accountName: account.name, limitAmount, targetAmount,
      approvedAmount: approved, pendingAmount: pending, requestedAmount: amount, projectedAmount,
      excessAmount: target ? Math.max(0, projectedAmount - targetAmount) : 0,
      overLimit: amount > limitAmount
    };
  });
  const reasons = [];
  if (accounts.some(row => row.overLimit)) reasons.push('TRANSACTION_LIMIT');
  if (accounts.some(row => row.excessAmount > 0)) reasons.push('MONTHLY_ACCOUNT_TARGET');
  if (additionalAmount) reasons.push('UMO_EXTRA');
  return { periodMonth, mode, reasons, accounts };
}

function budgetData(periodMonth, openMonth, ownerId, usageScope, showRemaining) {
  monthBounds(periodMonth);
  const period = db.prepare('SELECT status FROM accounting_periods WHERE period_month=?').get(periodMonth);
  const periodStatus = period?.status || (periodMonth > openMonth ? 'SCHEDULED' : '');
  const budget = effectiveBudget(periodMonth, ownerId);
  const targets = budgetTargets(budget);
  const usage = budgetUsage(periodMonth, openMonth, '', usageScope);
  const allocations = db.prepare(`SELECT a.id,a.code,a.name,a.active,a.transaction_scope,c.account_number AS coa_number,c.account_name AS coa_name
    FROM accounts a LEFT JOIN chart_of_accounts c ON c.id=a.coa_id ORDER BY a.code`).all().filter(row =>
    targets.has(row.id) || usage.has(row.id) || (periodMonth >= openMonth && row.active && ['KELUAR', 'BOTH'].includes(row.transaction_scope))
  ).map(row => {
    const target = targets.get(row.id);
    const allocated = Number(target?.allocated_amount ?? 0);
    const { approved: used, pending } = usage.get(row.id) || { approved: 0, pending: 0 };
    const remaining = target ? allocated - used - pending : null;
    const percentageBps = Number(target?.percentage_bps || 0);
    return {
      accountId: row.id, accountCode: row.code, accountName: row.name,
      coaNumber: row.coa_number || '', coaName: row.coa_name || '',
      active: Boolean(row.active),
      canSetTarget: Boolean(row.active) && ['KELUAR', 'BOTH'].includes(row.transaction_scope),
      percentageBps, percentage: percentageBps / 100,
      targetConfigured: Boolean(target),
      targetAmount: target ? allocated : null,
      allocatedAmount: allocated,
      usedAmount: used,
      pendingAmount: pending,
      remainingAmount: showRemaining ? allocated - used : null,
      projectedRemainingAmount: showRemaining ? remaining : null,
      overTarget: showRemaining && remaining !== null && remaining < 0
    };
  });
  const totals = allocations.reduce((sum, row) => ({
    allocatedAmount: sum.allocatedAmount + row.allocatedAmount,
    usedAmount: sum.usedAmount + row.usedAmount,
    pendingAmount: sum.pendingAmount + row.pendingAmount,
    remainingAmount: sum.remainingAmount + row.remainingAmount
  }), { allocatedAmount: 0, usedAmount: 0, pendingAmount: 0, remainingAmount: 0 });
  return {
    periodMonth,
    periodStatus,
    totalBudget: Number(budget?.total_budget || 0),
    configured: Boolean(budget),
    effectiveFrom: budget?.period_month || '',
    globalRemainingAmount: budget && showRemaining ? Number(budget.total_budget) - totals.usedAmount - totals.pendingAmount : null,
    allocations,
    totals
  };
}

app.get('/api/budgets/current', authMiddleware, requirePermission('budgets.view'), (req, res, next) => {
  try {
    const { ownerId, ownerOptions } = budgetSelection(req, req.query.ownerId);
    const open = ownerId ? openOwnerPeriod(ownerId).period_month : localPeriodMonth();
    const requested = String(req.query.periodMonth || open);
    monthBounds(requested);
    const mode = budgetMode(requested);
    const admin = req.auth.user.role === 'SUPER_USER';
    const overview = admin && !ownerId;
    const start = nextPeriodMonth(localPeriodMonth());
    const history = ownerId ? ownerPeriodHistory(ownerId) : db.prepare(`SELECT period_month,
      CASE WHEN MAX(status='OPEN') THEN 'OPEN' ELSE 'CLOSED' END AS status
      FROM (SELECT period_month,status FROM owner_accounting_periods
        UNION ALL SELECT period_month,status FROM accounting_periods WHERE status='CLOSED')
      GROUP BY period_month ORDER BY period_month DESC LIMIT 24`).all();
    const status = new Map(history.map(row => [row.period_month, row]));
    if (!status.has(open)) status.set(open, { period_month: open, status: 'OPEN' });
    if (admin || (ownerId && hasPermission(req, 'budgets.manage'))) {
      for (const month of new Set([nextPeriodMonth(open), start])) {
        if (!status.has(month)) status.set(month, { period_month: month, status: 'SCHEDULED' });
      }
    }
    const periods = [...status.values()].sort((a,b) => b.period_month.localeCompare(a.period_month)).map(row => ({
      periodMonth: row.period_month, status: row.status, openedAt: row.opened_at || '', closedAt: row.closed_at || '',
      legacy: Boolean(row.legacy), openingBalance: row.opening_balance ?? null, closingBalance: row.closing_balance ?? null,
      hasBudget: Boolean(effectiveBudget(row.period_month, ownerId))
    }));
    res.json({
      ...budgetData(requested, open, ownerId, overview ? null : ownerId ? [ownerId] : [], overview || mode === 'PER_OWNER'),
      periodStatus: status.get(requested)?.status || '', openPeriodMonth: open, currentCalendarMonth: localPeriodMonth(),
      mode, ownerId: ownerId || '', ownerOptions, periods, needsOwner: !ownerId && (mode === 'PER_OWNER' || !admin),
      canManage: hasPermission(req, 'budgets.manage') && (mode === 'GLOBAL' ? overview : Boolean(ownerId))
        && budgetWriteAllowed(requested, mode === 'PER_OWNER' ? ownerId : null),
      canClose: Boolean(ownerId) && hasPermission(req, 'periods.close'), canReopen: Boolean(ownerId) && admin,
      modeSetting: admin ? { current: budgetMode(localPeriodMonth()), startsAt: start, next: budgetMode(start) } : null
    });
  } catch (error) { next(error); }
});

app.put('/api/admin/budget-mode', authMiddleware, requireSuperUser, (req, res, next) => {
  try {
    const mode = String(req.body.mode || '');
    if (!['GLOBAL', 'PER_OWNER'].includes(mode)) throw new AppError('Mode pagu tidak valid.');
    const startsAt = nextPeriodMonth(localPeriodMonth());
    if (req.body.startsAt !== startsAt) throw new AppError('Periode berubah. Muat ulang Pagu Kas.', 409);
    db.transaction(() => {
      const before = budgetMode(startsAt);
      db.prepare(`INSERT INTO cash_budget_modes(period_month,mode,updated_by,updated_at) VALUES(?,?,?,?)
        ON CONFLICT(period_month) DO UPDATE SET mode=excluded.mode,updated_by=excluded.updated_by,updated_at=excluded.updated_at`)
        .run(startsAt, mode, req.auth.user.id, nowIso());
      audit(req.auth.user.id, 'SET_BUDGET_MODE', 'CASH_BUDGET_MODE', startsAt, { mode: before }, { mode }, 'Mode pagu mulai periode berikutnya');
    })();
    res.json({ ok: true, startsAt, mode });
  } catch (error) { next(error); }
});

app.put('/api/budgets/:periodMonth', authMiddleware, requirePermission('budgets.manage'), (req, res, next) => {
  try {
    const periodMonth = String(req.params.periodMonth);
    monthBounds(periodMonth);
    const mode = budgetMode(periodMonth);
    const ownerId = mode === 'PER_OWNER' ? budgetSelection(req, req.body.ownerId).ownerId : null;
    if (mode === 'PER_OWNER' && (!ownerId || (req.auth.user.role !== 'SUPER_USER' && req.auth.user.role !== 'SPV'))) throw new AppError('Pilih pemegang kas yang dapat Anda kelola.', 403);
    if (mode === 'GLOBAL' && req.auth.user.role !== 'SUPER_USER') throw new AppError('Hanya Super User yang dapat mengubah target gabungan.', 403);
    if (!budgetWriteAllowed(periodMonth, ownerId)) throw new AppError('Pagu hanya dapat diubah untuk periode yang belum ditutup atau bulan berikutnya.');
    const table = ownerId ? 'owner_cash_budgets' : 'cash_budgets';
    const allocationsTable = ownerId ? 'owner_cash_budget_allocations' : 'cash_budget_allocations';
    const key = ownerId ? [periodMonth, ownerId] : [periodMonth];
    const open = openOwnerPeriod(ownerId);
    const totalBudget = toAmount(req.body.totalBudget);
    if (totalBudget <= 0) throw new AppError('Total pagu kas harus lebih dari nol.');
    const input = req.body.allocations;
    if (!Array.isArray(input)) throw new AppError('Daftar target per akun tidak valid.');
    const usesNominal = req.body.allocationMethod === 'NOMINAL' || input.some(item => Object.hasOwn(item || {}, 'targetAmount'));
    if (!usesNominal && !input.length) throw new AppError('Pembagian pagu per akun wajib diisi.');
    const seen = new Set();
    const normalized = input.map(item => {
      if (!item || typeof item !== 'object') throw new AppError('Data target per akun tidak valid.');
      const accountId = String(item.accountId || '');
      if (seen.has(accountId)) throw new AppError('Akun pada pembagian pagu tidak boleh duplikat.');
      seen.add(accountId);
      const account = db.prepare("SELECT * FROM accounts WHERE id=? AND active=1 AND transaction_scope IN ('KELUAR','BOTH')").get(accountId);
      if (usesNominal) {
        const allocatedAmount = item.targetAmount;
        if (!account || !Number.isSafeInteger(allocatedAmount) || allocatedAmount < 0) throw new AppError('Akun atau nominal target tidak valid.');
        const percentageBps = Math.min(10000, Math.round((allocatedAmount / totalBudget) * 10000));
        return { account, percentageBps, allocatedAmount };
      }
      const percentageBps = Number(item.percentageBps);
      if (!account || !Number.isInteger(percentageBps) || percentageBps < 0 || percentageBps > 10000) {
        throw new AppError('Akun atau persentase pembagian pagu tidak valid.');
      }
      return { account, percentageBps, allocatedAmount: Math.floor(totalBudget * percentageBps / 10000) };
    });
    if (!usesNominal) {
      if (normalized.reduce((sum, item) => sum + item.percentageBps, 0) !== 10000) throw new AppError('Total persentase pembagian pagu wajib tepat 100%.');
      const roundingDifference = totalBudget - normalized.reduce((sum, item) => sum + item.allocatedAmount, 0);
      normalized[normalized.length - 1].allocatedAmount += roundingDifference;
    }
    const save = db.transaction(() => {
      if (!budgetWriteAllowed(periodMonth, ownerId)) throw new AppError('Pagu periode yang sudah ditutup tidak dapat diubah.');
      let budget = db.prepare(`SELECT * FROM ${table} WHERE period_month=? ${ownerId ? 'AND owner_id=?' : ''}`).get(...key);
      if (usesNominal) {
        const ids = new Set(normalized.map(item => item.account.id));
        const previousTargets = budgetTargets(effectiveBudget(periodMonth, ownerId));
        for (const account of db.prepare("SELECT id FROM accounts WHERE active=0 OR transaction_scope='MASUK'").all()) {
          const target = previousTargets.get(account.id);
          if (target && !ids.has(account.id)) normalized.push({
            account, percentageBps: Number(target.percentage_bps), allocatedAmount: Number(target.allocated_amount)
          });
        }
      }
      const now = nowIso();
      const method = usesNominal ? 'NOMINAL' : 'PERCENTAGE';
      if (!budget) {
        const id = newId('BDG');
        db.prepare(`INSERT INTO ${table}(id,period_month,total_budget,created_by,created_at,updated_by,updated_at,allocation_method${ownerId ? ',owner_id' : ''})
          VALUES(?,?,?,?,?,?,?,?${ownerId ? ',?' : ''})`).run(id, periodMonth, totalBudget, req.auth.user.id, now, req.auth.user.id, now, method, ...(ownerId ? [ownerId] : []));
        budget = { id };
      } else {
        db.prepare(`UPDATE ${table} SET total_budget=?,updated_by=?,updated_at=?,allocation_method=? WHERE id=?`)
          .run(totalBudget, req.auth.user.id, now, method, budget.id);
        db.prepare(`DELETE FROM ${allocationsTable} WHERE budget_id=?`).run(budget.id);
      }
      const insert = db.prepare(`INSERT INTO ${allocationsTable}(budget_id,account_id,percentage_bps,allocated_amount)
        VALUES(?,?,?,?)`);
      normalized.forEach(item => insert.run(budget.id, item.account.id, item.percentageBps, item.allocatedAmount));
      audit(req.auth.user.id, 'UPSERT', 'CASH_BUDGET', budget.id, '', { periodMonth, ownerId, mode, totalBudget,
        allocations: normalized.map(item => ({ accountId: item.account.id, targetAmount: item.allocatedAmount })) }, 'Target kas bulanan disimpan');
    });
    save();
    res.json({ ok: true, ...budgetData(periodMonth, open.period_month, ownerId, ownerId ? [ownerId] : null, true),
      periodStatus: periodMonth > (ownerId ? open.period_month : localPeriodMonth()) ? 'SCHEDULED' : 'OPEN' });
  } catch (error) { next(error); }
});

function pendingPeriodItems(bounds, ownerId) {
  const { startDate, endDate } = bounds;
  return {
    transactions: db.prepare("SELECT COUNT(*) AS total FROM transactions WHERE status='PENDING' AND created_by=? AND transaction_date BETWEEN ? AND ?").get(ownerId, startDate, endDate).total,
    transfers: db.prepare(`SELECT COUNT(*) AS total FROM cash_transfers WHERE status='PENDING'
      AND (sender_user_id=? OR recipient_user_id=?) AND transfer_date BETWEEN ? AND ?`).get(ownerId, ownerId, startDate, endDate).total,
    umo: db.prepare(`SELECT COUNT(*) AS total FROM operational_advances WHERE user_id=? AND (
      (status='PENDING' AND advance_date BETWEEN ? AND ?) OR
      (status='SETTLEMENT_PENDING' AND (settlement_date IS NULL OR settlement_date BETWEEN ? AND ?)))`)
      .get(ownerId, startDate, endDate, startDate, endDate).total,
    corrections: db.prepare(`SELECT COUNT(*) AS total FROM transaction_corrections c JOIN transactions t ON t.id=c.original_transaction_id
      WHERE c.status='PENDING' AND t.created_by=?`).get(ownerId).total
  };
}

function periodActionOwner(req) {
  if (!req.body.ownerId || !['SPV','SUPER_USER'].includes(req.auth.user.role)) throw new AppError('Pilih pemegang kas terlebih dahulu.');
  return budgetSelection(req, req.body.ownerId).ownerId;
}

app.post('/api/periods/eom', authMiddleware, requirePermission('periods.close'), (req, res, next) => {
  try {
    const ownerId = periodActionOwner(req);
    const result = db.transaction(() => {
      const open = openOwnerPeriod(ownerId);
      if (req.body.periodMonth && req.body.periodMonth !== open.period_month) throw new AppError('Periode sudah berubah. Muat ulang Pagu Kas.', 409);
      if (open.period_month >= localPeriodMonth()) throw new AppError('End of Month baru dapat dilakukan setelah bulan periode berakhir.');
      const pending = pendingPeriodItems(monthBounds(open.period_month), ownerId);
      if (Object.values(pending).some(Boolean)) throw new AppError(`EOM belum dapat dilakukan. Masih ada data pending: transaksi ${pending.transactions}, transfer ${pending.transfers}, UMO ${pending.umo}, koreksi ${pending.corrections}.`);
      const nextMonth = nextPeriodMonth(open.period_month);
      const balance = ownerBalanceBefore(ownerId, `${nextMonth}-01`);
      db.prepare(`UPDATE owner_accounting_periods SET status='CLOSED',closing_balance=?,closed_at=?,closed_by=?,close_note=?
        WHERE owner_id=? AND period_month=?`).run(balance, nowIso(), req.auth.user.id, cleanText(req.body.note, 500), ownerId, open.period_month);
      db.prepare(`INSERT INTO owner_accounting_periods(owner_id,period_month,status,opening_balance,opened_at,opened_by)
        VALUES(?,?,'OPEN',?,?,?)`).run(ownerId, nextMonth, balance, nowIso(), req.auth.user.id);
      audit(req.auth.user.id, 'CLOSE_PERIOD', 'OWNER_ACCOUNTING_PERIOD', ownerId, { status: 'OPEN' },
        { month: open.period_month, status: 'CLOSED', nextMonth, balance }, 'End of Month pemegang kas selesai');
      return { ok: true, ownerId, closedPeriodMonth: open.period_month, openPeriodMonth: nextMonth };
    })();
    res.json(result);
  } catch (error) { next(error); }
});

function assertOwnerReopenable(ownerId, month) {
  const target = db.prepare("SELECT * FROM owner_accounting_periods WHERE owner_id=? AND period_month=? AND status='CLOSED'").get(ownerId, month);
  const open = openOwnerPeriod(ownerId);
  if (!target || nextPeriodMonth(month) !== open.period_month) throw new AppError('Hanya periode terakhir milik pemegang kas ini yang dapat dibuka kembali.');
  const { startDate, endDate } = monthBounds(open.period_month);
  const activity = db.prepare(`SELECT
    EXISTS(SELECT 1 FROM transactions WHERE created_by=? AND transaction_date BETWEEN ? AND ?) OR
    EXISTS(SELECT 1 FROM cash_transfers WHERE (sender_user_id=? OR recipient_user_id=?) AND transfer_date BETWEEN ? AND ?) OR
    EXISTS(SELECT 1 FROM operational_advances WHERE user_id=? AND (advance_date BETWEEN ? AND ? OR settlement_date BETWEEN ? AND ?)) OR
    EXISTS(SELECT 1 FROM delegation_movements m JOIN staff_delegations d ON d.delegate_user_id=m.delegate_user_id
      WHERE d.staff_user_id=? AND m.movement_date BETWEEN ? AND ?) OR
    EXISTS(SELECT 1 FROM ledger_entries WHERE user_id=? AND entry_date BETWEEN ? AND ?) AS yes`)
    .get(ownerId, startDate, endDate, ownerId, ownerId, startDate, endDate, ownerId, startDate, endDate, startDate, endDate,
      ownerId, startDate, endDate, ownerId, startDate, endDate).yes;
  if (activity) throw new AppError('Periode baru pemegang kas ini sudah memiliki aktivitas.');
  return open;
}

app.post('/api/periods/:periodMonth/reopen', authMiddleware, requireSuperUser, superUserVerificationLimiter, asyncRoute(async (req, res) => {
  const ownerId = periodActionOwner(req);
  const month = String(req.params.periodMonth);
  monthBounds(month);
  assertSuperUserVerification(req);
  const reason = cleanText(req.body.reason, 500);
  if (!reason) throw new AppError('Alasan membuka kembali periode wajib diisi.');
  assertOwnerReopenable(ownerId, month);
  const destination = await backupDatabase('before-clear');
  db.transaction(() => {
    const open = assertOwnerReopenable(ownerId, month);
    db.prepare('DELETE FROM owner_accounting_periods WHERE owner_id=? AND period_month=?').run(ownerId, open.period_month);
    db.prepare(`UPDATE owner_accounting_periods SET status='OPEN',closing_balance=NULL,closed_at=NULL,closed_by=NULL,close_note=NULL,
      reopened_at=?,reopened_by=?,reopen_reason=? WHERE owner_id=? AND period_month=?`).run(nowIso(), req.auth.user.id, reason, ownerId, month);
    audit(req.auth.user.id, 'REOPEN_PERIOD', 'OWNER_ACCOUNTING_PERIOD', ownerId, { status: 'CLOSED' },
      { month, status: 'OPEN', reason, backup: path.basename(destination) }, 'Periode pemegang kas dibuka kembali');
  })();
  res.json({ ok: true, ownerId, openPeriodMonth: month, backupFileName: path.basename(destination) });
}));


// ---------- Transfer kas antar-staff ----------

function transferPublic(row) {
  return { transferId: row.id, transferNo: row.transfer_no, transferDate: row.transfer_date,
    senderUserId: row.sender_user_id, senderName: row.sender_name || '', recipientUserId: row.recipient_user_id,
    recipientName: row.recipient_name || '', amount: Number(row.amount), description: row.description,
    status: row.status, createdAt: row.created_at, approvedByName: row.approved_by_name || '',
    rejectionReason: row.rejection_reason || '', approvalId: row.approval_id || '' };
}

app.get('/api/transfers', authMiddleware, (req, res, next) => {
  try {
    const canAll = hasPermission(req, 'transfers.view_all');
    if (!canAll && !hasPermission(req, 'transfers.view_self')) throw new AppError('Anda tidak memiliki akses transfer kas.', 403);
    const params = [];
    const scope = scopedOwners(req, canAll);
    const senderScope = ownerPredicate('tr.sender_user_id', scope, params);
    const recipientScope = ownerPredicate('tr.recipient_user_id', scope, params);
    const rows = db.prepare(`SELECT tr.*,su.name AS sender_name,ru.name AS recipient_name,au.name AS approved_by_name,
      (SELECT ar.id FROM approval_requests ar WHERE ar.entity_type='TRANSFER' AND ar.entity_id=tr.id AND ar.decision='PENDING' LIMIT 1) AS approval_id
      FROM cash_transfers tr JOIN users su ON su.id=tr.sender_user_id JOIN users ru ON ru.id=tr.recipient_user_id
      LEFT JOIN users au ON au.id=tr.approved_by WHERE (${senderScope} OR ${recipientScope})
      ORDER BY tr.created_at DESC LIMIT 1000`).all(...params).map(row => transferPublic({ ...row, approval_id: canSeeOwner(req, row.sender_user_id) ? row.approval_id : '' }));
    const recipients = hasPermission(req, 'transfers.create')
      ? db.prepare("SELECT id AS userId,name,username FROM users WHERE active=1 AND role='STAFF' AND auth_source<>'DELEGATE' AND id<>? ORDER BY name").all(req.auth.user.id) : [];
    res.json({ rows, recipients, balance: staffAvailable(req.auth.user.id) });
  } catch (error) { next(error); }
});

app.post('/api/transfers', authMiddleware, requirePermission('transfers.create'), (req, res, next) => {
  try {
    const idempotency = idempotencyContext(req, 'CREATE_TRANSFER', {
      transferDate: String(req.body.transferDate || ''),
      recipientUserId: String(req.body.recipientUserId || ''),
      amount: String(req.body.amount || ''),
      description: String(req.body.description || '')
    });
    const replay = findIdempotentRequest(req.auth.user.id, idempotency);
    if (replay) return res.status(200).json(idempotentEntityResponse(req, replay.entity_type, replay.entity_id, true));

    const recipient = db.prepare("SELECT * FROM users WHERE id=? AND active=1 AND role='STAFF'").get(String(req.body.recipientUserId || ''));
    if (!recipient || recipient.id === req.auth.user.id) throw new AppError('Penerima transfer tidak valid.');
    const amount = toAmount(req.body.amount);
    if (amount <= 0) throw new AppError('Nominal transfer harus lebih dari nol.');
    const transferDate = assertOpenTransactionDate(req.body.transferDate || localToday(), 'Tanggal transfer pengirim', req.auth.user.id);
    assertOpenTransactionDate(transferDate, 'Tanggal transfer penerima', recipient.id);
    const description = cleanText(req.body.description, 500);
    if (!description) throw new AppError('Keterangan transfer wajib diisi.');

    const result = db.transaction(() => {
      const concurrentReplay = findIdempotentRequest(req.auth.user.id, idempotency);
      if (concurrentReplay) return { duplicate: true, entityType: concurrentReplay.entity_type, entityId: concurrentReplay.entity_id };
      if (staffAvailable(req.auth.user.id) < amount) throw new AppError('Saldo kas tidak mencukupi.');
      const id = newId('TRF');
      const transferNo = nextDocumentNo('TRF', req.auth.user.id);
      db.prepare("INSERT INTO cash_transfers(id,transfer_no,transfer_date,sender_user_id,recipient_user_id,amount,description,status,created_by,created_at) VALUES(?,?,?,?,?,?,?,'PENDING',?,?)")
        .run(id, transferNo, transferDate, req.auth.user.id, recipient.id, amount, description, req.auth.user.id, nowIso());
      createApprovalRequest('TRANSFER', id);
      rememberIdempotentRequest(req.auth.user.id, idempotency, 'TRANSFER', id);
      audit(req.auth.user.id, 'CREATE', 'TRANSFER', id, '', { transferNo, recipient: recipient.name, amount }, 'Transfer kas diajukan');
      return { duplicate: false, entityType: 'TRANSFER', entityId: id };
    })();

    return res.status(result.duplicate ? 200 : 201)
      .json(idempotentEntityResponse(req, result.entityType, result.entityId, result.duplicate));
  } catch (error) { next(error); }
});

// ---------- Uang Muka Operasional (UMO) ----------

function indonesianNumberWords(value) {
  const number = Math.floor(Math.abs(Number(value || 0)));
  if (number === 0) return 'nol';
  const words = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];
  if (number < 12) return words[number];
  if (number < 20) return `${indonesianNumberWords(number - 10)} belas`;
  if (number < 100) return `${indonesianNumberWords(Math.floor(number / 10))} puluh${number % 10 ? ` ${indonesianNumberWords(number % 10)}` : ''}`;
  if (number < 200) return `seratus${number > 100 ? ` ${indonesianNumberWords(number - 100)}` : ''}`;
  if (number < 1000) return `${indonesianNumberWords(Math.floor(number / 100))} ratus${number % 100 ? ` ${indonesianNumberWords(number % 100)}` : ''}`;
  if (number < 2000) return `seribu${number > 1000 ? ` ${indonesianNumberWords(number - 1000)}` : ''}`;
  if (number < 1000000) return `${indonesianNumberWords(Math.floor(number / 1000))} ribu${number % 1000 ? ` ${indonesianNumberWords(number % 1000)}` : ''}`;
  if (number < 1000000000) return `${indonesianNumberWords(Math.floor(number / 1000000))} juta${number % 1000000 ? ` ${indonesianNumberWords(number % 1000000)}` : ''}`;
  if (number < 1000000000000) return `${indonesianNumberWords(Math.floor(number / 1000000000))} miliar${number % 1000000000 ? ` ${indonesianNumberWords(number % 1000000000)}` : ''}`;
  return `${indonesianNumberWords(Math.floor(number / 1000000000000))} triliun${number % 1000000000000 ? ` ${indonesianNumberWords(number % 1000000000000)}` : ''}`;
}

function pdfDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return String(value || '-');
  const [year, month, day] = String(value).split('-');
  return `${day}/${month}/${year}`;
}

function umoPublic(row) {
  return { umoId: row.id, umoNo: row.umo_no, advanceDate: row.advance_date, userId: row.user_id,
    userName: row.user_name || '', bearerName: row.bearer_name, purpose: row.purpose, advanceAmount: Number(row.advance_amount),
    dueDate: row.due_date, overdue: ['OPEN','SETTLEMENT_PENDING'].includes(row.status) && row.due_date < localToday(),
    status: row.status, settledAmount: Number(row.settled_amount), returnedAmount: Number(row.returned_amount),
    extraAmount: Number(row.extra_amount), settlementNote: row.settlement_note || '', receiptAvailable: Boolean(row.settlement_receipt_path),
    receiptMime: row.settlement_receipt_mime || '', createdAt: row.created_at, approvedByName: row.approved_by_name || '',
    rejectionReason: row.rejection_reason || '', approvalId: row.approval_id || '',
    receiptPdfAvailable: ['OPEN','SETTLEMENT_PENDING','SETTLED'].includes(row.status),
    canEdit: ['PENDING','OPEN'].includes(row.status), canDelete: ['PENDING','OPEN','REJECTED'].includes(row.status),
    correctionTransactions: row.correctionTransactions || [] };
}

function finalizeUmoSettlement(umo, actorId) {
  const allocations = db.prepare(`SELECT ua.*,a.code AS account_code,a.name AS account_name FROM umo_allocations ua
    JOIN accounts a ON a.id=ua.account_id WHERE ua.umo_id=? AND ua.transaction_id IS NULL`).all(umo.id);
  if (!allocations.length) throw new AppError('Rincian realisasi UMO tidak ditemukan.');
  if (Number(umo.extra_amount) > 0 && staffAvailable(umo.user_id) < Number(umo.extra_amount)) throw new AppError('Saldo staff tidak mencukupi untuk selisih UMO.');
  const now = nowIso();
  const openBounds = monthBounds(openOwnerPeriod(umo.user_id).period_month);
  const settlementDate = assertOpenTransactionDate(umo.settlement_date || (localToday() > openBounds.endDate ? openBounds.endDate : localToday()),
    'Tanggal pertanggungjawaban UMO', umo.user_id);
  for (const allocation of allocations) {
    const txId = newId('TRX');
    const txNo = nextDocumentNo('KSK', actorId);
    db.prepare(`INSERT INTO transactions(id,transaction_no,transaction_date,type,account_id,amount,approval_limit_snapshot,description,
      counterparty,receipt_path,receipt_original_name,receipt_mime,status,created_by,created_at,approved_by,approved_at,cash_effect,source_type,source_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?, 'APPROVED',?,?,?,?,0,'UMO',?)`).run(
      txId, txNo, settlementDate, 'KELUAR', allocation.account_id, allocation.amount, 0, allocation.description,
      umo.bearer_name, umo.settlement_receipt_path || '', umo.settlement_receipt_name || '', umo.settlement_receipt_mime || '',
      umo.user_id, now, actorId, now, umo.id
    );
    db.prepare('UPDATE umo_allocations SET transaction_id=? WHERE id=?').run(txId, allocation.id);
  }
  if (Number(umo.returned_amount) > 0) postLedger({ userId: umo.user_id, entryDate: settlementDate, direction: 'IN', amount: umo.returned_amount,
    sourceType: 'UMO_RETURN', sourceId: umo.id, referenceNo: umo.umo_no, description: `Pengembalian sisa ${umo.umo_no}`, createdBy: actorId });
  if (Number(umo.extra_amount) > 0) postLedger({ userId: umo.user_id, entryDate: settlementDate, direction: 'OUT', amount: umo.extra_amount,
    sourceType: 'UMO_EXTRA', sourceId: umo.id, referenceNo: umo.umo_no, description: `Tambahan realisasi ${umo.umo_no}`, createdBy: actorId });
  db.prepare("UPDATE operational_advances SET status='SETTLED',settled_at=?,approved_by=?,approved_at=?,rejection_reason=NULL WHERE id=?")
    .run(now, actorId, now, umo.id);
  audit(actorId, 'SETTLE', 'UMO', umo.id, '', { settledAmount: umo.settled_amount, returnedAmount: umo.returned_amount, extraAmount: umo.extra_amount }, 'UMO dipertanggungjawabkan');
}

app.get('/api/umo', authMiddleware, (req, res, next) => {
  try {
    const canAll = hasPermission(req, 'umo.view_all');
    if (!canAll && !hasPermission(req, 'umo.view_self')) throw new AppError('Anda tidak memiliki akses UMO.', 403);
    const params = [];
    const scope = ownerPredicate('uo.user_id', scopedOwners(req, canAll), params);
    const rawRows = db.prepare(`SELECT uo.*,u.name AS user_name,au.name AS approved_by_name,
      (SELECT ar.id FROM approval_requests ar WHERE ar.entity_id=uo.id AND ar.decision='PENDING' ORDER BY ar.created_at DESC LIMIT 1) AS approval_id
      FROM operational_advances uo
      JOIN users u ON u.id=uo.user_id LEFT JOIN users au ON au.id=uo.approved_by WHERE ${scope}
      ORDER BY uo.created_at DESC LIMIT 1000`).all(...params);
    const visibleIds = new Set(rawRows.map(row => row.id));
    const correctionTransactionsByUmo = db.prepare(`SELECT t.*,a.code AS account_code,a.name AS account_name,a.coa_id,c.account_number AS coa_number,c.account_name AS coa_name,
      u.name AS created_by_name,'' AS approved_by_name
      FROM transactions t JOIN accounts a ON a.id=t.account_id LEFT JOIN chart_of_accounts c ON c.id=a.coa_id
      JOIN users u ON u.id=t.created_by WHERE t.source_type='UMO' AND t.status='APPROVED'
      AND NOT EXISTS(SELECT 1 FROM transaction_corrections c WHERE c.original_transaction_id=t.id AND c.status IN ('PENDING','APPROVED'))
      ORDER BY t.transaction_date,t.transaction_no`).all().reduce((map, row) => {
        if (!visibleIds.has(row.source_id)) return map;
        (map[row.source_id] ||= []).push(transactionPublic(row));
        return map;
      }, {});
    const rows = rawRows.map(row => umoPublic({ ...row, correctionTransactions: correctionTransactionsByUmo[row.id] || [] }));
    res.json({ rows, balance: staffAvailable(req.auth.user.id), approvalLimit: Number(getSetting('UMO_APPROVAL_LIMIT', 500000)),
      dueDays: Number(getSetting('UMO_DUE_DAYS', 3)), canManage: req.auth.user.role === 'SUPER_USER' && hasPermission(req, 'database.manage') });
  } catch (error) { next(error); }
});

app.post('/api/umo', authMiddleware, requirePermission('umo.create'), (req, res, next) => {
  try {
    const idempotency = idempotencyContext(req, 'CREATE_UMO', {
      advanceDate: String(req.body.advanceDate || ''),
      dueDate: String(req.body.dueDate || ''),
      bearerName: String(req.body.bearerName || ''),
      advanceAmount: String(req.body.advanceAmount || ''),
      purpose: String(req.body.purpose || '')
    });
    const replay = findIdempotentRequest(req.auth.user.id, idempotency);
    if (replay) return res.status(200).json(idempotentEntityResponse(req, replay.entity_type, replay.entity_id, true));

    const amount = toAmount(req.body.advanceAmount);
    if (amount <= 0) throw new AppError('Nominal UMO harus lebih dari nol.');
    const bearerName = cleanText(req.body.bearerName, 120);
    const purpose = cleanText(req.body.purpose, 500);
    if (!bearerName || !purpose) throw new AppError('Pembawa uang dan keperluan wajib diisi.');
    const advanceDate = assertOpenTransactionDate(req.body.advanceDate || localToday(), 'Tanggal UMO', req.auth.user.id);
    const dueDate = String(req.body.dueDate || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || dueDate < advanceDate) throw new AppError('Batas pertanggungjawaban tidak valid.');
    const needsApproval = amount > Number(getSetting('UMO_APPROVAL_LIMIT', 500000));
    const status = needsApproval ? 'PENDING' : 'OPEN';

    const result = db.transaction(() => {
      const concurrentReplay = findIdempotentRequest(req.auth.user.id, idempotency);
      if (concurrentReplay) return { duplicate: true, entityType: concurrentReplay.entity_type, entityId: concurrentReplay.entity_id };
      if (staffAvailable(req.auth.user.id) < amount) throw new AppError('Saldo kas tidak mencukupi.');
      const id = newId('UMO');
      const umoNo = nextDocumentNo('UMO', req.auth.user.id);
      db.prepare('INSERT INTO operational_advances(id,umo_no,advance_date,user_id,bearer_name,purpose,advance_amount,due_date,status,created_by,created_at,approved_by,approved_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, umoNo, advanceDate, req.auth.user.id, bearerName, purpose, amount, dueDate, status,
          req.auth.user.id, nowIso(), needsApproval ? null : req.auth.user.id, needsApproval ? null : nowIso());
      if (needsApproval) createApprovalRequest('UMO_ISSUE', id);
      else postLedger({ userId: req.auth.user.id, entryDate: advanceDate, direction: 'OUT', amount, sourceType: 'UMO_ISSUE',
        sourceId: id, referenceNo: umoNo, description: purpose, createdBy: req.auth.user.id });
      rememberIdempotentRequest(req.auth.user.id, idempotency, 'UMO', id);
      audit(req.auth.user.id, 'CREATE', 'UMO', id, '', { umoNo, amount, status }, 'UMO dibuat');
      return { duplicate: false, entityType: 'UMO', entityId: id };
    })();

    return res.status(result.duplicate ? 200 : 201)
      .json(idempotentEntityResponse(req, result.entityType, result.entityId, result.duplicate));
  } catch (error) { next(error); }
});

app.post('/api/umo/:umoId/settlement', authMiddleware, upload.single('receipt'), (req, res, next) => {
  try {
    if (!hasPermission(req, 'umo.create') && !hasPermission(req, 'umo.view_all')) throw new AppError('Anda tidak memiliki akses pertanggungjawaban UMO.', 403);
    const idempotency = idempotencyContext(req, 'SETTLE_UMO', {
      umoId: String(req.params.umoId || ''),
      allocations: String(req.body.allocations || ''),
      note: String(req.body.note || ''),
      receipt: fileFingerprint(req.file)
    });
    const replay = findIdempotentRequest(req.auth.user.id, idempotency);
    if (replay) {
      cleanupRequestUploads(req);
      return res.status(200).json(idempotentEntityResponse(req, replay.entity_type, replay.entity_id, true));
    }

    const umo = db.prepare('SELECT * FROM operational_advances WHERE id=?').get(req.params.umoId);
    if (!umo || umo.status !== 'OPEN') throw new AppError('UMO tidak tersedia untuk dipertanggungjawabkan.', 404);
    if (umo.user_id !== req.auth.user.id && !(hasPermission(req, 'umo.view_all') && canSeeOwner(req, umo.user_id))) throw new AppError('Anda tidak memiliki akses ke UMO ini.', 403);
    const settlementDate = assertOpenTransactionDate(localToday(), 'Tanggal pertanggungjawaban UMO', umo.user_id);
    if (!req.file) throw new AppError('Nota atau bukti realisasi wajib diunggah.');
    let allocations;
    try { allocations = JSON.parse(String(req.body.allocations || '[]')); } catch { throw new AppError('Rincian akun realisasi tidak valid.'); }
    if (!Array.isArray(allocations) || !allocations.length || allocations.length > 20) throw new AppError('Tambahkan minimal satu rincian akun realisasi.');
    const normalized = allocations.map(item => {
      const account = db.prepare("SELECT * FROM accounts WHERE id=? AND active=1 AND transaction_scope IN ('KELUAR','BOTH')").get(String(item.accountId || ''));
      const amount = toAmount(item.amount);
      const description = cleanText(item.description || umo.purpose, 500);
      if (!account || amount <= 0 || !description) throw new AppError('Akun, nominal, atau keterangan realisasi tidak valid.');
      return { account, amount, description };
    });
    const settledAmount = normalized.reduce((sum, item) => sum + item.amount, 0);
    const returnedAmount = Math.max(0, Number(umo.advance_amount) - settledAmount);
    const extraAmount = Math.max(0, settledAmount - Number(umo.advance_amount));
    const result = db.transaction(() => {
      const concurrentReplay = findIdempotentRequest(req.auth.user.id, idempotency);
      if (concurrentReplay) return { duplicate: true, entityType: concurrentReplay.entity_type, entityId: concurrentReplay.entity_id };
      const currentUmo = db.prepare('SELECT * FROM operational_advances WHERE id=?').get(umo.id);
      if (!currentUmo || currentUmo.status !== 'OPEN') throw new AppError('UMO tidak tersedia untuk dipertanggungjawabkan.', 409);
      assertOpenTransactionDate(settlementDate, 'Tanggal pertanggungjawaban UMO', umo.user_id);
      const expenseApproval = expenseApprovalFor(settlementDate.slice(0, 7), umo.user_id, normalized, extraAmount > 0);
      const needsApproval = expenseApproval.reasons.length > 0;
      if (extraAmount > 0 && staffAvailable(umo.user_id) < extraAmount) throw new AppError('Saldo kas tidak mencukupi untuk selisih realisasi UMO.');
      db.prepare('DELETE FROM umo_allocations WHERE umo_id=? AND transaction_id IS NULL').run(umo.id);
      const insert = db.prepare('INSERT INTO umo_allocations(id,umo_id,account_id,amount,description,created_at) VALUES(?,?,?,?,?,?)');
      normalized.forEach(item => insert.run(newId('UAL'), umo.id, item.account.id, item.amount, item.description, nowIso()));
      db.prepare('UPDATE operational_advances SET status=?,settlement_date=?,settlement_note=?,settlement_receipt_path=?,settlement_receipt_name=?,settlement_receipt_mime=?,settled_amount=?,returned_amount=?,extra_amount=?,rejection_reason=NULL WHERE id=?')
        .run(needsApproval ? 'SETTLEMENT_PENDING' : 'OPEN', settlementDate, cleanText(req.body.note, 500), req.file.filename, safeFileName(req.file.originalname),
          req.file.mimetype, settledAmount, returnedAmount, extraAmount, umo.id);
      if (needsApproval) createApprovalRequest('UMO_SETTLEMENT', umo.id, expenseApproval);
      else finalizeUmoSettlement(db.prepare('SELECT * FROM operational_advances WHERE id=?').get(umo.id), req.auth.user.id);
      rememberIdempotentRequest(req.auth.user.id, idempotency, 'UMO_SETTLEMENT', umo.id);
      return { duplicate: false, entityType: 'UMO_SETTLEMENT', entityId: umo.id };
    })();

    if (result.duplicate) cleanupRequestUploads(req);
    return res.status(200)
      .json(idempotentEntityResponse(req, result.entityType, result.entityId, result.duplicate));
  } catch (error) { next(error); }
});

app.patch('/api/admin/umo/:umoId', authMiddleware, requireSuperUser, superUserVerificationLimiter, asyncRoute(async (req, res) => {
  assertSuperUserVerification(req);
  const target = db.prepare('SELECT * FROM operational_advances WHERE id=?').get(req.params.umoId);
  if (!target) throw new AppError('UMO tidak ditemukan.', 404);
  if (!['PENDING','OPEN'].includes(target.status)) {
    throw new AppError('UMO hanya dapat dikoreksi langsung saat berstatus PENDING atau OPEN. UMO yang sudah direalisasikan dikoreksi melalui reversal transaksi.', 409);
  }
  const openPeriod = openOwnerPeriod(target.user_id);
  if (target.advance_date.slice(0, 7) !== openPeriod.period_month) {
    throw new AppError(`UMO berasal dari periode ${target.advance_date.slice(0, 7)} yang sudah ditutup. Buka kembali periode tersebut sebelum koreksi.`, 409);
  }
  const reason = cleanText(req.body.reason, 500);
  if (!reason) throw new AppError('Alasan koreksi UMO wajib diisi.');
  const advanceDate = assertOpenTransactionDate(req.body.advanceDate || target.advance_date, 'Tanggal UMO terkoreksi', target.user_id);
  const dueDate = String(req.body.dueDate || target.due_date);
  const bearerName = cleanText(req.body.bearerName ?? target.bearer_name, 120);
  const purpose = cleanText(req.body.purpose ?? target.purpose, 500);
  const advanceAmount = toAmount(req.body.advanceAmount ?? target.advance_amount);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || dueDate < advanceDate) throw new AppError('Batas pertanggungjawaban tidak valid.');
  if (!bearerName || !purpose || advanceAmount <= 0) throw new AppError('Data koreksi UMO belum lengkap atau nominal tidak valid.');
  const backupPath = await backupDatabase('before-umo-change');
  const corrected = db.transaction(() => {
    const current = db.prepare('SELECT * FROM operational_advances WHERE id=?').get(target.id);
    if (!current || current.status !== target.status || current.advance_amount !== target.advance_amount || current.advance_date !== target.advance_date) {
      throw new AppError('Data UMO berubah. Muat ulang sebelum mengoreksi.', 409);
    }
    assertOpenTransactionDate(advanceDate, 'Tanggal UMO terkoreksi', target.user_id);
    if (target.status === 'OPEN') {
      const delta = advanceAmount - Number(current.advance_amount);
      if (delta > 0 && staffAvailable(target.user_id) < delta) throw new AppError('Saldo staff tidak mencukupi untuk menambah nominal UMO.');
      const ledger = db.prepare("SELECT * FROM ledger_entries WHERE source_type='UMO_ISSUE' AND source_id=? AND user_id=?").get(target.id, target.user_id);
      if (!ledger) throw new AppError('Mutasi pencairan UMO tidak ditemukan. Koreksi dibatalkan agar saldo tetap aman.', 409);
      db.prepare(`UPDATE ledger_entries SET entry_date=?,amount=?,description=?
        WHERE source_type='UMO_ISSUE' AND source_id=? AND user_id=?`).run(advanceDate, advanceAmount, purpose, target.id, target.user_id);
    }
    db.prepare(`UPDATE operational_advances SET advance_date=?,bearer_name=?,purpose=?,advance_amount=?,due_date=? WHERE id=?`)
      .run(advanceDate, bearerName, purpose, advanceAmount, dueDate, target.id);
    const next = db.prepare('SELECT * FROM operational_advances WHERE id=?').get(target.id);
    audit(req.auth.user.id, 'CORRECT', 'UMO', target.id,
      { advanceDate: target.advance_date, dueDate: target.due_date, bearerName: target.bearer_name, purpose: target.purpose, advanceAmount: Number(target.advance_amount) },
      { advanceDate, dueDate, bearerName, purpose, advanceAmount, reason, backupFileName: path.basename(backupPath) },
      `UMO ${target.umo_no} dikoreksi: ${reason}`);
    return next;
  })();
  res.json({ ok: true, umo: umoPublic(corrected), backupFileName: path.basename(backupPath), balance: userBalance(target.user_id) });
}));

app.delete('/api/admin/umo/:umoId', authMiddleware, requireSuperUser, superUserVerificationLimiter, asyncRoute(async (req, res) => {
  if (String(req.body.confirmation || '').trim().toUpperCase() !== 'HAPUS UMO') {
    throw new AppError('Ketik HAPUS UMO untuk mengonfirmasi penghapusan.');
  }
  assertSuperUserVerification(req);
  const target = db.prepare('SELECT * FROM operational_advances WHERE id=?').get(req.params.umoId);
  if (!target) throw new AppError('UMO tidak ditemukan.', 404);
  if (!['PENDING','OPEN','REJECTED'].includes(target.status)) {
    throw new AppError('UMO yang sedang atau sudah dipertanggungjawabkan tidak dapat dihapus. Gunakan koreksi/reversal agar riwayat tetap terlacak.', 409);
  }
  const reason = cleanText(req.body.reason, 500);
  if (!reason) throw new AppError('Alasan penghapusan UMO wajib diisi.');
  if (target.status === 'OPEN') {
    const openPeriod = openOwnerPeriod(target.user_id);
    if (target.advance_date.slice(0, 7) !== openPeriod.period_month) {
      throw new AppError(`UMO berasal dari periode ${target.advance_date.slice(0, 7)} yang sudah ditutup dan tidak dapat dihapus.`, 409);
    }
  }
  const references = {
    allocations: Number(db.prepare('SELECT COUNT(*) AS total FROM umo_allocations WHERE umo_id=?').get(target.id).total),
    transactions: Number(db.prepare("SELECT COUNT(*) AS total FROM transactions WHERE source_type='UMO' AND source_id=?").get(target.id).total),
    settlementLedger: Number(db.prepare("SELECT COUNT(*) AS total FROM ledger_entries WHERE source_id=? AND source_type IN ('UMO_RETURN','UMO_EXTRA')").get(target.id).total)
  };
  if (references.allocations || references.transactions || references.settlementLedger) {
    throw new AppError('UMO sudah memiliki realisasi atau transaksi turunan dan tidak dapat dihapus. Gunakan koreksi/reversal.', 409);
  }
  const backupPath = await backupDatabase('before-umo-change');
  db.transaction(() => {
    const current = db.prepare('SELECT status,advance_date FROM operational_advances WHERE id=?').get(target.id);
    if (!current || current.status !== target.status || current.advance_date !== target.advance_date) {
      throw new AppError('Data UMO berubah. Muat ulang sebelum menghapus.', 409);
    }
    if (current.status === 'OPEN') assertOpenTransactionDate(current.advance_date, 'Tanggal UMO', target.user_id);
    db.prepare("DELETE FROM approval_requests WHERE entity_id=? AND entity_type IN ('UMO_ISSUE','UMO_SETTLEMENT')").run(target.id);
    db.prepare("DELETE FROM ledger_entries WHERE source_id=? AND source_type IN ('UMO_ISSUE','UMO_RETURN','UMO_EXTRA')").run(target.id);
    db.prepare('DELETE FROM umo_allocations WHERE umo_id=?').run(target.id);
    db.prepare('DELETE FROM operational_advances WHERE id=?').run(target.id);
    audit(req.auth.user.id, 'DELETE', 'UMO', target.id,
      { umoNo: target.umo_no, status: target.status, advanceAmount: Number(target.advance_amount), advanceDate: target.advance_date },
      { reason, backupFileName: path.basename(backupPath) }, `UMO ${target.umo_no} dihapus permanen: ${reason}`);
  })();
  res.json({ ok: true, umoId: target.id, umoNo: target.umo_no, backupFileName: path.basename(backupPath), balance: userBalance(target.user_id) });
}));

app.get('/api/umo/:umoId/receipt', authMiddleware, (req, res, next) => {
  try {
    const umo = db.prepare('SELECT * FROM operational_advances WHERE id=?').get(req.params.umoId);
    if (!umo) throw new AppError('UMO tidak ditemukan.', 404);
    const canView = (hasPermission(req, 'umo.view_all') && canSeeOwner(req, umo.user_id)) || (hasPermission(req, 'umo.view_self') && umo.user_id === req.auth.user.id);
    if (!canView) throw new AppError('Anda tidak memiliki akses bukti UMO.', 403);
    sendStoredReceipt(res, { path: umo.settlement_receipt_path, name: umo.settlement_receipt_name, mime: umo.settlement_receipt_mime });
  } catch (error) { next(error); }
});

app.get('/api/umo/:umoId/disbursement-receipt.pdf', authMiddleware, (req, res, next) => {
  try {
    const umo = db.prepare(`SELECT uo.*,u.name AS user_name,au.name AS approved_by_name FROM operational_advances uo
      JOIN users u ON u.id=uo.user_id LEFT JOIN users au ON au.id=uo.approved_by WHERE uo.id=?`).get(req.params.umoId);
    if (!umo) throw new AppError('UMO tidak ditemukan.', 404);
    const canView = (hasPermission(req, 'umo.view_all') && canSeeOwner(req, umo.user_id)) || (hasPermission(req, 'umo.view_self') && umo.user_id === req.auth.user.id);
    if (!canView) throw new AppError('Anda tidak memiliki akses tanda terima UMO.', 403);
    if (!['OPEN','SETTLEMENT_PENDING','SETTLED'].includes(umo.status)) throw new AppError('Tanda terima tersedia setelah UMO disetujui.');

    const fileName = `Tanda_Terima_${safeFileName(umo.umo_no)}.pdf`;
    res.type('application/pdf');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `Tanda Terima ${umo.umo_no}` } });
    doc.pipe(res);

    const branding = publicAppConfig();
    const logoFile = path.basename(String(getSetting('COMPANY_LOGO_FILE', '') || ''));
    const logoPath = logoFile ? path.join(UPLOAD_DIR, logoFile) : '';
    if (logoPath && fs.existsSync(logoPath)) {
      try { doc.image(logoPath, 48, 42, { fit: [72, 58], align: 'left', valign: 'center' }); } catch (ignored) {}
    }
    doc.fontSize(15).fillColor('#172033').text(branding.companyName, 135, 48, { align: 'left' });
    doc.fontSize(9).fillColor('#64748b').text(branding.appName, 135, 69);
    doc.moveTo(48, 112).lineTo(547, 112).strokeColor(branding.themeColor).lineWidth(2).stroke();
    doc.moveDown(3).fontSize(17).fillColor('#172033').text('TANDA TERIMA UANG MUKA OPERASIONAL', { align: 'center' });
    doc.fontSize(10).fillColor('#64748b').text(umo.umo_no, { align: 'center' });

    const startY = doc.y + 28;
    const rows = [
      ['Tanggal pencairan', pdfDate(umo.advance_date)],
      ['Penerima uang', umo.bearer_name],
      ['Diserahkan oleh', umo.user_name],
      ['Nominal', `Rp ${Number(umo.advance_amount).toLocaleString('id-ID')}`],
      ['Terbilang', `${indonesianNumberWords(umo.advance_amount)} rupiah`],
      ['Keperluan', umo.purpose],
      ['Batas pertanggungjawaban', pdfDate(umo.due_date)]
    ];
    let y = startY;
    for (const [label, value] of rows) {
      const height = label === 'Keperluan' ? 54 : 29;
      doc.rect(48, y, 150, height).fillAndStroke('#f1f5f9', '#cbd5e1');
      doc.rect(198, y, 349, height).fillAndStroke('#ffffff', '#cbd5e1');
      doc.fontSize(9).fillColor('#475569').text(label, 58, y + 9, { width: 130 });
      doc.fontSize(10).fillColor('#172033').text(String(value || '-'), 210, y + 8, { width: 325, height: height - 12, ellipsis: true });
      y += height;
    }
    doc.fontSize(9).fillColor('#64748b').text('Dengan menandatangani dokumen ini, penerima menyatakan telah menerima uang sesuai nominal di atas dan wajib mempertanggungjawabkannya dengan bukti yang sah.', 48, y + 18, { width: 499, align: 'justify' });

    const signY = y + 88;
    const signers = [
      ['Diserahkan oleh', umo.user_name],
      ['Penerima', umo.bearer_name],
      ['Mengetahui', umo.approved_by_name || '-']
    ];
    signers.forEach(([label, name], index) => {
      const x = 48 + index * 166;
      doc.fontSize(9).fillColor('#475569').text(label, x, signY, { width: 150, align: 'center' });
      doc.moveTo(x + 12, signY + 78).lineTo(x + 138, signY + 78).strokeColor('#64748b').lineWidth(1).stroke();
      doc.fontSize(9).fillColor('#172033').text(name, x, signY + 83, { width: 150, align: 'center' });
    });
    doc.fontSize(8).fillColor('#94a3b8').text(`Dicetak dari ${branding.appName} pada ${new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: APP_TIMEZONE() }).format(new Date())}`, 48, 782, { width: 499, align: 'center' });
    audit(req.auth.user.id, 'PRINT_UMO_RECEIPT', 'UMO', umo.id, '', '', 'Tanda terima pencairan UMO dicetak');
    doc.end();
  } catch (error) { next(error); }
});

// ---------- Koreksi dan reversal transaksi ----------

function correctionPublic(row) {
  return { correctionId: row.id, correctionNo: row.correction_no, originalTransactionId: row.original_transaction_id,
    originalTransactionNo: row.transaction_no || '', correctionType: row.correction_type, reason: row.reason,
    proposedDate: row.proposed_date || '', proposedType: row.proposed_type || '', proposedAccountId: row.proposed_account_id || '',
    proposedAccountName: row.proposed_account_name || '', proposedAmount: Number(row.proposed_amount || 0),
    proposedDescription: row.proposed_description || '', status: row.status, createdByName: row.created_by_name || '',
    approvedByName: row.approved_by_name || '', rejectionReason: row.rejection_reason || '', createdAt: row.created_at,
    approvalId: row.approval_id || '' };
}

function finalizeCorrection(correction, actorId) {
  const original = db.prepare('SELECT * FROM transactions WHERE id=?').get(correction.original_transaction_id);
  if (!original || original.status !== 'APPROVED') throw new AppError('Transaksi asal sudah tidak dapat dikoreksi.');
  assertOpenTransactionDate(original.transaction_date, 'Tanggal transaksi asal', original.created_by);
  const today = localToday();
  const { endDate } = monthBounds(original.transaction_date.slice(0, 7));
  const reversalDate = today <= endDate ? today : endDate;
  if (Boolean(original.cash_effect)) {
    const reverseDirection = original.type === 'MASUK' ? 'OUT' : 'IN';
    if (reverseDirection === 'OUT' && staffAvailable(original.created_by) < Number(original.amount)) throw new AppError('Saldo tidak mencukupi untuk membalik transaksi kas masuk.');
    postLedger({ userId: original.created_by, entryDate: reversalDate, direction: reverseDirection, amount: original.amount,
      sourceType: 'CORRECTION_REVERSAL', sourceId: correction.id, referenceNo: correction.correction_no,
      description: `Reversal ${original.transaction_no}: ${correction.reason}`, accountId: original.account_id, createdBy: actorId });
  }
  db.prepare("UPDATE transactions SET status='CORRECTED' WHERE id=?").run(original.id);
  let replacementId = null;
  if (correction.correction_type === 'REPLACEMENT') {
    assertOpenTransactionDate(correction.proposed_date, 'Tanggal transaksi pengganti', original.created_by);
    const account = db.prepare('SELECT * FROM accounts WHERE id=? AND active=1').get(correction.proposed_account_id);
    if (!account) throw new AppError('Akun transaksi pengganti tidak tersedia.');
    if (account.transaction_scope !== 'BOTH' && account.transaction_scope !== correction.proposed_type) throw new AppError('Akun tidak sesuai transaksi pengganti.');
    if (original.delegate_user_id && correction.proposed_type !== 'KELUAR') throw new AppError('Koreksi pengeluaran delegasi hanya dapat diganti dengan Kas Keluar.');
    if (Boolean(original.cash_effect) && correction.proposed_type === 'KELUAR') {
      const available = original.delegate_user_id ? walletSummary(original.delegate_user_id).available : staffAvailable(original.created_by);
      if (available < Number(correction.proposed_amount)) throw new AppError('Saldo tidak mencukupi untuk transaksi pengganti.');
    }
    replacementId = newId('TRX');
    const replacementNo = nextDocumentNo('KSK', actorId);
    const now = nowIso();
    db.prepare(`INSERT INTO transactions(id,transaction_no,transaction_date,type,account_id,amount,approval_limit_snapshot,description,counterparty,
      receipt_path,receipt_original_name,receipt_mime,status,created_by,created_at,approved_by,approved_at,corrected_from_id,cash_effect,source_type,source_id,
      additional_receipts_json,delegate_user_id,delegate_reviewed_by,delegate_reviewed_at,delegate_review_note)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?, 'APPROVED',?,?,?,?,?,?, 'CORRECTION',?,?,?,?,?,?)`).run(
      replacementId, replacementNo, correction.proposed_date, correction.proposed_type, correction.proposed_account_id,
      correction.proposed_amount, Number(account.approval_limit), correction.proposed_description, correction.proposed_counterparty || '',
      correction.proposed_receipt_path || original.receipt_path || '', correction.proposed_receipt_name || original.receipt_original_name || '',
      correction.proposed_receipt_mime || original.receipt_mime || '', original.created_by, now, actorId, now, original.id,
      Number(original.cash_effect), correction.id, correction.proposed_receipt_path ? null : (original.additional_receipts_json || null),
      original.delegate_user_id, original.delegate_reviewed_by, original.delegate_reviewed_at, original.delegate_review_note
    );
    postTransactionLedger(db.prepare('SELECT * FROM transactions WHERE id=?').get(replacementId), actorId);
  }
  db.prepare("UPDATE transaction_corrections SET status='APPROVED',approved_by=?,approved_at=?,replacement_transaction_id=? WHERE id=?")
    .run(actorId, nowIso(), replacementId, correction.id);
  audit(actorId, 'CORRECT', 'TRANSACTION', original.id, { status: 'APPROVED' }, { status: 'CORRECTED', replacementId }, correction.reason);
}

app.get('/api/corrections', authMiddleware, (req, res, next) => {
  try {
    const canAll = hasPermission(req, 'corrections.view_all');
    if (!canAll && !hasPermission(req, 'corrections.create')) throw new AppError('Anda tidak memiliki akses koreksi.', 403);
    const scope = scopedOwners(req, canAll);
    const params = [];
    const filter = ownerPredicate('t.created_by', scope, params);
    const rows = db.prepare(`SELECT c.*,t.transaction_no,pa.name AS proposed_account_name,cu.name AS created_by_name,au.name AS approved_by_name,
      (SELECT ar.id FROM approval_requests ar WHERE ar.entity_type='CORRECTION' AND ar.entity_id=c.id AND ar.decision='PENDING' LIMIT 1) AS approval_id
      FROM transaction_corrections c JOIN transactions t ON t.id=c.original_transaction_id
      LEFT JOIN accounts pa ON pa.id=c.proposed_account_id JOIN users cu ON cu.id=c.created_by LEFT JOIN users au ON au.id=c.approved_by
      WHERE ${filter} ORDER BY c.created_at DESC LIMIT 1000`).all(...params).map(correctionPublic);
    const transactions = db.prepare(`SELECT t.*,a.code AS account_code,a.name AS account_name,a.coa_id,c.account_number AS coa_number,c.account_name AS coa_name,
      u.name AS created_by_name,'' AS approved_by_name FROM transactions t
      JOIN accounts a ON a.id=t.account_id LEFT JOIN chart_of_accounts c ON c.id=a.coa_id JOIN users u ON u.id=t.created_by
      WHERE t.status='APPROVED' AND ${filter}
      AND NOT EXISTS(SELECT 1 FROM transaction_corrections c WHERE c.original_transaction_id=t.id AND c.status IN ('PENDING','APPROVED'))
      ORDER BY t.transaction_date DESC,t.transaction_no DESC LIMIT 500`).all(...params).map(transactionPublic);
    res.json({ rows, transactions });
  } catch (error) { next(error); }
});

app.post('/api/corrections', authMiddleware, requirePermission('corrections.create'), upload.single('receipt'), (req, res, next) => {
  try {
    const correctionTypeInput = String(req.body.correctionType || '').toUpperCase();
    const idempotency = idempotencyContext(req, 'CREATE_CORRECTION', {
      originalTransactionId: String(req.body.originalTransactionId || ''),
      correctionType: correctionTypeInput,
      reason: String(req.body.reason || ''),
      transactionDate: String(req.body.transactionDate || ''),
      type: String(req.body.type || ''),
      accountId: String(req.body.accountId || ''),
      amount: String(req.body.amount || ''),
      description: String(req.body.description || ''),
      counterparty: String(req.body.counterparty || ''),
      receipt: fileFingerprint(req.file)
    });
    const replay = findIdempotentRequest(req.auth.user.id, idempotency);
    if (replay) {
      cleanupRequestUploads(req);
      return res.status(200).json(idempotentEntityResponse(req, replay.entity_type, replay.entity_id, true));
    }

    const original = db.prepare('SELECT * FROM transactions WHERE id=?').get(String(req.body.originalTransactionId || ''));
    if (!original || original.status !== 'APPROVED') throw new AppError('Transaksi asal tidak dapat dikoreksi.');
    if (original.created_by !== req.auth.user.id && !(hasPermission(req, 'corrections.view_all') && canSeeOwner(req, original.created_by))) throw new AppError('Anda tidak memiliki akses ke transaksi tersebut.', 403);
    assertOpenTransactionDate(original.transaction_date, 'Tanggal transaksi asal', original.created_by);
    if (!['REVERSAL','REPLACEMENT'].includes(correctionTypeInput)) throw new AppError('Jenis koreksi tidak valid.');
    const reason = cleanText(req.body.reason, 500);
    if (!reason) throw new AppError('Alasan koreksi wajib diisi.');
    let proposed = { date: null, type: null, accountId: null, amount: null, description: null, counterparty: null };
    if (correctionTypeInput === 'REPLACEMENT') {
      proposed = {
        date: assertOpenTransactionDate(req.body.transactionDate || localToday(), 'Tanggal transaksi pengganti', original.created_by),
        type: String(req.body.type || original.type).toUpperCase(),
        accountId: String(req.body.accountId || original.account_id),
        amount: toAmount(req.body.amount || original.amount),
        description: cleanText(req.body.description || original.description, 500),
        counterparty: cleanText(req.body.counterparty || original.counterparty, 150)
      };
      const account = db.prepare('SELECT * FROM accounts WHERE id=? AND active=1').get(proposed.accountId);
      if (!['MASUK','KELUAR'].includes(proposed.type) || !account || proposed.amount <= 0 || !proposed.description) {
        throw new AppError('Data transaksi pengganti tidak valid.');
      }
      if (original.delegate_user_id && proposed.type !== 'KELUAR') throw new AppError('Pengeluaran delegasi hanya dapat diganti dengan Kas Keluar.');
    }

    const result = db.transaction(() => {
      const concurrentReplay = findIdempotentRequest(req.auth.user.id, idempotency);
      if (concurrentReplay) return { duplicate: true, entityType: concurrentReplay.entity_type, entityId: concurrentReplay.entity_id };
      const existing = db.prepare("SELECT 1 FROM transaction_corrections WHERE original_transaction_id=? AND status IN ('PENDING','APPROVED')").get(original.id);
      if (existing) throw new AppError('Transaksi tersebut sudah memiliki pengajuan koreksi.');
      const id = newId('COR');
      const correctionNo = nextDocumentNo('KOR', req.auth.user.id);
      db.prepare("INSERT INTO transaction_corrections(id,correction_no,original_transaction_id,correction_type,reason,proposed_date,proposed_type,proposed_account_id,proposed_amount,proposed_description,proposed_counterparty,proposed_receipt_path,proposed_receipt_name,proposed_receipt_mime,status,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'PENDING',?,?)")
        .run(id, correctionNo, original.id, correctionTypeInput, reason, proposed.date, proposed.type, proposed.accountId, proposed.amount,
          proposed.description, proposed.counterparty, req.file ? req.file.filename : null, req.file ? safeFileName(req.file.originalname) : null,
          req.file ? req.file.mimetype : null, req.auth.user.id, nowIso());
      createApprovalRequest('CORRECTION', id);
      rememberIdempotentRequest(req.auth.user.id, idempotency, 'CORRECTION', id);
      audit(req.auth.user.id, 'CREATE', 'CORRECTION', id, '', { correctionNo, original: original.transaction_no, correctionType: correctionTypeInput }, 'Koreksi diajukan');
      return { duplicate: false, entityType: 'CORRECTION', entityId: id };
    })();

    if (result.duplicate) cleanupRequestUploads(req);
    return res.status(result.duplicate ? 200 : 201)
      .json(idempotentEntityResponse(req, result.entityType, result.entityId, result.duplicate));
  } catch (error) { next(error); }
});

// ---------- Super User: users & granular permissions ----------

app.get('/api/admin/users', authMiddleware, requireSuperUser, (req, res) => {
  const users = db.prepare("SELECT * FROM users WHERE auth_source<>'DELEGATE' ORDER BY name").all().map(user => ({
    ...publicUser(user),
    permissions: getUserPermissions(user.id, user.role)
  }));
  const assignments = req.auth.user.role === 'SUPER_USER'
    ? db.prepare('SELECT owner_id AS ownerId,supervisor_id AS supervisorId FROM supervisor_cash_owners').all() : [];
  res.json({ users, assignments });
});

app.put('/api/admin/users/:supervisorId/cash-owners', authMiddleware, requireSuperUser, (req, res, next) => {
  try {
    const supervisorId = req.params.supervisorId;
    const ownerIds = req.body.ownerIds;
    if (!Array.isArray(ownerIds) || ownerIds.some(id => typeof id !== 'string') || new Set(ownerIds).size !== ownerIds.length) {
      throw new AppError('Daftar pemegang kas tidak valid.');
    }
    db.transaction(() => {
      if (!db.prepare("SELECT 1 FROM users WHERE id=? AND active=1 AND role='SPV' AND auth_source<>'DELEGATE'").get(supervisorId)) {
        throw new AppError('Pilih akun SPV yang aktif.');
      }
      const getOwner = db.prepare("SELECT 1 FROM users WHERE id=? AND role='STAFF' AND auth_source<>'DELEGATE'");
      if (ownerIds.some(id => !getOwner.get(id))) throw new AppError('Checklist hanya dapat berisi staf pemegang kas.');
      const read = db.prepare('SELECT * FROM supervisor_cash_owners WHERE owner_id=?');
      const previous = db.prepare('SELECT owner_id FROM supervisor_cash_owners WHERE supervisor_id=?').all(supervisorId).map(row => row.owner_id);
      const upsert = db.prepare(`INSERT INTO supervisor_cash_owners(owner_id,supervisor_id,assigned_at) VALUES(?,?,?)
        ON CONFLICT(owner_id) DO UPDATE SET supervisor_id=excluded.supervisor_id,assigned_at=excluded.assigned_at`);
      const remove = db.prepare('DELETE FROM supervisor_cash_owners WHERE owner_id=? AND supervisor_id=?');
      for (const id of previous.filter(value => !ownerIds.includes(value))) remove.run(id, supervisorId);
      for (const id of ownerIds) {
        const existing = read.get(id);
        if (existing?.supervisor_id === supervisorId) continue;
        upsert.run(id, supervisorId, nowIso());
        audit(req.auth.user.id, 'ASSIGN_SUPERVISOR', 'CASH_OWNER', id,
          { supervisorId: existing?.supervisor_id || '' }, { supervisorId }, 'Penugasan approval pemegang kas');
      }
      audit(req.auth.user.id, 'SET_CASH_OWNERS', 'USER', supervisorId, { ownerIds: previous }, { ownerIds }, 'Checklist pemegang kas SPV disimpan');
    })();
    res.json({ ok: true, ownerIds });
  } catch (error) { next(error); }
});

app.post('/api/admin/users', authMiddleware, requireSuperUser, (req, res, next) => {
  try {
    const name = cleanText(req.body.name, 120);
    const username = cleanUsername(req.body.username);
    const email = String(req.body.email || '').trim().toLowerCase();
    const role = String(req.body.role || '').toUpperCase();
    if (!name || !/^[a-z0-9._-]{3,40}$/.test(username)) throw new AppError('Nama atau username tidak valid.');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError('Email AXINDO ID tidak valid.');
    if (!['STAFF', 'SPV', 'SUPER_USER'].includes(role)) throw new AppError('Role pengguna tidak valid.');
    if (access.enabled) throw new AppError('Akun internal dikelola melalui AXINDO Access. Untuk akun lokal pegawai, gunakan menu User Delegasi.', 403);
    assertPassword(req.body.password);
    const passwordData = hashPassword(req.body.password);
    const id = newId('USR');
    const now = nowIso();
    db.prepare('INSERT INTO users(id,name,username,email,password_hash,password_salt,role,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,1,?,?)')
      .run(id, name, username, email || null, passwordData.hash, passwordData.salt, role, now, now);
    audit(req.auth.user.id, 'CREATE', 'USER', id, '', { name, username, email, role }, 'Pengguna lokal dibuat');
    res.status(201).json({ ok: true, userId: id });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) return next(new AppError('Username sudah digunakan.'));
    next(error);
  }
});

app.patch('/api/admin/users/:userId', authMiddleware, requireSuperUser, (req, res, next) => {
  try {
    const target = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.userId);
    if (!target) throw new AppError('Pengguna tidak ditemukan.', 404);
    if (target.auth_source === 'DELEGATE') throw new AppError('Kelola user ini melalui menu User Delegasi.', 403);
    const accessManaged = (target.auth_source || 'LOCAL') === 'ACCESS';
    if (accessManaged && ['name', 'username', 'email', 'role', 'password'].some(field => req.body[field] !== undefined)) {
      throw new AppError('Identitas, role, dan password pengguna AXINDO ID dikelola melalui AXINDO Access.', 403);
    }
    const patch = {
      name: req.body.name === undefined ? target.name : cleanText(req.body.name, 120),
      username: req.body.username === undefined ? target.username : cleanUsername(req.body.username),
      email: req.body.email === undefined ? (target.email || '') : String(req.body.email || '').trim().toLowerCase(),
      role: req.body.role === undefined ? target.role : String(req.body.role).toUpperCase(),
      active: req.body.active === undefined ? target.active : Number(toBoolean(req.body.active))
    };
    if (!patch.name || !/^[a-z0-9._-]{3,40}$/.test(patch.username)) throw new AppError('Nama atau username tidak valid.');
    if (patch.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patch.email)) throw new AppError('Email AXINDO ID tidak valid.');
    if (!['STAFF', 'SPV', 'SUPER_USER'].includes(patch.role)) throw new AppError('Role tidak valid.');
    if (target.id === req.auth.user.id && !patch.active) throw new AppError('Anda tidak dapat menonaktifkan akun sendiri.');

    const updateUser = db.transaction(() => {
      db.prepare('UPDATE users SET name=?,username=?,email=?,role=?,active=?,updated_at=? WHERE id=?')
        .run(patch.name, patch.username, patch.email || null, patch.role, patch.active, nowIso(), target.id);
      if (patch.role !== target.role) db.prepare('DELETE FROM user_permissions WHERE user_id=?').run(target.id);
      if (req.body.password) {
        assertLocalPasswordUser(target, 'Password pengguna AXINDO ID dikelola melalui AXINDO Access.');
        assertPassword(req.body.password);
        const passwordData = hashPassword(req.body.password);
        db.prepare('UPDATE users SET password_hash=?,password_salt=? WHERE id=?').run(passwordData.hash, passwordData.salt, target.id);
        revokeUserSessions(target.id);
      }
      if (!patch.active) revokeUserSessions(target.id);
      audit(req.auth.user.id, 'UPDATE', 'USER', target.id, publicUser(target), patch, 'Pengguna diperbarui');
    });
    updateUser();
    res.json({ ok: true });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) return next(new AppError('Username sudah digunakan.'));
    next(error);
  }
});

function saveApprovalPin(userId, pin, actorId) {
  assertApprovalPin(pin);
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(userId);
  if (!user) throw new AppError('Pengguna tidak ditemukan.', 404);
  if (!getUserPermissions(user.id, user.role).includes('approvals.decide')) throw new AppError('Pengguna belum memiliki hak untuk memberikan approval.');
  const pinData = hashApprovalPin(pin);
  try {
    db.prepare('UPDATE users SET approval_pin_hash=?,approval_pin_salt=?,approval_pin_fingerprint=?,updated_at=? WHERE id=?')
      .run(pinData.hash, pinData.salt, pinData.fingerprint, nowIso(), user.id);
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) throw new AppError('PIN tersebut sudah digunakan approver lain. Gunakan PIN yang berbeda.');
    throw error;
  }
  audit(actorId, 'SET_APPROVAL_PIN', 'USER', user.id, '', '', 'PIN approval dibuat atau diubah');
}

app.put('/api/admin/users/:userId/approval-pin', authMiddleware, requireSuperUser, superUserVerificationLimiter, (req, res, next) => {
  try {
    const target = db.prepare('SELECT id,role,auth_source,approval_pin_hash FROM users WHERE id=?').get(req.params.userId);
    if (target?.auth_source === 'ACCESS' && target.role === 'SUPER_USER') {
      if (req.auth.user.role !== 'SUPER_USER' || req.auth.user.session_auth_source !== 'ACCESS') {
        throw new AppError('PIN Super User harus dikelola oleh Super User yang masuk melalui AXINDO Access.', 403);
      }
      if (target.id === req.auth.user.id) {
        if (target.approval_pin_hash) assertSuperUserVerification(req);
        else if (Date.now() - Date.parse(req.auth.sessionCreatedAt) > 15 * 60 * 1000) {
          throw new AppError('Masuk ulang melalui AXINDO Access sebelum membuat PIN Approval Super User pertama.', 403);
        }
      } else if (req.auth.user.approval_pin_hash) {
        assertSuperUserVerification(req);
      } else {
        throw new AppError('Buat PIN Approval Super User milik Anda sebelum mengatur PIN Super User lain.', 403);
      }
    }
    saveApprovalPin(req.params.userId, String(req.body.pin || ''), req.auth.user.id);
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.put('/api/auth/approval-pin', authMiddleware, (req, res, next) => {
  try {
    const user = assertLocalPasswordUser(db.prepare('SELECT * FROM users WHERE id=?').get(req.auth.user.id), 'PIN approval akun AXINDO ID ditetapkan oleh Super User Kas Kecil.');
    if (!verifyPassword(String(req.body.currentPassword || ''), user.password_salt, user.password_hash)) throw new AppError('Password saat ini tidak sesuai.');
    saveApprovalPin(user.id, String(req.body.pin || ''), user.id);
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.get('/api/admin/access', authMiddleware, requireSuperUser, (_req, res) => {
  const overrides = db.prepare('SELECT user_id,permission_code,allowed FROM user_permissions').all();
  const byUser = overrides.reduce((map, row) => {
    map[row.user_id] ||= {};
    map[row.user_id][row.permission_code] = Boolean(row.allowed);
    return map;
  }, {});
  const users = db.prepare("SELECT * FROM users WHERE auth_source<>'DELEGATE' ORDER BY name").all().map(user => ({
    ...publicUser(user),
    effectivePermissions: getUserPermissions(user.id, user.role),
    overrides: byUser[user.id] || {}
  }));
  res.json({ catalog: PERMISSION_CATALOG, roleDefaults: ROLE_DEFAULTS, users });
});

app.put('/api/admin/users/:userId/permissions', authMiddleware, requireSuperUser, (req, res, next) => {
  try {
    const target = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.userId);
    if (!target) throw new AppError('Pengguna tidak ditemukan.', 404);
    if (target.auth_source === 'DELEGATE') throw new AppError('Hak user delegasi hanya dapat diatur di menu User Delegasi.', 403);
    if (target.role === 'SUPER_USER') throw new AppError('Super User selalu memiliki seluruh akses agar sistem tidak terkunci.');
    const validCodes = new Set(PERMISSION_CATALOG.map(item => item.code));
    const values = req.body.permissions || {};
    const save = db.transaction(() => {
      const upsert = db.prepare(`INSERT INTO user_permissions(user_id,permission_code,allowed,updated_by,updated_at) VALUES(?,?,?,?,?)
        ON CONFLICT(user_id,permission_code) DO UPDATE SET allowed=excluded.allowed,updated_by=excluded.updated_by,updated_at=excluded.updated_at`);
      const remove = db.prepare('DELETE FROM user_permissions WHERE user_id=? AND permission_code=?');
      for (const [code, allowed] of Object.entries(values)) {
        if (!validCodes.has(code)) continue;
        if (allowed === null || allowed === 'default') remove.run(target.id, code);
        else upsert.run(target.id, code, Number(toBoolean(allowed)), req.auth.user.id, nowIso());
      }
      audit(req.auth.user.id, 'UPDATE_PERMISSIONS', 'USER', target.id, '', values, 'Hak akses pengguna diperbarui');
    });
    save();
    revokeUserSessions(target.id);
    res.json({ ok: true, effectivePermissions: getUserPermissions(target.id, target.role) });
  } catch (error) { next(error); }
});

// ---------- Super User: accounts, settings, audit ----------

app.get('/api/accounts', authMiddleware, requirePermission('accounts.view'), (_req, res) => {
  const accounts = db.prepare(`SELECT a.*,c.account_number AS coa_number,c.account_name AS coa_name
    FROM accounts a LEFT JOIN chart_of_accounts c ON c.id=a.coa_id WHERE a.active=1 ORDER BY a.code`).all().map(accountPublic);
  res.json({ accounts });
});

app.get('/api/admin/coa', authMiddleware, requirePermission('accounts.manage'), (_req, res) => {
  res.json({ coas: db.prepare('SELECT * FROM chart_of_accounts ORDER BY account_number').all().map(coaAdminPublic) });
});

app.post('/api/admin/coa', authMiddleware, requirePermission('accounts.manage'), (req, res, next) => {
  try {
    const accountNumber = cleanText(req.body.accountNumber, 40).toUpperCase();
    const accountName = cleanText(req.body.accountName, 120);
    if (!accountNumber || !accountName) throw new AppError('Nomor dan nama akun COA wajib diisi.');
    const id = newId('COA');
    const now = nowIso();
    db.prepare('INSERT INTO chart_of_accounts(id,account_number,account_name,active,updated_by,created_at,updated_at) VALUES(?,?,?,1,?,?,?)')
      .run(id, accountNumber, accountName, req.auth.user.id, now, now);
    audit(req.auth.user.id, 'CREATE', 'COA', id, '', { accountNumber, accountName, active: true }, 'Master COA dibuat');
    res.status(201).json({ ok: true, coaId: id });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) return next(new AppError('Nomor akun COA sudah digunakan.'));
    next(error);
  }
});

app.patch('/api/admin/coa/:coaId', authMiddleware, requirePermission('accounts.manage'), (req, res, next) => {
  try {
    const target = db.prepare('SELECT * FROM chart_of_accounts WHERE id=?').get(req.params.coaId);
    if (!target) throw new AppError('Akun COA tidak ditemukan.', 404);
    const accountNumber = req.body.accountNumber === undefined ? target.account_number : cleanText(req.body.accountNumber, 40).toUpperCase();
    const accountName = req.body.accountName === undefined ? target.account_name : cleanText(req.body.accountName, 120);
    const active = req.body.active === undefined ? Number(target.active) : Number(toBoolean(req.body.active));
    if (!accountNumber || !accountName) throw new AppError('Nomor dan nama akun COA wajib diisi.');
    const usage = coaUsage(target.id);
    if (!active && usage.activeLinkedCount > 0) {
      throw new AppError('COA masih terhubung dengan akun kas aktif. Nonaktifkan atau pindahkan akun kas tersebut terlebih dahulu.', 409);
    }
    db.prepare('UPDATE chart_of_accounts SET account_number=?,account_name=?,active=?,updated_by=?,updated_at=? WHERE id=?')
      .run(accountNumber, accountName, active, req.auth.user.id, nowIso(), target.id);
    audit(req.auth.user.id, 'UPDATE', 'COA', target.id,
      { accountNumber: target.account_number, accountName: target.account_name, active: Boolean(target.active) },
      { accountNumber, accountName, active: Boolean(active) }, 'Master COA diperbarui');
    res.json({ ok: true });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) return next(new AppError('Nomor akun COA sudah digunakan.'));
    next(error);
  }
});

app.delete('/api/admin/coa/:coaId', authMiddleware, requirePermission('accounts.manage'), (req, res, next) => {
  try {
    const target = db.prepare('SELECT * FROM chart_of_accounts WHERE id=?').get(req.params.coaId);
    if (!target) throw new AppError('Akun COA tidak ditemukan.', 404);
    const usage = coaUsage(target.id);
    if (usage.linkedCount > 0) throw new AppError('COA masih terhubung dengan akun kas dan tidak dapat dihapus. Pindahkan akun kas terlebih dahulu.', 409);
    db.prepare('DELETE FROM chart_of_accounts WHERE id=?').run(target.id);
    audit(req.auth.user.id, 'DELETE', 'COA', target.id, { accountNumber: target.account_number, accountName: target.account_name }, '', 'Master COA dihapus');
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.get('/api/admin/accounts', authMiddleware, requirePermission('accounts.manage'), (_req, res) => {
  const accounts = db.prepare(`SELECT a.*,c.account_number AS coa_number,c.account_name AS coa_name
    FROM accounts a LEFT JOIN chart_of_accounts c ON c.id=a.coa_id ORDER BY a.code`).all().map(accountAdminPublic);
  const coas = db.prepare('SELECT * FROM chart_of_accounts ORDER BY account_number').all().map(coaAdminPublic);
  res.json({ accounts, coas });
});

app.get('/api/admin/accounts.xlsx', authMiddleware, requirePermission('accounts.manage'), asyncRoute(async (req, res) => {
  const rows = db.prepare(`SELECT a.*,c.account_number AS coa_number,c.account_name AS coa_name
    FROM accounts a LEFT JOIN chart_of_accounts c ON c.id=a.coa_id ORDER BY a.code`).all().map(row => ({
    ...accountAdminPublic(row),
    usage: accountUsage(row.id)
  }));
  const workbook = new ExcelJS.Workbook();
  workbook.creator = getSetting('COMPANY_NAME', DEFAULT_COMPANY_NAME);
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('Daftar Akun Kas', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = [
    { header: 'Kode', key: 'accountCode', width: 15 },
    { header: 'Nama Akun', key: 'accountName', width: 32 },
    { header: 'Nomor COA', key: 'coaNumber', width: 18 },
    { header: 'Nama Akun COA', key: 'coaName', width: 32 },
    { header: 'Cakupan Transaksi', key: 'transactionScope', width: 20 },
    { header: 'Limit Auto-Approval', key: 'approvalLimit', width: 22 },
    { header: 'Bukti Transaksi', key: 'receiptRequirement', width: 19 },
    { header: 'Underlying Document', key: 'underlyingRequirement', width: 22 },
    { header: 'Status', key: 'accountStatus', width: 14 },
    { header: 'Jumlah Transaksi', key: 'transactions', width: 18 },
    { header: 'Mutasi Pembukuan', key: 'ledgerEntries', width: 18 },
    { header: 'Alokasi UMO', key: 'umoAllocations', width: 15 },
    { header: 'Koreksi', key: 'corrections', width: 12 },
    { header: 'Pagu Kas', key: 'budgetAllocations', width: 12 },
    { header: 'Dapat Dihapus', key: 'deletable', width: 16 }
  ];
  rows.forEach(row => sheet.addRow({
    ...row,
    transactionScope: ({ MASUK: 'Kas Masuk', KELUAR: 'Kas Keluar', BOTH: 'Kas Masuk & Keluar' })[row.transactionScope] || row.transactionScope,
    receiptRequirement: row.receiptRequired ? 'Wajib' : 'Opsional',
    underlyingRequirement: row.underlyingRequired ? 'Wajib' : 'Opsional',
    accountStatus: row.active ? 'Aktif' : 'Nonaktif',
    transactions: row.usage.transactions,
    ledgerEntries: row.usage.ledgerEntries,
    umoAllocations: row.usage.umoAllocations,
    corrections: row.usage.corrections,
    budgetAllocations: row.usage.budgetAllocations,
    deletable: row.canDelete ? 'Ya' : 'Tidak'
  }));
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2747' } };
  sheet.getRow(1).alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getColumn('approvalLimit').numFmt = 'Rp #,##0;[Red]-Rp #,##0';
  sheet.autoFilter = { from: 'A1', to: `O${Math.max(sheet.rowCount, 1)}` };
  audit(req.auth.user.id, 'EXPORT_ACCOUNTS_XLSX', 'ACCOUNT', 'ALL', '', { count: rows.length, format: 'xlsx' }, 'Daftar akun kas diekspor ke Excel');
  res.attachment(`Daftar_Akun_Kas_${localToday().replace(/-/g, '')}.xlsx`);
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  await workbook.xlsx.write(res);
  res.end();
}));

app.post('/api/admin/accounts', authMiddleware, requirePermission('accounts.manage'), (req, res, next) => {
  try {
    const code = cleanText(req.body.accountCode, 30).toUpperCase();
    const name = cleanText(req.body.accountName, 120);
    const coaId = String(req.body.coaId || '').trim();
    const coa = db.prepare('SELECT * FROM chart_of_accounts WHERE id=? AND active=1').get(coaId);
    const scope = String(req.body.transactionScope || 'BOTH').toUpperCase();
    const limit = Math.max(0, toAmount(req.body.approvalLimit));
    if (!code || !name || !coa || !['MASUK', 'KELUAR', 'BOTH'].includes(scope)) {
      throw new AppError('Kode, nama, dan akun COA aktif wajib dipilih.');
    }
    const id = newId('ACC');
    const now = nowIso();
    db.prepare(`INSERT INTO accounts(id,code,name,coa_id,transaction_scope,approval_limit,receipt_required,underlying_required,active,updated_by,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,1,?,?,?)`)
      .run(id, code, name, coa.id, scope, limit, Number(toBoolean(req.body.receiptRequired)), Number(toBoolean(req.body.underlyingRequired)), req.auth.user.id, now, now);
    audit(req.auth.user.id, 'CREATE', 'ACCOUNT', id, '', {
      code, name, coaId: coa.id, coaNumber: coa.account_number, scope, limit,
      receiptRequired: toBoolean(req.body.receiptRequired), underlyingRequired: toBoolean(req.body.underlyingRequired)
    }, 'Akun kas dibuat dan dihubungkan ke COA');
    res.status(201).json({ ok: true, accountId: id });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) return next(new AppError('Kode akun kas sudah digunakan.'));
    next(error);
  }
});

app.patch('/api/admin/accounts/:accountId', authMiddleware, requirePermission('accounts.manage'), (req, res, next) => {
  try {
    const target = db.prepare('SELECT * FROM accounts WHERE id=?').get(req.params.accountId);
    if (!target) throw new AppError('Akun tidak ditemukan.', 404);
    const code = req.body.accountCode === undefined ? target.code : cleanText(req.body.accountCode, 30).toUpperCase();
    const name = req.body.accountName === undefined ? target.name : cleanText(req.body.accountName, 120);
    const coaId = req.body.coaId === undefined ? (target.coa_id || '') : String(req.body.coaId || '').trim();
    const coa = coaId ? db.prepare('SELECT * FROM chart_of_accounts WHERE id=?').get(coaId) : null;
    const scope = req.body.transactionScope === undefined ? target.transaction_scope : String(req.body.transactionScope).toUpperCase();
    const limit = req.body.approvalLimit === undefined ? target.approval_limit : Math.max(0, toAmount(req.body.approvalLimit));
    const required = req.body.receiptRequired === undefined ? target.receipt_required : Number(toBoolean(req.body.receiptRequired));
    const underlyingRequired = req.body.underlyingRequired === undefined ? target.underlying_required : Number(toBoolean(req.body.underlyingRequired));
    const active = req.body.active === undefined ? target.active : Number(toBoolean(req.body.active));
    if (!code || !name || !['MASUK', 'KELUAR', 'BOTH'].includes(scope)) throw new AppError('Data akun tidak valid.');
    if (req.body.coaId !== undefined && (!coa || (!coa.active && coa.id !== target.coa_id))) {
      throw new AppError('Pilih akun COA yang aktif.');
    }
    db.prepare('UPDATE accounts SET code=?,name=?,coa_id=?,transaction_scope=?,approval_limit=?,receipt_required=?,underlying_required=?,active=?,updated_by=?,updated_at=? WHERE id=?')
      .run(code, name, coaId || null, scope, limit, required, underlyingRequired, active, req.auth.user.id, nowIso(), target.id);
    audit(req.auth.user.id, 'UPDATE', 'ACCOUNT', target.id, accountPublic(target), {
      code, name, coaId: coaId || '', coaNumber: coa?.account_number || '', scope, limit, required, underlyingRequired, active
    }, 'Akun kas diperbarui');
    res.json({ ok: true });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) return next(new AppError('Kode akun kas sudah digunakan.'));
    next(error);
  }
});

app.delete('/api/admin/accounts/:accountId', authMiddleware, requirePermission('accounts.manage'), (req, res, next) => {
  try {
    const remove = db.transaction(() => {
      const target = db.prepare('SELECT * FROM accounts WHERE id=?').get(req.params.accountId);
      if (!target) throw new AppError('Akun tidak ditemukan.', 404);
      const usage = accountUsage(target.id);
      if (usage.financialReferences > 0) {
        throw new AppError('Akun sudah memiliki transaksi atau riwayat pembukuan dan tidak dapat dihapus. Silakan nonaktifkan akun.', 409);
      }
      if (usage.budgetAllocations > 0) {
        throw new AppError('Akun sudah digunakan pada Pagu Kas dan tidak dapat dihapus. Silakan nonaktifkan akun.', 409);
      }
      db.prepare('DELETE FROM accounts WHERE id=?').run(target.id);
      audit(req.auth.user.id, 'DELETE', 'ACCOUNT', target.id, accountPublic(target), '', 'Akun kas yang belum digunakan dihapus');
      return target;
    });
    const deleted = remove();
    res.json({ ok: true, accountId: deleted.id });
  } catch (error) {
    if (String(error.message).includes('FOREIGN KEY')) {
      return next(new AppError('Akun sudah digunakan dan tidak dapat dihapus. Silakan nonaktifkan akun.', 409));
    }
    next(error);
  }
});

app.get('/api/admin/settings', authMiddleware, requirePermission('settings.manage'), (_req, res) => {
  const settings = db.prepare('SELECT key,value,value_type,description FROM settings ORDER BY key').all();
  res.json({ settings, branding: publicAppConfig() });
});

app.post('/api/admin/settings/logo', authMiddleware, requirePermission('settings.manage'), logoUpload.single('logo'), (req, res, next) => {
  try {
    if (!req.file) throw new AppError('Pilih file logo JPG atau PNG.');
    const oldFile = path.basename(String(getSetting('COMPANY_LOGO_FILE', '') || ''));
    setSetting('COMPANY_LOGO_FILE', req.file.filename, req.auth.user.id);
    audit(req.auth.user.id, 'UPDATE_LOGO', 'SETTING', 'COMPANY_LOGO_FILE', oldFile, req.file.filename, 'Logo perusahaan diperbarui');
    if (oldFile && oldFile !== req.file.filename && oldFile.startsWith('brand-')) {
      const oldPath = path.join(UPLOAD_DIR, oldFile);
      try { if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath); } catch (ignored) {}
    }
    res.json({ ok: true, ...publicAppConfig() });
  } catch (error) { next(error); }
});

app.patch('/api/admin/settings', authMiddleware, requirePermission('settings.manage'), (req, res, next) => {
  try {
    const allowed = new Set(['APP_NAME', 'COMPANY_NAME', 'OPENING_BALANCE', 'SESSION_HOURS', 'MAX_UPLOAD_MB', 'UMO_APPROVAL_LIMIT', 'UMO_DUE_DAYS', 'THEME_COLOR']);
    for (const [key, value] of Object.entries(req.body || {})) {
      if (!allowed.has(key)) continue;
      if (key === 'THEME_COLOR' && !/^#[0-9a-f]{6}$/i.test(String(value || ''))) throw new AppError('Warna tema tidak valid.');
      setSetting(key, value, req.auth.user.id);
    }
    audit(req.auth.user.id, 'UPDATE', 'SETTING', '', '', req.body, 'Pengaturan aplikasi diperbarui');
    res.json({ ok: true });
  } catch (error) { next(error); }
});

function backupPublic(record) {
  const labels = { AUTOMATIC: 'Otomatis', MANUAL: 'Manual', BEFORE_CLEAR: 'Sebelum reset', BEFORE_UMO_CHANGE: 'Sebelum perubahan UMO' };
  return {
    fileName: record.fileName,
    type: record.type,
    typeLabel: labels[record.type] || record.type,
    size: Number(record.size),
    createdAt: record.createdAt,
    downloadUrl: `/api/admin/database/backups/${encodeURIComponent(record.fileName)}`
  };
}

function assertBackupPassword(password) {
  const value = String(password || '');
  if (value.length < 8 || value.length > 128) throw new AppError('Password backup minimal 8 karakter dan maksimal 128 karakter.');
  return value;
}

function assertSuperUserVerification(req) {
  const user = db.prepare("SELECT * FROM users WHERE id=? AND active=1 AND role='SUPER_USER'").get(req.auth.user.id);
  if (!user) throw new AppError('Akun Super User tidak aktif.', 403);
  if (user.auth_source === 'ACCESS') {
    if (req.auth.user.session_auth_source !== 'ACCESS') throw new AppError('Masuk kembali melalui AXINDO Access.', 403);
    if (!user.approval_pin_hash || !user.approval_pin_salt) {
      throw new AppError('Atur PIN Approval akun Super User di menu Pengguna sebelum melanjutkan.', 409);
    }
    const pin = String(req.body?.approvalPin || '');
    if (!/^\d{8}$/.test(pin) || !verifyApprovalPin(pin, user.approval_pin_salt, user.approval_pin_hash)) {
      throw new AppError('PIN Approval Super User tidak sesuai.', 403);
    }
    return;
  }
  assertLocalPasswordUser(user);
  if (!verifyPassword(String(req.body?.currentPassword || ''), user.password_salt, user.password_hash)) {
    throw new AppError('Password Super User tidak sesuai.', 401);
  }
}

function encryptedBackupBuffer(payload, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(password, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(payload)), { level: 9 });
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const wrapper = {
    format: 'KAS_KECIL_FULL_BACKUP', version: 1, algorithm: 'aes-256-gcm+scrypt+gzip',
    salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'),
    data: encrypted.toString('base64')
  };
  return Buffer.from(`KKBACKUP1\n${JSON.stringify(wrapper)}`);
}

function decryptedBackupPayload(buffer, password) {
  try {
    const text = buffer.toString('utf8');
    if (!text.startsWith('KKBACKUP1\n')) throw new Error('signature');
    const wrapper = JSON.parse(text.slice('KKBACKUP1\n'.length));
    if (wrapper.format !== 'KAS_KECIL_FULL_BACKUP' || Number(wrapper.version) !== 1) throw new Error('format');
    const key = crypto.scryptSync(password, Buffer.from(wrapper.salt, 'base64'), 32);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(wrapper.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(wrapper.tag, 'base64'));
    const compressed = Buffer.concat([decipher.update(Buffer.from(wrapper.data, 'base64')), decipher.final()]);
    return JSON.parse(zlib.gunzipSync(compressed).toString('utf8'));
  } catch {
    throw new AppError('File atau password backup tidak valid.');
  }
}

function uploadFilesForBackup() {
  if (!fs.existsSync(UPLOAD_DIR)) return [];
  return fs.readdirSync(UPLOAD_DIR, { withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => {
      const filePath = path.join(UPLOAD_DIR, entry.name);
      const stat = fs.statSync(filePath);
      return { name: entry.name, size: stat.size, data: fs.readFileSync(filePath).toString('base64') };
    });
}

function createFullBackupBuffer(password, actorId, purpose = 'export') {
  audit(actorId, purpose === 'export' ? 'EXPORT_FULL_BACKUP' : 'BACKUP_BEFORE_RESTORE', 'DATABASE', '', '', '',
    purpose === 'export' ? 'Export data lengkap dibuat' : 'Backup lengkap dibuat sebelum restore');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const snapshot = path.join(DATA_DIR, `full-backup-${crypto.randomUUID()}.sqlite`);
  try {
    db.exec('PRAGMA wal_checkpoint(PASSIVE)');
    db.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);
    const uploads = uploadFilesForBackup();
    const payload = {
      manifest: {
        format: 'KAS_KECIL_FULL_BACKUP', version: 1, appVersion: APP_VERSION, createdAt: nowIso(),
        purpose, uploadCount: uploads.length, databaseFile: 'kas-kecil.sqlite', containsSecurityPepper: true
      },
      database: fs.readFileSync(snapshot).toString('base64'),
      uploads,
      security: { appPepper: appPepperForBackup() }
    };
    return { buffer: encryptedBackupBuffer(payload, password), stamp, manifest: payload.manifest };
  } finally {
    try { if (fs.existsSync(snapshot)) fs.unlinkSync(snapshot); } catch (ignored) {}
  }
}

function validateRestorePayload(payload, stageDir) {
  if (payload?.manifest?.format !== 'KAS_KECIL_FULL_BACKUP' || !payload.database || !Array.isArray(payload.uploads) ||
      !payload.security?.appPepper || String(payload.security.appPepper).length < 16) {
    throw new AppError('Isi backup lengkap tidak valid.');
  }
  if (payload.uploads.length > 20000) throw new AppError('Jumlah lampiran dalam backup melebihi batas aman.');
  fs.mkdirSync(stageDir, { recursive: true });
  const candidateDb = path.join(stageDir, 'kas-kecil.sqlite');
  fs.writeFileSync(candidateDb, Buffer.from(payload.database, 'base64'));
  const candidate = new DatabaseSync(candidateDb, { readOnly: true });
  try {
    const result = candidate.prepare('PRAGMA quick_check').get();
    if (String(Object.values(result || {})[0] || '').toLowerCase() !== 'ok') throw new Error('quick-check');
    const required = new Set(['users', 'settings', 'audit_logs', 'transactions']);
    candidate.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().forEach(row => required.delete(row.name));
    if (required.size) throw new Error('schema');
  } catch {
    throw new AppError('Database di dalam backup rusak atau tidak kompatibel.');
  } finally { candidate.close(); }
  const uploadsDir = path.join(stageDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  let totalSize = 0;
  for (const file of payload.uploads) {
    const name = path.basename(String(file.name || ''));
    if (!name || name !== file.name) throw new AppError('Nama lampiran dalam backup tidak valid.');
    const data = Buffer.from(String(file.data || ''), 'base64');
    totalSize += data.length;
    if (totalSize > 500 * 1024 * 1024) throw new AppError('Total lampiran dalam backup melebihi 500 MB.');
    fs.writeFileSync(path.join(uploadsDir, name), data);
  }
  return { candidateDb, uploadsDir };
}

function prepareUploadRestore(stagedUploadsDir) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const swapName = `.restore-swap-${crypto.randomUUID()}`;
  const swapDir = path.join(UPLOAD_DIR, swapName);
  const nextDir = path.join(swapDir, 'next');
  const previousDir = path.join(swapDir, 'previous');
  fs.mkdirSync(nextDir, { recursive: true });
  fs.mkdirSync(previousDir, { recursive: true });

  for (const entry of fs.readdirSync(stagedUploadsDir, { withFileTypes: true })) {
    if (!entry.isFile()) throw new AppError('Isi lampiran dalam backup tidak valid.');
    fs.copyFileSync(path.join(stagedUploadsDir, entry.name), path.join(nextDir, entry.name));
  }

  let applied = false;
  const cleanupSwap = () => {
    try { fs.rmSync(swapDir, { recursive: true, force: true }); } catch (ignored) {}
  };
  const moveBackPrevious = () => {
    if (!fs.existsSync(previousDir)) return;
    for (const entry of fs.readdirSync(previousDir, { withFileTypes: true })) {
      const destination = path.join(UPLOAD_DIR, entry.name);
      if (fs.existsSync(destination)) fs.rmSync(destination, { recursive: true, force: true });
      fs.renameSync(path.join(previousDir, entry.name), destination);
    }
  };

  return {
    apply() {
      const originalNames = fs.readdirSync(UPLOAD_DIR).filter(name => name !== swapName);
      const replacementNames = fs.readdirSync(nextDir);
      const movedOriginal = [];
      const movedReplacement = [];
      try {
        for (const name of originalNames) {
          fs.renameSync(path.join(UPLOAD_DIR, name), path.join(previousDir, name));
          movedOriginal.push(name);
        }
        for (const name of replacementNames) {
          fs.renameSync(path.join(nextDir, name), path.join(UPLOAD_DIR, name));
          movedReplacement.push(name);
        }
        applied = true;
      } catch (error) {
        for (const name of movedReplacement.reverse()) {
          const installed = path.join(UPLOAD_DIR, name);
          if (fs.existsSync(installed)) fs.rmSync(installed, { recursive: true, force: true });
        }
        for (const name of movedOriginal.reverse()) {
          const previous = path.join(previousDir, name);
          if (fs.existsSync(previous)) fs.renameSync(previous, path.join(UPLOAD_DIR, name));
        }
        cleanupSwap();
        throw error;
      }
    },
    rollback() {
      if (!applied) {
        cleanupSwap();
        return;
      }
      for (const name of fs.readdirSync(UPLOAD_DIR).filter(name => name !== swapName)) {
        fs.rmSync(path.join(UPLOAD_DIR, name), { recursive: true, force: true });
      }
      moveBackPrevious();
      applied = false;
      cleanupSwap();
    },
    commit() {
      applied = false;
      cleanupSwap();
    }
  };
}

const fullBackupUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 250 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => callback(null, String(file.originalname || '').toLowerCase().endsWith('.kkbackup'))
});

app.post('/api/admin/full-backup/export', authMiddleware, requireSuperUser, superUserVerificationLimiter, (req, res, next) => {
  try {
    assertSuperUserVerification(req);
    const password = assertBackupPassword(req.body.backupPassword);
    const result = createFullBackupBuffer(password, req.auth.user.id, 'export');
    const fileName = `Kas_Kecil_Lengkap_${result.stamp}.kkbackup`;
    res.type('application/octet-stream');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(result.buffer);
  } catch (error) { next(error); }
});

app.post('/api/admin/full-backup/restore', authMiddleware, requireSuperUser, superUserVerificationLimiter, fullBackupUpload.single('backupFile'), asyncRoute(async (req, res) => {
  if (String(req.body.confirmation || '').trim().toUpperCase() !== 'PULIHKAN SELURUH DATA') {
    throw new AppError('Ketik PULIHKAN SELURUH DATA untuk mengonfirmasi restore.');
  }
  assertSuperUserVerification(req);
  const password = assertBackupPassword(req.body.backupPassword);
  if (!req.file?.buffer) throw new AppError('Pilih file backup lengkap berformat .kkbackup.');
  const payload = decryptedBackupPayload(req.file.buffer, password);
  const stageDir = path.join(DATA_DIR, `restore-${crypto.randomUUID()}`);
  const staged = validateRestorePayload(payload, stageDir);
  const uploadRestore = prepareUploadRestore(staged.uploadsDir);
  const current = createFullBackupBuffer(password, req.auth.user.id, 'before-restore');
  const beforeRestoreName = `kas-kecil-full-before-restore-${current.stamp}.kkbackup`;
  fs.writeFileSync(path.join(BACKUP_DIR, beforeRestoreName), current.buffer);

  const oldDatabase = `${DB_PATH}.pre-restore`;
  const previousPepper = fs.existsSync(RESTORED_PEPPER_PATH) ? fs.readFileSync(RESTORED_PEPPER_PATH) : null;
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.close();
    for (const file of [oldDatabase, `${DB_PATH}-wal`, `${DB_PATH}-shm`]) {
      try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (ignored) {}
    }
    if (fs.existsSync(DB_PATH)) fs.renameSync(DB_PATH, oldDatabase);
    fs.renameSync(staged.candidateDb, DB_PATH);
    uploadRestore.apply();
    installRestoredAppPepper(payload.security.appPepper);
    uploadRestore.commit();
    fs.rmSync(stageDir, { recursive: true, force: true });
    try { if (fs.existsSync(oldDatabase)) fs.unlinkSync(oldDatabase); } catch (ignored) {}
    res.json({ ok: true, restarting: true, restoredFrom: payload.manifest.createdAt, beforeRestoreBackup: beforeRestoreName });
    setTimeout(() => process.exit(0), 500);
  } catch (error) {
    try {
      uploadRestore.rollback();
      if (fs.existsSync(oldDatabase)) {
        if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);
        fs.renameSync(oldDatabase, DB_PATH);
      }
      if (previousPepper) fs.writeFileSync(RESTORED_PEPPER_PATH, previousPepper, { mode: 0o600 });
      else if (fs.existsSync(RESTORED_PEPPER_PATH)) fs.unlinkSync(RESTORED_PEPPER_PATH);
    } catch (ignored) {}
    setTimeout(() => process.exit(1), 500);
    throw error;
  }
}));

app.get('/api/admin/database/backups', authMiddleware, requireSuperUser, (_req, res) => {
  res.json({ backups: listDatabaseBackups().map(backupPublic) });
});

app.post('/api/admin/database/backups', authMiddleware, requireSuperUser, asyncRoute(async (req, res) => {
  const destination = await backupDatabase('manual');
  const record = listDatabaseBackups().find(item => item.fileName === path.basename(destination));
  audit(req.auth.user.id, 'CREATE_BACKUP', 'DATABASE', path.basename(destination), '', '', 'Super User membuat backup manual');
  res.status(201).json({ ok: true, backup: record ? backupPublic(record) : { fileName: path.basename(destination) } });
}));

app.get('/api/admin/database/backups/:fileName', authMiddleware, requireSuperUser, (req, res, next) => {
  const fileName = path.basename(String(req.params.fileName || ''));
  if (!/^kas-kecil-.*\.sqlite$/.test(fileName)) return next(new AppError('File backup tidak valid.', 400));
  const record = listDatabaseBackups().find(item => item.fileName === fileName);
  if (!record || path.dirname(path.resolve(record.filePath)) !== path.resolve(BACKUP_DIR)) return next(new AppError('File backup tidak ditemukan.', 404));
  audit(req.auth.user.id, 'DOWNLOAD_BACKUP', 'DATABASE', fileName, '', '', 'Backup database diunduh');
  res.download(record.filePath, fileName, error => {
    if (error && !res.headersSent) next(error);
  });
});

app.post('/api/admin/database/clear', authMiddleware, requireSuperUser, superUserVerificationLimiter, asyncRoute(async (req, res) => {
  if (String(req.body.confirmation || '').trim().toUpperCase() !== 'HAPUS DATA TRANSAKSI') {
    throw new AppError('Ketik HAPUS DATA TRANSAKSI untuk mengonfirmasi reset.');
  }
  assertSuperUserVerification(req);

  const tableOrder = [
    'request_idempotency', 'approval_requests', 'approvals', 'transaction_corrections', 'umo_allocations',
    'ledger_entries', 'cash_transfers', 'delegation_movements', 'operational_advances', 'transactions', 'sequences',
    'owner_cash_budget_allocations', 'owner_cash_budgets', 'cash_budget_modes', 'owner_accounting_periods',
    'cash_budget_allocations', 'cash_budgets', 'period_balances', 'accounting_periods', 'audit_logs'
  ];
  const destination = await backupDatabase('before-clear');
  const cleared = Object.fromEntries(tableOrder.map(table => [table, Number(db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get().total)]));
  const clearOperationalData = db.transaction(() => {
    for (const table of tableOrder) db.prepare(`DELETE FROM ${table}`).run();
    db.prepare("UPDATE settings SET value='',updated_by=?,updated_at=? WHERE key='LAST_TRANSACTION_DATE'").run(req.auth.user.id, nowIso());
    db.prepare("UPDATE settings SET value='0',updated_by=?,updated_at=? WHERE key='LAST_TRANSACTION_SEQUENCE'").run(req.auth.user.id, nowIso());
  });
  clearOperationalData();
  ensureAccountingPeriod(req.auth.user.id);
  const recordCount = Object.values(cleared).reduce((sum, count) => sum + count, 0);
  audit(req.auth.user.id, 'CLEAR_DATABASE', 'DATABASE', path.basename(destination), cleared, { recordCount: 0 }, 'Data transaksi direset setelah backup otomatis');
  const record = listDatabaseBackups().find(item => item.fileName === path.basename(destination));
  res.json({ ok: true, backup: record ? backupPublic(record) : { fileName: path.basename(destination) }, cleared, recordCount });
}));

app.get('/api/audit', authMiddleware, requirePermission('audit.view'), (req, res, next) => {
  if (req.auth.user.role === 'SPV') return next(new AppError('Audit global hanya tersedia untuk Super User.', 403));
  const limit = Math.min(Math.max(Number(req.query.limit || 200), 1), 500);
  const rows = db.prepare(`SELECT l.*, u.name AS user_name FROM audit_logs l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.timestamp DESC LIMIT ?`).all(limit);
  res.json({ rows });
});

// ---------- Reports ----------

app.get('/api/reports/account-summary.:format', authMiddleware, requirePermission('account_summary.export'), asyncRoute(async (req, res) => {
  const format = String(req.params.format).toLowerCase();
  if (!['xlsx', 'pdf'].includes(format)) throw new AppError('Format laporan tidak didukung.', 404);
  const data = queryAccountSummary(req, req.query);
  const stamp = localToday().replace(/-/g, '');
  const period = data.startDate || data.endDate
    ? `${data.startDate || 'awal'} s.d. ${data.endDate || 'sekarang'}`
    : 'Seluruh periode';
  audit(req.auth.user.id, `EXPORT_ACCOUNT_SUMMARY_${format.toUpperCase()}`, 'ACCOUNT', data.accountId || 'ALL', '', { count: data.rows.length, period }, 'Export rekap dana per akun');

  if (format === 'xlsx') {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = getSetting('COMPANY_NAME', DEFAULT_COMPANY_NAME);
    const coaSheet = workbook.addWorksheet('Rekap per COA', { views: [{ state: 'frozen', ySplit: 1 }] });
    coaSheet.columns = [
      { header: 'Nomor COA', key: 'coaNumber', width: 18 },
      { header: 'Nama Akun COA', key: 'coaName', width: 34 },
      { header: 'Akun Kas Terhubung', key: 'linkedAccounts', width: 48 },
      { header: 'Jumlah Akun Kas', key: 'accountCount', width: 18 },
      { header: 'Jumlah Transaksi', key: 'transactionCount', width: 18 },
      { header: 'Dana Masuk', key: 'totalIn', width: 18 },
      { header: 'Dana Keluar', key: 'totalOut', width: 18 },
      { header: 'Penyesuaian', key: 'totalAdjustment', width: 18 },
      { header: 'Neto', key: 'netAmount', width: 18 }
    ];
    data.coaRows.forEach(row => coaSheet.addRow({
      ...row,
      linkedAccounts: row.accounts.map(account => account.accountCode + ' — ' + account.accountName).join('; ')
    }));
    const coaTotalRow = coaSheet.addRow({ coaNumber: 'TOTAL', coaName: period, ...data.totals });
    coaSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    coaSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2747' } };
    coaTotalRow.font = { bold: true };
    coaTotalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF2FF' } };
    ['totalIn', 'totalOut', 'totalAdjustment', 'netAmount'].forEach(key => { coaSheet.getColumn(key).numFmt = 'Rp #,##0;[Red]-Rp #,##0'; });

    const sheet = workbook.addWorksheet('Rincian Akun Kas', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [
      { header: 'Nomor COA', key: 'coaNumber', width: 18 },
      { header: 'Nama Akun COA', key: 'coaName', width: 30 },
      { header: 'Kode Akun Kas', key: 'accountCode', width: 18 },
      { header: 'Nama Akun Kas', key: 'accountName', width: 30 },
      { header: 'Cakupan', key: 'transactionScope', width: 15 },
      { header: 'Status Akun', key: 'accountStatus', width: 14 },
      { header: 'Jumlah Transaksi', key: 'transactionCount', width: 18 },
      { header: 'Dana Masuk', key: 'totalIn', width: 18 },
      { header: 'Dana Keluar', key: 'totalOut', width: 18 },
      { header: 'Penyesuaian', key: 'totalAdjustment', width: 18 },
      { header: 'Neto', key: 'netAmount', width: 18 }
    ];
    data.rows.forEach(row => sheet.addRow({ ...row, coaNumber: row.coaNumber || 'BELUM DIPETAKAN', accountStatus: row.active ? 'Aktif' : 'Nonaktif' }));
    const totalRow = sheet.addRow({ coaNumber: 'TOTAL', accountName: period, ...data.totals });
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2747' } };
    totalRow.font = { bold: true };
    totalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF2FF' } };
    ['totalIn', 'totalOut', 'totalAdjustment', 'netAmount'].forEach(key => { sheet.getColumn(key).numFmt = 'Rp #,##0;[Red]-Rp #,##0'; });
    res.attachment(`Rekap_Dana_Akun_${stamp}.xlsx`);
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    await workbook.xlsx.write(res); return res.end();
  }

  res.attachment(`Rekap_Dana_Akun_${stamp}.pdf`); res.type('application/pdf');
  const doc = new PDFDocument({ size: 'A4', margin: 34, layout: 'landscape' }); doc.pipe(res);
  doc.fontSize(17).fillColor('#0f2747').text('Rekap Dana per COA dan Akun Kas');
  doc.fontSize(9).fillColor('#64748b').text(`${getSetting('COMPANY_NAME', DEFAULT_COMPANY_NAME)} | Periode: ${period}`); doc.moveDown();
  doc.fontSize(11).fillColor('#0f2747').text('Ringkasan per COA'); doc.moveDown(0.3);
  for (const row of data.coaRows) {
    if (doc.y > 515) doc.addPage();
    const linked = row.accounts.map(account => account.accountCode).join(', ') || '-';
    doc.fontSize(8).fillColor('#172033').font('Helvetica-Bold').text(`${row.coaNumber} — ${row.coaName}`);
    doc.font('Helvetica').fontSize(7.3).fillColor('#64748b').text(`Akun kas: ${linked} | Transaksi: ${row.transactionCount} | Masuk: Rp ${row.totalIn.toLocaleString('id-ID')} | Keluar: Rp ${row.totalOut.toLocaleString('id-ID')} | Neto: Rp ${row.netAmount.toLocaleString('id-ID')}`);
    doc.moveDown(0.45);
  }
  doc.addPage();
  doc.fontSize(11).fillColor('#0f2747').font('Helvetica-Bold').text('Rincian per Akun Kas'); doc.moveDown(0.5);
  const columns = [34, 130, 285, 350, 405, 500, 592, 684];
  const widths = columns.map((x, index) => (columns[index + 1] || 807) - x - 5);
  const headers = ['COA', 'Akun Kas', 'Cakupan', 'Jml.', 'Masuk', 'Keluar', 'Penyesuaian', 'Neto'];
  const rupiah = amount => `Rp ${Number(amount).toLocaleString('id-ID')}`;
  const drawHeader = () => {
    const top = doc.y;
    doc.rect(34, top, 773, 20).fill('#0f2747');
    headers.forEach((label, index) => doc.fontSize(7.5).fillColor('#ffffff').text(label, columns[index], top + 6, { width: widths[index] }));
    doc.y = top + 25;
  };
  drawHeader();
  const reportRows = [...data.rows, { accountCode: 'TOTAL', accountName: period, transactionScope: '', ...data.totals, total: true }];
  for (const row of reportRows) {
    if (doc.y > 535) { doc.addPage(); drawHeader(); }
    const y = doc.y;
    const values = [row.total ? row.accountCode : (row.coaNumber || 'BELUM DIPETAKAN'), row.total ? row.accountName : `${row.accountCode} — ${row.accountName}`, row.transactionScope, row.transactionCount, rupiah(row.totalIn), rupiah(row.totalOut), rupiah(row.totalAdjustment), rupiah(row.netAmount)];
    if (row.total) doc.rect(34, y - 3, 773, 23).fill('#eaf2ff');
    values.forEach((value, index) => doc.fontSize(7.3).fillColor('#172033').font(row.total ? 'Helvetica-Bold' : 'Helvetica').text(String(value ?? ''), columns[index], y, { width: widths[index], height: 18, ellipsis: true }));
    doc.y = y + 23;
  }
  doc.end();
}));

app.get('/api/reports/mutations.:format', authMiddleware, asyncRoute(async (req, res) => {
  const format = String(req.params.format).toLowerCase();
  if (!['xlsx', 'pdf'].includes(format)) throw new AppError('Format laporan tidak didukung.', 404);
  const data = queryMutations(req, req.query);
  const rows = [...data.rows].reverse();
  const stamp = localToday().replace(/-/g, '');
  audit(req.auth.user.id, `EXPORT_MUTATIONS_${format.toUpperCase()}`, 'LEDGER', '', '', { count: rows.length }, 'Export mutasi kas');
  if (format === 'xlsx') {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = getSetting('COMPANY_NAME', DEFAULT_COMPANY_NAME);
    const sheet = workbook.addWorksheet('Mutasi Kas', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [
      { header: 'Tanggal', key: 'entryDate', width: 13 }, { header: 'No. Referensi', key: 'referenceNo', width: 23 },
      { header: 'Pengguna', key: 'userName', width: 22 }, { header: 'Sumber', key: 'sourceType', width: 20 },
      { header: 'Akun Kas', key: 'accountName', width: 22 }, { header: 'Nomor COA', key: 'coaNumber', width: 16 },
      { header: 'Nama Akun COA', key: 'coaName', width: 28 }, { header: 'Keterangan', key: 'description', width: 38 },
      { header: 'Masuk', key: 'incoming', width: 16 }, { header: 'Keluar', key: 'outgoing', width: 16 },
      { header: 'Saldo', key: 'balanceAfter', width: 18 }
    ];
    rows.forEach(row => sheet.addRow({ ...row, incoming: row.direction === 'IN' ? row.amount : 0, outgoing: row.direction === 'OUT' ? row.amount : 0 }));
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2747' } };
    ['incoming','outgoing','balanceAfter'].forEach(key => { sheet.getColumn(key).numFmt = 'Rp #,##0'; });
    res.attachment(`Mutasi_Kas_${stamp}.xlsx`);
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    await workbook.xlsx.write(res); return res.end();
  }
  res.attachment(`Mutasi_Kas_${stamp}.pdf`); res.type('application/pdf');
  const doc = new PDFDocument({ size: 'A4', margin: 34, layout: 'landscape' }); doc.pipe(res);
  doc.fontSize(17).fillColor('#0f2747').text('Mutasi Kas Per Pengguna');
  doc.fontSize(9).fillColor('#64748b').text(getSetting('COMPANY_NAME', DEFAULT_COMPANY_NAME)); doc.moveDown();
  for (const row of rows) {
    if (doc.y > 530) doc.addPage();
    doc.fontSize(8).fillColor('#172033').text(`${row.entryDate}  ${row.referenceNo}  ${row.userName}`, { continued: false });
    doc.fontSize(7.5).fillColor('#64748b').text(`${row.description}${row.coaNumber ? ` | COA: ${row.coaNumber} — ${row.coaName}` : ''} | Masuk: ${row.direction === 'IN' ? `Rp ${row.amount.toLocaleString('id-ID')}` : '-'} | Keluar: ${row.direction === 'OUT' ? `Rp ${row.amount.toLocaleString('id-ID')}` : '-'} | Saldo: Rp ${row.balanceAfter.toLocaleString('id-ID')}`);
    doc.moveDown(0.5);
  }
  doc.end();
}));

app.get('/api/reports/ledger.:format', authMiddleware, asyncRoute(async (req, res) => {
  const format = String(req.params.format).toLowerCase();
  if (!['xlsx', 'pdf'].includes(format)) throw new AppError('Format laporan tidak didukung.', 404);
  const rows = queryLedger(req, req.query, 5000, true);
  const stamp = localToday().replace(/-/g, '');
  audit(req.auth.user.id, `EXPORT_${format.toUpperCase()}`, 'TRANSACTION', '', '', { count: rows.length }, 'Export buku kas');

  if (format === 'xlsx') {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = getSetting('COMPANY_NAME', DEFAULT_COMPANY_NAME);
    const sheet = workbook.addWorksheet('Buku Kas', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [
      { header: 'No. Transaksi', key: 'transactionNo', width: 22 },
      { header: 'Tanggal', key: 'transactionDate', width: 13 },
      { header: 'Jenis', key: 'type', width: 13 },
      { header: 'Kode Akun Kas', key: 'accountCode', width: 18 },
      { header: 'Nama Akun Kas', key: 'accountName', width: 22 },
      { header: 'Nomor COA', key: 'coaNumber', width: 16 },
      { header: 'Nama Akun COA', key: 'coaName', width: 26 },
      { header: 'Nominal', key: 'amount', width: 16 },
      { header: 'Status', key: 'status', width: 13 },
      { header: 'Pihak Terkait', key: 'counterparty', width: 22 },
      { header: 'Keterangan', key: 'description', width: 38 },
      { header: 'Pemilik Kas', key: 'createdByName', width: 20 },
      { header: 'Penginput', key: 'enteredByName', width: 23 },
      { header: 'Disetujui Oleh', key: 'approvedByName', width: 20 }
    ];
    rows.forEach(row => sheet.addRow(row));
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
    sheet.getColumn('amount').numFmt = 'Rp #,##0';
    res.attachment(`Buku_Kas_${stamp}.xlsx`);
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    await workbook.xlsx.write(res);
    return res.end();
  }

  res.attachment(`Buku_Kas_${stamp}.pdf`);
  res.type('application/pdf');
  const doc = new PDFDocument({ size: 'A4', margin: 36, layout: 'landscape' });
  doc.pipe(res);
  doc.fontSize(17).fillColor('#0f2747').text('Buku Kas Kecil');
  doc.fontSize(9).fillColor('#64748b').text(getSetting('COMPANY_NAME', DEFAULT_COMPANY_NAME));
  doc.moveDown();
  const columns = [36, 150, 220, 310, 430, 505, 575, 660];
  const drawHeader = () => {
    doc.fontSize(8).fillColor('#ffffff').rect(36, doc.y, 735, 18).fill('#1d4ed8');
    const y = doc.y + 5;
    ['No.', 'Tanggal', 'Jenis', 'Akun', 'Nominal', 'Status', 'User', 'Keterangan'].forEach((label, i) => doc.fillColor('#ffffff').text(label, columns[i], y, { width: (columns[i + 1] || 771) - columns[i] - 5 }));
    doc.y = y + 18;
  };
  drawHeader();
  for (const row of rows) {
    if (doc.y > 535) { doc.addPage(); drawHeader(); }
    const y = doc.y;
    const values = [row.transactionNo, row.transactionDate, row.type, `${row.accountCode || ''} ${row.accountName || ''}${row.coaNumber ? ` | COA ${row.coaNumber}` : ''}`, `Rp ${Number(row.amount).toLocaleString('id-ID')}`, row.status,
      row.delegated ? `${row.createdByName} / ${row.enteredByName}` : row.createdByName, row.description];
    values.forEach((value, i) => doc.fontSize(7.5).fillColor('#172033').text(String(value || ''), columns[i], y, { width: (columns[i + 1] || 771) - columns[i] - 5, height: 24, ellipsis: true }));
    doc.moveTo(36, y + 27).lineTo(771, y + 27).strokeColor('#d8e0ea').stroke();
    doc.y = y + 31;
  }
  doc.end();
}));

// ---------- Static SPA & errors ----------

const publicDir = path.join(__dirname, '..', 'public');
app.use(express.static(publicDir, {
  etag: true,
  cacheControl: false,
  setHeaders: (res, filePath) => {
    const isShell = path.basename(filePath) === 'index.html';
    res.setHeader('Cache-Control', isShell ? 'no-store' : 'no-cache, must-revalidate');
  }
}));
app.use('/api', (_req, _res, next) => next(new AppError('Endpoint tidak ditemukan.', 404)));
app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(publicDir, 'index.html')));

app.use((error, req, res, _next) => {
  if (!req.transactionUploadsCommitted) cleanupRequestUploads(req);
  const status = Number(error.status || (error instanceof multer.MulterError ? 400 : 500));
  const message = error.code === 'LIMIT_FILE_SIZE'
    ? (error.field === 'logo' ? 'Ukuran logo melebihi batas 2 MB.' : `Ukuran bukti melebihi batas ${getSetting('MAX_UPLOAD_MB', 5)} MB.`)
    : (error.code === 'LIMIT_UNEXPECTED_FILE' && error.field === 'receipt' && req.path === '/api/transactions'
      ? `Maksimal ${MAX_TRANSACTION_RECEIPTS} lampiran bukti per transaksi.`
      : (status >= 500 ? 'Terjadi kesalahan pada server.' : error.message));
  if (status >= 500) console.error(error);
  res.status(status).json({ error: message });
});

cron.schedule('30 2 * * *', async () => {
  try { cleanupExpiredSessions(); await backupDatabase(); }
  catch (error) { console.error('Backup gagal:', error); }
}, { timezone: APP_TIMEZONE() });

app.listen(PORT, '0.0.0.0', () => {
  if (appPepperForBackup() === 'change-this-pepper-before-production') {
    console.warn('PERINGATAN: APP_PEPPER belum diubah. Atur secret yang kuat sebelum digunakan.');
  }
  console.log(`Aplikasi Kas Kecil berjalan di port ${PORT}`);
});

module.exports = { app, dashboardData, queryLedger, resolveLedgerScope };
