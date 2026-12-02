function delegateAccountChecks(accounts, selected = new Set()) {
  if (!accounts.length) return '<p class="muted">Belum ada akun Kas Keluar yang tersedia.</p>';
  return `<div class="delegate-account-checks">${accounts.map(account => `<label class="field check">
    <input type="checkbox" name="delegate-account" value="${escapeHtml(account.accountId)}" ${selected.has(account.accountId) ? 'checked' : ''}>
    <span>${escapeHtml(account.accountCode)} — ${escapeHtml(account.accountName)}</span></label>`).join('')}</div>`;
}

function delegateSelectedAccounts(form) {
  return [...form.querySelectorAll('[name="delegate-account"]:checked')].map(input => input.value);
}

async function renderDelegateAdmin() {
  const data = await api('/api/delegations/admin');
  if (state.currentPage !== 'delegate-admin') return;
  const rows = data.delegates.map(row => `<tr><td>${escapeHtml(row.staffName)}${row.staffActive ? '' : ' (nonaktif)'}</td>
    <td><strong>${escapeHtml(row.name)}</strong><br><span class="muted">${escapeHtml(row.username)}</span></td>
    <td>${row.accounts.map(a => escapeHtml(a.accountCode)).join(', ') || '—'}</td><td>${row.active ? (row.canTransact ? 'Aktif' : 'Lihat saja') : 'Nonaktif'}</td>
    <td><button type="button" class="btn btn-sm" data-delegate-edit="${escapeHtml(row.delegateId)}">Kelola</button></td></tr>`).join('');
  document.getElementById('page').innerHTML = `
    <div class="page-head"><div><h2>User Delegasi</h2><p>Buat login lokal untuk pegawai penerima delegasi. Satu akun hanya berlaku untuk satu staf induk.</p></div></div>
    <div class="card"><h3>Buat User Delegasi</h3>
      <form id="delegate-create-form">
        <div class="grid-2">
          <div class="field"><label for="delegate-staff-id">Dari staf</label><select id="delegate-staff-id" name="staffId" required><option value="">Pilih staf induk</option>${data.staff.map(staff => `<option value="${escapeHtml(staff.staffId)}">${escapeHtml(staff.name)} · ${escapeHtml(staff.username)}</option>`).join('')}</select></div>
          <div class="field"><label for="delegate-person-name">Didelegasikan kepada</label><input id="delegate-person-name" name="name" maxlength="120" placeholder="Nama pegawai" required></div>
          <div class="field"><label for="delegate-person-user">Username lokal</label><input id="delegate-person-user" name="username" maxlength="40" minlength="3" autocomplete="off" required></div>
          <div class="field"><label for="delegate-person-pass">Password awal</label><input id="delegate-person-pass" name="password" type="password" minlength="8" autocomplete="new-password" required><small class="muted">Pegawai wajib menggantinya saat pertama masuk.</small></div>
        </div>
        <fieldset class="delegate-fieldset"><legend>Akun kas yang diizinkan</legend>${delegateAccountChecks(data.accounts)}</fieldset>
        <label class="field check"><input type="checkbox" name="canTransact" checked> Izinkan input pengeluaran</label>
        <button class="btn btn-primary" type="submit" ${data.staff.length ? '' : 'disabled'}>Buat User Delegasi</button>
      </form>
    </div>
    <div class="card"><h3>Daftar User Delegasi</h3>${rows ? `<div class="table-wrap"><table><thead><tr><th>Staf Induk</th><th>Pegawai</th><th>Akun Kas</th><th>Status</th><th>Aksi</th></tr></thead><tbody>${rows}</tbody></table></div>` : empty('Belum ada user delegasi.')}</div>`;
  document.getElementById('delegate-create-form').addEventListener('submit', event => saveDelegateAdmin(event));
  const byId = new Map(data.delegates.map(row => [row.delegateId, row]));
  document.querySelectorAll('[data-delegate-edit]').forEach(button => button.addEventListener('click', () => {
    const row = byId.get(button.dataset.delegateEdit);
    openModal(`<h2>Kelola User Delegasi</h2><p>Staf induk: <strong>${escapeHtml(row.staffName)}</strong>. Hubungan ini tidak dapat dipindah.</p>
      <form id="delegate-edit-form">
        <div class="field"><label for="delegate-edit-name">Nama pegawai</label><input id="delegate-edit-name" name="name" value="${escapeHtml(row.name)}" required maxlength="120"></div>
        <div class="field"><label for="delegate-edit-pass">Reset password</label><input id="delegate-edit-pass" name="password" type="password" minlength="8" autocomplete="new-password" placeholder="Kosongkan jika tidak direset"></div>
        <fieldset class="delegate-fieldset"><legend>Akun kas yang diizinkan</legend>${delegateAccountChecks(data.accounts, new Set(row.accounts.map(a => a.accountId)))}</fieldset>
        <label class="field check"><input type="checkbox" name="active" ${row.active ? 'checked' : ''}> Aktifkan login lokal</label>
        <label class="field check"><input type="checkbox" name="canTransact" ${row.canTransact ? 'checked' : ''}> Izinkan input pengeluaran</label>
        <button class="btn btn-primary" type="submit">Simpan Pengaturan</button>
      </form>`);
    document.getElementById('delegate-edit-form').addEventListener('submit', event => saveDelegateAdmin(event, row.delegateId));
  }));
}

