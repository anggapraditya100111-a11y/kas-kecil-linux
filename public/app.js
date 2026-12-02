const approvalToken = new URLSearchParams(location.search).get('approval') || '';
const state = {
  user: null,
  permissions: new Set(),
  config: {},
  accounts: [],
  approvalCount: 0,
  currentPage: '',
  openGroups: new Set(),
  loadingCount: 0,
  userOptions: [],
  budget: null,
  openPeriod: null,
  umoCanManage: false,
  pendingCorrectionTransactionId: '',
  pendingCorrectionReason: '',
  pendingTransactionType: '',
  mobileActivityRows: [],
  loginMode: 'LOCAL',
  delegationCanTransact: false,
  delegationReviewCount: 0,
  accessPopup: null
};

const pages = [
  { id: 'delegate-home', label: 'Kas Delegasi Saya', group: 'Utama', any: ['delegates.self'] },
  { id: 'dashboard', label: 'Dashboard', group: 'Utama', any: ['dashboard.view'] },
  { id: 'budget', label: 'Pagu Kas', group: 'Utama', any: ['budgets.view'] },
  { id: 'transaction', label: 'Input Transaksi', group: 'Utama', any: ['transactions.create'] },
  { id: 'ledger', label: 'Buku Kas', group: 'Utama', any: ['ledger.view_self', 'ledger.view_all'] },
  { id: 'transfers', label: 'Transfer Kas', group: 'Utama', any: ['transfers.create', 'transfers.view_self', 'transfers.view_all'] },
  { id: 'delegate-staff', label: 'Kas Delegasi', group: 'Utama', any: ['delegates.own'] },
  { id: 'delegate-admin', label: 'User Delegasi', group: 'Administrasi', any: ['delegates.manage'] },
  { id: 'umo', label: 'Uang Muka Operasional', group: 'Utama', any: ['umo.create', 'umo.view_self', 'umo.view_all'] },
  { id: 'corrections', label: 'Koreksi Transaksi', group: 'Utama', any: ['corrections.create', 'corrections.view_all'] },
  { id: 'approval', label: 'Approval', group: 'Utama', any: ['approvals.view'], badge: true },
  { id: 'mutations', label: 'Mutasi Kas', group: 'Laporan', any: ['mutations.view_self', 'mutations.view_all'] },
  { id: 'activity', label: 'Aktivitas', group: 'Mobile', any: ['ledger.view_self', 'ledger.view_all', 'approvals.view'], mobileOnly: true },
  { id: 'account-summary', label: 'Rekap Dana per COA & Akun', group: 'Laporan', any: ['account_summary.view'] },
  { id: 'account-comparison', label: 'Perbandingan Dana per Akun', group: 'Laporan', any: ['account_comparison.view'] },
  { id: 'account-list', label: 'Daftar Akun', group: 'Laporan', any: ['accounts.view'] },
  { id: 'users', label: 'Pengguna', group: 'Super User', any: ['users.manage'] },
  { id: 'access', label: 'Hak Akses', group: 'Super User', any: ['permissions.manage'] },
  { id: 'coa', label: 'Master COA', group: 'Super User', any: ['accounts.manage'] },
  { id: 'accounts', label: 'Akun Kas', group: 'Super User', any: ['accounts.manage'] },
  { id: 'settings', label: 'Pengaturan', group: 'Super User', any: ['settings.manage'] },
  { id: 'database', label: 'Pemeliharaan Data', group: 'Super User', any: ['database.manage'] },
  { id: 'audit', label: 'Audit Log', group: 'Super User', any: ['audit.view'] },
  { id: 'profile', label: 'Keamanan Akun', group: 'Akun', always: true },
  { id: 'help', label: 'Help', group: 'Akun', always: true }
];

document.addEventListener('DOMContentLoaded', init);
document.getElementById('login-form').addEventListener('submit', login);
document.getElementById('access-login-button')?.addEventListener('click', startAccessLogin);
document.getElementById('personal-login-toggle').addEventListener('click', togglePersonalLogin);
document.getElementById('logout-button').addEventListener('click', openLogoutChoices);
document.getElementById('modal-close').addEventListener('click', closeModal);
document.getElementById('modal').addEventListener('click', event => { if (event.target.id === 'modal') closeModal(); });
document.getElementById('menu-toggle').addEventListener('click', () => document.body.classList.toggle('nav-open'));
document.getElementById('nav-backdrop').addEventListener('click', closeMobileNavigation);
document.querySelectorAll('[data-mobile-page]').forEach(button => button.addEventListener('click', () => openPage(button.dataset.mobilePage)));
document.getElementById('mobile-transaction-button')?.addEventListener('click', openMobileTransactionChooser);
document.getElementById('mobile-activity-shortcut')?.addEventListener('click', () => allowedPage('activity') ? openPage('activity') : toast('Menu aktivitas tidak tersedia untuk akun ini.', true));
document.getElementById('mobile-profile-shortcut')?.addEventListener('click', () => openPage('profile'));
document.querySelectorAll('.theme-toggle').forEach(button => button.addEventListener('click', toggleTheme));
document.addEventListener('input', event => {
  if (event.target.matches('.money-input')) event.target.value = formatMoneyInput(event.target.value);
});
window.addEventListener('message', handleAccessMessage);

async function init() {
  applySavedTheme();
  setLoading(true);
  try {
    await loadPublicConfig();
    if (approvalToken) {
      showPublicApproval();
      await renderPublicApproval();
      return;
    }
    const redirected = await completeRedirectedAccessHandoff();
    await bootstrap();
    showApp();
    const target = approvalToken && allowedPage('approval') ? 'approval' : firstAllowedPage();
    await openPage(target);
    if (redirected) {
      toast('Login AXINDO ID berhasil.');
      setTimeout(() => { try { window.close(); } catch {} }, 400);
    }
  } catch (error) {
    if (error.status !== 401) toast(error.message, true);
    if (!approvalToken) showLogin();
  } finally { setLoading(false); }
}

async function renderPublicApproval() {
  const page = document.getElementById('public-approval-page');
  const url = `/api/public/approvals/${encodeURIComponent(approvalToken)}`;
  let row;
  try { row = await api(url); }
  catch (error) {
    if (error.status !== 401) {
      page.innerHTML = `<div class="card"><h2>Detail Approval</h2><p>${escapeHtml(error.message)}</p></div>`;
      return;
    }
    page.innerHTML = `<div class="card approval-pin-card"><h2>Buka Detail Approval</h2>
      <p>Masukkan PIN Approval SPV yang ditugaskan atau Super User untuk melihat pengajuan dan bukti.</p>
      <form id="approval-unlock"><div class="field"><label for="unlock-pin">PIN Approval</label>
      <input id="unlock-pin" type="password" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" required></div>
      <button class="btn btn-primary" type="submit">Lihat Pengajuan</button></form></div>`;
    document.getElementById('approval-unlock').addEventListener('submit', async event => {
      event.preventDefault(); setLoading(true);
      try {
        await api(url + '/unlock', { method: 'POST', body: { pin: value('unlock-pin') } });
        await renderPublicApproval();
      } catch (unlockError) { toast(unlockError.message, true); } finally { setLoading(false); }
    });
    return;
  }
  const unavailable = row.decision !== 'PENDING';
  const receipt = row.receipts?.length > 1 ? receiptGallery(row.receipts) : row.receiptUrl
    ? (String(row.receiptMime).startsWith('image/')
      ? `<div class="public-receipt"><img src="${escapeHtml(row.receiptUrl)}" alt="Bukti transaksi"></div>`
      : `<div class="public-receipt"><iframe src="${escapeHtml(row.receiptUrl)}" title="Bukti transaksi"></iframe><a class="btn btn-ghost" href="${escapeHtml(row.receiptUrl)}" target="_blank" rel="noopener">Buka bukti</a></div>`)
    : '<div class="notice warn">Transaksi ini tidak memiliki bukti yang dapat ditampilkan.</div>';
  const underlying = row.underlyingUrl
    ? (String(row.underlyingMime).startsWith('image/')
      ? `<div class="public-receipt"><img src="${escapeHtml(row.underlyingUrl)}" alt="Underlying document"></div>`
      : `<div class="public-receipt"><iframe src="${escapeHtml(row.underlyingUrl)}" title="Underlying document"></iframe><a class="btn btn-ghost" href="${escapeHtml(row.underlyingUrl)}" target="_blank" rel="noopener">Buka underlying document</a></div>`)
    : '<div class="notice warn">Tidak ada underlying document.</div>';
  page.innerHTML = `
    <div class="page-head"><div><h2>${escapeHtml(row.title || 'Detail Approval')}</h2><p>${escapeHtml(row.referenceNo || row.transactionNo)}</p></div>${statusHtml(row.decision)}</div>
    ${row.decision !== 'PENDING' ? `<div class="notice success">Approval sudah diproses dengan keputusan <strong>${escapeHtml(row.decision)}</strong>.</div>` : ''}
    <div class="card approval-detail-card">
      <div class="grid-3"><div><span class="muted">Tanggal</span><h3>${escapeHtml(row.transactionDate || '-')}</h3></div>
      <div><span class="muted">Akun/Alur</span><h3>${escapeHtml(row.accountName || '-')}</h3></div>
      <div><span class="muted">Nominal</span><h3>${money(row.amount)}</h3></div></div>
      <div class="detail-list"><p><strong>Dibuat oleh:</strong> ${escapeHtml(row.createdByName || '-')}</p>
      ${row.delegated ? `<p><strong>Dicatat oleh:</strong> ${escapeHtml(row.enteredByName)} (user delegasi)</p>` : ''}
      <p><strong>Pihak terkait:</strong> ${escapeHtml(row.counterparty || '-')}</p>
      ${row.dueDate ? `<p><strong>Batas pertanggungjawaban:</strong> ${escapeHtml(row.dueDate)}</p>` : ''}
      <p><strong>Keterangan:</strong><br>${escapeHtml(row.description || '-')}</p></div>
      ${expenseApprovalDetails(row.expenseApproval)}
      <h3>Bukti transaksi</h3>${receipt}
      ${row.entityType === 'TRANSACTION' ? `<h3 style="margin-top:18px">Underlying document</h3>${underlying}` : ''}
    </div>
    ${unavailable ? '' : `<div class="card approval-pin-card"><h3>Keputusan SPV</h3><p class="muted">Masukkan PIN approval 8 digit. Identitas approver akan dikenali dari PIN tersebut.</p>
      <div class="field"><label for="public-pin">PIN approval</label><input id="public-pin" type="password" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" autocomplete="one-time-code" placeholder="8 digit" required></div>
      <div class="field"><label for="public-note">Catatan/alasan penolakan</label><textarea id="public-note" maxlength="500" placeholder="Wajib diisi jika transaksi ditolak"></textarea></div>
      <div class="actions"><button class="btn btn-success" data-public-decision="APPROVED">Setujui</button><button class="btn btn-danger" data-public-decision="REJECTED">Tolak</button></div></div>`}`;
  document.querySelectorAll('[data-public-decision]').forEach(button => button.addEventListener('click', () => decidePublicApproval(button.dataset.publicDecision)));
}

async function decidePublicApproval(decision) {
  const pin = value('public-pin');
  const note = value('public-note');
  if (!/^\d{8}$/.test(pin)) return toast('PIN harus terdiri dari tepat 8 digit.', true);
  if (decision === 'REJECTED' && !note) return toast('Alasan penolakan wajib diisi.', true);
  setLoading(true);
  try {
    const result = await api(`/api/public/approvals/${encodeURIComponent(approvalToken)}/decision`, { method: 'POST', body: { pin, decision, note } });
    toast(`${result.referenceNo} diproses oleh ${result.approvedByName}.`);
    await renderPublicApproval();
  } catch (error) { toast(error.message, true); }
  finally { setLoading(false); }
}

const WRITE_REQUEST_TIMEOUT_MS = 45000;

function createRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `web-${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

function beginFinancialSubmit(form, label = 'Sedang menyimpan…') {
  if (!form || form.dataset.submitting === 'true') return null;
  form.dataset.submitting = 'true';
  form.dataset.requestId ||= createRequestId();
  if (!form.dataset.requestIdResetBound) {
    const resetRequestId = () => {
      if (form.dataset.submitting !== 'true') delete form.dataset.requestId;
    };
    form.addEventListener('input', resetRequestId);
    form.addEventListener('change', resetRequestId);
    form.dataset.requestIdResetBound = 'true';
  }
  const button = form.querySelector('button[type="submit"]');
  const originalHtml = button?.innerHTML || '';
  if (button) {
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = label;
  }
  return { form, button, originalHtml, requestId: form.dataset.requestId };
}

function finishFinancialSubmit(submission, { success = false, error = null } = {}) {
  if (!submission) return;
  const definiteClientFailure = Number(error?.status || 0) >= 400 && Number(error?.status || 0) < 500;
  if (success || definiteClientFailure) delete submission.form.dataset.requestId;
  delete submission.form.dataset.submitting;
  if (submission.button) {
    submission.button.disabled = false;
    submission.button.removeAttribute('aria-busy');
    submission.button.innerHTML = submission.originalHtml;
  }
}

function financialRequestOptions(submission) {
  return {
    headers: { 'Idempotency-Key': submission.requestId },
    timeoutMs: WRITE_REQUEST_TIMEOUT_MS
  };
}

function financialSubmitError(error) {
  if (error?.indeterminate) {
    return 'Koneksi terputus atau terlalu lama. Status penyimpanan belum dapat dipastikan. Periksa Aktivitas/Mutasi atau tekan Simpan lagi tanpa mengubah data; sistem tidak akan membuat transaksi ganda.';
  }
  return error?.message || 'Permintaan gagal.';
}

function refreshAfterFinancialSave() {
  void bootstrap().catch(() => toast('Data sudah tersimpan, tetapi ringkasan belum berhasil diperbarui. Silakan muat ulang halaman.', true));
}

async function api(url, options = {}) {
  const request = { method: options.method || 'GET', headers: { ...(options.headers || {}) }, credentials: 'same-origin' };
  if (options.body instanceof FormData) request.body = options.body;
  else if (options.body !== undefined) {
    request.headers['Content-Type'] = 'application/json';
    request.body = JSON.stringify(options.body);
  }

  let timeoutId;
  if (Number(options.timeoutMs) > 0 && !options.signal) {
    const controller = new AbortController();
    request.signal = controller.signal;
    timeoutId = setTimeout(() => controller.abort(), Number(options.timeoutMs));
  } else if (options.signal) {
    request.signal = options.signal;
  }

  try {
    const response = await fetch(url, request);
    const type = response.headers.get('content-type') || '';
    const payload = type.includes('application/json') ? await response.json() : await response.text();
    if (!response.ok) {
      const error = new Error(payload && payload.error ? payload.error : `Permintaan gagal (${response.status}).`);
      error.status = response.status;
      if (response.status === 401 && !approvalToken) showLogin();
      throw error;
    }
    return payload;
  } catch (error) {
    if (error?.status) throw error;
    const connectionError = new Error('Koneksi terputus atau waktu tunggu habis.');
    connectionError.indeterminate = true;
    connectionError.cause = error;
    throw connectionError;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

async function apiBlob(url, options = {}) {
  const request = { method: options.method || 'GET', headers: { ...(options.headers || {}) }, credentials: 'same-origin' };
  if (options.body instanceof FormData) request.body = options.body;
  else if (options.body !== undefined) { request.headers['Content-Type'] = 'application/json'; request.body = JSON.stringify(options.body); }
  const response = await fetch(url, request);
  if (!response.ok) {
    let message = 'File gagal dibuat.';
    try { message = (await response.json()).error || message; } catch {}
    throw new Error(message);
  }
  return { blob: await response.blob(), disposition: response.headers.get('content-disposition') || '' };
}

function isAccessUser(user = state.user) {
  return (user?.authSource || user?.auth_source) === 'ACCESS';
}

function configureAccessLogin(auth = {}) {
  const enabled = Boolean(auth.accessHandoffEnabled);
  const ready = Boolean(auth.accessHandoffReady);
  document.getElementById('access-login-area')?.classList.toggle('hidden', !enabled);
  const accessButton = document.getElementById('access-login-button');
  if (accessButton) accessButton.disabled = !ready;
  const status = document.getElementById('access-login-status');
  if (status) status.textContent = ready
    ? `Login aman melalui ${new URL(auth.accessPortalUrl || 'https://akses.axindo.my.id').hostname}.`
    : 'Koneksi AXINDO Access belum aktif pada server.';
  state.localLoginVisible = !enabled && auth.localLoginEnabled !== false;
  setLoginFields('LOCAL', state.localLoginVisible);
  const description = document.getElementById('login-description');
  if (description) description.textContent = enabled
    ? 'Masuk dengan AXINDO ID. Untuk akun delegasi, pilih Login Personal.'
    : 'Gunakan akun internal yang diberikan Super User.';
}

function setLoginFields(mode, visible, focus = false) {
  const personal = mode === 'PERSONAL';
  if (state.loginMode !== mode) {
    document.getElementById('username').value = '';
    document.getElementById('password').value = '';
  }
  state.loginMode = mode;
  document.getElementById('local-login-area').classList.toggle('hidden', !visible);
  document.getElementById('username').disabled = !visible;
  document.getElementById('password').disabled = !visible;
  document.getElementById('local-login-submit').disabled = !visible;
  document.getElementById('personal-login-note').classList.toggle('hidden', !personal);
  text('local-login-submit', personal ? 'Masuk dengan Login Personal' : 'Masuk dengan akun lokal');
  const toggle = document.getElementById('personal-login-toggle');
  toggle.setAttribute('aria-expanded', String(visible && personal));
  toggle.textContent = personal && state.localLoginVisible ? 'Kembali ke akun lokal' : 'Login Personal';
  if (visible && focus) document.getElementById('username').focus();
}

function togglePersonalLogin() {
  if (state.loginMode === 'PERSONAL') setLoginFields('LOCAL', state.localLoginVisible, true);
  else setLoginFields('PERSONAL', true, true);
}

function randomAccessChannel() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return `kas_kecil_${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

function randomAccessVerifier() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

async function accessChallenge(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  let binary = '';
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function accessStorageKey(channel) { return `kas-kecil-handoff:${channel}`; }

async function accessHandoffUrl(channel, verifier) {
  const auth = state.config?.auth || {};
  const challenge = await accessChallenge(verifier);
  const url = new URL(auth.accessPortalPopupUrl || `${auth.accessPortalUrl || 'https://akses.axindo.my.id'}/handoff?handoff=kas-kecil`);
  url.searchParams.set('handoff', 'kas-kecil');
  url.searchParams.set('channel', channel);
  url.searchParams.set('return_origin', location.origin);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

async function exchangeAccess(code, verifier) {
  return api('/api/auth/access/complete', { method: 'POST', body: { code, verifier } });
}

async function completeRedirectedAccessHandoff() {
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (params.get('access_handoff') !== '1') return null;
  const channel = String(params.get('channel') || '');
  const code = String(params.get('code') || '');
  const verifier = sessionStorage.getItem(accessStorageKey(channel)) || '';
  history.replaceState({}, document.title, location.pathname + location.search);
  if (!/^kas_kecil_[a-f0-9]{48}$/.test(channel)
    || !/^[a-zA-Z0-9_-]{40,200}$/.test(code)
    || !/^[a-zA-Z0-9_-]{43,128}$/.test(verifier)) {
    throw new Error('Kode login AXINDO Access tidak valid atau kedaluwarsa.');
  }
  await exchangeAccess(code, verifier);
  sessionStorage.removeItem(accessStorageKey(channel));
  return { channel };
}

function finishAccessPopup(ok, message = '') {
  const active = state.accessPopup;
  if (active?.monitor) clearInterval(active.monitor);
  if (active?.channel) sessionStorage.removeItem(accessStorageKey(active.channel));
  state.accessPopup = null;
  if (!ok) {
    if (message) toast(message, true);
    return;
  }
  setLoading(true);
  bootstrap().then(async () => {
    showApp();
    await openPage(firstAllowedPage());
    toast('Login AXINDO ID berhasil.');
  }).catch(error => toast(error.message, true)).finally(() => setLoading(false));
}

async function handleAccessMessage(event) {
  const active = state.accessPopup;
  if (!active || event.source !== active.window || event.origin !== active.accessOrigin) return;
  const data = event.data || {};
  if (data.type !== 'axindo-access-handoff' || data.channel !== active.channel) return;
  if (data.status !== 'success' || !/^[a-zA-Z0-9_-]{40,200}$/.test(String(data.code || ''))) {
    finishAccessPopup(false, data.message || 'Login AXINDO ID gagal.');
    return;
  }
  active.stage = 'exchange';
  try {
    await exchangeAccess(String(data.code), active.verifier);
    finishAccessPopup(true);
  } catch (error) { finishAccessPopup(false, error.message); }
}

async function startAccessLogin() {
  const auth = state.config?.auth || {};
  if (!auth.accessHandoffReady) return toast('Koneksi AXINDO Access belum aktif.', true);
  const channel = randomAccessChannel();
  const verifier = randomAccessVerifier();
  sessionStorage.setItem(accessStorageKey(channel), verifier);
  const url = await accessHandoffUrl(channel, verifier);
  const mobile = matchMedia('(max-width: 820px)').matches || /iPhone|iPad|Android/i.test(navigator.userAgent);
  if (mobile) {
    location.assign(url);
    return;
  }
  const popup = window.open('about:blank', channel, 'popup=yes,width=470,height=720,resizable=yes,scrollbars=yes');
  if (!popup) {
    location.assign(url);
    return;
  }
  state.accessPopup = {
    window: popup,
    channel,
    verifier,
    stage: 'handoff',
    accessOrigin: auth.accessPortalOrigin || new URL(auth.accessPortalUrl || 'https://akses.axindo.my.id').origin,
    closedAt: 0,
    checking: false
  };
  popup.location.replace(url);
  state.accessPopup.monitor = setInterval(() => {
    const active = state.accessPopup;
    if (!active || !popup.closed) {
      if (active) active.closedAt = 0;
      return;
    }
    if (active.stage === 'exchange') return;
    if (!active.closedAt) {
      active.closedAt = Date.now();
      return;
    }
    if (Date.now() - active.closedAt < 1500 || active.checking) return;
    active.checking = true;
    api('/api/bootstrap').then(() => finishAccessPopup(true))
      .catch(() => finishAccessPopup(false, 'Popup login ditutup sebelum proses selesai.'));
  }, 300);
}

async function login(event) {
  event.preventDefault();
  if (document.getElementById('local-login-submit').disabled) return;
  setLoading(true);
  try {
    await api('/api/auth/login', { method: 'POST', body: { username: value('username'), password: document.getElementById('password').value, loginMode: state.loginMode } });
    document.getElementById('password').value = '';
    await bootstrap(); showApp();
    await openPage(approvalToken && allowedPage('approval') ? 'approval' : firstAllowedPage());
  } catch (error) { toast(error.message, true); }
  finally { setLoading(false); }
}

function openLogoutChoices() {
  if (state.user?.authSource === 'DELEGATE') return logout('local');
  openModal(`<div class="logout-sheet"><div class="mobile-sheet-handle"></div><span class="logout-eyebrow">Keamanan akun</span><h2>Pilih cara keluar</h2><p class="muted">Pilih apakah sesi AXINDO Access juga ingin diakhiri.</p><div class="logout-choice-list"><button type="button" class="logout-choice logout-choice-primary" data-logout-scope="axindo"><span class="logout-choice-icon">⇥</span><span><strong>Keluar dari AXINDO</strong><small>Keluar dari Kas Kecil dan akhiri sesi AXINDO Access.</small></span></button><button type="button" class="logout-choice" data-logout-scope="local"><span class="logout-choice-icon">↪</span><span><strong>Keluar dari aplikasi ini saja</strong><small>Sesi aplikasi AXINDO lain tetap aktif.</small></span></button></div></div>`);
  document.querySelectorAll('[data-logout-scope]').forEach(button => button.addEventListener('click', () => logout(button.dataset.logoutScope)));
}

async function logout(scope = 'local') {
  closeModal();
  setLoading(true);
  let result = null;
  try { result = await api('/api/auth/logout', { method: 'POST', body: { scope } }); } catch {}
  state.user = null; state.permissions = new Set(); showLogin(); setLoading(false);
  if (result?.logoutUrl) window.location.assign(result.logoutUrl);
}

async function bootstrap() {
  const data = await api('/api/bootstrap');
  state.user = data.user;
  state.permissions = new Set(data.permissions || []);
  state.config = data.config || {};
  state.accounts = data.accounts || [];
  state.budget = data.budget || null;
  state.openPeriod = data.openPeriod || null;
  state.approvalCount = Number(data.approvalCount || 0);
  state.delegationCanTransact = Boolean(data.delegationCanTransact);
  state.delegationReviewCount = Number(data.delegationReviewCount || 0);
  text('app-name', state.config.appName);
  text('company-name', state.config.companyName);
  text('user-name', state.user.name);
  text('user-role', roleLabel(state.user.role));
  text('user-initial', String(state.user.name || 'A').trim().charAt(0).toUpperCase() || 'A');
  text('sidebar-version', `Versi ${state.config.appVersion || '-'}`);
  const mobileApprovalBadge = document.getElementById('mobile-approval-count');
  if (mobileApprovalBadge) {
    mobileApprovalBadge.textContent = state.approvalCount > 9 ? '9+' : String(state.approvalCount || '');
    mobileApprovalBadge.classList.toggle('hidden', state.approvalCount < 1);
  }
  applyBranding(state.config);
  renderNavigation();
}

function has(code) { return state.permissions.has(code); }
function allowedPage(pageId) {
  if (state.user?.authSource === 'DELEGATE') {
    if (state.user.mustChangePassword) return pageId === 'profile' || pageId === 'help';
    if (pageId === 'transaction') return state.delegationCanTransact && Boolean(state.accounts.length);
  }
  const page = pages.find(item => item.id === pageId);
  return page && (page.always || page.any.some(has));
}
function firstAllowedPage() { return pages.find(page => allowedPage(page.id)).id; }

function renderNavigation() {
  const visible = pages.filter(page => !page.mobileOnly && allowedPage(page.id));
  const grouped = visible.reduce((groups, page) => {
    if (!groups.has(page.group)) groups.set(page.group, []);
    groups.get(page.group).push(page);
    return groups;
  }, new Map());
  const html = [...grouped.entries()].map(([group, items]) => {
    const open = state.openGroups.has(group);
    const badgeCount = items.some(page => page.badge) ? state.approvalCount : 0;
    return `<section class="nav-group ${open ? 'open' : ''}">
      <button class="nav-group-toggle" type="button" data-nav-group="${escapeHtml(group)}" aria-expanded="${open}">
        <span>${escapeHtml(group)}</span><span class="nav-group-meta">${badgeCount ? `<span class="badge">${badgeCount}</span>` : ''}<span class="nav-arrow">⌄</span></span>
      </button>
      <div class="nav-submenu" ${open ? '' : 'hidden'}>${items.map(page => {
        const badge = page.badge && state.approvalCount ? `<span class="badge">${state.approvalCount}</span>` : '';
        return `<button class="nav-btn ${state.currentPage === page.id ? 'active' : ''}" data-page="${page.id}"><span>${escapeHtml(page.label)}</span>${badge}</button>`;
      }).join('')}</div>
    </section>`;
  }).join('');
  const nav = document.getElementById('navigation');
  nav.innerHTML = html;
  nav.querySelectorAll('[data-nav-group]').forEach(button => button.addEventListener('click', () => {
    const group = button.dataset.navGroup;
    if (state.openGroups.has(group)) state.openGroups.delete(group); else state.openGroups.add(group);
    renderNavigation();
  }));
  nav.querySelectorAll('[data-page]').forEach(button => button.addEventListener('click', () => { closeMobileNavigation(); openPage(button.dataset.page); }));
  renderMobileNavigation();
}

function renderMobileNavigation() {
  const aliases = {
    dashboard: ['dashboard'],
    mutations: ['mutations'],
    activity: ['activity', 'ledger', 'approval'],
    profile: ['profile', 'help', 'budget', 'account-list', 'account-summary', 'account-comparison', 'users', 'access', 'coa', 'accounts',
      'settings', 'database', 'audit', 'delegate-admin', 'delegate-staff']
  };
  document.querySelectorAll('[data-mobile-page]').forEach(button => {
    const target = button.getAttribute('aria-label') === 'Beranda' ? (has('delegates.self') ? 'delegate-home' : 'dashboard') : button.dataset.mobilePage;
    button.dataset.mobilePage = target;
    button.hidden = !allowedPage(target);
    button.classList.toggle('active', (aliases[target] || [target]).includes(state.currentPage));
  });
  const transactionPages = ['transaction', 'transfers', 'umo', 'corrections'];
  const transactionButton = document.getElementById('mobile-transaction-button');
  if (transactionButton) {
    const available = allowedPage('transaction') || has('transfers.create') || has('umo.create') || has('corrections.create');
    transactionButton.hidden = !available;
    transactionButton.classList.toggle('active', transactionPages.includes(state.currentPage));
  }
}

function mobileIcon(name) {
  const paths = {
    expense: '<path d="M7 7h10v10H7zM4 20 20 4M13 4h7v7"/>',
    income: '<path d="M17 17H7V7h10zM11 20H4v-7M20 4 4 20"/>',
    umo: '<path d="M3 7h18v13H3zM3 10h18M16 15h2M7 7V5h10v2"/>',
    transfer: '<path d="m7 7-4 4 4 4M3 11h14M17 17l4-4-4-4M21 13H7"/>',
    mutations: '<path d="M7 3h10v18l-2-1-3 1.5L9 20l-2 1zM9 8h6M9 12h6M9 16h4"/>',
    correction: '<path d="m4 16 9-9 4 4-9 9H4zM14 6l2-2 4 4-2 2"/>',
    account: '<path d="M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10"/>'
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.account}</svg>`;
}

function mobileTransactionActions() {
  const actions = [];
  if (allowedPage('transaction')) {
    actions.push({ target: 'transaction', type: 'KELUAR', label: 'Pengeluaran', description: 'Catat pembayaran atau biaya kas kecil', icon: 'expense' });
    if (!has('delegates.self')) actions.push({ target: 'transaction', type: 'MASUK', label: 'Kas Masuk', description: 'Catat penerimaan kas', icon: 'income' });
  }
  if (has('umo.create')) actions.push({ target: 'umo', label: 'Uang Muka Operasional', description: 'Pencairan dan pertanggungjawaban UMO', icon: 'umo' });
  if (has('transfers.create')) actions.push({ target: 'transfers', label: 'Transfer Kas', description: 'Kirim kas kepada staff lain', icon: 'transfer' });
  if (has('corrections.create')) actions.push({ target: 'corrections', label: 'Koreksi', description: 'Reversal atau penggantian transaksi', icon: 'correction' });
  return actions;
}

function openMobileTransactionChooser() {
  const actions = mobileTransactionActions();
  if (!actions.length) return toast('Tidak ada transaksi yang diizinkan untuk akun ini.', true);
  openModal(`<div class="mobile-transaction-sheet"><div class="mobile-sheet-handle"></div><h2>Buat Transaksi</h2><p class="muted">Pilih jenis transaksi yang akan dicatat.</p><div class="mobile-sheet-list">${actions.map(action => `<button type="button" class="mobile-sheet-action" data-mobile-target="${escapeHtml(action.target)}" data-mobile-type="${escapeHtml(action.type || '')}"><span class="mobile-sheet-icon">${mobileIcon(action.icon)}</span><span><strong>${escapeHtml(action.label)}</strong><small>${escapeHtml(action.description)}</small></span><span class="mobile-chevron">›</span></button>`).join('')}</div></div>`);
  document.querySelectorAll('[data-mobile-target]').forEach(button => button.addEventListener('click', () => {
    const target = button.dataset.mobileTarget;
    state.pendingTransactionType = button.dataset.mobileType || '';
    closeModal();
    openPage(target);
  }));
}

async function openPage(pageId) {
  if (!allowedPage(pageId)) return toast('Anda tidak memiliki akses ke menu tersebut.', true);
  disposeTransactionReceiptPreviews();
  state.currentPage = pageId;
  document.body.classList.toggle('mobile-home-active', pageId === 'dashboard');
  renderMobileNavigation();
  const activePage = pages.find(page => page.id === pageId);
  if (activePage) state.openGroups.add(activePage.group);
  renderNavigation();
  const renderers = { dashboard: renderDashboard, transaction: renderTransaction, ledger: renderLedger, mutations: renderMutations, activity: renderActivity,
    budget: renderBudget, 'account-list': renderAccountList, 'account-summary': renderAccountSummary, 'account-comparison': renderAccountComparison,
    transfers: renderTransfers, umo: renderUmo, corrections: renderCorrections,
    approval: renderApproval, users: renderUsers, access: renderAccess, coa: renderCoa, accounts: renderAccounts, settings: renderSettings,
    database: renderDatabaseMaintenance, audit: renderAudit, profile: renderProfile, help: renderHelp,
    'delegate-admin': renderDelegateAdmin, 'delegate-staff': renderStaffDelegation, 'delegate-home': renderDelegateHome };
  setLoading(true);
  try { await renderers[pageId](); }
  catch (error) { toast(error.message, true); }
  finally { setLoading(false); }
}

async function renderDashboard(userId = 'ALL', startDate = '', endDate = '') {
  const query = new URLSearchParams({ userId, startDate, endDate });
  [...query.keys()].forEach(key => { if (!query.get(key)) query.delete(key); });
  const data = await api(`/api/dashboard?${query}`);
  state.userOptions = data.userOptions || [];
  state.mobileActivityRows = data.recent || [];
  const selector = data.canViewAll ? `
    <div class="field"><label for="dashboard-user">Tampilkan data</label><select id="dashboard-user"><option value="ALL">Seluruh pengguna</option>${data.userOptions.map(user => `<option value="${escapeHtml(user.userId)}" ${data.scope === user.userId ? 'selected' : ''}>${escapeHtml(user.name)} — ${escapeHtml(roleLabel(user.role))}</option>`).join('')}</select></div>` : '';
  const quickCandidates = [
    ...mobileTransactionActions().filter(action => action.type !== 'MASUK'),
    ...(allowedPage('mutations') ? [{ target: 'mutations', label: 'Mutasi', description: 'Lihat arus kas', icon: 'mutations' }] : [])
  ].slice(0, 4);
  const quickActions = quickCandidates.map(action => `<button class="mobile-quick-action" type="button" data-mobile-quick="${escapeHtml(action.target)}" data-mobile-type="${escapeHtml(action.type || '')}"><span>${mobileIcon(action.icon)}</span><strong>${escapeHtml(action.label)}</strong></button>`).join('');
  const latest = (data.recent || []).slice(0, 5).map((row, index) => mobileActivityCard(row, index)).join('');
  document.getElementById('page').innerHTML = `
    <section class="mobile-home-hero">
      <div class="mobile-welcome"><span>Selamat datang,</span><h2>${escapeHtml(state.user.name)}</h2><small>${escapeHtml(roleLabel(state.user.role))}</small></div>
      <div id="mobile-balance-card" class="mobile-balance-card">
        <div class="mobile-balance-title"><span>Saldo Kas Saya</span><button id="mobile-balance-toggle" type="button" aria-label="Lihat saldo"><svg class="eye-open" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12m10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6"/></svg><svg class="eye-closed" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 3 18 18M10.5 5.2Q11.2 5 12 5c6 0 10 7 10 7a16 16 0 0 1-2.1 2.8M6.6 6.6C3.8 8.5 2 12 2 12s4 7 10 7c1.4 0 2.7-.4 3.8-1M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg></button></div>
        <strong id="mobile-balance-value">Rp ••••••••</strong>
        <small id="mobile-balance-hint">Ketuk ikon mata untuk melihat saldo</small>
      </div>
    </section>
    <section class="mobile-dashboard-content">
      ${has('delegates.own') ? `<button type="button" class="mobile-info-card" data-open-delegate-staff><span class="mobile-info-icon">⇄</span><span><strong>Kas Delegasi</strong><small>${state.delegationReviewCount ? state.delegationReviewCount + ' menunggu persetujuan Anda' : 'Lihat pembagian saldo dan pengajuan'}</small></span><span>›</span></button>` : ''}
      ${quickActions ? `<div class="mobile-section-head"><h3>Aksi Cepat</h3></div><div class="mobile-quick-grid">${quickActions}</div>` : ''}
      <div class="mobile-section-head"><h3>Tahap Berikut</h3>${state.approvalCount ? '<button type="button" data-mobile-open-activity>Lihat semua</button>' : ''}</div>
      ${state.approvalCount
        ? `<button type="button" class="mobile-info-card" data-mobile-open-approval><span class="mobile-info-icon">✓</span><span><strong>${state.approvalCount} menunggu tindakan</strong><small>Periksa detail sebelum memberi keputusan.</small></span><span>›</span></button>`
        : '<div class="mobile-info-card static"><span class="mobile-info-icon success">✓</span><span><strong>Semua beres</strong><small>Tidak ada proses yang menunggu tindakan.</small></span></div>'}
      <div class="mobile-section-head"><h3>Aktivitas Terbaru</h3>${allowedPage('activity') ? '<button type="button" data-mobile-open-activity>Lihat semua</button>' : ''}</div>
      <div class="mobile-activity-list">${latest || '<div class="mobile-info-card static"><span><strong>Belum ada aktivitas</strong><small>Transaksi yang dicatat akan muncul di sini.</small></span></div>'}</div>
    </section>
    <div class="dashboard-desktop">
      <div class="page-head"><div><h2>Dashboard</h2><p>${data.canViewAll ? 'Ringkasan dapat dilihat seluruhnya atau difilter per pengguna.' : 'Ringkasan transaksi yang dibuat oleh akun Anda.'}</p></div></div>
      <div class="card"><form id="dashboard-filter" class="grid-4">${selector}
        <div class="field"><label for="dashboard-start">Dari tanggal</label><input id="dashboard-start" type="date" value="${escapeHtml(data.startDate)}"></div>
        <div class="field"><label for="dashboard-end">Sampai tanggal</label><input id="dashboard-end" type="date" value="${escapeHtml(data.endDate)}"></div>
        <div class="field" style="align-self:end"><button class="btn btn-primary" type="submit">Terapkan</button></div>
      </form></div>
      <div class="grid-3">
        <div class="card metric"><span>Saldo kas sampai ${escapeHtml(data.endDate)}</span><strong>${money(data.cashBalance)}</strong></div>
        ${data.delegateBalances?.delegatedBalance ? `<div class="card metric"><span>Di tangan staf</span><strong>${money(data.delegateBalances.staffBalance)}</strong></div><div class="card metric"><span>Di tangan delegasi</span><strong>${money(data.delegateBalances.delegatedBalance)}</strong></div>` : ''}
        <div class="card metric pending"><span>UMO belum dipertanggungjawabkan</span><strong>${money(data.umoOutstanding)}</strong></div>
        <div class="card metric in"><span>Kas masuk approved</span><strong>${money(data.totalIn)}</strong></div>
        <div class="card metric out"><span>Kas keluar approved</span><strong>${money(data.totalOut)}</strong></div>
        <div class="card metric pending"><span>Menunggu approval</span><strong>${data.pendingCount}</strong></div>
        <div class="card metric"><span>Jumlah transaksi</span><strong>${data.transactionCount}</strong></div>
      </div>
      ${data.canViewAll ? `<div class="card"><h3>Ringkasan per pengguna</h3>${perUserTable(data.perUser)}</div>` : ''}
      <div class="card"><h3>10 transaksi terbaru</h3>${transactionTable(data.recent || [], false)}</div>
    </div>`;
  document.getElementById('dashboard-filter').addEventListener('submit', event => {
    event.preventDefault();
    const selectedUser = document.getElementById('dashboard-user') ? value('dashboard-user') : 'ALL';
    renderDashboard(selectedUser, value('dashboard-start'), value('dashboard-end')).catch(error => toast(error.message, true));
  });
  let balanceVisible = false;
  document.getElementById('mobile-balance-toggle')?.addEventListener('click', () => {
    balanceVisible = !balanceVisible;
    document.getElementById('mobile-balance-card')?.classList.toggle('balance-revealed', balanceVisible);
    text('mobile-balance-value', balanceVisible ? money(data.cashBalance) : 'Rp ••••••••');
    text('mobile-balance-hint', balanceVisible ? 'Saldo tersedia' : 'Ketuk ikon mata untuk melihat saldo');
    document.getElementById('mobile-balance-toggle')?.setAttribute('aria-label', balanceVisible ? 'Sembunyikan saldo' : 'Lihat saldo');
  });
  document.querySelectorAll('[data-mobile-quick]').forEach(button => button.addEventListener('click', () => {
    state.pendingTransactionType = button.dataset.mobileType || '';
    openPage(button.dataset.mobileQuick);
  }));
  document.querySelectorAll('[data-mobile-open-activity]').forEach(button => button.addEventListener('click', () => openPage('activity')));
  document.querySelector('[data-mobile-open-approval]')?.addEventListener('click', () => openPage('approval'));
  document.querySelector('[data-open-delegate-staff]')?.addEventListener('click', () => openPage('delegate-staff'));
  bindMobileActivityCards();
}

function perUserTable(rows) {
  if (!rows.length) return empty('Belum ada pengguna aktif.');
  return `<div class="table-wrap"><table><thead><tr><th>Pengguna</th><th>Role</th><th>Saldo Kas</th><th>UMO Terbuka</th><th>Transaksi</th><th>Kas Masuk</th><th>Kas Keluar</th><th>Pending</th></tr></thead><tbody>${rows.map(row => `<tr><td><strong>${escapeHtml(row.name)}</strong><br><span class="muted">${escapeHtml(row.username)}</span></td><td>${escapeHtml(roleLabel(row.role))}</td><td class="amount">${money(row.cashBalance)}</td><td class="amount">${money(row.umoOutstanding)}</td><td>${row.transactionCount}</td><td class="amount">${money(row.totalIn)}</td><td class="amount">${money(row.totalOut)}</td><td>${row.pendingCount}</td></tr>`).join('')}</tbody></table></div>`;
}

async function renderBudget(periodMonth = '', ownerId = '') {
  const query = new URLSearchParams();
  if (periodMonth) query.set('periodMonth', periodMonth);
  if (ownerId) query.set('ownerId', ownerId);
  const data = await api('/api/budgets/current?' + query);
  if (state.user.role === 'STAFF' && data.periodMonth === data.openPeriodMonth) state.budget = data;
  const ownerPicker = ['SUPER_USER','SPV'].includes(state.user.role) ? `<div class="field"><label for="budget-owner">Pemegang kas</label>
    <select id="budget-owner">${state.user.role === 'SUPER_USER' || !data.ownerOptions.length ? '<option value="">'+(state.user.role === 'SUPER_USER' ? 'Ringkasan / Pagu Gabungan' : 'Belum ada penugasan')+'</option>' : ''}
    ${data.ownerOptions.map(owner => `<option value="${escapeHtml(owner.userId)}" ${owner.userId === data.ownerId ? 'selected' : ''}>${escapeHtml(owner.name)}</option>`).join('')}</select></div>` : '';
  const modeSetting = data.modeSetting ? `<form id="budget-mode-form" class="card">
    <h3>Mode target bulanan</h3><p class="muted">Mode aktif: ${data.modeSetting.current === 'GLOBAL' ? 'Gabungan' : 'Per Pemegang Kas'}. Perubahan mulai ${escapeHtml(monthLabel(data.modeSetting.startsAt))}. EOM selalu terpisah.</p>
    <div class="field"><label for="budget-mode">Mode periode berikutnya</label>
    <select id="budget-mode"><option value="GLOBAL" ${data.modeSetting.next === 'GLOBAL' ? 'selected' : ''}>Gabungan</option>
    <option value="PER_OWNER" ${data.modeSetting.next === 'PER_OWNER' ? 'selected' : ''}>Per Pemegang Kas</option></select></div>
    <button class="btn btn-primary" type="submit">Simpan Mode</button></form>` : '';
  const scopeLabel = data.mode === 'GLOBAL' ? 'Target gabungan' : 'Target pemegang kas';
  const editable = data.canManage && ['OPEN', 'SCHEDULED'].includes(data.periodStatus);
  const periodOptions = data.periods.map(period => `<option value="${escapeHtml(period.periodMonth)}" ${period.periodMonth === data.periodMonth ? 'selected' : ''}>${escapeHtml(monthLabel(period.periodMonth))} — ${period.status === 'SCHEDULED' ? 'Periode mendatang' : period.status === 'OPEN' ? 'Terbuka' : 'Ditutup'}</option>`).join('');
  const allocationRows = data.allocations.map(row => `<tr>
    <td><strong>${escapeHtml(row.accountCode)}</strong><br><span class="muted">${escapeHtml(row.accountName)}${row.active ? '' : ' (nonaktif)'}</span></td>
    <td>${row.coaNumber ? `${escapeHtml(row.coaNumber)} — ${escapeHtml(row.coaName)}` : '—'}</td>
    <td>${editable && row.canSetTarget ? `<input class="budget-target" data-budget-account="${escapeHtml(row.accountId)}" type="text" inputmode="numeric" autocomplete="off" placeholder="Belum diatur" aria-label="Target ${escapeHtml(row.accountCode)}" value="${row.targetConfigured ? (formatMoneyInput(row.targetAmount) || '0') : ''}">` : (row.targetConfigured ? money(row.targetAmount) : '—')}</td>
    <td class="amount amount-out">${money(row.usedAmount)}</td><td class="amount">${money(row.pendingAmount)}</td>
    <td class="amount ${row.overTarget ? 'amount-out' : 'amount-in'}">${row.projectedRemainingAmount !== null ? money(row.projectedRemainingAmount) : '—'}${row.overTarget ? '<br>Melampaui target' : ''}</td>
  </tr>`).join('');
  document.getElementById('page').innerHTML = `
    <div class="page-head"><div><h2>Pagu Kas</h2><p>Target bulanan dan per akun berlaku sampai diubah. Jika target akun terlampaui, pengeluaran tetap bisa diajukan dan perlu approval.</p></div>
      <div class="actions">${ownerPicker}<div class="field"><label for="budget-period">Periode</label><select id="budget-period">${periodOptions}</select></div></div></div>
    ${modeSetting}
    ${data.needsOwner ? `<div class="notice">${data.ownerOptions.length ? 'Pilih pemegang kas untuk melihat pagu dan riwayat periodenya.' : 'Belum ada pemegang kas dalam cakupan tugas Anda.'}</div>` : ''}
    ${data.openPeriodMonth !== data.currentCalendarMonth ? `<div class="notice warn"><strong>Periode terbuka masih ${escapeHtml(monthLabel(data.openPeriodMonth))}.</strong> Transaksi bulan baru terkunci sampai End of Month diselesaikan.</div>` : ''}
    <div class="grid-4 summary-metrics">
      <div class="card metric"><span>${scopeLabel}</span><strong>${data.configured ? money(data.totalBudget) : 'Belum diatur'}</strong></div>
      <div class="card metric out"><span>Terpakai approved</span><strong>${money(data.totals.usedAmount)}</strong></div>
      <div class="card metric pending"><span>Masih pending</span><strong>${money(data.totals.pendingAmount)}</strong></div>
      <div class="card metric ${data.globalRemainingAmount < 0 ? 'out' : 'in'}"><span>Sisa setelah pending</span><strong>${data.globalRemainingAmount !== null ? money(data.globalRemainingAmount) : '—'}</strong></div>
    </div>
    <div class="card"><form id="budget-form">
      ${data.effectiveFrom ? `<p class="muted">Nominal ini berlaku sejak ${escapeHtml(monthLabel(data.effectiveFrom))}.</p>` : ''}
      ${editable ? `<div class="grid-2"><div class="field"><label for="budget-total">${scopeLabel} (Rp)</label><input id="budget-total" class="money-input" type="text" inputmode="numeric" value="${formatMoneyInput(data.totalBudget)}" required></div>
        <div class="notice">Perubahan berlaku mulai ${escapeHtml(monthLabel(data.periodMonth))} sampai ada perubahan lagi. Kosongkan target akun jika tidak ingin memakai pemicu ini. Isi 0 jika setiap pengeluaran pada akun tersebut perlu approval.</div></div>` : ''}
      <div class="table-wrap"><table><thead><tr><th>Kode/Nama Akun</th><th>COA</th><th>Target akun (Rp)</th><th>Approved</th><th>Pending</th><th>Sisa setelah pending</th></tr></thead><tbody>${allocationRows || `<tr><td colspan="6">Belum ada akun Kas Keluar aktif.</td></tr>`}</tbody></table></div>
      ${editable ? '<div class="actions" style="margin-top:14px"><button class="btn btn-primary" type="submit">Simpan Target Bulanan</button></div>' : ''}
    </form></div>
    ${(data.canClose || data.canReopen) ? `<div class="card"><div class="page-head"><div><h3>Periode Bulanan</h3><p>Penutupan periode memindahkan snapshot saldo akhir menjadi saldo awal periode berikutnya.</p></div>
      ${data.canClose && data.periodStatus === 'OPEN' ? '<button id="run-eom" class="btn btn-danger">Jalankan End of Month</button>' : ''}</div>
      ${periodHistoryTable(data.periods.filter(period => period.status !== 'SCHEDULED'), data.canReopen)}</div>` : ''}`;
  document.getElementById('budget-period').addEventListener('change', event => renderBudget(event.target.value, data.ownerId).catch(error => toast(error.message, true)));
  document.getElementById('budget-owner')?.addEventListener('change', event =>
    renderBudget(data.periodStatus === 'SCHEDULED' ? data.periodMonth : '', event.target.value).catch(error => toast(error.message, true)));
  document.getElementById('budget-mode-form')?.addEventListener('submit', async event => {
    event.preventDefault(); setLoading(true);
    try {
      await api('/api/admin/budget-mode', { method: 'PUT', body: { mode: value('budget-mode'), startsAt: data.modeSetting.startsAt } });
      toast('Mode pagu disimpan untuk periode berikutnya.'); await renderBudget(data.periodMonth, data.ownerId);
    } catch (error) { toast(error.message, true); } finally { setLoading(false); }
  });
  if (editable) {
    document.getElementById('budget-form').addEventListener('submit', event => saveBudget(event, data.ownerId));
    document.querySelectorAll('.budget-target').forEach(input => input.addEventListener('input', () => {
      const raw = input.value.replace(/[^\d]/g, '');
      input.value = raw && Number.isSafeInteger(Number(raw)) ? Number(raw).toLocaleString('id-ID') : raw;
    }));
  }
  document.getElementById('run-eom')?.addEventListener('click', () => runEndOfMonth(data.ownerId, data.periodMonth));
  document.querySelectorAll('[data-reopen-period]').forEach(button => button.addEventListener('click', () => reopenPeriod(button.dataset.reopenPeriod, data.ownerId)));
}

async function saveBudget(event, ownerId) {
  event.preventDefault();
  const periodMonth = value('budget-period');
  const allocations = [...document.querySelectorAll('.budget-target')].filter(input => input.value !== '').map(input => ({
    accountId: input.dataset.budgetAccount,
    targetAmount: Number(input.value.replace(/\D/g, ''))
  }));
  if (allocations.some(row => !Number.isSafeInteger(row.targetAmount))) return toast('Nominal target akun terlalu besar.', true);
  setLoading(true);
  try {
    await api(`/api/budgets/${encodeURIComponent(periodMonth)}`, { method: 'PUT', body: { totalBudget: parseMoney(value('budget-total')), allocationMethod: 'NOMINAL', ownerId, allocations } });
    toast('Target bulanan berhasil disimpan.'); await bootstrap(); await renderBudget(periodMonth, ownerId);
  } catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

function periodHistoryTable(periods, canReopen) {
  if (!periods.length) return empty('Belum ada riwayat periode.');
  return `<div class="table-wrap"><table><thead><tr><th>Periode</th><th>Status</th><th>Pagu</th><th>Saldo awal</th><th>Saldo akhir</th><th>Dibuka</th><th>Ditutup</th><th>Aksi</th></tr></thead><tbody>${periods.map(period => `<tr><td>${escapeHtml(monthLabel(period.periodMonth))}</td><td>${statusHtml(period.status)}</td><td>${period.hasBudget ? 'Ada' : '-'}</td><td>${period.openingBalance == null ? '—' : money(period.openingBalance)}</td><td>${period.closingBalance == null ? '—' : money(period.closingBalance)}</td><td>${escapeHtml(formatDateTime(period.openedAt))}</td><td>${escapeHtml(formatDateTime(period.closedAt))}</td><td>${canReopen && period.status === 'CLOSED' && !period.legacy ? `<button class="btn btn-sm" data-reopen-period="${escapeHtml(period.periodMonth)}">Buka kembali</button>` : '-'}</td></tr>`).join('')}</tbody></table></div>`;
}

async function runEndOfMonth(ownerId, periodMonth) {
  if (!confirm('Tutup periode pemegang kas ini dan buka bulan berikutnya? Data periode yang ditutup tidak dapat diubah.')) return;
  const note = prompt('Catatan End of Month (opsional):') || '';
  setLoading(true);
  try { const result = await api('/api/periods/eom', { method: 'POST', body: { note, ownerId, periodMonth } }); toast(`EOM ${result.closedPeriodMonth} selesai.`); await bootstrap(); await renderBudget('', ownerId); }
  catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

function adminVerificationField(id) {
  const personalPin = isAccessUser();
  return `<div class="field"><label for="${id}">${personalPin ? 'PIN Approval Super User (8 digit)' : 'Password Super User saat ini'}</label>
    <input id="${id}" type="password" ${personalPin ? 'inputmode="numeric" pattern="[0-9]{8}" maxlength="8" autocomplete="off"' : 'autocomplete="current-password"'} required></div>`;
}

function adminVerificationPayload(id) {
  return { [isAccessUser() ? 'approvalPin' : 'currentPassword']: document.getElementById(id).value };
}

function reopenPeriod(periodMonth, ownerId) {
  openModal(`<h2>Buka kembali periode ${escapeHtml(periodMonth)}</h2><form id="period-reopen-form">
    ${adminVerificationField('period-reopen-secret')}
    <div class="field"><label for="period-reopen-reason">Alasan membuka kembali periode</label><textarea id="period-reopen-reason" maxlength="500" required></textarea></div>
    <button class="btn btn-danger" type="submit">Buka Kembali Periode</button></form>`);
  document.getElementById('period-reopen-form').addEventListener('submit', async event => {
    event.preventDefault(); setLoading(true);
    try {
      await api(`/api/periods/${encodeURIComponent(periodMonth)}/reopen`, { method: 'POST',
        body: { ...adminVerificationPayload('period-reopen-secret'), ownerId, reason: value('period-reopen-reason') } });
      closeModal(); toast(`Periode ${periodMonth} dibuka kembali.`); await bootstrap(); await renderBudget(periodMonth, ownerId);
    } catch (error) { toast(error.message, true); } finally { setLoading(false); }
  });
}

function renderTransaction() {
  document.getElementById('page').innerHTML = `
    <div class="page-head"><div><h2>Input Transaksi</h2><p>Menu ini hanya tampil untuk pengguna yang diberi izin input transaksi.</p></div></div>
    <div class="card">
      <div class="notice">Periode transaksi aktif: <strong>${escapeHtml(monthLabel(state.openPeriod?.periodMonth || ''))}</strong>.</div>
      ${state.accounts.length ? '' : '<div class="notice warn">Belum ada akun kas aktif. Hubungi Super User.</div>'}
      <form id="transaction-form">
        <div class="grid-3">
          <div class="field"><label for="tx-type">Jenis transaksi</label><select id="tx-type" name="type"><option value="KELUAR">Kas Keluar</option>${has('delegates.self') ? '' : '<option value="MASUK">Kas Masuk</option>'}</select></div>
          <div class="field"><label for="tx-date">Tanggal</label><input id="tx-date" name="transactionDate" type="date" value="${todayInput()}" required></div>
          <div class="field"><label for="tx-account">Akun</label><select id="tx-account" name="accountId" required></select><small id="tx-account-info" class="muted"></small></div>
        </div>
        <div class="grid-2"><div class="field"><label for="tx-amount">Nominal (Rp)</label><input id="tx-amount" class="money-input" name="amount" type="text" inputmode="numeric" autocomplete="off" placeholder="0" required><small class="muted">Pemisah ribuan tampil otomatis, contoh: 1.000.000</small></div><div class="field"><label for="tx-counterparty">Pihak terkait</label><input id="tx-counterparty" name="counterparty" maxlength="150"></div></div>
        <div class="field"><label for="tx-description">Keterangan</label><textarea id="tx-description" name="description" maxlength="500" required></textarea></div>
        ${transactionReceiptPicker()}
        ${receiptPicker('tx-underlying', `Underlying document dasar pengeluaran, gambar/PDF (maks. ${state.config.maxUploadMb} MB)`, 'underlyingDocument')}
        <div id="tx-result"></div><button class="btn btn-primary" type="submit" ${state.accounts.length ? '' : 'disabled'}>Simpan transaksi</button>
      </form>
    </div>`;
  const type = document.getElementById('tx-type');
  if (state.pendingTransactionType) {
    type.value = has('delegates.self') ? 'KELUAR' : state.pendingTransactionType;
    state.pendingTransactionType = '';
  }
  type.addEventListener('change', updateAccountOptions);
  document.getElementById('tx-account').addEventListener('change', updateTransactionAccountInfo);
  updateAccountOptions();
  const form = document.getElementById('transaction-form');
  bindReceiptPickers(form);
  bindTransactionReceiptPicker(form);
  form.addEventListener('submit', submitTransaction);
}

function updateAccountOptions() {
  const type = value('tx-type');
  const accounts = state.accounts.filter(account => account.transactionScope === 'BOTH' || account.transactionScope === type);
  document.getElementById('tx-account').innerHTML = `<option value="">Pilih akun...</option>${accounts.map(account => `<option value="${escapeHtml(account.accountId)}">${escapeHtml(account.accountCode)} — ${escapeHtml(account.accountName)} (limit ${money(account.approvalLimit)})</option>`).join('')}`;
  updateTransactionAccountInfo();
}

function updateTransactionAccountInfo() {
  const account = state.accounts.find(item => item.accountId === (document.getElementById('tx-account')?.value || ''));
  const target = document.getElementById('tx-account-info');
  if (!target) return;
  if (!account) { target.textContent = ''; return; }
  const budget = state.budget?.allocations?.find(item => item.accountId === account.accountId);
  const requirements = [account.receiptRequired ? 'bukti wajib' : 'bukti opsional', account.underlyingRequired ? 'underlying document wajib' : 'underlying document opsional'];
  target.textContent = `${requirements.join(' • ')}${budget?.targetConfigured && budget.projectedRemainingAmount !== null ? ` • sisa target setelah pending ${money(budget.projectedRemainingAmount)}` : ''}`;
}

async function submitTransaction(event) {
  event.preventDefault();
  const submission = beginFinancialSubmit(event.currentTarget);
  if (!submission) return;
  setLoading(true);
  let saved = false;
  let failure = null;
  try {
    const form = new FormData(submission.form);
    form.set('amount', String(parseMoney(value('tx-amount'))));
    form.delete('receipt');
    form.delete('underlyingDocument');
    (transactionReceiptState.get(submission.form)?.files || []).forEach(({ file }) => form.append('receipt', file));
    const underlying = selectedReceipt('tx-underlying'); if (underlying) form.set('underlyingDocument', underlying);
    const result = await api('/api/transactions', { method: 'POST', body: form, ...financialRequestOptions(submission) });
    saved = true;
    refreshAfterFinancialSave();
    if (!submission.form.isConnected) return;
    const replay = result.duplicate ? '<br><small>Permintaan sebelumnya ditemukan; tidak dibuat transaksi ganda.</small>' : '';
    document.getElementById('tx-result').innerHTML = `<div class="notice success"><strong>${escapeHtml(result.transactionNo)}</strong> <strong>${escapeHtml(result.delegationStage === 'STAFF' ? 'menunggu persetujuan staf' : result.delegationStage === 'SPV' ? 'menunggu approval lanjutan' : `tersimpan dengan status ${result.status}`)}</strong>.${replay}${result.approvalUrl ? `<br><br><label>Tautan approval</label><div class="copy-row"><input id="approval-url" class="readonly-link" readonly aria-readonly="true" value="${escapeHtml(result.approvalUrl)}"><button id="copy-approval" type="button" class="btn btn-sm">Salin tautan</button></div>` : ''}</div>${expenseApprovalDetails(result.expenseApproval)}`;
    if (result.approvalUrl) document.getElementById('copy-approval').addEventListener('click', () => copyText(result.approvalUrl));
    submission.form.reset();
    transactionReceiptState.get(submission.form)?.clear();
    resetReceiptPicker('tx-underlying');
    document.getElementById('tx-date').value = todayInput();
    updateAccountOptions();
  } catch (error) {
    failure = error;
    toast(financialSubmitError(error), true);
  } finally {
    finishFinancialSubmit(submission, { success: saved, error: failure });
    setLoading(false);
  }
}

async function loadUserOptions() {
  if (state.userOptions.length) return state.userOptions;
  try { state.userOptions = (await api('/api/users/options')).users || []; } catch { state.userOptions = []; }
  return state.userOptions;
}

function mobileActivityCard(row, index) {
  const outgoing = row.type === 'KELUAR';
  return `<button type="button" class="mobile-activity-card" data-mobile-activity-index="${index}" data-activity-card-status="${escapeHtml(String(row.status || '').toUpperCase())}"><span class="mobile-activity-icon ${outgoing ? 'out' : 'in'}">${outgoing ? '↗' : '↙'}</span><span class="mobile-activity-copy"><strong>${escapeHtml(typeLabel(row.type || 'TRANSACTION'))}</strong><small>${escapeHtml(row.transactionNo || row.referenceNo || '-')} • ${escapeHtml(row.transactionDate || '-')}</small><small>${escapeHtml(row.description || row.accountName || '-')}</small></span><span class="mobile-activity-amount ${outgoing ? 'out' : 'in'}">${outgoing ? '-' : '+'}${money(row.amount)}<small>${escapeHtml(String(row.status || ''))}</small></span></button>`;
}

function bindMobileActivityCards(root = document) {
  root.querySelectorAll('[data-mobile-activity-index]').forEach(button => button.addEventListener('click', () => {
    const row = state.mobileActivityRows[Number(button.dataset.mobileActivityIndex)];
    if (row) openMobileActivityDetail(row);
  }));
}

function openMobileActivityDetail(row) {
  const canReceipt = has('receipts.view_all') || has('receipts.view_self');
  openModal(`<div class="mobile-activity-detail"><div class="mobile-sheet-handle"></div><span class="muted">${escapeHtml(row.transactionNo || row.referenceNo || '-')}</span><h2>${escapeHtml(typeLabel(row.type || 'TRANSACTION'))}</h2><div class="mobile-detail-grid"><div><small>Tanggal</small><strong>${escapeHtml(row.transactionDate || '-')}</strong></div><div><small>Status</small>${statusHtml(row.status)}</div><div><small>Akun</small><strong>${escapeHtml(row.accountName || '-')}</strong></div><div><small>Nominal</small><strong>${money(row.amount)}</strong></div></div><p><strong>Dibuat oleh</strong><br>${escapeHtml(row.createdByName || '-')}</p><p><strong>Pihak terkait</strong><br>${escapeHtml(row.counterparty || '-')}</p><p><strong>Keterangan</strong><br>${escapeHtml(row.description || '-')}</p><div class="actions">${canReceipt && row.receiptAvailable ? `<button class="btn btn-primary" data-receipt="${escapeHtml(row.transactionId)}">Lihat bukti</button>` : ''}${canReceipt && row.underlyingAvailable ? `<button class="btn btn-ghost" data-underlying="${escapeHtml(row.transactionId)}">Underlying</button>` : ''}${row.approvalId ? `<button class="btn btn-ghost" data-approval-link="${escapeHtml(row.approvalId)}">Salin link approval</button>` : ''}</div></div>`);
  bindReceiptButtons(document.getElementById('modal-body'));
  bindApprovalLinkButtons();
}

async function renderActivity() {
  const transactionPromise = has('ledger.view_self') || has('ledger.view_all') ? api('/api/ledger') : Promise.resolve({ rows: [] });
  const approvalPromise = has('approvals.view') ? api('/api/approvals') : Promise.resolve({ rows: [] });
  const [transactions, approvals] = await Promise.all([transactionPromise, approvalPromise]);
  state.mobileActivityRows = transactions.rows || [];
  const approvalNotice = (approvals.rows || []).length
    ? `<button type="button" class="mobile-info-card activity-approval-card" data-mobile-open-approval><span class="mobile-info-icon">✓</span><span><strong>${approvals.rows.length} perlu tindakan</strong><small>Buka rincian approval sebelum memutuskan.</small></span><span>›</span></button>`
    : '';
  document.getElementById('page').innerHTML = `
    <div class="mobile-page-title"><div><h2>Aktivitas</h2><p>Pantau transaksi dan tahap berikutnya</p></div><button class="mobile-refresh" type="button" data-mobile-refresh aria-label="Perbarui">↻</button></div>
    ${approvalNotice}
    <div class="mobile-filter-row">${[['ALL','Semua'],['PENDING','Menunggu'],['APPROVED','Disetujui'],['REJECTED','Ditolak']].map(([status,label]) => `<button type="button" data-activity-filter="${status}" class="${status === 'ALL' ? 'active' : ''}">${label}</button>`).join('')}</div>
    <div id="mobile-activity-results" class="mobile-activity-list">${state.mobileActivityRows.length ? state.mobileActivityRows.map((row, index) => mobileActivityCard(row, index)).join('') : '<div class="mobile-info-card static"><span><strong>Belum ada aktivitas</strong><small>Aktivitas akun akan muncul di sini.</small></span></div>'}</div>`;
  bindMobileActivityCards();
  document.querySelector('[data-mobile-open-approval]')?.addEventListener('click', () => openPage('approval'));
  document.querySelector('[data-mobile-refresh]')?.addEventListener('click', () => renderActivity().catch(error => toast(error.message, true)));
  document.querySelectorAll('[data-activity-filter]').forEach(button => button.addEventListener('click', () => {
    document.querySelectorAll('[data-activity-filter]').forEach(item => item.classList.toggle('active', item === button));
    const filter = button.dataset.activityFilter;
    document.querySelectorAll('[data-activity-card-status]').forEach(card => {
      const status = card.dataset.activityCardStatus;
      card.hidden = filter !== 'ALL' && (filter === 'PENDING' ? !['PENDING','OPEN','SETTLEMENT_PENDING'].includes(status) : status !== filter);
    });
  }));
}

async function renderLedger() {
  const canAll = has('ledger.view_all');
  const users = canAll ? await loadUserOptions() : [];
  document.getElementById('page').innerHTML = `
    <div class="page-head"><div><h2>Buku Kas</h2><p>${canAll ? 'Data seluruh pengguna dapat difilter.' : 'Anda hanya melihat transaksi yang dibuat sendiri.'}</p></div><div class="actions">${has('reports.export_all') || has('reports.export_self') ? '<button class="btn btn-ghost" data-export="xlsx">Export Excel</button><button class="btn btn-ghost" data-export="pdf">Export PDF</button>' : ''}</div></div>
    <div class="card"><form id="ledger-filter" class="grid-4">
      ${canAll ? `<div class="field"><label for="filter-user">Pengguna</label><select id="filter-user"><option value="ALL">Seluruh pengguna</option>${users.map(user => `<option value="${escapeHtml(user.userId)}">${escapeHtml(user.name)}</option>`).join('')}</select></div>` : ''}
      <div class="field"><label for="filter-start">Dari tanggal</label><input id="filter-start" type="date"></div><div class="field"><label for="filter-end">Sampai tanggal</label><input id="filter-end" type="date"></div>
      <div class="field"><label for="filter-status">Status</label><select id="filter-status"><option value="">Semua</option><option>APPROVED</option><option>PENDING</option><option>REJECTED</option></select></div>
      <div class="field"><label for="filter-type">Jenis</label><select id="filter-type"><option value="">Semua</option><option value="MASUK">Kas Masuk</option><option value="KELUAR">Kas Keluar</option></select></div>
      <div class="field"><label for="filter-search">Pencarian</label><input id="filter-search" placeholder="No., pihak, keterangan"></div><div class="field" style="align-self:end"><button class="btn btn-primary" type="submit">Terapkan</button></div>
    </form></div><div id="ledger-result" class="card">${empty('Memuat data...')}</div>`;
  document.getElementById('ledger-filter').addEventListener('submit', event => { event.preventDefault(); loadLedger(); });
  document.querySelectorAll('[data-export]').forEach(button => button.addEventListener('click', () => exportLedger(button.dataset.export)));
  await loadLedger();
}

function ledgerQuery() {
  const get = id => document.getElementById(id) ? value(id) : '';
  const params = new URLSearchParams({ userId: get('filter-user'), startDate: get('filter-start'), endDate: get('filter-end'), status: get('filter-status'), type: get('filter-type'), search: get('filter-search') });
  [...params.keys()].forEach(key => { if (!params.get(key)) params.delete(key); });
  return params;
}

async function loadLedger() {
  setLoading(true);
  try {
    const data = await api(`/api/ledger?${ledgerQuery()}`);
    document.getElementById('ledger-result').innerHTML = `<h3>${data.count} transaksi ditampilkan</h3>${transactionTable(data.rows || [], true)}`;
    bindReceiptButtons(); bindApprovalLinkButtons();
  } catch (error) { toast(error.message, true); }
  finally { setLoading(false); }
}

async function exportLedger(format) {
  setLoading(true);
  try {
    const result = await apiBlob(`/api/reports/ledger.${format}?${ledgerQuery()}`);
    const match = result.disposition.match(/filename="?([^";]+)"?/i);
    downloadBlob(result.blob, match ? match[1] : `Buku_Kas.${format}`);
  } catch (error) { toast(error.message, true); }
  finally { setLoading(false); }
}

async function renderMutations() {
  const canAll = has('mutations.view_all');
  const users = canAll ? await loadUserOptions() : [];
  document.getElementById('page').innerHTML = `
    <div class="page-head"><div><h2>Mutasi Kas</h2><p>Rekening koran kas dengan saldo berjalan per pengguna.</p></div><div class="actions"><button class="btn btn-ghost" data-mutation-export="xlsx">Export Excel</button><button class="btn btn-ghost" data-mutation-export="pdf">Export PDF</button></div></div>
    <div class="card"><form id="mutation-filter" class="grid-4">
      ${canAll ? `<div class="field"><label>Pengguna</label><select id="mutation-user"><option value="ALL">Seluruh pengguna</option>${users.map(user => `<option value="${escapeHtml(user.userId)}">${escapeHtml(user.name)}</option>`).join('')}</select></div>` : ''}
      <div class="field"><label>Dari tanggal</label><input id="mutation-start" type="date"></div><div class="field"><label>Sampai tanggal</label><input id="mutation-end" type="date"></div>
      <div class="field"><label>Sumber mutasi</label><select id="mutation-source"><option value="">Semua</option><option value="TRANSACTION">Transaksi</option><option value="TRANSFER">Transfer</option><option value="UMO_ISSUE">Pencairan UMO</option><option value="UMO_RETURN">Pengembalian UMO</option><option value="UMO_EXTRA">Tambahan UMO</option><option value="CORRECTION_REVERSAL">Koreksi</option></select></div>
      <div class="field"><label>Akun</label><select id="mutation-account"><option value="">Semua akun</option>${state.accounts.map(account => `<option value="${escapeHtml(account.accountId)}">${escapeHtml(account.accountCode)} — ${escapeHtml(account.accountName)}</option>`).join('')}</select></div>
      <div class="field"><label>Pencarian</label><input id="mutation-search" placeholder="Referensi atau keterangan"></div><div class="field" style="align-self:end"><button class="btn btn-primary" type="submit">Terapkan</button></div>
    </form></div><div id="mutation-result" class="card">${empty('Memuat mutasi...')}</div>`;
  document.getElementById('mutation-filter').addEventListener('submit', event => { event.preventDefault(); loadMutations(); });
  document.querySelectorAll('[data-mutation-export]').forEach(button => button.addEventListener('click', () => exportMutations(button.dataset.mutationExport)));
  await loadMutations();
}

function mutationQuery() {
  const get = id => document.getElementById(id) ? value(id) : '';
  const params = new URLSearchParams({ userId: get('mutation-user'), startDate: get('mutation-start'), endDate: get('mutation-end'),
    sourceType: get('mutation-source'), accountId: get('mutation-account'), search: get('mutation-search') });
  [...params.keys()].forEach(key => { if (!params.get(key)) params.delete(key); });
  return params;
}

async function loadMutations() {
  const data = await api(`/api/mutations?${mutationQuery()}`);
  const rows = data.rows || [];
  document.getElementById('mutation-result').innerHTML = `<div class="page-head"><div><h3>${data.count} mutasi</h3><p>Saldo akhir cakupan: <strong>${money(data.balance)}</strong></p></div></div>${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Tanggal</th><th>Referensi</th><th>Pengguna</th><th>Sumber/Akun</th><th>Keterangan</th><th>Masuk</th><th>Keluar</th><th>Saldo</th></tr></thead><tbody>${rows.map(row => `<tr><td>${escapeHtml(row.entryDate)}</td><td>${escapeHtml(row.referenceNo)}</td><td>${escapeHtml(row.userName)}</td><td>${escapeHtml(sourceLabel(row.sourceType))}<br><span class="muted">${escapeHtml(row.accountName || row.counterpartName || '-')}${row.coaNumber ? `<br>COA ${escapeHtml(row.coaNumber)} — ${escapeHtml(row.coaName)}` : ''}</span></td><td>${escapeHtml(row.description)}</td><td class="amount amount-in">${row.direction === 'IN' ? money(row.amount) : '-'}</td><td class="amount amount-out">${row.direction === 'OUT' ? money(row.amount) : '-'}</td><td class="amount"><strong>${money(row.balanceAfter)}</strong></td></tr>`).join('')}</tbody></table></div>` : empty('Belum ada mutasi.')}`;
}

async function exportMutations(format) {
  setLoading(true);
  try {
    const result = await apiBlob(`/api/reports/mutations.${format}?${mutationQuery()}`);
    const match = result.disposition.match(/filename="?([^";]+)"?/i);
    downloadBlob(result.blob, match ? match[1] : `Mutasi_Kas.${format}`);
  } catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

async function renderAccountSummary() {
  const initial = await api('/api/account-summary');
  document.getElementById('page').innerHTML = `
    <div class="page-head"><div><h2>Rekap Dana per COA & Akun Kas</h2><p>Total dana dikelompokkan berdasarkan Master COA dan dirinci per akun kas.</p></div>
      <div class="actions">${has('account_summary.export') ? '<button class="btn btn-ghost" data-account-summary-export="xlsx">Export Excel</button><button class="btn btn-ghost" data-account-summary-export="pdf">Export PDF</button>' : ''}</div></div>
    <div class="notice">Hanya transaksi berstatus <strong>APPROVED</strong> yang dihitung. Satu COA dapat merangkum beberapa akun kas yang terhubung.</div>
    <div class="card"><form id="account-summary-filter" class="grid-4">
      <div class="field"><label>Dari tanggal</label><input id="account-summary-start" type="date"></div>
      <div class="field"><label>Sampai tanggal</label><input id="account-summary-end" type="date"></div>
      <div class="field"><label>Master COA</label><select id="account-summary-coa"><option value="">Semua COA</option>${(initial.coas || []).map(coa => `<option value="${escapeHtml(coa.coaId)}">${escapeHtml(coa.accountNumber)} — ${escapeHtml(coa.accountName)}${coa.active ? '' : ' (nonaktif)'}</option>`).join('')}</select></div>
      <div class="field"><label>Akun Kas</label><select id="account-summary-account"><option value="">Semua akun kas</option>${initial.rows.map(row => `<option value="${escapeHtml(row.accountId)}">${escapeHtml(row.accountCode)} — ${escapeHtml(row.accountName)}${row.active ? '' : ' (nonaktif)'}</option>`).join('')}</select></div>
      <div class="field" style="align-self:end"><button class="btn btn-primary" type="submit">Terapkan</button></div>
    </form></div>
    <div id="account-summary-result"></div>`;
  document.getElementById('account-summary-filter').addEventListener('submit', event => { event.preventDefault(); loadAccountSummary(); });
  document.querySelectorAll('[data-account-summary-export]').forEach(button => button.addEventListener('click', () => exportAccountSummary(button.dataset.accountSummaryExport)));
  drawAccountSummary(initial);
}

function accountSummaryQuery() {
  const params = new URLSearchParams({
    startDate: value('account-summary-start'),
    endDate: value('account-summary-end'),
    coaId: value('account-summary-coa'),
    accountId: value('account-summary-account')
  });
  [...params.keys()].forEach(key => { if (!params.get(key)) params.delete(key); });
  return params;
}

async function loadAccountSummary() {
  setLoading(true);
  try { drawAccountSummary(await api(`/api/account-summary?${accountSummaryQuery()}`)); }
  catch (error) { toast(error.message, true); }
  finally { setLoading(false); }
}

function drawAccountSummary(data) {
  const rows = data.rows || [];
  const coaRows = data.coaRows || [];
  const totals = data.totals || {};
  document.getElementById('account-summary-result').innerHTML = `
    <div class="grid-4 summary-metrics">
      <div class="card metric in"><span>Total dana masuk</span><strong>${money(totals.totalIn)}</strong></div>
      <div class="card metric out"><span>Total dana keluar</span><strong>${money(totals.totalOut)}</strong></div>
      <div class="card metric"><span>Penyesuaian</span><strong>${money(totals.totalAdjustment)}</strong></div>
      <div class="card metric ${Number(totals.netAmount) < 0 ? 'out' : 'in'}"><span>Neto periode</span><strong>${money(totals.netAmount)}</strong></div>
    </div>
    <div class="card"><div class="page-head"><div><h3>Rekap per COA</h3><p>${coaRows.length} akun COA ditampilkan</p></div></div>
      ${coaRows.length ? `<div class="table-wrap"><table><thead><tr><th>Nomor COA</th><th>Nama Akun COA</th><th>Akun Kas Terhubung</th><th>Jumlah Transaksi</th><th>Dana Masuk</th><th>Dana Keluar</th><th>Penyesuaian</th><th>Neto</th></tr></thead><tbody>${coaRows.map(row => `<tr><td><strong>${escapeHtml(row.coaNumber)}</strong></td><td>${escapeHtml(row.coaName)}</td><td>${(row.accounts || []).map(account => `<span class="coa-link-item">${escapeHtml(account.accountCode)} — ${escapeHtml(account.accountName)}</span>`).join('') || '-'}</td><td class="amount">${row.transactionCount}</td><td class="amount amount-in">${money(row.totalIn)}</td><td class="amount amount-out">${money(row.totalOut)}</td><td class="amount">${money(row.totalAdjustment)}</td><td class="amount ${row.netAmount < 0 ? 'amount-out' : 'amount-in'}"><strong>${money(row.netAmount)}</strong></td></tr>`).join('')}</tbody></table></div>` : empty('Belum ada COA atau akun kas.')}
    </div>
    <div class="card"><div class="page-head"><div><h3>Rincian per Akun Kas</h3><p>${rows.length} akun kas dan ${Number(totals.transactionCount || 0)} transaksi approved</p></div></div>
      ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Nomor COA</th><th>Kode Akun Kas</th><th>Nama Akun Kas</th><th>Cakupan</th><th>Status</th><th>Jumlah Transaksi</th><th>Dana Masuk</th><th>Dana Keluar</th><th>Penyesuaian</th><th>Neto</th></tr></thead><tbody>${rows.map(row => `<tr><td>${row.coaNumber ? `<strong>${escapeHtml(row.coaNumber)}</strong><br><span class="muted">${escapeHtml(row.coaName)}</span>` : '<span class="status status-pending">BELUM DIPETAKAN</span>'}</td><td><strong>${escapeHtml(row.accountCode)}</strong></td><td>${escapeHtml(row.accountName)}</td><td>${escapeHtml(typeLabel(row.transactionScope))}</td><td>${statusHtml(row.active ? 'ACTIVE' : 'INACTIVE')}</td><td class="amount">${row.transactionCount}</td><td class="amount amount-in">${money(row.totalIn)}</td><td class="amount amount-out">${money(row.totalOut)}</td><td class="amount">${money(row.totalAdjustment)}</td><td class="amount ${row.netAmount < 0 ? 'amount-out' : 'amount-in'}"><strong>${money(row.netAmount)}</strong></td></tr>`).join('')}</tbody></table></div>` : empty('Belum ada akun.')}
    </div>`;
}

async function exportAccountSummary(format) {
  setLoading(true);
  try {
    const result = await apiBlob(`/api/reports/account-summary.${format}?${accountSummaryQuery()}`);
    const match = result.disposition.match(/filename="?([^";]+)"?/i);
    downloadBlob(result.blob, match ? match[1] : `Rekap_Dana_Akun.${format}`);
  } catch (error) { toast(error.message, true); }
  finally { setLoading(false); }
}

async function renderAccountComparison(month1 = '', month2 = '', userId = '') {
  const query = new URLSearchParams({ month1, month2, userId });
  [...query.keys()].forEach(key => { if (!query.get(key)) query.delete(key); });
  const data = await api(`/api/account-comparison?${query}`);
  document.getElementById('page').innerHTML = `
    <div class="page-head"><div><h2>Perbandingan Dana per Akun</h2><p>Perbandingan total transaksi approved antara dua bulan.</p></div></div>
    <div class="card"><form id="account-comparison-filter" class="grid-4">
      <div class="field"><label>Bulan 1</label><input id="comparison-month-1" type="month" value="${escapeHtml(data.month1)}" required></div>
      <div class="field"><label>Bulan 2</label><input id="comparison-month-2" type="month" value="${escapeHtml(data.month2)}" required></div>
      ${data.canViewAll ? `<div class="field"><label>Pengguna</label><select id="comparison-user"><option value="ALL">Seluruh pengguna</option>${data.users.map(user => `<option value="${escapeHtml(user.userId)}" ${data.userId === user.userId ? 'selected' : ''}>${escapeHtml(user.name)}</option>`).join('')}</select></div>` : ''}
      <div class="field" style="align-self:end"><button class="btn btn-primary" type="submit">Bandingkan</button></div>
    </form></div>
    <div class="card">${accountComparisonTable(data)}</div>`;
  document.getElementById('account-comparison-filter').addEventListener('submit', event => {
    event.preventDefault();
    renderAccountComparison(value('comparison-month-1'), value('comparison-month-2'), document.getElementById('comparison-user') ? value('comparison-user') : '');
  });
}

function accountComparisonTable(data) {
  const rows = data.rows || [];
  if (!rows.length) return empty('Belum ada akun untuk dibandingkan.');
  return `<div class="table-wrap"><table><thead><tr><th>Kode</th><th>Nama Akun</th><th>${escapeHtml(monthLabel(data.month1))}</th><th>${escapeHtml(monthLabel(data.month2))}</th><th>Selisih</th></tr></thead><tbody>${rows.map(row => `<tr><td><strong>${escapeHtml(row.accountCode)}</strong></td><td>${escapeHtml(row.accountName)}</td><td class="amount">${money(row.month1Amount)}</td><td class="amount">${money(row.month2Amount)}</td><td class="amount ${row.difference < 0 ? 'amount-out' : row.difference > 0 ? 'amount-in' : ''}"><strong>${money(row.difference)}</strong></td></tr>`).join('')}</tbody></table></div>`;
}

async function renderAccountList() {
  const data = await api('/api/accounts');
  document.getElementById('page').innerHTML = `<div class="page-head"><div><h2>Daftar Akun</h2><p>Referensi akun transaksi dan batas auto-approval yang berlaku.</p></div></div><div class="card">${readOnlyAccountTable(data.accounts || [])}</div>`;
}

function readOnlyAccountTable(accounts) {
  if (!accounts.length) return empty('Belum ada akun aktif.');
  return `<div class="table-wrap"><table><thead><tr><th>Kode Akun Kas</th><th>Nama Akun Kas</th><th>Nomor COA</th><th>Nama Akun COA</th><th>Jenis transaksi</th><th>Limit auto-approval</th><th>Bukti</th><th>Underlying document</th></tr></thead><tbody>${accounts.map(account => `<tr><td><strong>${escapeHtml(account.accountCode)}</strong></td><td>${escapeHtml(account.accountName)}</td><td>${escapeHtml(account.coaNumber || '-')}</td><td>${escapeHtml(account.coaName || 'Belum dipetakan')}</td><td>${escapeHtml(typeLabel(account.transactionScope))}</td><td class="amount">${money(account.approvalLimit)}</td><td>${account.receiptRequired ? 'Wajib' : 'Opsional'}</td><td>${account.underlyingRequired ? 'Wajib' : 'Opsional'}</td></tr>`).join('')}</tbody></table></div>`;
}

function approvalResultHtml(result) {
  if (!result.approvalUrl) return '';
  return `<br><br><label>Tautan approval</label><div class="copy-row"><input class="approval-url-field readonly-link" readonly aria-readonly="true" value="${escapeHtml(result.approvalUrl)}"><button type="button" class="btn btn-sm copy-generated-link">Salin tautan</button></div>`;
}

function bindGeneratedLink() {
  const button = document.querySelector('.copy-generated-link');
  const input = document.querySelector('.approval-url-field');
  if (button && input) button.addEventListener('click', () => copyText(input.value));
}

async function renderTransfers() {
  const data = await api('/api/transfers');
  const form = has('transfers.create') ? `<div class="card"><h3>Ajukan Transfer Kas</h3><p class="muted">Saldo Anda: <strong>${money(data.balance)}</strong>. Transfer selalu memerlukan approval SPV.</p><form id="transfer-form"><div class="grid-3"><div class="field"><label>Tanggal</label><input id="transfer-date" type="date" value="${todayInput()}" required></div><div class="field"><label>Penerima</label><select id="transfer-recipient" required><option value="">Pilih staff...</option>${(data.recipients || []).map(user => `<option value="${escapeHtml(user.userId)}">${escapeHtml(user.name)}</option>`).join('')}</select></div><div class="field"><label>Nominal</label><input id="transfer-amount" class="money-input" type="text" inputmode="numeric" autocomplete="off" placeholder="0" required></div></div><div class="field"><label>Keterangan</label><textarea id="transfer-description" maxlength="500" required></textarea></div><div id="transfer-result"></div><button class="btn btn-primary" type="submit">Ajukan transfer</button></form></div>` : '';
  document.getElementById('page').innerHTML = `<div class="page-head"><div><h2>Transfer Kas Antar-Staff</h2><p>Transfer hanya menggeser saldo antar pengguna dan tidak menjadi biaya.</p></div></div>${form}<div class="card"><h3>Riwayat Transfer</h3>${transferTable(data.rows || [])}</div>`;
  const element = document.getElementById('transfer-form'); if (element) element.addEventListener('submit', submitTransfer);
  bindApprovalLinkButtons();
}

function transferTable(rows) {
  if (!rows.length) return empty('Belum ada transfer kas.');
  return `<div class="table-wrap"><table><thead><tr><th>No.</th><th>Tanggal</th><th>Dari</th><th>Ke</th><th>Keterangan</th><th>Status</th><th>Nominal</th><th>Aksi</th></tr></thead><tbody>${rows.map(row => `<tr><td>${escapeHtml(row.transferNo)}</td><td>${escapeHtml(row.transferDate)}</td><td>${escapeHtml(row.senderName)}</td><td>${escapeHtml(row.recipientName)}</td><td>${escapeHtml(row.description)}</td><td>${statusHtml(row.status)}</td><td class="amount">${money(row.amount)}</td><td>${row.approvalId ? `<button class="btn btn-sm" data-approval-link="${escapeHtml(row.approvalId)}">Salin link approval</button>` : '-'}</td></tr>`).join('')}</tbody></table></div>`;
}

async function submitTransfer(event) {
  event.preventDefault();
  const submission = beginFinancialSubmit(event.currentTarget);
  if (!submission) return;
  setLoading(true);
  let saved = false;
  let failure = null;
  try {
    const result = await api('/api/transfers', {
      method: 'POST',
      body: { transferDate: value('transfer-date'), recipientUserId: value('transfer-recipient'), amount: parseMoney(value('transfer-amount')), description: value('transfer-description') },
      ...financialRequestOptions(submission)
    });
    saved = true;
    const replay = result.duplicate ? '<br><small>Permintaan sebelumnya ditemukan; tidak dibuat transfer ganda.</small>' : '';
    document.getElementById('transfer-result').innerHTML = `<div class="notice success"><strong>${escapeHtml(result.transferNo)}</strong> menunggu approval.${replay}${approvalResultHtml(result)}</div>`;
    bindGeneratedLink();
    refreshAfterFinancialSave();
  } catch (error) {
    failure = error;
    toast(financialSubmitError(error), true);
  } finally {
    finishFinancialSubmit(submission, { success: saved, error: failure });
    setLoading(false);
  }
}

async function renderUmo() {
  const data = await api('/api/umo'); state.umoRows = data.rows || []; state.umoCanManage = Boolean(data.canManage);
  const defaultDue = datePlusDays(Number(data.dueDays || 3));
  const form = has('umo.create') ? `<div class="card"><h3>Buat Uang Muka Operasional</h3><p class="muted">Saldo Anda ${money(data.balance)}. UMO di atas ${money(data.approvalLimit)} memerlukan approval.</p><form id="umo-form"><div class="grid-4"><div class="field"><label>Tanggal</label><input id="umo-date" type="date" value="${todayInput()}" required></div><div class="field"><label>Batas pertanggungjawaban</label><input id="umo-due" type="date" value="${defaultDue}" required></div><div class="field"><label>Pembawa/penerima uang</label><input id="umo-bearer" maxlength="120" required></div><div class="field"><label>Nominal UMO</label><input id="umo-amount" class="money-input" type="text" inputmode="numeric" autocomplete="off" placeholder="0" required></div></div><div class="field"><label>Keperluan sementara</label><textarea id="umo-purpose" maxlength="500" required></textarea></div><div id="umo-result"></div><button class="btn btn-primary" type="submit">Catat UMO</button></form></div>` : '';
  document.getElementById('page').innerHTML = `<div class="page-head"><div><h2>Uang Muka Operasional (UMO)</h2><p>Pengeluaran sementara yang belum diketahui akun dan realisasi akhirnya.</p></div></div>${form}<div class="card"><h3>Daftar UMO</h3>${umoTable(data.rows || [])}</div>`;
  const formElement = document.getElementById('umo-form'); if (formElement) formElement.addEventListener('submit', submitUmo);
  document.querySelectorAll('[data-umo-settle]').forEach(button => button.addEventListener('click', () => openUmoSettlement(button.dataset.umoSettle)));
  document.querySelectorAll('[data-umo-receipt]').forEach(button => button.addEventListener('click', () => window.open(`/api/umo/${encodeURIComponent(button.dataset.umoReceipt)}/receipt`, '_blank', 'noopener')));
  document.querySelectorAll('[data-umo-pdf]').forEach(button => button.addEventListener('click', () => window.open(`/api/umo/${encodeURIComponent(button.dataset.umoPdf)}/disbursement-receipt.pdf`, '_blank', 'noopener')));
  document.querySelectorAll('[data-umo-edit]').forEach(button => button.addEventListener('click', () => openUmoCorrection(button.dataset.umoEdit)));
  document.querySelectorAll('[data-umo-delete]').forEach(button => button.addEventListener('click', () => openUmoDelete(button.dataset.umoDelete)));
  document.querySelectorAll('[data-umo-correct-realization]').forEach(button => button.addEventListener('click', () => openUmoRealizationCorrection(button.dataset.umoCorrectRealization)));
  bindApprovalLinkButtons();
}

function umoTable(rows) {
  if (!rows.length) return empty('Belum ada UMO.');
  return `<div class="table-wrap"><table><thead><tr><th>No.</th><th>Staff/Pembawa</th><th>Keperluan</th><th>Jatuh tempo</th><th>UMO</th><th>Realisasi</th><th>Status</th><th>Aksi</th></tr></thead><tbody>${rows.map(row => `<tr class="${row.overdue ? 'row-overdue' : ''}"><td>${escapeHtml(row.umoNo)}<br><span class="muted">${escapeHtml(row.advanceDate)}</span></td><td>${escapeHtml(row.userName)}<br><span class="muted">${escapeHtml(row.bearerName)}</span></td><td>${escapeHtml(row.purpose)}</td><td>${escapeHtml(row.dueDate)}${row.overdue ? '<br><span class="status status-rejected">TERLAMBAT</span>' : ''}</td><td class="amount">${money(row.advanceAmount)}</td><td class="amount">${row.settledAmount ? money(row.settledAmount) : '-'}</td><td>${statusHtml(row.status)}</td><td><div class="actions">${row.status === 'OPEN' && (row.userId === state.user.userId || has('umo.view_all')) ? `<button class="btn btn-primary btn-sm" data-umo-settle="${escapeHtml(row.umoId)}">Pertanggungjawabkan</button>` : ''}${state.umoCanManage && row.canEdit ? `<button class="btn btn-sm" data-umo-edit="${escapeHtml(row.umoId)}">Koreksi</button>` : ''}${state.umoCanManage && row.canDelete ? `<button class="btn btn-danger btn-sm" data-umo-delete="${escapeHtml(row.umoId)}">Hapus</button>` : ''}${row.status === 'SETTLED' && (row.correctionTransactions || []).length && has('corrections.create') ? `<button class="btn btn-sm" data-umo-correct-realization="${escapeHtml(row.umoId)}">Koreksi realisasi</button>` : ''}${row.receiptPdfAvailable ? `<button class="btn btn-sm" data-umo-pdf="${escapeHtml(row.umoId)}">PDF tanda terima</button>` : ''}${row.receiptAvailable ? `<button class="btn btn-sm" data-umo-receipt="${escapeHtml(row.umoId)}">Bukti</button>` : ''}${row.approvalId ? `<button class="btn btn-sm" data-approval-link="${escapeHtml(row.approvalId)}">Salin link approval</button>` : ''}</div></td></tr>`).join('')}</tbody></table></div>`;
}

function openUmoCorrection(umoId) {
  const row = (state.umoRows || []).find(item => item.umoId === umoId); if (!row) return;
  openModal(`<h2>Koreksi ${escapeHtml(row.umoNo)}</h2><div class="notice">Koreksi hanya mengubah UMO yang belum direalisasikan. Saldo dan mutasi pencairan akan disesuaikan otomatis.</div><form id="umo-correction-form"><div class="grid-2"><div class="field"><label>Tanggal UMO</label><input id="umo-correction-date" type="date" value="${escapeHtml(row.advanceDate)}" required></div><div class="field"><label>Jatuh tempo</label><input id="umo-correction-due" type="date" value="${escapeHtml(row.dueDate)}" required></div><div class="field"><label>Pembawa/penerima uang</label><input id="umo-correction-bearer" maxlength="120" value="${escapeHtml(row.bearerName)}" required></div><div class="field"><label>Nominal UMO</label><input id="umo-correction-amount" class="money-input" type="text" inputmode="numeric" value="${escapeHtml(formatMoneyInput(row.advanceAmount))}" required></div></div><div class="field"><label>Keperluan</label><textarea id="umo-correction-purpose" maxlength="500" required>${escapeHtml(row.purpose)}</textarea></div><div class="field"><label>Alasan koreksi</label><textarea id="umo-correction-reason" maxlength="500" required></textarea></div>${adminVerificationField('umo-correction-password')}<button class="btn btn-primary" type="submit">Backup & Simpan Koreksi</button></form>`);
  document.getElementById('umo-correction-form').addEventListener('submit', event => submitUmoCorrection(event, umoId));
}

async function submitUmoCorrection(event, umoId) {
  event.preventDefault(); setLoading(true);
  try {
    const result = await api(`/api/admin/umo/${encodeURIComponent(umoId)}`, { method: 'PATCH', body: {
      advanceDate: value('umo-correction-date'), dueDate: value('umo-correction-due'), bearerName: value('umo-correction-bearer'),
      advanceAmount: parseMoney(value('umo-correction-amount')), purpose: value('umo-correction-purpose'),
      reason: value('umo-correction-reason'), ...adminVerificationPayload('umo-correction-password')
    } });
    closeModal(); toast(`UMO berhasil dikoreksi. Backup: ${result.backupFileName}`); await renderUmo();
  } catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

function openUmoDelete(umoId) {
  const row = (state.umoRows || []).find(item => item.umoId === umoId); if (!row) return;
  openModal(`<h2>Hapus ${escapeHtml(row.umoNo)}</h2><div class="notice warn"><strong>Perhatian:</strong> UMO akan dihapus permanen bersama mutasi pencairannya. Database dibackup otomatis sebelum proses.</div><form id="umo-delete-form"><div class="field"><label>Alasan penghapusan</label><textarea id="umo-delete-reason" maxlength="500" required></textarea></div><div class="grid-2">${adminVerificationField('umo-delete-password')}<div class="field"><label>Ketik HAPUS UMO</label><input id="umo-delete-confirmation" autocomplete="off" required></div></div><button class="btn btn-danger" type="submit">Backup & Hapus Permanen</button></form>`);
  document.getElementById('umo-delete-form').addEventListener('submit', event => deleteUmo(event, umoId));
}

async function deleteUmo(event, umoId) {
  event.preventDefault();
  if (value('umo-delete-confirmation').toUpperCase() !== 'HAPUS UMO') return toast('Teks konfirmasi belum sesuai.', true);
  if (!window.confirm('UMO dan mutasi pencairannya akan dihapus setelah backup dibuat. Lanjutkan?')) return;
  setLoading(true);
  try {
    const result = await api(`/api/admin/umo/${encodeURIComponent(umoId)}`, { method: 'DELETE', body: {
      reason: value('umo-delete-reason'), ...adminVerificationPayload('umo-delete-password'), confirmation: value('umo-delete-confirmation')
    } });
    closeModal(); toast(`${result.umoNo} dihapus. Backup: ${result.backupFileName}`); await renderUmo();
  } catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

function openUmoRealizationCorrection(umoId) {
  const row = (state.umoRows || []).find(item => item.umoId === umoId); if (!row) return;
  const transactions = row.correctionTransactions || [];
  if (transactions.length === 1) return beginUmoTransactionCorrection(transactions[0].transactionId, row.umoNo);
  openModal(`<h2>Koreksi realisasi ${escapeHtml(row.umoNo)}</h2><p class="muted">Pilih transaksi hasil pertanggungjawaban yang akan direversal atau diganti.</p><div class="actions correction-target-list">${transactions.map(tx => `<button class="btn btn-sm" data-umo-correction-target="${escapeHtml(tx.transactionId)}">${escapeHtml(tx.transactionNo)} — ${money(tx.amount)} — ${escapeHtml(tx.description)}</button>`).join('')}</div>`);
  document.querySelectorAll('[data-umo-correction-target]').forEach(button => button.addEventListener('click', () => beginUmoTransactionCorrection(button.dataset.umoCorrectionTarget, row.umoNo)));
}

function beginUmoTransactionCorrection(transactionId, umoNo) {
  state.pendingCorrectionTransactionId = transactionId;
  state.pendingCorrectionReason = `Koreksi realisasi ${umoNo}`;
  closeModal(); openPage('corrections');
}

async function submitUmo(event) {
  event.preventDefault();
  const submission = beginFinancialSubmit(event.currentTarget);
  if (!submission) return;
  setLoading(true);
  let saved = false;
  let failure = null;
  try {
    const result = await api('/api/umo', {
      method: 'POST',
      body: { advanceDate: value('umo-date'), dueDate: value('umo-due'), bearerName: value('umo-bearer'), advanceAmount: parseMoney(value('umo-amount')), purpose: value('umo-purpose') },
      ...financialRequestOptions(submission)
    });
    saved = true;
    const pdfButton = result.receiptPdfUrl ? `<br><br><a class="btn btn-sm" href="${escapeHtml(result.receiptPdfUrl)}" target="_blank" rel="noopener">Cetak PDF tanda terima</a>` : '';
    const replay = result.duplicate ? '<br><small>Permintaan sebelumnya ditemukan; tidak dibuat UMO ganda.</small>' : '';
    document.getElementById('umo-result').innerHTML = `<div class="notice success"><strong>${escapeHtml(result.umoNo)}</strong> tersimpan dengan status ${escapeHtml(result.status)}.${replay}${approvalResultHtml(result)}${pdfButton}</div>`;
    bindGeneratedLink();
    refreshAfterFinancialSave();
  } catch (error) {
    failure = error;
    toast(financialSubmitError(error), true);
  } finally {
    finishFinancialSubmit(submission, { success: saved, error: failure });
    setLoading(false);
  }
}

function openUmoSettlement(umoId) {
  const row = (state.umoRows || []).find(item => item.umoId === umoId); if (!row) return;
  const accountOptions = state.accounts.filter(account => ['KELUAR','BOTH'].includes(account.transactionScope)).map(account => `<option value="${escapeHtml(account.accountId)}">${escapeHtml(account.accountCode)} — ${escapeHtml(account.accountName)} (limit ${money(account.approvalLimit)})</option>`).join('');
  openModal(`<h2>Pertanggungjawaban ${escapeHtml(row.umoNo)}</h2><p>UMO awal: <strong>${money(row.advanceAmount)}</strong></p><form id="umo-settlement-form"><div id="umo-allocation-list"><div class="allocation-row grid-3"><div class="field"><label>Akun</label><select class="umo-allocation-account" required><option value="">Pilih akun...</option>${accountOptions}</select></div><div class="field"><label>Nominal realisasi</label><input class="umo-allocation-amount money-input" type="text" inputmode="numeric" autocomplete="off" placeholder="0" required></div><div class="field"><label>Keterangan</label><input class="umo-allocation-description" value="${escapeHtml(row.purpose)}" required></div></div></div><button id="add-umo-allocation" class="btn btn-sm" type="button">Tambah akun</button>${receiptPicker('umo-settlement-receipt', 'Nota/bukti realisasi')}<div class="field"><label>Catatan</label><textarea id="umo-settlement-note"></textarea></div><button class="btn btn-primary" type="submit">Simpan pertanggungjawaban</button></form>`);
  bindReceiptPickers(document.getElementById('umo-settlement-form'));
  document.getElementById('add-umo-allocation').addEventListener('click', () => {
    const first = document.querySelector('.allocation-row'); const clone = first.cloneNode(true); clone.querySelectorAll('input,select').forEach(input => { input.value = ''; }); document.getElementById('umo-allocation-list').appendChild(clone);
  });
  document.getElementById('umo-settlement-form').addEventListener('submit', event => submitUmoSettlement(event, umoId));
}

async function submitUmoSettlement(event, umoId) {
  event.preventDefault();
  const submission = beginFinancialSubmit(event.currentTarget);
  if (!submission) return;
  const allocations = [...document.querySelectorAll('.allocation-row')].map(row => ({ accountId: row.querySelector('.umo-allocation-account').value, amount: parseMoney(row.querySelector('.umo-allocation-amount').value), description: row.querySelector('.umo-allocation-description').value }));
  const receipt = selectedReceipt('umo-settlement-receipt');
  if (!receipt) {
    finishFinancialSubmit(submission, { error: { status: 400 } });
    return toast('Nota atau bukti realisasi wajib dipilih.', true);
  }
  const form = new FormData();
  form.set('allocations', JSON.stringify(allocations));
  form.set('note', value('umo-settlement-note'));
  form.set('receipt', receipt);
  setLoading(true);
  let saved = false;
  let failure = null;
  try {
    const result = await api(`/api/umo/${encodeURIComponent(umoId)}/settlement`, { method: 'POST', body: form, ...financialRequestOptions(submission) });
    saved = true;
    closeModal();
    toast(`${result.umoNo} dipertanggungjawabkan dengan status ${result.status}.`);
    await renderUmo();
    refreshAfterFinancialSave();
  } catch (error) {
    failure = error;
    toast(financialSubmitError(error), true);
  } finally {
    finishFinancialSubmit(submission, { success: saved, error: failure });
    setLoading(false);
  }
}

async function renderCorrections() {
  const data = await api('/api/corrections'); state.correctableTransactions = data.transactions || [];
  const form = has('corrections.create') ? `<div class="card"><h3>Ajukan Koreksi</h3><form id="correction-form"><div class="grid-2"><div class="field"><label>Transaksi asal</label><select id="correction-original" required><option value="">Pilih transaksi...</option>${(data.transactions || []).map(tx => `<option value="${escapeHtml(tx.transactionId)}">${escapeHtml(tx.transactionNo)} — ${money(tx.amount)} — ${escapeHtml(tx.description)}</option>`).join('')}</select></div><div class="field"><label>Jenis koreksi</label><select id="correction-type"><option value="REVERSAL">Reversal/pembatalan penuh</option><option value="REPLACEMENT">Koreksi dan transaksi pengganti</option></select></div></div><div class="field"><label>Alasan koreksi</label><textarea id="correction-reason" required></textarea></div><div id="correction-replacement" class="hidden"><div class="grid-3"><div class="field"><label>Tanggal pengganti</label><input id="correction-date" type="date"></div><div class="field"><label>Jenis</label><select id="correction-tx-type"><option value="KELUAR">Kas Keluar</option><option value="MASUK">Kas Masuk</option></select></div><div class="field"><label>Akun</label><select id="correction-account">${state.accounts.map(account => `<option value="${escapeHtml(account.accountId)}">${escapeHtml(account.accountCode)} — ${escapeHtml(account.accountName)}</option>`).join('')}</select></div></div><div class="grid-2"><div class="field"><label>Nominal</label><input id="correction-amount" class="money-input" type="text" inputmode="numeric" autocomplete="off" placeholder="0"></div><div class="field"><label>Pihak terkait</label><input id="correction-counterparty"></div></div><div class="field"><label>Keterangan transaksi pengganti</label><textarea id="correction-description"></textarea></div>${receiptPicker('correction-receipt', 'Bukti pengganti (opsional)')}</div><div id="correction-result"></div><button class="btn btn-primary" type="submit">Ajukan koreksi</button></form></div>` : '';
  document.getElementById('page').innerHTML = `<div class="page-head"><div><h2>Koreksi Transaksi</h2><p>Transaksi approved tidak dihapus; sistem membuat reversal dan, bila perlu, transaksi pengganti.</p></div></div>${form}<div class="card"><h3>Riwayat Koreksi</h3>${correctionTable(data.rows || [])}</div>`;
  const formElement = document.getElementById('correction-form');
  if (formElement) {
    document.getElementById('correction-type').addEventListener('change', updateCorrectionForm); document.getElementById('correction-original').addEventListener('change', prefillCorrection); formElement.addEventListener('submit', submitCorrection); bindReceiptPickers(formElement);
    if (state.pendingCorrectionTransactionId && (data.transactions || []).some(tx => tx.transactionId === state.pendingCorrectionTransactionId)) {
      document.getElementById('correction-original').value = state.pendingCorrectionTransactionId;
      document.getElementById('correction-type').value = 'REPLACEMENT';
      document.getElementById('correction-reason').value = state.pendingCorrectionReason;
      updateCorrectionForm(); prefillCorrection();
    }
    state.pendingCorrectionTransactionId = ''; state.pendingCorrectionReason = '';
  }
  bindApprovalLinkButtons();
}

function updateCorrectionForm() { document.getElementById('correction-replacement').classList.toggle('hidden', value('correction-type') !== 'REPLACEMENT'); }
function prefillCorrection() { const tx = (state.correctableTransactions || []).find(item => item.transactionId === value('correction-original')); if (!tx) return; document.getElementById('correction-date').value = tx.transactionDate; document.getElementById('correction-tx-type').value = tx.type; document.getElementById('correction-account').value = tx.accountId; document.getElementById('correction-amount').value = formatMoneyInput(tx.amount); document.getElementById('correction-counterparty').value = tx.counterparty || ''; document.getElementById('correction-description').value = tx.description; }

function correctionTable(rows) {
  if (!rows.length) return empty('Belum ada koreksi transaksi.');
  return `<div class="table-wrap"><table><thead><tr><th>No. Koreksi</th><th>Transaksi Asal</th><th>Jenis</th><th>Alasan</th><th>Pengaju</th><th>Status</th><th>Aksi</th></tr></thead><tbody>${rows.map(row => `<tr><td>${escapeHtml(row.correctionNo)}</td><td>${escapeHtml(row.originalTransactionNo)}</td><td>${escapeHtml(row.correctionType)}</td><td>${escapeHtml(row.reason)}</td><td>${escapeHtml(row.createdByName)}</td><td>${statusHtml(row.status)}</td><td>${row.approvalId ? `<button class="btn btn-sm" data-approval-link="${escapeHtml(row.approvalId)}">Salin link approval</button>` : '-'}</td></tr>`).join('')}</tbody></table></div>`;
}

async function submitCorrection(event) {
  event.preventDefault();
  const submission = beginFinancialSubmit(event.currentTarget);
  if (!submission) return;
  const form = new FormData();
  const type = value('correction-type');
  form.set('originalTransactionId', value('correction-original'));
  form.set('correctionType', type);
  form.set('reason', value('correction-reason'));
  if (type === 'REPLACEMENT') {
    form.set('transactionDate', value('correction-date'));
    form.set('type', value('correction-tx-type'));
    form.set('accountId', value('correction-account'));
    form.set('amount', String(parseMoney(value('correction-amount'))));
    form.set('counterparty', value('correction-counterparty'));
    form.set('description', value('correction-description'));
    const receipt = selectedReceipt('correction-receipt');
    if (receipt) form.set('receipt', receipt);
  }
  setLoading(true);
  let saved = false;
  let failure = null;
  try {
    const result = await api('/api/corrections', { method: 'POST', body: form, ...financialRequestOptions(submission) });
    saved = true;
    const replay = result.duplicate ? '<br><small>Permintaan sebelumnya ditemukan; tidak dibuat koreksi ganda.</small>' : '';
    document.getElementById('correction-result').innerHTML = `<div class="notice success"><strong>${escapeHtml(result.correctionNo)}</strong> menunggu approval.${replay}${approvalResultHtml(result)}</div>`;
    bindGeneratedLink();
    refreshAfterFinancialSave();
  } catch (error) {
    failure = error;
    toast(financialSubmitError(error), true);
  } finally {
    finishFinancialSubmit(submission, { success: saved, error: failure });
    setLoading(false);
  }
}

async function renderApproval() {
  const data = await api('/api/approvals');
  state.approvalCount = data.rows.length; renderNavigation();
  document.getElementById('page').innerHTML = `<div class="page-head"><div><h2>Approval</h2><p>Transaksi, transfer, koreksi, dan UMO yang menunggu keputusan.</p></div></div><div class="card">${approvalTable(data.rows)}</div>`;
  bindApprovalButtons(); bindApprovalReceiptButtons(data.rows); bindApprovalUnderlyingButtons(); bindApprovalLinkButtons();
}

function approvalCard(row) {
  const decisions = has('approvals.decide') && row.status === 'PENDING'
    ? `<button class="btn btn-success" data-decision="APPROVED" data-approval-id="${escapeHtml(row.approvalId)}">Setujui</button><button class="btn btn-danger" data-decision="REJECTED" data-approval-id="${escapeHtml(row.approvalId)}">Tolak</button>`
    : '';
  return `<div class="card"><div class="grid-3"><div><span class="muted">Tanggal</span><h3>${escapeHtml(row.transactionDate)}</h3></div><div><span class="muted">Akun</span><h3>${escapeHtml(row.accountName)}</h3></div><div><span class="muted">Nominal</span><h3>${money(row.amount)}</h3></div></div><p><strong>Dibuat oleh:</strong> ${escapeHtml(row.createdByName)}</p><p><strong>Pihak terkait:</strong> ${escapeHtml(row.counterparty || '-')}</p><p><strong>Keterangan:</strong><br>${escapeHtml(row.description)}</p><div class="actions">${row.receiptAvailable ? `<button class="btn btn-ghost" data-receipt="${escapeHtml(row.transactionId)}">Lihat bukti</button>` : ''}${decisions}</div></div>`;
}

function approvalTable(rows) {
  if (!rows.length) return empty('Tidak ada data yang menunggu approval.');
  return `<div class="table-wrap"><table><thead><tr><th>No./Jenis</th><th>Tanggal</th><th>Pengguna</th><th>Akun/Alur</th><th>Keterangan</th><th>Nominal</th><th>Aksi</th></tr></thead><tbody>${rows.map(row => `<tr><td><strong>${escapeHtml(row.referenceNo || row.transactionNo)}</strong><br><span class="muted">${escapeHtml(row.title || row.entityType)}</span></td><td>${escapeHtml(row.transactionDate)}</td><td>${escapeHtml(row.createdByName)}${row.delegated ? `<br><span class="muted">Delegasi: ${escapeHtml(row.enteredByName)}</span>` : ''}</td><td>${escapeHtml(row.accountCode || '')} — ${escapeHtml(row.accountName)}${row.coaNumber ? `<br><span class="muted">COA ${escapeHtml(row.coaNumber)} — ${escapeHtml(row.coaName)}</span>` : ''}</td><td>${escapeHtml(row.description)}${expenseApprovalDetails(row.expenseApproval, true)}</td><td class="amount">${money(row.amount)}</td><td><div class="actions"><button class="btn btn-sm" data-approval-link="${escapeHtml(row.approvalId)}">Salin link</button>${row.receiptAvailable ? `<button class="btn btn-sm" data-approval-receipt="${escapeHtml(row.approvalId)}">Bukti (${row.receipts?.length || 1})</button>` : ''}${row.underlyingAvailable ? `<button class="btn btn-sm" data-approval-underlying="${escapeHtml(row.approvalId)}">Underlying</button>` : ''}${has('approvals.decide') ? `<button class="btn btn-success btn-sm" data-decision="APPROVED" data-approval-id="${escapeHtml(row.approvalId)}">Setujui</button><button class="btn btn-danger btn-sm" data-decision="REJECTED" data-approval-id="${escapeHtml(row.approvalId)}">Tolak</button>` : ''}</div></td></tr>`).join('')}</tbody></table></div>`;
}

function bindApprovalReceiptButtons(rows) {
  const approvals = new Map(rows.map(row => [row.approvalId, row]));
  document.querySelectorAll('[data-approval-receipt]').forEach(button => button.addEventListener('click', () => {
    openReceiptGallery(approvals.get(button.dataset.approvalReceipt)?.receipts || []);
  }));
}
function bindApprovalUnderlyingButtons() { document.querySelectorAll('[data-approval-underlying]').forEach(button => button.addEventListener('click', () => window.open(`/api/approvals/${encodeURIComponent(button.dataset.approvalUnderlying)}/underlying`, '_blank', 'noopener'))); }

function bindApprovalButtons() {
  document.querySelectorAll('[data-decision]').forEach(button => button.addEventListener('click', async () => {
    const decision = button.dataset.decision;
    const note = decision === 'REJECTED' ? prompt('Alasan penolakan (wajib):') : (prompt('Catatan approval (opsional):') || '');
    if (decision === 'REJECTED' && !note) return;
    setLoading(true);
    try {
      const result = await api(`/api/approvals/${encodeURIComponent(button.dataset.approvalId)}/decision`, { method: 'POST', body: { decision, note: note || '' } });
      toast(`${result.referenceNo} berhasil diproses.`); await bootstrap(); await renderApproval();
    } catch (error) { toast(error.message, true); }
    finally { setLoading(false); }
  }));
}

async function renderUsers() {
  const data = await api('/api/admin/users');
  const accessEnabled = Boolean(state.config?.auth?.accessHandoffEnabled);
  document.getElementById('page').innerHTML = `
    <div class="page-head"><div><h2>Pengguna</h2><p>${accessEnabled ? 'Akun internal serta role dikelola melalui AXINDO Access. Untuk akun pegawai lokal, gunakan menu User Delegasi.' : 'Buat akun dan tentukan role dasar. Izin detail diatur dari menu Hak Akses.'}</p></div></div>
    <div class="section-grid"><div class="card">${accessEnabled ? `<h3>AXINDO Access</h3><div class="notice"><strong>Penautan data lama:</strong> isi email AXINDO ID pada pengguna lokal lama. Saat login AXINDO ID pertama, akun akan ditautkan ke user yang sama sehingga riwayat transaksi tidak berpindah.</div>` : `<h3>Tambah pengguna</h3><form id="user-form"><div class="field"><label>Nama</label><input id="new-name" required></div><div class="field"><label>Username</label><input id="new-username" required></div><div class="field"><label>Email AXINDO ID</label><input id="new-email" type="email" placeholder="nama@axindo-network.id"></div><div class="field"><label>Password awal</label><input id="new-password" type="password" minlength="8" required></div><div class="field"><label>Role dasar</label><select id="new-role"><option value="STAFF">Staff</option><option value="SPV">Supervisor</option><option value="SUPER_USER">Super User</option></select></div><button class="btn btn-primary" type="submit">Simpan pengguna</button></form>`}</div>
    <div class="card"><h3>Daftar pengguna</h3>${userTable(data.users)}</div></div>`;
  document.getElementById('user-form')?.addEventListener('submit', createUser);
  document.querySelectorAll('[data-user-assignment]').forEach(button => button.addEventListener('click', () => openSupervisorChecklist(data, button.dataset.userAssignment)));
  document.querySelectorAll('[data-user-role]').forEach(select => select.addEventListener('change', () => updateUser(select.dataset.userRole, { role: select.value })));
  document.querySelectorAll('[data-user-active]').forEach(button => button.addEventListener('click', () => updateUser(button.dataset.userActive, { active: button.dataset.nextActive === 'true' })));
  document.querySelectorAll('[data-user-password]').forEach(button => button.addEventListener('click', () => {
    const password = prompt('Masukkan password baru (minimal 8 karakter, huruf dan angka):');
    if (password) updateUser(button.dataset.userPassword, { password });
  }));
  document.querySelectorAll('[data-user-pin]').forEach(button => button.addEventListener('click', () => {
    if (isAccessUser() && button.dataset.userRoleForPin === 'SUPER_USER' && state.user.hasApprovalPin) {
      return openSuperUserPinChange(button.dataset.userPin);
    }
    const pin = prompt('Masukkan PIN approval unik sebanyak 8 digit:');
    if (pin) setUserApprovalPin(button.dataset.userPin, pin);
  }));
  document.querySelectorAll('[data-user-email]').forEach(button => button.addEventListener('click', () => {
    const email = prompt('Masukkan email AXINDO ID pengguna:', button.dataset.currentEmail || '');
    if (email !== null) updateUser(button.dataset.userEmail, { email });
  }));
}

function openSupervisorChecklist(data, supervisorId) {
  const supervisor = data.users.find(user => user.userId === supervisorId);
  const owners = data.users.filter(user => user.role === 'STAFF');
  const assigned = new Map(data.assignments.map(row => [row.ownerId, row.supervisorId]));
  openModal(`<h2>Pemegang kas — ${escapeHtml(supervisor.name)}</h2>
    <p class="muted">Checklist ini mengatur data dan antrean approval yang boleh diakses SPV.</p>
    <form id="supervisor-checklist"><div class="assignment-checklist">${owners.map(owner => {
      const current = data.users.find(user => user.userId === assigned.get(owner.userId));
      return `<label class="assignment-option"><input type="checkbox" name="cashOwner" value="${escapeHtml(owner.userId)}" ${current?.userId === supervisorId ? 'checked' : ''}>
        <span><strong>${escapeHtml(owner.name)}</strong><br><small class="muted">${current && current.userId !== supervisorId ? 'SPV: ' + escapeHtml(current.name) : escapeHtml(owner.username)}${owner.active ? '' : ' · Nonaktif'}</small></span></label>`;
    }).join('') || '<p class="muted">Belum ada staf pemegang kas.</p>'}</div><button class="btn btn-primary" type="submit">Simpan Penugasan</button></form>`);
  document.getElementById('supervisor-checklist').addEventListener('submit', async event => {
    event.preventDefault();
    const ownerIds = [...new FormData(event.currentTarget).getAll('cashOwner')];
    const moved = owners.filter(owner => ownerIds.includes(owner.userId) && assigned.has(owner.userId) && assigned.get(owner.userId) !== supervisorId);
    if (moved.length && !confirm('Pindahkan penugasan dan antrean approval ' + moved.map(owner => owner.name).join(', ') + ' ke ' + supervisor.name + '?')) return;
    setLoading(true);
    try {
      await api('/api/admin/users/' + encodeURIComponent(supervisorId) + '/cash-owners', { method: 'PUT', body: { ownerIds } });
      closeModal(); toast('Penugasan SPV disimpan.'); await renderUsers();
    } catch (error) { toast(error.message, true); } finally { setLoading(false); }
  });
}

function userTable(users) {
  return `<div class="table-wrap"><table><thead><tr><th>Nama</th><th>Username / Email</th><th>Sumber</th><th>Role</th><th>PIN Approval</th><th>Status</th><th>Aksi</th></tr></thead><tbody>${users.map(user => {
    const managed = user.authSource === 'ACCESS';
    return `<tr><td><strong>${escapeHtml(user.name)}</strong></td><td>${escapeHtml(user.username)}<br><span class="muted">${escapeHtml(user.email || 'Email belum diisi')}</span></td><td>${managed ? 'AXINDO ID' : 'Lokal'}</td><td><select data-user-role="${escapeHtml(user.userId)}" ${managed ? 'disabled title="Role dikelola melalui AXINDO Access"' : ''}><option value="STAFF" ${user.role === 'STAFF' ? 'selected' : ''}>Staff</option><option value="SPV" ${user.role === 'SPV' ? 'selected' : ''}>Supervisor</option><option value="SUPER_USER" ${user.role === 'SUPER_USER' ? 'selected' : ''}>Super User</option></select></td><td>${(user.permissions || []).includes('approvals.decide') ? `<button class="btn btn-sm" data-user-pin="${escapeHtml(user.userId)}" data-user-role-for-pin="${escapeHtml(user.role)}">${user.hasApprovalPin ? 'Reset PIN' : 'Buat PIN'}</button>` : '-'}</td><td>${statusHtml(user.active ? 'ACTIVE' : 'INACTIVE')}</td><td><div class="actions">${managed ? '' : `<button class="btn btn-sm" data-user-email="${escapeHtml(user.userId)}" data-current-email="${escapeHtml(user.email || '')}">Atur email AXINDO ID</button><button class="btn btn-sm" data-user-password="${escapeHtml(user.userId)}">Reset password</button>`}${state.user.role === 'SUPER_USER' && user.role === 'SPV' && user.active ? `<button class="btn btn-sm" data-user-assignment="${escapeHtml(user.userId)}">Pemegang Kas</button>` : ''}<button class="btn btn-sm" data-user-active="${escapeHtml(user.userId)}" data-next-active="${!user.active}" ${user.userId === state.user.userId ? 'disabled' : ''}>${user.active ? 'Nonaktifkan' : 'Aktifkan'}</button></div></td></tr>`;
  }).join('')}</tbody></table></div>`;
}

function openSuperUserPinChange(userId) {
  openModal(`<h2>Atur PIN Approval</h2><form id="super-user-pin-form">
    ${adminVerificationField('super-user-old-pin')}
    <div class="field"><label for="super-user-new-pin">PIN baru (8 digit)</label><input id="super-user-new-pin" type="password" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" autocomplete="off" required></div>
    <button class="btn btn-primary" type="submit">Simpan PIN</button></form>`);
  document.getElementById('super-user-pin-form').addEventListener('submit', event => {
    event.preventDefault();
    setUserApprovalPin(userId, value('super-user-new-pin'), adminVerificationPayload('super-user-old-pin'));
  });
}

async function setUserApprovalPin(userId, pin, verification = {}) {
  if (!/^\d{8}$/.test(String(pin))) return toast('PIN harus tepat 8 digit angka.', true);
  setLoading(true);
  try {
    await api(`/api/admin/users/${encodeURIComponent(userId)}/approval-pin`, { method: 'PUT', body: { pin, ...verification } });
    closeModal(); toast('PIN approval berhasil disimpan.');
    if (userId === state.user.userId) await bootstrap();
    await renderUsers();
  }
  catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

async function createUser(event) {
  event.preventDefault(); setLoading(true);
  try {
    await api('/api/admin/users', { method: 'POST', body: { name: value('new-name'), username: value('new-username'), email: value('new-email'), password: value('new-password'), role: value('new-role') } });
    toast('Pengguna berhasil dibuat.'); await renderUsers();
  } catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

async function updateUser(userId, patch) {
  setLoading(true);
  try { await api(`/api/admin/users/${encodeURIComponent(userId)}`, { method: 'PATCH', body: patch }); toast('Pengguna diperbarui.'); await renderUsers(); }
  catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

async function renderAccess(selectedUserId = '') {
  const data = await api('/api/admin/access');
  const selected = data.users.find(user => user.userId === selectedUserId) || data.users.find(user => user.role !== 'SUPER_USER') || data.users[0];
  document.getElementById('page').innerHTML = `
    <div class="page-head"><div><h2>Hak Akses Pengguna</h2><p>Role menjadi template awal. Setiap izin dapat dioverride khusus untuk satu pengguna.</p></div></div>
    <div class="card"><div class="grid-2"><div class="field"><label for="access-user">Pilih pengguna</label><select id="access-user">${data.users.map(user => `<option value="${escapeHtml(user.userId)}" ${selected && selected.userId === user.userId ? 'selected' : ''}>${escapeHtml(user.name)} — ${escapeHtml(roleLabel(user.role))}</option>`).join('')}</select></div><div class="notice"><strong>Role dasar:</strong> ${selected ? escapeHtml(roleLabel(selected.role)) : '-'}<br><span class="muted">Default SPV tidak memiliki akses Input Transaksi.</span></div></div>
    <div id="access-matrix">${selected ? accessMatrix(data, selected) : empty('Belum ada pengguna.')}</div></div>`;
  document.getElementById('access-user').addEventListener('change', event => renderAccess(event.target.value));
  const form = document.getElementById('access-form');
  if (form) form.addEventListener('submit', event => saveAccess(event, selected.userId));
}

function accessMatrix(data, user) {
  if (user.role === 'SUPER_USER') return '<div class="notice warn">Super User selalu memiliki seluruh akses agar sistem tidak terkunci. Hak aksesnya tidak dapat dikurangi.</div>';
  const roleDefault = new Set(data.roleDefaults[user.role] || []);
  const groups = data.catalog.reduce((map, item) => { (map[item.group] ||= []).push(item); return map; }, {});
  return `<form id="access-form">${Object.entries(groups).map(([group, items]) => `<div class="permission-group"><h4>${escapeHtml(group)}</h4>${items.map(item => {
    const overrideExists = Object.prototype.hasOwnProperty.call(user.overrides, item.code);
    const selected = overrideExists ? String(user.overrides[item.code]) : 'default';
    const defaultLabel = roleDefault.has(item.code) ? 'Diizinkan' : 'Ditolak';
    return `<div class="permission-row"><div><strong>${escapeHtml(item.label)}</strong><small>${escapeHtml(item.code)} <span class="role-note">Default: ${defaultLabel}</span></small></div><select class="permission-select" data-code="${escapeHtml(item.code)}"><option value="default" ${selected === 'default' ? 'selected' : ''}>Ikuti default role</option><option value="true" ${selected === 'true' ? 'selected' : ''}>Izinkan khusus user ini</option><option value="false" ${selected === 'false' ? 'selected' : ''}>Tolak khusus user ini</option></select></div>`;
  }).join('')}</div>`).join('')}<br><button class="btn btn-primary" type="submit">Simpan hak akses</button></form>`;
}

async function saveAccess(event, userId) {
  event.preventDefault();
  const permissions = {};
  document.querySelectorAll('.permission-select').forEach(select => { permissions[select.dataset.code] = select.value === 'default' ? null : select.value === 'true'; });
  setLoading(true);
  try {
    await api(`/api/admin/users/${encodeURIComponent(userId)}/permissions`, { method: 'PUT', body: { permissions } });
    toast('Hak akses berhasil disimpan. User tersebut perlu login kembali.'); await renderAccess(userId);
  } catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

async function renderCoa() {
  const data = await api('/api/admin/coa');
  document.getElementById('page').innerHTML = `
    <div class="page-head"><div><h2>Master COA</h2><p>Kelola nomor akun akuntansi dan lihat akun kas yang terhubung.</p></div></div>
    <div class="notice">Satu COA dapat digunakan oleh beberapa akun kas. Satu akun kas hanya dapat terhubung ke satu COA.</div>
    <div class="section-grid"><div class="card"><h3>Tambah akun COA</h3><form id="coa-form">
      <div class="field"><label for="coa-number">Nomor Akun COA</label><input id="coa-number" maxlength="40" required></div>
      <div class="field"><label for="coa-name">Nama Akun COA</label><input id="coa-name" maxlength="120" required></div>
      <button class="btn btn-primary" type="submit">Simpan COA</button>
    </form></div>
    <div class="card"><h3>Daftar Master COA</h3>${coaTable(data.coas || [])}</div></div>`;
  document.getElementById('coa-form').addEventListener('submit', createCoa);
  const coaById = new Map((data.coas || []).map(coa => [coa.coaId, coa]));
  document.querySelectorAll('[data-coa-links]').forEach(button => button.addEventListener('click', () => openCoaLinks(coaById.get(button.dataset.coaLinks))));
  document.querySelectorAll('[data-coa-edit]').forEach(button => button.addEventListener('click', () => editCoa(coaById.get(button.dataset.coaEdit))));
  document.querySelectorAll('[data-coa-active]').forEach(button => button.addEventListener('click', () => updateCoa(button.dataset.coaActive, { active: button.dataset.nextActive === 'true' })));
  document.querySelectorAll('[data-coa-delete]').forEach(button => button.addEventListener('click', () => deleteCoa(button.dataset.coaDelete, button.dataset.coaNumber)));
}

function coaTable(coas) {
  if (!coas.length) return empty('Belum ada Master COA.');
  return `<div class="table-wrap"><table><thead><tr><th>Nomor COA</th><th>Nama Akun COA</th><th>Akun Kas Terhubung</th><th>Status</th><th>Aksi</th></tr></thead><tbody>${coas.map(coa => {
    const linked = (coa.linkedAccounts || []).map(account => `<span class="coa-link-item">${escapeHtml(account.accountCode)} — ${escapeHtml(account.accountName)}${account.active ? '' : ' (nonaktif)'}</span>`).join('');
    return `<tr><td><strong>${escapeHtml(coa.accountNumber)}</strong></td><td>${escapeHtml(coa.accountName)}</td><td>${linked || '<span class="muted">Belum terhubung</span>'}<br><button class="btn btn-sm" type="button" data-coa-links="${escapeHtml(coa.coaId)}">Lihat ${coa.linkedCount} akun kas</button></td><td>${statusHtml(coa.active ? 'ACTIVE' : 'INACTIVE')}</td><td><div class="actions"><button class="btn btn-sm" data-coa-edit="${escapeHtml(coa.coaId)}">Edit</button><button class="btn btn-sm" data-coa-active="${escapeHtml(coa.coaId)}" data-next-active="${!coa.active}">${coa.active ? 'Nonaktifkan' : 'Aktifkan'}</button><button class="btn btn-danger btn-sm" data-coa-delete="${escapeHtml(coa.coaId)}" data-coa-number="${escapeHtml(coa.accountNumber)}" ${coa.canDelete ? '' : 'disabled title="COA masih terhubung dengan akun kas"'}>Hapus</button></div></td></tr>`;
  }).join('')}</tbody></table></div>`;
}

function openCoaLinks(coa) {
  if (!coa) return toast('Data COA tidak ditemukan.', true);
  const rows = coa.linkedAccounts || [];
  openModal(`<h2>${escapeHtml(coa.accountNumber)} — ${escapeHtml(coa.accountName)}</h2><p class="muted">${rows.length} akun kas terhubung.</p>${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Kode Akun Kas</th><th>Nama Akun Kas</th><th>Status</th></tr></thead><tbody>${rows.map(account => `<tr><td><strong>${escapeHtml(account.accountCode)}</strong></td><td>${escapeHtml(account.accountName)}</td><td>${statusHtml(account.active ? 'ACTIVE' : 'INACTIVE')}</td></tr>`).join('')}</tbody></table></div>` : empty('Belum ada akun kas yang terhubung.')}`);
}

function editCoa(coa) {
  if (!coa) return toast('Data COA tidak ditemukan.', true);
  openModal(`<h2>Edit Master COA</h2><p class="muted">Perubahan nomor atau nama COA berlaku pada seluruh akun kas yang terhubung.</p><form id="coa-edit-form">
    <div class="field"><label for="coa-edit-number">Nomor Akun COA</label><input id="coa-edit-number" maxlength="40" value="${escapeHtml(coa.accountNumber)}" required></div>
    <div class="field"><label for="coa-edit-name">Nama Akun COA</label><input id="coa-edit-name" maxlength="120" value="${escapeHtml(coa.accountName)}" required></div>
    <div class="actions"><button class="btn btn-primary" type="submit">Simpan perubahan</button><button id="coa-edit-cancel" class="btn btn-ghost" type="button">Batal</button></div>
  </form>`);
  document.getElementById('coa-edit-form').addEventListener('submit', event => saveCoaEdit(event, coa.coaId));
  document.getElementById('coa-edit-cancel').addEventListener('click', closeModal);
}

async function createCoa(event) {
  event.preventDefault(); setLoading(true);
  try {
    await api('/api/admin/coa', { method: 'POST', body: { accountNumber: value('coa-number'), accountName: value('coa-name') } });
    toast('Master COA berhasil dibuat.'); await renderCoa();
  } catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

async function saveCoaEdit(event, coaId) {
  event.preventDefault(); setLoading(true);
  try {
    await api(`/api/admin/coa/${encodeURIComponent(coaId)}`, { method: 'PATCH', body: { accountNumber: value('coa-edit-number'), accountName: value('coa-edit-name') } });
    closeModal(); toast('Master COA berhasil diperbarui.'); await bootstrap(); await renderCoa();
  } catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

async function updateCoa(coaId, patch) {
  setLoading(true);
  try {
    await api(`/api/admin/coa/${encodeURIComponent(coaId)}`, { method: 'PATCH', body: patch });
    toast('Master COA diperbarui.'); await bootstrap(); await renderCoa();
  } catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

async function deleteCoa(coaId, accountNumber) {
  if (!window.confirm(`Hapus Master COA "${accountNumber}" secara permanen?`)) return;
  setLoading(true);
  try {
    await api(`/api/admin/coa/${encodeURIComponent(coaId)}`, { method: 'DELETE' });
    toast('Master COA berhasil dihapus.'); await renderCoa();
  } catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

function accountCoaOptions(coas, selectedId = '', includeInactiveCurrent = false) {
  return (coas || []).filter(coa => coa.active || (includeInactiveCurrent && coa.coaId === selectedId)).map(coa =>
    `<option value="${escapeHtml(coa.coaId)}" ${coa.coaId === selectedId ? 'selected' : ''} ${!coa.active && coa.coaId !== selectedId ? 'disabled' : ''}>${escapeHtml(coa.accountNumber)} — ${escapeHtml(coa.accountName)}${coa.active ? '' : ' (nonaktif)'}</option>`
  ).join('');
}

async function renderAccounts() {
  const data = await api('/api/admin/accounts');
  const activeCoaOptions = accountCoaOptions(data.coas || []);
  document.getElementById('page').innerHTML = `
    <div class="page-head"><div><h2>Akun Kas</h2><p>Atur akun transaksi, COA, dan batas auto-approve.</p></div><div class="actions"><button id="account-export-xlsx" class="btn btn-ghost">Export Excel</button></div></div>
    ${activeCoaOptions ? '' : '<div class="notice warn">Belum ada COA aktif. Buat data pada menu Master COA sebelum menambahkan akun kas.</div>'}
    <div class="section-grid"><div class="card"><h3>Tambah akun</h3><form id="account-form"><div class="grid-2"><div class="field"><label>Kode Akun Kas</label><input id="account-code" required></div><div class="field"><label>Nama Akun Kas</label><input id="account-name" required></div></div>
    <div class="field"><label for="account-coa">Akun COA</label><select id="account-coa" required><option value="">Pilih Master COA...</option>${activeCoaOptions}</select></div>
    <div class="field"><label>Cakupan</label><select id="account-scope"><option value="KELUAR">Kas Keluar</option><option value="MASUK">Kas Masuk</option><option value="BOTH">Keduanya</option></select></div><div class="field"><label>Limit auto-approve</label><input id="account-limit" class="money-input" type="text" inputmode="numeric" value="0"></div><div class="field check"><input id="account-receipt" type="checkbox" checked><label for="account-receipt">Bukti transaksi wajib</label></div><div class="field check"><input id="account-underlying" type="checkbox"><label for="account-underlying">Underlying document wajib</label></div><button class="btn btn-primary" type="submit" ${activeCoaOptions ? '' : 'disabled'}>Simpan akun</button></form></div>
    <div class="card"><h3>Daftar akun</h3>${accountTable(data.accounts)}</div></div>`;
  document.getElementById('account-form').addEventListener('submit', createAccount);
  document.getElementById('account-export-xlsx').addEventListener('click', exportAccounts);
  const accountById = new Map(data.accounts.map(account => [account.accountId, account]));
  document.querySelectorAll('[data-account-edit]').forEach(button => button.addEventListener('click', () => editAccount(accountById.get(button.dataset.accountEdit), data.coas || [])));
  document.querySelectorAll('[data-account-active]').forEach(button => button.addEventListener('click', () => updateAccount(button.dataset.accountActive, { active: button.dataset.nextActive === 'true' })));
  document.querySelectorAll('[data-account-delete]').forEach(button => button.addEventListener('click', () => deleteAccount(button.dataset.accountDelete, button.dataset.accountName)));
}

function accountTable(accounts) {
  if (!accounts.length) return empty('Belum ada akun kas.');
  return `<div class="table-wrap"><table><thead><tr><th>Kode Akun Kas</th><th>Nama Akun Kas</th><th>COA</th><th>Cakupan</th><th>Limit</th><th>Bukti</th><th>Underlying</th><th>Status</th><th>Aksi</th></tr></thead><tbody>${accounts.map(account => `<tr><td><strong>${escapeHtml(account.accountCode)}</strong></td><td>${escapeHtml(account.accountName)}</td><td>${account.coaId ? `<strong>${escapeHtml(account.coaNumber)}</strong><br><span class="muted">${escapeHtml(account.coaName)}</span>` : '<span class="status status-pending">BELUM DIPETAKAN</span>'}</td><td>${escapeHtml(typeLabel(account.transactionScope))}</td><td class="amount">${money(account.approvalLimit)}</td><td>${account.receiptRequired ? 'Wajib' : 'Opsional'}</td><td>${account.underlyingRequired ? 'Wajib' : 'Opsional'}</td><td>${statusHtml(account.active ? 'ACTIVE' : 'INACTIVE')}</td><td><div class="actions"><button class="btn btn-sm" data-account-edit="${escapeHtml(account.accountId)}">Edit</button><button class="btn btn-sm" data-account-active="${escapeHtml(account.accountId)}" data-next-active="${!account.active}">${account.active ? 'Nonaktifkan' : 'Aktifkan'}</button><button class="btn btn-danger btn-sm" data-account-delete="${escapeHtml(account.accountId)}" data-account-name="${escapeHtml(account.accountName)}" ${account.canDelete ? '' : 'disabled title="Akun sudah digunakan dan hanya dapat dinonaktifkan"'}>Hapus</button></div></td></tr>`).join('')}</tbody></table></div>`;
}

function editAccount(account, coas) {
  if (!account) return toast('Data akun tidak ditemukan.', true);
  openModal(`<h2>Edit Akun Kas</h2><p class="muted">Satu akun kas hanya dapat memilih satu COA. Mengganti pilihan akan memindahkan keterhubungan, bukan menggandakannya.</p>
    <form id="account-edit-form"><div class="grid-2"><div class="field"><label for="account-edit-code">Kode Akun Kas</label><input id="account-edit-code" value="${escapeHtml(account.accountCode)}" required></div><div class="field"><label for="account-edit-name">Nama Akun Kas</label><input id="account-edit-name" value="${escapeHtml(account.accountName)}" required></div></div>
    <div class="field"><label for="account-edit-coa">Akun COA</label><select id="account-edit-coa" required><option value="">Pilih Master COA...</option>${accountCoaOptions(coas, account.coaId, true)}</select></div>
    <div class="field"><label for="account-edit-scope">Cakupan</label><select id="account-edit-scope"><option value="KELUAR" ${account.transactionScope === 'KELUAR' ? 'selected' : ''}>Kas Keluar</option><option value="MASUK" ${account.transactionScope === 'MASUK' ? 'selected' : ''}>Kas Masuk</option><option value="BOTH" ${account.transactionScope === 'BOTH' ? 'selected' : ''}>Kas Masuk & Keluar</option></select></div>
    <div class="field"><label for="account-edit-limit">Limit auto-approve</label><input id="account-edit-limit" class="money-input" type="text" inputmode="numeric" value="${escapeHtml(formatMoneyInput(account.approvalLimit))}"></div>
    <div class="field check"><input id="account-edit-receipt" type="checkbox" ${account.receiptRequired ? 'checked' : ''}><label for="account-edit-receipt">Bukti transaksi wajib</label></div>
    <div class="field check"><input id="account-edit-underlying" type="checkbox" ${account.underlyingRequired ? 'checked' : ''}><label for="account-edit-underlying">Underlying document wajib</label></div>
    <div class="actions"><button class="btn btn-primary" type="submit">Simpan perubahan</button><button id="account-edit-cancel" class="btn btn-ghost" type="button">Batal</button></div></form>`);
  document.getElementById('account-edit-form').addEventListener('submit', event => saveAccountEdit(event, account.accountId));
  document.getElementById('account-edit-cancel').addEventListener('click', closeModal);
}

async function saveAccountEdit(event, accountId) {
  event.preventDefault(); setLoading(true);
  try {
    await api(`/api/admin/accounts/${encodeURIComponent(accountId)}`, { method: 'PATCH', body: {
      accountCode: value('account-edit-code'), accountName: value('account-edit-name'), coaId: value('account-edit-coa'),
      transactionScope: value('account-edit-scope'), approvalLimit: parseMoney(value('account-edit-limit')),
      receiptRequired: document.getElementById('account-edit-receipt').checked,
      underlyingRequired: document.getElementById('account-edit-underlying').checked
    } });
    closeModal(); toast('Akun kas berhasil diperbarui.'); await bootstrap(); await renderAccounts();
  } catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

async function exportAccounts() {
  setLoading(true);
  try {
    const result = await apiBlob('/api/admin/accounts.xlsx');
    const match = result.disposition.match(/filename="?([^";]+)"?/i);
    downloadBlob(result.blob, match ? match[1] : 'Daftar_Akun_Kas.xlsx');
    toast('Daftar akun kas berhasil diekspor ke Excel.');
  } catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

async function createAccount(event) {
  event.preventDefault(); setLoading(true);
  try {
    await api('/api/admin/accounts', { method: 'POST', body: {
      accountCode: value('account-code'), accountName: value('account-name'), coaId: value('account-coa'),
      transactionScope: value('account-scope'), approvalLimit: parseMoney(value('account-limit')),
      receiptRequired: document.getElementById('account-receipt').checked,
      underlyingRequired: document.getElementById('account-underlying').checked
    } });
    toast('Akun kas berhasil dibuat.'); await bootstrap(); await renderAccounts();
  } catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

async function updateAccount(accountId, patch) {
  setLoading(true);
  try { await api(`/api/admin/accounts/${encodeURIComponent(accountId)}`, { method: 'PATCH', body: patch }); toast('Akun kas diperbarui.'); await bootstrap(); await renderAccounts(); }
  catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

async function deleteAccount(accountId, accountName) {
  if (!window.confirm(`Hapus akun "${accountName}" secara permanen?`)) return;
  setLoading(true);
  try {
    await api(`/api/admin/accounts/${encodeURIComponent(accountId)}`, { method: 'DELETE' });
    toast('Akun kas berhasil dihapus.'); await bootstrap(); await renderAccounts();
  } catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

async function renderSettings() {
  const data = await api('/api/admin/settings');
  const map = Object.fromEntries(data.settings.map(item => [item.key, item.value]));
  const branding = data.branding || {};
  document.getElementById('page').innerHTML = `<div class="page-head"><div><h2>Pengaturan</h2><p>Konfigurasi umum dan identitas visual aplikasi.</p></div></div><div class="settings-grid"><div class="card"><h3>Pengaturan Umum</h3><form id="settings-form"><div class="grid-2"><div class="field"><label>Nama aplikasi</label><input id="setting-app" value="${escapeHtml(map.APP_NAME || '')}"></div><div class="field"><label>Nama perusahaan</label><input id="setting-company" value="${escapeHtml(map.COMPANY_NAME || '')}"></div><div class="field"><label>Saldo awal global (legacy)</label><input id="setting-opening" class="money-input" type="text" inputmode="numeric" value="${escapeHtml(formatMoneyInput(map.OPENING_BALANCE || 0))}"></div><div class="field"><label>Durasi sesi (jam)</label><input id="setting-session" type="number" min="1" value="${escapeHtml(map.SESSION_HOURS || 8)}"></div><div class="field"><label>Maksimum upload (MB)</label><input id="setting-upload" type="number" min="1" max="20" value="${escapeHtml(map.MAX_UPLOAD_MB || 5)}"></div><div class="field"><label>Limit auto-approval UMO</label><input id="setting-umo-limit" class="money-input" type="text" inputmode="numeric" value="${escapeHtml(formatMoneyInput(map.UMO_APPROVAL_LIMIT || 500000))}"></div><div class="field"><label>Jatuh tempo UMO (hari)</label><input id="setting-umo-days" type="number" min="1" value="${escapeHtml(map.UMO_DUE_DAYS || 3)}"></div></div><div class="field"><label for="setting-theme">Warna tema aplikasi</label><div class="theme-color-row"><input id="setting-theme" type="color" value="${escapeHtml(branding.themeColor || map.THEME_COLOR || '#1d4ed8')}"><span id="theme-color-code">${escapeHtml(branding.themeColor || map.THEME_COLOR || '#1d4ed8')}</span></div><small class="muted">Warna berlaku pada tombol, menu, dan identitas aplikasi seluruh pengguna.</small></div><button class="btn btn-primary" type="submit">Simpan pengaturan</button></form></div><div class="card branding-card"><h3>Logo Perusahaan</h3><div class="branding-preview">${branding.logoUrl ? `<img src="${escapeHtml(branding.logoUrl)}" alt="Logo perusahaan saat ini">` : '<div class="brand-mark">AK</div>'}</div><p class="muted">Gunakan logo JPG atau PNG maksimal 2 MB. Logo tampil pada login, header, approval, dan PDF UMO.</p><form id="logo-form"><div class="field"><label for="setting-logo">Pilih logo</label><input id="setting-logo" name="logo" type="file" accept="image/jpeg,image/png" required></div><button class="btn btn-primary" type="submit">Upload logo</button></form></div></div>`;
  document.getElementById('settings-form').addEventListener('submit', saveSettings);
  document.getElementById('logo-form').addEventListener('submit', uploadLogo);
  document.getElementById('setting-theme').addEventListener('input', event => {
    document.getElementById('theme-color-code').textContent = event.target.value;
    applyBranding({ ...state.config, themeColor: event.target.value });
  });
}

async function saveSettings(event) {
  event.preventDefault(); setLoading(true);
  try {
    await api('/api/admin/settings', { method: 'PATCH', body: { APP_NAME: value('setting-app'), COMPANY_NAME: value('setting-company'), OPENING_BALANCE: parseMoney(value('setting-opening')), SESSION_HOURS: Number(value('setting-session')), MAX_UPLOAD_MB: Number(value('setting-upload')), UMO_APPROVAL_LIMIT: parseMoney(value('setting-umo-limit')), UMO_DUE_DAYS: Number(value('setting-umo-days')), THEME_COLOR: value('setting-theme') } });
    toast('Pengaturan disimpan.'); await bootstrap();
  } catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

async function uploadLogo(event) {
  event.preventDefault();
  const file = document.getElementById('setting-logo').files[0];
  if (!file) return toast('Pilih file logo terlebih dahulu.', true);
  const form = new FormData(); form.set('logo', file);
  setLoading(true);
  try { await api('/api/admin/settings/logo', { method: 'POST', body: form }); toast('Logo perusahaan berhasil diperbarui.'); await bootstrap(); await renderSettings(); }
  catch (error) { toast(error.message, true); }
  finally { setLoading(false); }
}

async function renderDatabaseMaintenance() {
  const data = await api('/api/admin/database/backups');
  document.getElementById('page').innerHTML = `
    <div class="page-head"><div><h2>Pemeliharaan Data</h2><p>Backup, riwayat arsip, dan reset data transaksi khusus Super User.</p></div><button id="create-backup" class="btn btn-ghost">Buat backup sekarang</button></div>
    ${isAccessUser() && !state.user.hasApprovalPin ? '<div class="notice warn">Atur PIN Approval akun Anda di menu Pengguna untuk menjalankan tindakan yang memerlukan verifikasi Super User.</div>' : ''}
    <div class="card"><h3>Export & Restore Data Lengkap</h3>
      <div class="notice">Paket <strong>.kkbackup</strong> terenkripsi memuat database, pengguna dan password, konfigurasi keamanan, pengaturan, audit log, logo, bukti transaksi, serta underlying document. Simpan password backup secara terpisah.</div>
      <div class="section-grid"><form id="full-backup-export-form"><h3>Export untuk Pemindahan Server</h3>
        ${adminVerificationField('full-export-current-password')}
        <div class="field"><label>Password enkripsi backup (minimal 8 karakter)</label><input id="full-export-backup-password" type="password" autocomplete="new-password" minlength="8" required></div>
        <button class="btn btn-primary" type="submit">Export Data Lengkap</button></form>
      <form id="full-backup-restore-form"><h3>Restore di Server</h3>
        <div class="field"><label>File .kkbackup</label><input id="full-restore-file" type="file" accept=".kkbackup,application/octet-stream" required></div>
        <div class="grid-2">${adminVerificationField('full-restore-current-password')}
        <div class="field"><label>Password backup</label><input id="full-restore-backup-password" type="password" required></div></div>
        <div class="field"><label>Ketik PULIHKAN SELURUH DATA</label><input id="full-restore-confirmation" autocomplete="off" required></div>
        <button class="btn btn-danger" type="submit">Backup Kondisi Saat Ini & Restore</button></form></div>
    </div>
    <div class="card danger-zone"><h3>Reset Data Transaksi</h3>
      <div class="notice warn"><strong>Perhatian:</strong> transaksi, mutasi, transfer, UMO, koreksi, approval, nomor urut, dan audit log akan dikosongkan. Pengguna, akun, hak akses, logo, pengaturan, serta file bukti tetap dipertahankan. Database lama otomatis diarsipkan sebelum reset.</div>
      <form id="database-clear-form">
        <div class="grid-2">${adminVerificationField('database-password')}
        <div class="field"><label>Ketik HAPUS DATA TRANSAKSI</label><input id="database-confirmation" autocomplete="off" required></div></div>
        <button class="btn btn-danger" type="submit">Backup dan Reset Data Transaksi</button>
      </form><div id="database-clear-result"></div>
    </div>
    <div class="card"><div class="page-head"><div><h3>Riwayat Backup Database</h3><p>Backup sebelum reset dipertahankan sebagai historical database.</p></div></div>${backupTable(data.backups || [])}</div>`;
  document.getElementById('create-backup').addEventListener('click', createManualBackup);
  document.getElementById('full-backup-export-form').addEventListener('submit', exportFullBackup);
  document.getElementById('full-backup-restore-form').addEventListener('submit', restoreFullBackup);
  document.getElementById('database-clear-form').addEventListener('submit', clearDatabase);
  bindBackupDownloads();
}

async function exportFullBackup(event) {
  event.preventDefault(); setLoading(true);
  try {
    const result = await apiBlob('/api/admin/full-backup/export', { method: 'POST', body: {
      ...adminVerificationPayload('full-export-current-password'), backupPassword: value('full-export-backup-password')
    } });
    const match = result.disposition.match(/filename="?([^";]+)"?/i);
    downloadBlob(result.blob, match ? match[1] : 'Kas_Kecil_Lengkap.kkbackup');
    toast('Export data lengkap berhasil dibuat.');
  } catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

async function restoreFullBackup(event) {
  event.preventDefault();
  const confirmation = value('full-restore-confirmation');
  if (confirmation.toUpperCase() !== 'PULIHKAN SELURUH DATA') return toast('Teks konfirmasi restore belum sesuai.', true);
  if (!confirm('Seluruh data server ini akan diganti oleh isi backup. Backup kondisi saat ini akan dibuat terlebih dahulu. Lanjutkan?')) return;
  const form = new FormData();
  form.set('backupFile', document.getElementById('full-restore-file').files[0]);
  for (const [key, secret] of Object.entries(adminVerificationPayload('full-restore-current-password'))) form.set(key, secret);
  form.set('backupPassword', value('full-restore-backup-password'));
  form.set('confirmation', confirmation);
  setLoading(true);
  try {
    await api('/api/admin/full-backup/restore', { method: 'POST', body: form });
    toast('Restore berhasil. Aplikasi sedang restart; silakan login kembali beberapa saat lagi.');
    setTimeout(() => location.reload(), 4000);
  } catch (error) { toast(error.message, true); setLoading(false); }
}

function backupTable(backups) {
  if (!backups.length) return empty('Belum ada backup database.');
  return `<div class="table-wrap"><table><thead><tr><th>Waktu</th><th>Jenis</th><th>Nama file</th><th>Ukuran</th><th>Aksi</th></tr></thead><tbody>${backups.map(backup => `<tr><td>${escapeHtml(formatDateTime(backup.createdAt))}</td><td>${escapeHtml(backup.typeLabel)}</td><td><span class="backup-name">${escapeHtml(backup.fileName)}</span></td><td>${escapeHtml(formatBytes(backup.size))}</td><td><button class="btn btn-sm" data-backup-download="${escapeHtml(backup.downloadUrl)}" data-backup-name="${escapeHtml(backup.fileName)}">Download</button></td></tr>`).join('')}</tbody></table></div>`;
}

function bindBackupDownloads() {
  document.querySelectorAll('[data-backup-download]').forEach(button => button.addEventListener('click', async () => {
    setLoading(true);
    try {
      const result = await apiBlob(button.dataset.backupDownload);
      downloadBlob(result.blob, button.dataset.backupName || 'backup.sqlite');
    } catch (error) { toast(error.message, true); }
    finally { setLoading(false); }
  }));
}

async function createManualBackup() {
  setLoading(true);
  try {
    const result = await api('/api/admin/database/backups', { method: 'POST' });
    toast(`Backup ${result.backup.fileName} berhasil dibuat.`);
    await renderDatabaseMaintenance();
  } catch (error) { toast(error.message, true); }
  finally { setLoading(false); }
}

async function clearDatabase(event) {
  event.preventDefault();
  const confirmation = value('database-confirmation');
  if (confirmation.toUpperCase() !== 'HAPUS DATA TRANSAKSI') return toast('Teks konfirmasi belum sesuai.', true);
  if (!window.confirm('Data transaksi aktif akan dikosongkan setelah backup dibuat. Lanjutkan reset?')) return;
  setLoading(true);
  try {
    const result = await api('/api/admin/database/clear', { method: 'POST', body: { ...adminVerificationPayload('database-password'), confirmation } });
    await bootstrap();
    await renderDatabaseMaintenance();
    const target = document.getElementById('database-clear-result');
    if (target) target.innerHTML = `<div class="notice success">Reset berhasil. ${Number(result.recordCount || 0).toLocaleString('id-ID')} record operasional dibersihkan. Backup historical: <strong>${escapeHtml(result.backup.fileName)}</strong>.</div>`;
    toast('Data transaksi berhasil direset dan backup historical tersimpan.');
  } catch (error) { toast(error.message, true); }
  finally { setLoading(false); }
}

async function renderAudit() {
  const data = await api('/api/audit?limit=300');
  document.getElementById('page').innerHTML = `<div class="page-head"><div><h2>Audit Log</h2><p>Riwayat aktivitas penting aplikasi.</p></div></div><div class="card">${auditTable(data.rows)}</div>`;
}

function auditTable(rows) {
  if (!rows.length) return empty('Belum ada audit log.');
  return `<div class="table-wrap"><table><thead><tr><th>Waktu</th><th>Pengguna</th><th>Aksi</th><th>Entitas</th><th>Keterangan</th></tr></thead><tbody>${rows.map(row => `<tr><td>${escapeHtml(formatDateTime(row.timestamp))}</td><td>${escapeHtml(row.user_name || row.user_id || 'SYSTEM')}</td><td>${escapeHtml(row.action)}</td><td>${escapeHtml(row.entity_type)}<br><span class="muted">${escapeHtml(row.entity_id || '')}</span></td><td>${escapeHtml(row.description || '')}</td></tr>`).join('')}</tbody></table></div>`;
}

function mobileAccountPanel() {
  const roots = new Set(['dashboard', 'mutations', 'transaction', 'activity', 'profile']);
  const features = pages.filter(page => !page.mobileOnly && !roots.has(page.id) && allowedPage(page.id));
  features.sort((a, b) => Number(b.id === 'help') - Number(a.id === 'help'));
  return `<section class="mobile-account-panel"><div class="mobile-profile-card"><span class="mobile-profile-avatar">${escapeHtml(String(state.user.name || 'A').charAt(0).toUpperCase())}</span><div><h2>${escapeHtml(state.user.name)}</h2><p>${escapeHtml(roleLabel(state.user.role))}</p></div></div><div class="mobile-account-actions"><button type="button" data-mobile-theme>${document.documentElement.dataset.theme === 'dark' ? 'Mode terang' : 'Mode gelap'}</button><button type="button" data-mobile-logout>Keluar</button></div>${features.length ? `<div class="mobile-section-head"><h3>Fitur Saya</h3></div><div class="mobile-feature-list">${features.map(page => `<button type="button" data-mobile-feature="${escapeHtml(page.id)}"><span class="mobile-feature-icon">${mobileIcon(page.id === 'transfers' ? 'transfer' : page.id === 'umo' ? 'umo' : page.id === 'corrections' ? 'correction' : 'account')}</span><span><strong>${escapeHtml(page.label)}</strong><small>${escapeHtml(page.group)}</small></span><span>›</span></button>`).join('')}</div>` : ''}</section>`;
}

function bindMobileAccountPanel() {
  document.querySelectorAll('[data-mobile-feature]').forEach(button => button.addEventListener('click', () => openPage(button.dataset.mobileFeature)));
  document.querySelector('[data-mobile-theme]')?.addEventListener('click', () => { toggleTheme(); renderProfile(); });
  document.querySelector('[data-mobile-logout]')?.addEventListener('click', openLogoutChoices);
}

function renderProfile() {
  const mobilePanel = mobileAccountPanel();
  if (isAccessUser()) {
    const accessUrl = state.config?.auth?.accessPortalUrl || 'https://akses.axindo.my.id';
    document.getElementById('page').innerHTML = `${mobilePanel}<div class="page-head"><div><h2>Keamanan Akun</h2><p>Identitas akun dikelola terpusat melalui AXINDO ID.</p></div></div><div class="section-grid"><div class="card"><h3>Password dikelola melalui AXINDO Access</h3><p class="muted">Password AXINDO ID tidak disimpan dan tidak dapat diubah dari aplikasi Kas Kecil.</p><a class="btn btn-primary" href="${escapeHtml(accessUrl)}" target="_blank" rel="noopener">Buka AXINDO Access</a></div>${has('approvals.decide') ? '<div class="card"><h3>PIN Approval</h3><p class="muted">Untuk keamanan, PIN approval akun AXINDO ID ditetapkan atau direset oleh Super User Kas Kecil melalui menu Pengguna.</p></div>' : ''}</div>`;
    bindMobileAccountPanel();
    return;
  }
  document.getElementById('page').innerHTML = `${mobilePanel}<div class="page-head"><div><h2>Keamanan Akun</h2><p>Kelola password dan PIN approval Anda.</p></div></div><div class="section-grid"><div class="card"><h3>Ubah Password</h3><form id="password-form"><div class="field"><label>Password lama</label><input id="old-password" type="password" required></div><div class="field"><label>Password baru</label><input id="new-password-profile" type="password" minlength="8" required></div><div class="field"><label>Ulangi password baru</label><input id="confirm-password" type="password" minlength="8" required></div><button class="btn btn-primary" type="submit">Ubah password</button></form></div>${has('approvals.decide') ? `<div class="card"><h3>PIN Approval</h3><p class="muted">PIN harus unik dan terdiri dari tepat 8 digit angka.</p><form id="pin-form"><div class="field"><label>Password saat ini</label><input id="pin-current-password" type="password" required></div><div class="field"><label>PIN baru</label><input id="profile-pin" type="password" inputmode="numeric" maxlength="8" pattern="[0-9]{8}" required></div><div class="field"><label>Ulangi PIN</label><input id="profile-pin-confirm" type="password" inputmode="numeric" maxlength="8" pattern="[0-9]{8}" required></div><button class="btn btn-primary" type="submit">Simpan PIN</button></form></div>` : ''}</div>`;
  if (state.user?.mustChangePassword) document.getElementById('page').insertAdjacentHTML('afterbegin', '<div class="notice warn">Ganti password awal sebelum memakai Kas Delegasi.</div>');
  bindMobileAccountPanel();
  document.getElementById('password-form')?.addEventListener('submit', changePassword);
  const pinForm = document.getElementById('pin-form'); if (pinForm) pinForm.addEventListener('submit', changeApprovalPin);
}

async function changeApprovalPin(event) {
  event.preventDefault(); const pin = value('profile-pin');
  if (pin !== value('profile-pin-confirm')) return toast('Konfirmasi PIN tidak sama.', true);
  if (!/^\d{8}$/.test(pin)) return toast('PIN harus tepat 8 digit angka.', true);
  setLoading(true);
  try { await api('/api/auth/approval-pin', { method: 'PUT', body: { currentPassword: value('pin-current-password'), pin } }); toast('PIN approval berhasil disimpan.'); event.target.reset(); }
  catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

async function changePassword(event) {
  event.preventDefault();
  const newPassword = document.getElementById('new-password-profile').value;
  if (newPassword !== document.getElementById('confirm-password').value) return toast('Konfirmasi password baru tidak sama.', true);
  setLoading(true);
  try {
    const delegated = has('delegates.self');
    await api('/api/auth/change-password', { method: 'POST', body: { oldPassword: document.getElementById('old-password').value, newPassword } });
    showLogin();
    if (delegated) setLoginFields('PERSONAL', true, true);
    toast('Password berhasil diubah. Silakan login kembali.');
  }
  catch (error) { toast(error.message, true); } finally { setLoading(false); }
}

function transactionTable(rows, withReceipt) {
  if (!rows.length) return empty('Belum ada transaksi.');
  const canReceipt = has('receipts.view_all') || has('receipts.view_self');
  const hasActions = withReceipt && (canReceipt || rows.some(row => row.approvalId));
  return `<div class="table-wrap"><table><thead><tr><th>No.</th><th>Tanggal</th><th>Pengguna</th><th>Jenis</th><th>Akun</th><th>Keterangan</th><th>Status</th><th>Nominal</th>${hasActions ? '<th>Aksi</th>' : ''}</tr></thead><tbody>${rows.map(row => `<tr><td>${escapeHtml(row.transactionNo)}</td><td>${escapeHtml(row.transactionDate)}</td><td>${escapeHtml(row.createdByName)}${row.delegated ? `<br><span class="muted">Delegasi: ${escapeHtml(row.enteredByName)}</span>` : ''}</td><td>${escapeHtml(typeLabel(row.type))}</td><td>${escapeHtml(row.accountName)}</td><td>${escapeHtml(row.description)}</td><td>${statusHtml(row.status)}</td><td class="amount">${money(row.amount)}</td>${hasActions ? `<td><div class="actions">${canReceipt && row.receiptAvailable ? `<button class="btn btn-sm" data-receipt="${escapeHtml(row.transactionId)}">Bukti</button>` : ''}${canReceipt && row.underlyingAvailable ? `<button class="btn btn-sm" data-underlying="${escapeHtml(row.transactionId)}">Underlying</button>` : ''}${row.approvalId ? `<button class="btn btn-sm" data-approval-link="${escapeHtml(row.approvalId)}">Salin link approval</button>` : ''}</div></td>` : ''}</tr>`).join('')}</tbody></table></div>`;
}

function bindReceiptButtons(root = document) {
  root.querySelectorAll('[data-receipt]').forEach(button => button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const { receipts } = await api(`/api/receipts/${encodeURIComponent(button.dataset.receipt)}/files`);
      if (button.isConnected) openReceiptGallery(receipts);
    } catch (error) { toast(error.message, true); } finally { button.disabled = false; }
  }));
  root.querySelectorAll('[data-underlying]').forEach(button => button.addEventListener('click', () => window.open(`/api/underlying-documents/${encodeURIComponent(button.dataset.underlying)}`, '_blank', 'noopener')));
}

function receiptGallery(receipts = []) {
  if (!receipts.length) return empty('Belum ada bukti transaksi.');
  return `<div class="receipt-gallery">${receipts.map((file, index) => `<a class="receipt-gallery-item" href="${escapeHtml(file.url)}" target="_blank" rel="noopener noreferrer">
    ${String(file.mime).startsWith('image/') ? `<img src="${escapeHtml(file.url)}" alt="Foto bukti ${index + 1}" loading="lazy">` : '<span class="receipt-file-icon">PDF</span>'}
    <span>${escapeHtml(file.name || `Bukti ${index + 1}`)}</span></a>`).join('')}</div>`;
}

function openReceiptGallery(receipts) {
  openModal(`<h2>Bukti transaksi</h2><p class="muted">${receipts.length} lampiran. Pilih lampiran untuk membukanya.</p>${receiptGallery(receipts)}`);
}

function expenseApprovalDetails(context, compact = false) {
  if (!context?.reasons?.length) return '';
  const labels = { TRANSACTION_LIMIT: 'Melebihi limit per transaksi', MONTHLY_ACCOUNT_TARGET: 'Melebihi target bulanan akun', UMO_EXTRA: 'Ada tambahan realisasi UMO' };
  const reasons = context.reasons.map(code => labels[code]).filter(Boolean).join(' • ');
  const accounts = (context.accounts || []).filter(row => row.overLimit || row.excessAmount > 0);
  const body = `<p class="muted">Perhitungan saat pengajuan · ${escapeHtml(monthLabel(context.periodMonth))}</p>${accounts.map(row => `
    <p><strong>${escapeHtml(row.accountCode)} — ${escapeHtml(row.accountName)}</strong></p><dl class="approval-target-detail">
    <dt>Limit transaksi</dt><dd>${money(row.limitAmount)}</dd>
    ${row.targetAmount === null || row.projectedAmount === null ? '' : `<dt>Target akun</dt><dd>${money(row.targetAmount)}</dd><dt>Realisasi approved</dt><dd>${money(row.approvedAmount)}</dd><dt>Pengajuan lain yang pending</dt><dd>${money(row.pendingAmount)}</dd>`}
    <dt>Nominal pengajuan</dt><dd>${money(row.requestedAmount)}</dd>
    ${row.targetAmount === null || row.projectedAmount === null ? '' : `<dt>Proyeksi total</dt><dd>${money(row.projectedAmount)}</dd><dt>Kelebihan target</dt><dd>${money(row.excessAmount)}</dd>`}
    </dl>`).join('')}`;
  return compact
    ? `<details class="approval-target-summary"><summary>${escapeHtml(reasons)}</summary>${body}</details>`
    : `<div class="notice warn"><strong>${escapeHtml(reasons)}</strong>${body}</div>`;
}

async function loadPublicConfig() {
  try {
    const config = await api('/api/public/config');
    state.config = { ...state.config, ...config };
    applyBranding(state.config);
    configureAccessLogin(state.config.auth || {});
  } catch (ignored) {}
}

function applyBranding(config = {}) {
  const appName = config.appName || 'Aplikasi Kas Kecil';
  const companyName = config.companyName || 'Nama Perusahaan';
  document.querySelectorAll('[data-brand-app]').forEach(element => { element.textContent = appName; });
  document.querySelectorAll('[data-brand-company]').forEach(element => { element.textContent = companyName; });
  document.title = appName;
  if (config.themeColor && /^#[0-9a-f]{6}$/i.test(config.themeColor)) {
    document.documentElement.style.setProperty('--blue', config.themeColor);
    document.documentElement.style.setProperty('--navy', shadeColor(config.themeColor, -58));
    document.documentElement.style.setProperty('--sky', shadeColor(config.themeColor, 88));
  }
  document.querySelectorAll('[data-brand-logo]').forEach(image => {
    const fallback = image.parentElement.querySelector('[data-brand-fallback]');
    if (!config.logoUrl) { image.classList.add('hidden'); if (fallback) fallback.classList.remove('hidden'); return; }
    image.onload = () => { image.classList.remove('hidden'); if (fallback) fallback.classList.add('hidden'); };
    image.onerror = () => { image.classList.add('hidden'); if (fallback) fallback.classList.remove('hidden'); };
    image.src = config.logoUrl;
  });
}

function shadeColor(hex, percent) {
  const value = String(hex).replace('#', '');
  const target = percent < 0 ? 0 : 255;
  const ratio = Math.abs(percent) / 100;
  const channels = [0, 2, 4].map(index => Math.round(parseInt(value.slice(index, index + 2), 16) + (target - parseInt(value.slice(index, index + 2), 16)) * ratio));
  return `#${channels.map(channel => channel.toString(16).padStart(2, '0')).join('')}`;
}

function applySavedTheme() {
  let theme = '';
  try { theme = localStorage.getItem('ak_theme') || ''; } catch {}
  if (!['light', 'dark'].includes(theme)) theme = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  updateThemeButtons();
}

function toggleTheme() {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('ak_theme', theme); } catch {}
  updateThemeButtons();
}

function updateThemeButtons() {
  const dark = document.documentElement.dataset.theme === 'dark';
  document.querySelectorAll('.theme-toggle').forEach(button => { button.textContent = dark ? 'Mode terang' : 'Mode gelap'; });
}

function closeMobileNavigation() { document.body.classList.remove('nav-open'); }

function parseMoney(value) {
  const digits = String(value == null ? '' : value).replace(/\D/g, '');
  const number = Number(digits || 0);
  return Number.isSafeInteger(number) ? number : 0;
}

function formatMoneyInput(value) {
  const number = parseMoney(value);
  return number ? new Intl.NumberFormat('id-ID').format(number) : '';
}

const transactionReceiptState = new WeakMap();
let disposeReceiptDraft = () => {};

function disposeTransactionReceiptPreviews() {
  disposeReceiptDraft();
  disposeReceiptDraft = () => {};
}

function transactionReceiptPicker() {
  const max = state.config.maxTransactionReceipts || 5;
  return `<div class="field receipt-picker"><strong>Bukti transaksi</strong>
    <div class="receipt-actions"><button type="button" class="btn btn-sm" id="tx-add-receipt">+ Tambah Bukti Transaksi</button>
    <button type="button" class="btn btn-sm" id="tx-camera-receipt">Ambil dari kamera</button></div>
    <input class="visually-hidden" tabindex="-1" id="tx-receipt" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple aria-label="Pilih bukti transaksi">
    <input class="visually-hidden" tabindex="-1" id="tx-receipt-camera" type="file" accept="image/*" capture="environment" aria-label="Ambil foto bukti">
    <small class="muted">Maksimal ${max} lampiran, termasuk paling banyak satu PDF. Batas ${state.config.maxUploadMb} MB per file.</small>
    <div id="tx-receipt-gallery" class="receipt-gallery"></div><small id="tx-receipt-count" class="muted" aria-live="polite"></small></div>`;
}

function bindTransactionReceiptPicker(form) {
  const files = [];
  const max = state.config.maxTransactionReceipts || 5;
  const find = id => form.querySelector('#' + id);
  const gallery = find('tx-receipt-gallery');
  const addButton = find('tx-add-receipt');
  const cameraButton = find('tx-camera-receipt');
  const render = () => {
    gallery.innerHTML = files.map(({ file, url }, index) => `<div class="receipt-gallery-item">
      ${url ? `<img src="${escapeHtml(url)}" alt="Foto bukti ${index + 1}">` : '<span class="receipt-file-icon">PDF</span>'}
      <span>${escapeHtml(file.name)}</span><button class="btn btn-sm" type="button" data-remove-receipt="${index}" aria-label="Hapus bukti ${index + 1}">Hapus</button></div>`).join('');
    find('tx-receipt-count').textContent = files.length ? `${files.length} dari ${max} lampiran` : '';
    addButton.disabled = cameraButton.disabled = files.length >= max;
  };
  const clear = () => {
    files.splice(0).forEach(({ url }) => { if (url) URL.revokeObjectURL(url); });
    render();
  };
  transactionReceiptState.set(form, { files, clear });
  disposeReceiptDraft = clear;
  gallery.addEventListener('click', event => {
    const button = event.target.closest('[data-remove-receipt]');
    if (!button || form.dataset.submitting === 'true') return;
    const [removed] = files.splice(Number(button.dataset.removeReceipt), 1);
    if (removed?.url) URL.revokeObjectURL(removed.url);
    delete form.dataset.requestId;
    render();
  });
  for (const [button, input] of [[addButton, find('tx-receipt')], [cameraButton, find('tx-receipt-camera')]]) {
    button.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      if (form.dataset.submitting !== 'true') for (const file of input.files) {
        if (files.length >= max) { toast(`Maksimal ${max} lampiran bukti.`, true); break; }
        const mime = file.type.toLowerCase();
        if (!['image/jpeg','image/png','image/webp','application/pdf'].includes(mime)) { toast('Pilih foto JPG, PNG, WEBP, atau PDF.', true); continue; }
        if (mime === 'application/pdf' && files.some(item => item.file.type === mime)) { toast('Maksimal satu PDF untuk satu transaksi.', true); continue; }
        if (file.size > Number(state.config.maxUploadMb || 5) * 1024 * 1024) { toast(`Ukuran bukti maksimal ${state.config.maxUploadMb || 5} MB per file.`, true); continue; }
        files.push({ file, url: mime.startsWith('image/') ? URL.createObjectURL(file) : '' });
        delete form.dataset.requestId;
      }
      input.value = '';
      render();
    });
  }
}

function receiptPicker(baseId, label, name = 'receipt') {
  const cameraId = `${baseId}-camera`;
  return `<div class="field receipt-picker"><label for="${escapeHtml(baseId)}">${escapeHtml(label)}</label><div class="receipt-actions"><input id="${escapeHtml(baseId)}" name="${escapeHtml(name)}" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" data-receipt-input data-pair="${escapeHtml(cameraId)}"><button class="btn btn-sm" type="button" data-camera-trigger="${escapeHtml(cameraId)}">Ambil dari kamera</button><input id="${escapeHtml(cameraId)}" name="${escapeHtml(name)}" class="visually-hidden" type="file" accept="image/*" capture="environment" data-receipt-input data-pair="${escapeHtml(baseId)}"></div><small id="${escapeHtml(baseId)}-selection" class="muted">Pilih file atau gunakan kamera perangkat.</small></div>`;
}

function bindReceiptPickers(root = document) {
  root.querySelectorAll('[data-camera-trigger]').forEach(button => button.addEventListener('click', () => document.getElementById(button.dataset.cameraTrigger)?.click()));
  root.querySelectorAll('[data-receipt-input]').forEach(input => input.addEventListener('change', () => {
    if (!input.files?.length) return;
    const pair = document.getElementById(input.dataset.pair);
    if (pair) pair.value = '';
    const baseId = input.id.endsWith('-camera') ? input.id.slice(0, -7) : input.id;
    const label = document.getElementById(`${baseId}-selection`);
    if (label) label.textContent = `Dipilih: ${input.files[0].name}`;
  }));
}

function selectedReceipt(baseId) {
  return document.getElementById(baseId)?.files?.[0] || document.getElementById(`${baseId}-camera`)?.files?.[0] || null;
}

function resetReceiptPicker(baseId) {
  const label = document.getElementById(`${baseId}-selection`);
  if (label) label.textContent = 'Pilih file atau gunakan kamera perangkat.';
}

async function copyText(value) {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard tidak tersedia');
    await navigator.clipboard.writeText(value);
    toast('Tautan approval disalin.');
  } catch {
    openModal(`<h2>Tautan Approval</h2><p class="muted">Tautan ini hanya-baca. Tekan lama atau pilih teks untuk menyalin.</p><input class="readonly-link" readonly aria-readonly="true" value="${escapeHtml(value)}">`);
  }
}

async function copyApprovalLink(approvalId) {
  setLoading(true);
  try {
    const result = await api(`/api/approvals/${encodeURIComponent(approvalId)}/link`, { method: 'POST' });
    await copyText(result.approvalUrl);
  } catch (error) { toast(error.message, true); }
  finally { setLoading(false); }
}

function bindApprovalLinkButtons(root = document) {
  root.querySelectorAll('[data-approval-link]').forEach(button => button.addEventListener('click', () => copyApprovalLink(button.dataset.approvalLink)));
}

function statusHtml(status) { const value = String(status || '').toUpperCase(); return `<span class="status status-${value.toLowerCase()}">${escapeHtml(value)}</span>`; }
function roleLabel(role) { return ({ STAFF: 'Staff', DELEGATE: 'User Delegasi', SPV: 'Supervisor', SUPER_USER: 'Super User' })[role] || role; }
function typeLabel(type) { return ({ MASUK: 'Kas Masuk', KELUAR: 'Kas Keluar', BOTH: 'Kas Masuk & Keluar', PENYESUAIAN: 'Penyesuaian' })[type] || type; }
function sourceLabel(type) { return ({ TRANSACTION: 'Transaksi', TRANSFER: 'Transfer Kas', UMO_ISSUE: 'Pencairan UMO', UMO_RETURN: 'Pengembalian UMO', UMO_EXTRA: 'Tambahan UMO', CORRECTION_REVERSAL: 'Koreksi/Reversal' })[type] || type; }
function money(number) { return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(number || 0)); }
function formatBytes(number) { const bytes = Number(number || 0); if (bytes < 1024) return `${bytes} B`; if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`; return `${(bytes / (1024 * 1024)).toFixed(1)} MB`; }
function todayInput() { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); }
function monthLabel(value) { if (!/^\d{4}-\d{2}$/.test(String(value || ''))) return String(value || '-'); const [year, month] = String(value).split('-').map(Number); return new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 1))); }
function datePlusDays(days) { const date = new Date(); date.setDate(date.getDate() + Number(days || 0)); return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-'); }
function formatDateTime(value) { return value ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : ''; }
function value(id) { return document.getElementById(id).value.trim(); }
function text(id, content) { document.getElementById(id).textContent = content || ''; }
function empty(message) { return `<div class="empty">${escapeHtml(message)}</div>`; }
function escapeHtml(value) { return String(value == null ? '' : value).replace(/[&<>'"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]); }

function showLogin() { disposeTransactionReceiptPreviews(); document.getElementById('public-approval-view').classList.add('hidden'); document.getElementById('login-view').classList.remove('hidden'); document.getElementById('app-view').classList.add('hidden'); configureAccessLogin(state.config?.auth || {}); }
function showApp() { document.getElementById('public-approval-view').classList.add('hidden'); document.getElementById('login-view').classList.add('hidden'); document.getElementById('app-view').classList.remove('hidden'); }
function showPublicApproval() { document.getElementById('public-approval-view').classList.remove('hidden'); document.getElementById('login-view').classList.add('hidden'); document.getElementById('app-view').classList.add('hidden'); }
function setLoading(active) { state.loadingCount = Math.max(0, state.loadingCount + (active ? 1 : -1)); document.getElementById('loading').classList.toggle('hidden', state.loadingCount === 0); }
let toastTimer;
function toast(message, error = false) { const element = document.getElementById('toast'); element.textContent = message || 'Terjadi kesalahan.'; element.classList.toggle('error', error); element.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer = setTimeout(() => element.classList.add('hidden'), 5000); }
function openModal(html) { document.getElementById('modal-body').innerHTML = html; document.getElementById('modal').classList.remove('hidden'); }
function closeModal() { document.getElementById('modal').classList.add('hidden'); document.getElementById('modal-body').innerHTML = ''; }
function downloadBlob(blob, fileName) { const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = fileName; document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
