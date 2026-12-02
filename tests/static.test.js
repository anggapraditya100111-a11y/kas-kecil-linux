const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const html = fs.readFileSync('public/index.html', 'utf8');
const client = fs.readFileSync('public/app.js', 'utf8');
const styles = fs.readFileSync('public/styles.css', 'utf8');
const compose = fs.readFileSync('docker-compose.yml', 'utf8');
const server = fs.readFileSync('src/server.js', 'utf8');
const database = fs.readFileSync('src/db.js', 'utf8');
const accessSource = fs.readFileSync('src/access.js', 'utf8');
const isPrivateSource = fs.existsSync('docker-compose.public.yml');
const publicCompose = fs.readFileSync(isPrivateSource ? 'docker-compose.public.yml' : 'docker-compose.yml', 'utf8');
const publicEnv = fs.readFileSync(isPrivateSource ? '.env.public.example' : '.env.example', 'utf8');
const publicReadme = fs.readFileSync(isPrivateSource ? 'README_PUBLIC.md' : 'README.md', 'utf8');
const syncWorkflow = isPrivateSource ? fs.readFileSync('.github/workflows/sync-public.yml', 'utf8') : '';
const publicTreeScript = isPrivateSource ? fs.readFileSync('scripts/build-public-tree.sh', 'utf8') : '';

test('client JavaScript dapat diparse', () => {
  assert.doesNotThrow(() => new Function(client));
});

test('elemen shell utama dan approval publik tersedia', () => {
  for (const id of ['public-approval-view', 'public-approval-page', 'login-view', 'login-form', 'app-view', 'navigation', 'page', 'loading', 'toast']) {
    assert.match(html, new RegExp(`id=["']${id}["']`));
  }
});

test('tidak menggunakan inline event handler agar sesuai CSP', () => {
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
});

test('menu Hak Akses dan dashboard per user terhubung', () => {
  assert.match(client, /permissions\.manage/);
  assert.match(client, /data\.canViewAll/);
  assert.match(client, /Hak Akses/);
  assert.match(client, /Ringkasan per pengguna/);
});

test('workflow keuangan v1.1 terhubung di client', () => {
  for (const feature of ['Mutasi Kas', 'Daftar Akun', 'Transfer Kas', 'Uang Muka Operasional', 'Koreksi Transaksi', 'PIN approval']) {
    assert.match(client, new RegExp(feature));
  }
  assert.match(client, /api\/public\/approvals/);
  assert.match(client, /api\/mutations/);
});

test('compose memasang semua persistent volume dan healthcheck', () => {
  if (isPrivateSource) {
    assert.match(compose, /\$\{DATA_ROOT:-\/srv\/storage\/axindo-kas-kecil\}/);
    for (const mount of ['/database:/app/data', '/uploads:/app/uploads', '/backups:/app/backups']) assert.match(compose, new RegExp(mount.replaceAll('/', '\\/')));
    assert.match(compose, /ACCESS_HANDOFF_ENABLED/);
    assert.match(compose, /host\.docker\.internal:host-gateway/);
  } else {
    assert.match(compose, /\$\{DATA_ROOT:-\/var\/lib\/kas-kecil\}\/database/);
    assert.match(compose, /\$\{DATA_ROOT:-\/var\/lib\/kas-kecil\}\/uploads/);
    assert.match(compose, /\$\{DATA_ROOT:-\/var\/lib\/kas-kecil\}\/backups/);
  }
  assert.match(compose, /healthcheck:/);
  assert.match(compose, /restart: unless-stopped/);
});

test('blokir 15 menit dihapus dan kegagalan dibatasi singkat', () => {
  assert.doesNotMatch(server, /15 menit/);
  assert.match(server, /windowMs: 60 \* 1000/);
  assert.match(server, /limit: 10/);
  assert.match(server, /skipSuccessfulRequests: true/);
});