async function saveDelegateAdmin(event, delegateId = '') {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button[type=submit]');
  if (submit.disabled) return;
  submit.disabled = true;
  const fields = new FormData(form);
  const body = { name: fields.get('name'), accountIds: delegateSelectedAccounts(form), canTransact: fields.has('canTransact') };
  if (fields.get('password')) body.password = fields.get('password');
  if (!delegateId) Object.assign(body, { staffId: fields.get('staffId'), username: fields.get('username') });
  if (delegateId) body.active = fields.has('active');
  try {
    await api(`/api/delegations/admin${delegateId ? '/' + encodeURIComponent(delegateId) : ''}`, { method: delegateId ? 'PATCH' : 'POST', body });
    if (delegateId) closeModal();
    toast(delegateId ? 'Pengaturan delegasi tersimpan.' : 'User delegasi berhasil dibuat.');
    if (state.currentPage === 'delegate-admin') await renderDelegateAdmin();
  } catch (error) { toast(error.message, true); } finally { submit.disabled = false; }
}

function delegateExpenseStatus(row) {
  if (row.delegationStage === 'STAFF') return '<span class="status status-pending">Menunggu staf</span>';
  if (row.delegationStage === 'SPV') return '<span class="status status-pending">Menunggu approval lanjutan</span>';
  return statusHtml(row.status);
}

function delegateExpenseList(rows, owner = false) {
  if (!rows.length) return empty('Belum ada pengajuan pengeluaran.');
  return `<div class="delegate-expense-list">${rows.map(row => `<article class="delegate-expense-row">
    <div><strong>${escapeHtml(row.description)}</strong><small class="muted">${escapeHtml(row.transactionNo)} · ${escapeHtml(row.transactionDate)} · ${escapeHtml(row.accountName)}${owner ? ' · ' + escapeHtml(row.enteredByName) : ''}</small>
    ${row.rejectionReason ? `<small class="muted">Alasan: ${escapeHtml(row.rejectionReason)}</small>` : ''}</div>
    <div>${delegateExpenseStatus(row)} <strong>${money(row.amount)}</strong></div>
    <button class="btn btn-sm" type="button" data-delegate-expense="${escapeHtml(row.transactionId)}">${owner && row.delegationStage === 'STAFF' ? 'Tinjau' : 'Rincian'}</button>
  </article>`).join('')}</div>`;
}

function delegateMovementList(rows) {
  if (!rows.length) return empty('Belum ada transfer internal.');
  return `<div class="delegate-expense-list">${rows.map(row => `<article class="delegate-expense-row"><div><strong>${row.direction === 'TOPUP' ? 'Dana dari staf' : 'Pengembalian ke staf'}</strong>
    <small class="muted">${escapeHtml(row.movementDate)} · ${escapeHtml(row.note)}</small></div>
    <strong>${row.direction === 'TOPUP' ? '+' : '−'}${money(row.amount)}</strong></article>`).join('')}</div>`;
}

