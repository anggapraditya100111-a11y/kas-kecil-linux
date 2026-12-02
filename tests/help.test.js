const test = require('node:test');
const assert = require('node:assert/strict');
const { helpTopics } = require('../src/help');
const { findHelpTopics } = require('../public/help');
const { roleDefaults } = require('../src/permissions');

function forRole(role, { extra = [], revoke = [], onboarding = false, canTransact = true } = {}) {
  const permissions = new Set([...roleDefaults(role), ...extra].filter(code => !revoke.includes(code)));
  return helpTopics({ user: { role: role === 'DELEGATE' ? 'STAFF' : role, auth_source: role === 'DELEGATE' ? role : 'LOCAL',
    must_change_password: onboarding }, permissions }, { delegateCanTransact: canTransact });
}
const ids = list => list.map(topic => topic.id);

test('panduan sesuai role dan izin efektif; role tidak dapat membaca panduan administrasi walaupun izin dikustomisasi', () => {
  const staff = ids(forRole('STAFF', { extra: ['budgets.manage', 'periods.close', 'database.manage', 'users.manage', 'delegates.own'] }));
  assert(staff.includes('kas-masuk-keluar'));
  assert(staff.includes('pagu-lihat'));
  assert(staff.includes('delegasi-induk'));
  assert(!staff.includes('eom'));
  assert(!staff.includes('super-penugasan'));
  const spv = ids(forRole('SPV', { extra: ['delegates.manage'] }));
  assert(spv.includes('approval-keputusan'));
  assert(spv.includes('eom'));
  assert(spv.includes('delegasi-admin'));
  assert(!spv.includes('kas-masuk-keluar'));
  assert(!spv.includes('super-pagu'));
  const admin = forRole('SUPER_USER', { extra: ['delegates.manage'] });
  assert(ids(admin).includes('super-backup'));
  assert(ids(admin).includes('super-penugasan'));
  assert(admin.every(article => !('roles' in article) && article.steps.length >= 2));
  assert(!ids(forRole('SPV', { revoke: ['approvals.decide'] })).includes('approval-keputusan'));
  assert(ids(forRole('SPV', { revoke: ['approvals.decide'] })).includes('approval-antrean'));
  assert(!ids(forRole('STAFF', { revoke: ['transactions.create'] })).includes('lampiran'));
});

test('panduan delegasi mendukung ganti password awal dan menghormati jeda input', () => {
  assert.deepEqual(ids(forRole('DELEGATE', { onboarding: true })), ['delegasi-masuk']);
  assert.deepEqual(ids(forRole('DELEGATE', { canTransact: false })), ['delegasi-masuk', 'delegasi-saldo', 'delegasi-kendala']);
  const delegate = ids(forRole('DELEGATE'));
  assert(delegate.includes('delegasi-input'));
  assert(!delegate.includes('kas-masuk-keluar'));
  assert(!delegate.includes('eom'));
});

test('pencarian mengenali judul, kata kunci, isi langkah, dan topik; tidak menambah artikel di luar akses', () => {
  const spv = forRole('SPV');
  const staff = forRole('STAFF');
  assert.equal(findHelpTopics(staff, 'Bukti Fóto')[0].id, 'lampiran');
  assert(ids(findHelpTopics(spv, '  tutup   buku!  ')).includes('eom'));
  assert(ids(findHelpTopics(staff, 'formulir yang sama')).includes('kendala-simpan'));
  assert.equal(findHelpTopics(spv, 'pilih pemegang kas terlebih dahulu')[0].id, 'eom');
  assert(!ids(findHelpTopics(staff, 'eom')).includes('eom'));
  assert.deepEqual(findHelpTopics(staff, 'foo-tidak-ada-987'), []);
  assert(findHelpTopics(spv, '', 'Pagu & Periode').every(article => article.category === 'Pagu & Periode'));
  assert.deepEqual(ids(findHelpTopics(staff)), ids(staff));
});