test('autentikasi Android memakai Bearer token terpisah tanpa mengubah login web', () => {
  assert.match(server, /api\/mobile\/auth\/login/);
  assert.match(server, /api\/mobile\/auth\/logout/);
  assert.match(server, /LOGIN_MOBILE/);
  assert.match(server, /Authorization|authorization/);
  assert.match(server, /MOBILE_SESSION_DAYS/);
  assert.match(server, /res\.cookie\(COOKIE_NAME/);
});

test('logout web menawarkan pilihan lokal atau AXINDO di desktop dan mobile', () => {
  assert.match(client, /Keluar dari AXINDO/);
  assert.match(client, /Keluar dari aplikasi ini saja/);
  assert.match(client, /body: \{ scope \}/);
  assert.match(client, /data-mobile-logout.*openLogoutChoices/s);
  assert.match(server, /access\.logoutUrl\(\)/);
  assert.match(styles, /\.logout-choice-list/);
});

test('nomor dokumen diselaraskan dengan nomor yang sudah tersimpan', () => {
  assert.match(server, /existingSequence/);
  assert.match(server, /Math\.max\(storedSequence, existingSequence\) \+ 1/);
  assert.match(server, /WHERE \$\{column\} LIKE/);
});

test('input nominal Rupiah memakai pemisah ribuan tanpa desimal', () => {
  assert.match(client, /class="money-input"/);
  assert.match(client, /Intl\.NumberFormat\('id-ID'\)/);
  assert.match(client, /function parseMoney/);
  assert.match(server, /raw\.replace\(\/\\D\/g, ''\)/);
});

test('branding, warna tema, dark mode, dan navigasi mobile tersedia', () => {
  assert.match(html, /data-brand-logo/);
  assert.match(html, /class="[^"]*theme-toggle/);
  assert.match(html, /id="menu-toggle"/);
  assert.match(client, /api\/public\/config/);
  assert.match(client, /api\/admin\/settings\/logo/);
  assert.match(client, /THEME_COLOR/);
  assert.match(client, /prefers-color-scheme: dark/);
  assert.match(styles, /html\[data-theme="dark"\]/);
  assert.match(styles, /@media \(max-width:900px\)/);
  assert.match(styles, /body\.nav-open \.sidebar/);
  assert.match(client, /nav-group-toggle/);
  assert.match(html, /Create By Apraditya/);
  assert.match(html, /id="sidebar-version"/);
  assert.match(html, /id="mobile-bottom-nav"/);
  assert.match(html, /data-mobile-page="dashboard"/);
  assert.match(html, /data-mobile-page="mutations"/);
  assert.match(html, /data-mobile-page="activity"/);
  assert.match(html, /data-mobile-page="profile"/);
  assert.match(html, /id="mobile-transaction-button"/);
  assert.match(client, /mobileTransactionActions/);
  assert.match(client, /mobile-balance-value/);
  assert.match(client, /Rp ••••••••/);
  assert.match(client, /function renderActivity/);
  assert.match(client, /mobileAccountPanel/);
  assert.match(styles, /@media \(max-width:720px\)/);
  assert.match(styles, /\.mobile-bottom-nav/);
  assert.match(styles, /\.mobile-home-hero/);
});

test('bukti dapat dipilih dari kamera perangkat', () => {
  assert.match(client, /capture="environment"/);
  assert.match(client, /Ambil dari kamera/);
  assert.match(client, /selectedReceipt/);
});

test('tautan approval hanya-baca tersedia lintas menu', () => {
  assert.match(client, /readonly aria-readonly="true"/);
  assert.match(client, /data-approval-link/);
  assert.match(server, /api\/approvals\/:approvalId\/link/);
  assert.match(server, /token_ciphertext/);
});

test('UMO menyediakan PDF tanda terima pencairan', () => {
  assert.match(client, /PDF tanda terima/);
  assert.match(server, /disbursement-receipt\.pdf/);
  assert.match(server, /TANDA TERIMA UANG MUKA OPERASIONAL/);
});

test('UMO dapat dikoreksi atau dihapus secara terkontrol oleh Super User', () => {
  assert.match(client, /data-umo-edit/);
  assert.match(client, /data-umo-delete/);
  assert.match(client, /Koreksi realisasi/);
  assert.match(client, /HAPUS UMO/);
  assert.match(server, /api\/admin\/umo\/:umoId/);
  assert.match(server, /before-umo-change/);
  assert.match(server, /UMO yang sedang atau sudah dipertanggungjawabkan tidak dapat dihapus/);
});

test('Master COA memetakan banyak akun kas dengan satu COA per akun', () => {
  assert.match(client, /Master COA/);
  assert.match(client, /function renderCoa/);
  assert.match(client, /linkedAccounts/);
  assert.match(server, /api\/admin\/coa/);
  assert.match(server, /coaUsage/);
  assert.match(server, /Rekap per COA/);
  assert.match(database, /CREATE TABLE IF NOT EXISTS chart_of_accounts/);
  assert.match(database, /FOREIGN KEY\(coa_id\) REFERENCES chart_of_accounts\(id\)/);
  assert.doesNotMatch(database, /UNIQUE\s*\(\s*coa_id\s*\)/);
});