function bindDelegateExpenses(rows, owner = false) {
  const byId = new Map(rows.map(row => [row.transactionId, row]));
  document.querySelectorAll('[data-delegate-expense]').forEach(button => button.addEventListener('click', async () => {
    const row = byId.get(button.dataset.delegateExpense);
    button.disabled = true;
    try {
      const receipts = row.receiptAvailable ? (await api(`/api/receipts/${encodeURIComponent(row.transactionId)}/files`)).receipts : [];
      if (button.isConnected) openDelegateExpense(row, receipts, owner);
    } catch (error) { toast(error.message, true); } finally { button.disabled = false; }
  }));
}

function openDelegateExpense(row, receipts, owner) {
  const review = owner && row.delegationStage === 'STAFF';
  openModal(`<h2>${escapeHtml(row.transactionNo)}</h2><p><strong>${money(row.amount)}</strong> · ${delegateExpenseStatus(row)}</p>
    <p>${escapeHtml(row.description)}</p><p class="muted">${escapeHtml(row.transactionDate)} · ${escapeHtml(row.accountCode)} — ${escapeHtml(row.accountName)}</p>
    <p>Dicatat oleh: <strong>${escapeHtml(row.enteredByName)}</strong>
    ${row.delegateReviewedAt ? `<br>Ditinjau staf: <strong>${escapeHtml(row.createdByName)}</strong>` : ''}
    ${row.approvedByName ? `<br>Persetujuan final: <strong>${escapeHtml(row.approvedByName)}</strong>` : ''}</p>
    ${row.rejectionReason ? `<div class="notice warn">Alasan penolakan: ${escapeHtml(row.rejectionReason)}</div>` : ''}
    <h3>Bukti transaksi</h3>${receiptGallery(receipts)}
    ${row.underlyingAvailable ? `<a class="btn btn-sm" target="_blank" rel="noopener" href="/api/underlying-documents/${encodeURIComponent(row.transactionId)}">Buka dokumen pendukung</a>` : ''}
    ${owner && row.approvalId ? `<button class="btn btn-sm" type="button" data-approval-link="${escapeHtml(row.approvalId)}">Salin tautan approval</button>` : ''}
    ${review ? `<form id="delegate-decision-form"><div class="field"><label for="delegate-decision-note">Catatan (wajib jika ditolak)</label><textarea id="delegate-decision-note" maxlength="500"></textarea></div>
      <div class="actions"><button class="btn btn-success" type="submit" value="APPROVED">Setujui</button><button class="btn btn-danger" type="submit" value="REJECTED">Tolak</button></div></form>` : ''}`);
  bindApprovalLinkButtons(document.getElementById('modal-body'));
  document.getElementById('delegate-decision-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const buttons = [...event.currentTarget.querySelectorAll('button[type=submit]')];
    const decision = event.submitter?.value;
    const note = value('delegate-decision-note');
    if (!decision) return;
    if (decision === 'REJECTED' && !note) return toast('Alasan penolakan wajib diisi.', true);
    buttons.forEach(button => { button.disabled = true; });
    try {
      const result = await api(`/api/delegations/staff/transactions/${encodeURIComponent(row.transactionId)}/decision`, { method: 'POST', body: { decision, note } });
      closeModal();
      toast(result.status === 'PENDING' ? 'Disetujui staf. Menunggu approval lanjutan.' : (result.status === 'APPROVED' ? 'Pengeluaran dicatat ke Buku Kas.' : 'Pengajuan ditolak; dana kembali tersedia.'));
      if (state.currentPage === 'delegate-staff') await renderStaffDelegation();
    } catch (error) { toast(error.message, true); } finally { buttons.forEach(button => { button.disabled = false; }); }
  });
}

async function renderStaffDelegation() {
  const data = await api('/api/delegations/staff');
  if (state.currentPage !== 'delegate-staff') return;
  const delegated = data.totalBalance - data.staffBalance;
  const byId = new Map(data.delegates.map(row => [row.delegateId, row]));
  document.getElementById('page').innerHTML = `<div class="page-head"><div><h2>Kas Delegasi</h2><p>Transfer internal tidak menjadi biaya. Pengeluaran masuk Buku Kas setelah persetujuan final.</p></div></div>
    <div class="grid-3">
      <div class="card metric"><span>Total kas yang dikelola</span><strong>${money(data.totalBalance)}</strong></div>
      <div class="card metric"><span>Di tangan staf</span><strong>${money(data.staffBalance)}</strong></div>
      <div class="card metric"><span>Di tangan delegasi</span><strong>${money(delegated)}</strong></div>
    </div>
    <div class="card"><h3>User delegasi saya</h3>${data.delegates.length ? `<div class="delegate-expense-list">${data.delegates.map(row => `<article class="delegate-expense-row">
      <div><strong>${escapeHtml(row.name)}</strong><small class="muted">${row.active ? (row.canTransact && !row.staffPaused ? 'Akses input aktif' : 'Akses input dijeda') : 'Login nonaktif'}
      · ${row.accounts.filter(a => a.staffEnabled && a.active).map(a => escapeHtml(a.accountCode)).join(', ') || 'Tanpa akun aktif'}</small></div>
      <div><strong>${money(row.wallet.balance)}</strong><small class="muted">Tersedia ${money(row.wallet.available)} · Ditahan ${money(row.wallet.reserved)}</small></div>
      <div class="actions"><button class="btn btn-sm" type="button" data-delegate-funds="${escapeHtml(row.delegateId)}">Transfer / Tarik</button>
      <button class="btn btn-sm" type="button" data-staff-access="${escapeHtml(row.delegateId)}">Atur Akses</button>
      <button class="btn btn-sm" type="button" data-delegate-movements="${escapeHtml(row.delegateId)}">Riwayat Dana</button></div>
    </article>`).join('')}</div>` : empty('Belum ada user delegasi. Hubungi SPV atau Super User.')}</div>
    <div class="card"><h3>Pengajuan Pengeluaran</h3>${delegateExpenseList(data.transactions, true)}</div>`;
  bindDelegateExpenses(data.transactions, true);
  document.querySelectorAll('[data-delegate-funds]').forEach(button => button.addEventListener('click', () => openDelegateFunds(byId.get(button.dataset.delegateFunds))));
  document.querySelectorAll('[data-staff-access]').forEach(button => button.addEventListener('click', () => openStaffDelegateAccess(byId.get(button.dataset.staffAccess))));
  document.querySelectorAll('[data-delegate-movements]').forEach(button => button.addEventListener('click', async () => {
    const row = byId.get(button.dataset.delegateMovements);
    try {
      const { movements } = await api(`/api/delegations/staff/${encodeURIComponent(row.delegateId)}/movements`);
      if (button.isConnected) openModal(`<h2>Riwayat Dana: ${escapeHtml(row.name)}</h2>${delegateMovementList(movements)}`);
    } catch (error) { toast(error.message, true); }
  }));
}