test('rekap dana per akun menyediakan filter dan export', () => {
  assert.match(client, /Rekap Dana per COA & Akun/);
  assert.match(client, /account-summary-start/);
  assert.match(client, /reports\/account-summary/);
  assert.match(server, /queryAccountSummary/);
  assert.match(server, /account_summary\.export/);
  assert.match(server, /t\.status='APPROVED'/);
});

test('fitur periode, pagu, perbandingan, dan underlying document terhubung', () => {
  for (const feature of ['Pagu Kas', 'Perbandingan Dana per Akun', 'Underlying document', 'End of Month']) assert.match(client, new RegExp(feature));
  assert.match(server, /api\/budgets\/current/);
  assert.match(server, /api\/periods\/eom/);
  assert.match(server, /api\/account-comparison/);
  assert.match(server, /underlying_required/);
  assert.match(server, /assertOpenTransactionDate/);
});

test('backup lengkap terenkripsi mendukung export dan restore', () => {
  assert.match(client, /\.kkbackup/);
  assert.match(client, /PULIHKAN SELURUH DATA/);
  assert.match(server, /aes-256-gcm/);
  assert.match(server, /api\/admin\/full-backup\/export/);
  assert.match(server, /api\/admin\/full-backup\/restore/);
  assert.match(server, /BACKUP_BEFORE_RESTORE/);
  assert.match(server, /installRestoredAppPepper/);
  assert.match(server, /prepareUploadRestore/);
  assert.doesNotMatch(server, /renameSync\(UPLOAD_DIR,/);
});

test('reset database dilindungi dan selalu membuat backup historical', () => {
  assert.match(client, /HAPUS DATA TRANSAKSI/);
  assert.match(client, /api\/admin\/database\/clear/);
  assert.match(server, /requireSuperUser/);
  assert.match(server, /verifyPassword/);
  assert.match(server, /backupDatabase\('before-clear'\)/);
  assert.match(server, /CLEAR_DATABASE/);
});

test('aset frontend domain tidak tertahan cache versi lama', () => {
  assert.match(html, /styles\.css\?v=1\.9\.1/);
  assert.match(html, /app\.js\?v=1\.9\.1/);
  assert.match(html, /help\.js\?v=1\.9\.1/);
  assert.match(server, /cacheControl: false/);
  assert.match(server, /isShell \? 'no-store' : 'no-cache, must-revalidate'/);
  assert.doesNotMatch(server, /maxAge: process\.env\.NODE_ENV === 'production' \? '1h'/);
});

test('login web mengikuti blueprint AXINDO Access', () => {
  assert.match(html, /id="access-login-button"/);
  assert.match(client, /code_challenge_method/);
  assert.match(client, /axindo-access-handoff/);
  assert.match(client, /sessionStorage/);
  assert.match(server, /same-origin-allow-popups/);
  assert.match(accessSource, /api\/auth\/access\/complete/);
  assert.doesNotMatch(accessSource, /LOCAL_SUPER_USER_LOGIN_ENABLED/);
  assert.match(html, />Login Personal<\/button>/);
  assert.doesNotMatch(html, /Super User darurat/);
  assert.match(client, /Masuk dengan Login Personal/);
  assert.match(server, /Password AXINDO ID dikelola/);
});

test('paket Linux publik memakai branding dan lokasi data generik', () => {
  assert.match(publicCompose, /name: kas-kecil/);
  assert.match(publicCompose, /\$\{DATA_ROOT:-\/var\/lib\/kas-kecil\}/);
  assert.match(publicCompose, /DEFAULT_COMPANY_NAME:-Nama Perusahaan/);
  assert.match(publicEnv, /DATA_ROOT=\/var\/lib\/kas-kecil/);
  assert.match(publicEnv, /DEFAULT_COMPANY_NAME=Nama Perusahaan/);
  assert.doesNotMatch(publicCompose + publicEnv + publicReadme, /PT Axindo|AINET/);
  assert.match(publicReadme, /sudo \.\/install\.sh/);
  assert.equal(fs.existsSync('LICENSE'), true);
});

test('sinkronisasi publik memakai token dan allowlist file', { skip: !isPrivateSource }, () => {
  assert.match(syncWorkflow, /PUBLIC_REPO_TOKEN/);
  assert.match(syncWorkflow, /anggapraditya100111-a11y\/kas-kecil-linux/);
  assert.match(syncWorkflow, /build-public-tree\.sh/);
  assert.match(publicTreeScript, /README_PUBLIC\.md/);
  assert.match(publicTreeScript, /docker-compose\.public\.yml/);
  assert.match(publicTreeScript, /! -name \.git ! -name \.github/);
});

test('builder menghasilkan tree publik tanpa file khusus private', { skip: !isPrivateSource }, () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'kas-kecil-public-'));
  fs.mkdirSync(path.join(target, '.git'));
  fs.mkdirSync(path.join(target, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(target, '.github', 'workflows', 'test.yml'), 'name: Public Test\n');
  fs.writeFileSync(path.join(target, 'private-only.txt'), 'hapus');

  const result = spawnSync('bash', ['scripts/build-public-tree.sh', target], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  for (const item of ['README.md', '.env.example', 'docker-compose.yml', 'install.sh', 'update.sh', 'src', 'public', 'tests', 'LICENSE']) {
    assert.equal(fs.existsSync(path.join(target, item)), true, `${item} tidak tersalin`);
  }
  for (const item of ['README_PUBLIC.md', '.env.public.example', 'docker-compose.public.yml', 'install-linux.sh', 'private-only.txt']) {
    assert.equal(fs.existsSync(path.join(target, item)), false, `${item} seharusnya tidak ada`);
  }
  assert.equal(fs.existsSync(path.join(target, '.github', 'workflows', 'test.yml')), true);
  fs.rmSync(target, { recursive: true, force: true });
});


test('tautan approval tidak memiliki masa kedaluwarsa', () => {
  assert.match(server, /APPROVAL_NO_EXPIRY/);
  assert.match(server, /WHERE ar\.decision='PENDING'/);
  assert.match(server, /AND \$\{ownerScope\} ORDER BY ar\.created_at ASC/);
  assert.doesNotMatch(server, /Approval sudah kedaluwarsa/);
  assert.doesNotMatch(client, /Durasi token approval|setting-approval|Tautan approval sudah kedaluwarsa/);
});

test('akun kas hanya dapat dihapus sebelum digunakan', () => {
  assert.match(client, /data-account-delete/);
  assert.match(client, /function deleteAccount/);
  assert.match(server, /app\.delete\('\/api\/admin\/accounts\/:accountId'/);
  assert.match(server, /accountUsage/);
  assert.match(server, /Silakan nonaktifkan akun/);
  assert.match(server, /DELETE FROM accounts WHERE id=\?/);
});

test('akun kas dapat diedit dan diekspor ke Excel oleh Super User', () => {
  assert.match(client, /data-account-edit/);
  assert.match(client, /function editAccount/);
  assert.match(client, /function saveAccountEdit/);
  assert.match(client, /function exportAccounts/);
  assert.match(client, /api\/admin\/accounts\.xlsx/);
  assert.match(server, /app\.get\('\/api\/admin\/accounts\.xlsx'/);
  assert.match(server, /requirePermission\('accounts\.manage'\)/);
  assert.match(server, /EXPORT_ACCOUNTS_XLSX/);
});


test('domain produksi Ubuntu memakai kaskecil.axindo.my.id dan Android tidak disentuh', () => {
  assert.match(compose, /https:\/\/kaskecil\.axindo\.my\.id/);
  assert.match(accessSource, /https:\/\/kaskecil\.axindo\.my\.id/);
  assert.doesNotMatch(compose + accessSource, /https:\/\/kas\.axindo\.my\.id/);
});


test('submit keuangan dikunci dan dilindungi idempotensi end-to-end', () => {
  assert.match(client, /beginFinancialSubmit/);
  assert.match(client, /WRITE_REQUEST_TIMEOUT_MS/);
  assert.match(client, /Idempotency-Key/);
  assert.match(client, /Status penyimpanan belum dapat dipastikan/);
  assert.match(server, /request_idempotency/);
  assert.match(server, /idempotentEntityResponse/);
  assert.match(server, /cleanupRequestUploads/);
  for (const operation of ['CREATE_TRANSACTION', 'CREATE_TRANSFER', 'CREATE_UMO', 'SETTLE_UMO', 'CREATE_CORRECTION']) {
    assert.match(server, new RegExp(operation));
  }
});