function openDelegateFunds(row) {
  openModal(`<h2>Perpindahan Dana</h2><p>${escapeHtml(row.name)} · Tersedia ${money(row.wallet.available)}</p>
    <form id="delegate-funds-form">
      <div class="field"><label for="delegate-direction">Jenis</label><select id="delegate-direction">${row.active ? '<option value="TOPUP">Transfer ke delegasi</option>' : ''}<option value="RETURN">Tarik kembali ke staf</option></select></div>
      <div class="field"><label for="delegate-funds-amount">Nominal (Rp)</label><input id="delegate-funds-amount" class="money-input" inputmode="numeric" required></div>
      <div class="field"><label for="delegate-funds-note">Keterangan</label><input id="delegate-funds-note" maxlength="300" required></div>
      <button class="btn btn-primary" type="submit">Simpan Perpindahan Dana</button>
    </form>`);
  document.getElementById('delegate-funds-form').addEventListener('submit', async event => {
    event.preventDefault();
    const submission = beginFinancialSubmit(event.currentTarget);
    if (!submission) return;
    let success = false;
    let failure = null;
    try {
      await api(`/api/delegations/staff/${encodeURIComponent(row.delegateId)}/funds`, { method: 'POST', ...financialRequestOptions(submission),
        body: { direction: value('delegate-direction'), amount: parseMoney(value('delegate-funds-amount')), note: value('delegate-funds-note') } });
      success = true;
      closeModal();
      toast('Perpindahan dana internal berhasil dicatat.');
    } catch (error) { failure = error; toast(financialSubmitError(error), true); }
    finally { finishFinancialSubmit(submission, { success, error: failure }); }
    if (success && state.currentPage === 'delegate-staff') await renderStaffDelegation().catch(error => toast(error.message, true));
  });
}

function openStaffDelegateAccess(row) {
  if (!row.canTransact) return toast('SPV atau Super User belum memberi izin input untuk user ini.', true);
  const activeAccounts = row.accounts.filter(a => a.active && ['KELUAR','BOTH'].includes(a.transactionScope));
  openModal(`<h2>Atur Akses ${escapeHtml(row.name)}</h2><p class="muted">Akun yang dapat dipilih dibatasi oleh pengaturan SPV atau Super User.</p>
    <form id="staff-delegate-access-form"><fieldset class="delegate-fieldset"><legend>Akun boleh digunakan</legend>
      ${delegateAccountChecks(activeAccounts, new Set(activeAccounts.filter(a => a.staffEnabled).map(a => a.accountId)))}</fieldset>
      <label class="field check"><input type="checkbox" name="paused" ${row.staffPaused ? 'checked' : ''}> Jeda hak input</label>
      <button type="submit" class="btn btn-primary">Simpan Akses</button>
    </form>`);
  document.getElementById('staff-delegate-access-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    try {
      await api(`/api/delegations/staff/${encodeURIComponent(row.delegateId)}/access`, { method: 'PATCH',
        body: { paused: new FormData(form).has('paused'), accountIds: delegateSelectedAccounts(form) } });
      closeModal(); toast('Hak penggunaan diperbarui.');
      if (state.currentPage === 'delegate-staff') await renderStaffDelegation();
    } catch (error) { toast(error.message, true); } finally { button.disabled = false; }
  });
}

async function renderDelegateHome() {
  await bootstrap();
  const data = await api('/api/delegations/self');
  if (state.currentPage !== 'delegate-home') return;
  document.getElementById('page').innerHTML = `<div class="page-head"><div><h2>Kas Delegasi Saya</h2><p>Staf induk: ${escapeHtml(data.staffName)}. Pengeluaran Anda diperiksa staf sebelum dicatat.</p></div>
    ${allowedPage('transaction') ? '<button class="btn btn-primary" type="button" id="delegate-new-expense">+ Catat Pengeluaran</button>' : ''}</div>
    <div class="grid-3">
      <div class="card metric"><span>Saldo kas</span><strong>${money(data.wallet.balance)}</strong></div>
      <div class="card metric pending"><span>Ditahan untuk pengajuan</span><strong>${money(data.wallet.reserved)}</strong></div>
      <div class="card metric in"><span>Bisa digunakan</span><strong>${money(data.wallet.available)}</strong></div>
    </div>
    ${allowedPage('transaction') ? '' : '<div class="notice warn">Input pengeluaran tidak tersedia. Hubungi staf induk.</div>'}
    <div class="card"><h3>Riwayat Pengeluaran</h3>${delegateExpenseList(data.transactions)}</div>
    <div class="card"><h3>Riwayat Dana</h3>${delegateMovementList(data.movements)}</div>`;
  document.getElementById('delegate-new-expense')?.addEventListener('click', () => openPage('transaction'));
  bindDelegateExpenses(data.transactions);
}
