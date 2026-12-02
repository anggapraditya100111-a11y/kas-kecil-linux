# Aplikasi Kas Kecil untuk Linux

Aplikasi kas kecil berbasis web yang dapat dijalankan mandiri pada server Linux menggunakan Docker. Database SQLite, bukti transaksi, dan backup tersimpan di server Anda sendiri.

## Perbaikan web versi 1.9.1

- **Akun → Help** memuat panduan dengan pencarian, filter topik, langkah-langkah, dan pintasan ke menu terkait. Petunjuk yang tampil mengikuti role dan hak akses.

## Perbaikan web versi 1.9.0

- Super User menugaskan SPV dengan checklist staf di **Pengguna → Pemegang Kas**. Data dan pengajuan SPV mengikuti penugasannya.
- Target bulanan dapat memakai mode Gabungan atau Per Pemegang Kas. Mode baru mulai bulan berikutnya; target yang sudah berlaku tidak otomatis disalin ke masing-masing staf.
- Tutup buku berjalan per pemegang kas. Tautan approval tanpa login meminta PIN sebelum memperlihatkan rincian atau lampiran.

## Perbaikan web versi 1.8.1

- User Delegasi membuka formulir username/password melalui **Login Personal**.
- Saat AXINDO Access diaktifkan, Super User masuk via AXINDO ID. Pemasangan mandiri tanpa AXINDO Access tetap dapat memakai login lokal bawaan.
- Tindakan sensitif memerlukan PIN Approval pribadi Super User yang masuk dengan AXINDO ID, atau password akun lokal pada pemasangan mandiri.

## Perbaikan web versi 1.8.0

- SPV dan Super User dapat membuat akun lokal User Delegasi, menentukan staf induk, memberi akses akun Kas Keluar, dan menonaktifkan atau mereset login.
- Staf induk dapat mengatur akun dalam batas izin, menjeda input, memindahkan dana internal, dan meninjau pengeluaran sebelum dibukukan. Pagu dan limit di atas kewenangan staf tetap menggunakan approval lanjutan.
- User Delegasi wajib mengganti password awal. Menu webnya hanya memuat saldo sendiri, pengeluaran yang diizinkan, dan riwayatnya.
- Jika harus kembali ke aplikasi lama setelah delegasi dipakai, jangan jalankan versi lama terhadap database yang sudah memiliki aktivitas delegasi. Pertahankan backup versi baru dan rencanakan pemulihan sebelum cutover.

## Perbaikan versi 1.7.5

- Target bulanan global dan nominal per akun kas berulang sampai diganti. Pengelola dapat memilih periode terbuka atau periode berikutnya sebagai awal perubahan tanpa menimpa periode yang ditutup.
- Pengeluaran yang melampaui limit transaksi, target akun, atau keduanya menunggu approval. Proyeksi target menghitung pengeluaran approved, pending, dan nominal baru; target global hanya untuk pemantauan.
- Input Transaksi mendukung hingga lima lampiran melalui tombol Tambah Bukti Transaksi atau kamera. Bukti lama, PDF tunggal, dan tautan bukti pertama tetap didukung.

## Perbaikan versi 1.7.4

- Menu **Master COA** menambahkan nomor akun dan nama akun akuntansi yang unik.
- Satu COA dapat terhubung ke beberapa akun kas, sedangkan satu akun kas hanya dapat memilih satu COA.
- Master COA menampilkan daftar akun kas yang terhubung, jumlah akun aktif, dan rincian pemakaiannya.
- Akun kas baru wajib memilih COA; akun lama tetap dapat digunakan dan ditandai **Belum dipetakan** sampai diperbarui.
- Rekap dana, mutasi, buku kas, serta export Excel/PDF menyertakan nomor dan nama COA.

## Perbaikan versi 1.7.3

- Form keuangan dikunci saat penyimpanan dan menampilkan status proses yang jelas.
- Server mencegah transaksi, transfer, UMO, pertanggungjawaban, atau koreksi tercatat dua kali ketika koneksi lambat dan permintaan dikirim ulang.
- Batas waktu koneksi dan pembaruan ringkasan terpisah mencegah indikator loading terus berputar.
- Migrasi database berjalan otomatis serta tetap kompatibel dengan data versi sebelumnya.

## Perbaikan versi 1.7.2

- Tombol keluar menawarkan pilihan hanya dari Kas Kecil atau sekaligus dari AXINDO Access.
- Pilihan keluar memakai dialog desktop dan bottom-sheet pada mode mobile.

## Perbaikan versi 1.7.1

- Tampilan web pada ponsel diperbarui menjadi antarmuka bergaya aplikasi dengan navigasi bawah lima menu.
- Saldo Beranda tersamarkan saat halaman dibuka dan dapat ditampilkan melalui tombol mata.
- Seluruh menu yang diizinkan tetap dapat dijangkau dari pusat fitur pada halaman Akun.

## Perbaikan versi 1.7.0

- Fondasi autentikasi terpusat tersedia sebagai modul opsional dan tetap nonaktif pada paket publik.
- Migrasi database mempertahankan kompatibilitas data dari versi sebelumnya.
- Installer, updater, health check, dan paket Docker Linux diperbarui.

## Perbaikan versi 1.6.0

- API autentikasi khusus aplikasi Android ditambahkan melalui Bearer token.
- Masa aktif sesi Android dapat diatur melalui `MOBILE_SESSION_DAYS` dengan bawaan 30 hari.
- Token Android dapat digunakan pada API yang sama sesuai role dan hak akses pengguna.
- Login web tetap memakai cookie aman seperti sebelumnya dan tidak berubah.
- Logout Android atau perubahan password langsung mencabut token sesi terkait.

## Perbaikan versi 1.5.5

- Tombol **Koreksi** dan **Hapus** ditambahkan pada kolom Aksi di menu Uang Muka Operasional.
- UMO berstatus `PENDING` atau `OPEN` dapat dikoreksi oleh Super User; perubahan nominal otomatis menyesuaikan mutasi pencairan dan saldo.
- UMO berstatus `PENDING`, `OPEN`, atau `REJECTED` yang belum memiliki realisasi dapat dihapus permanen setelah backup otomatis, verifikasi password, alasan, dan konfirmasi.
- UMO yang sudah direalisasikan tidak dapat dihapus; transaksi hasil realisasinya diarahkan ke mekanisme koreksi/reversal yang sudah memiliki approval dan audit trail.
- Periode yang sudah ditutup tetap dilindungi dari koreksi dan penghapusan UMO.

## Perbaikan versi 1.5.4

- Tombol **Edit** tersedia pada kolom Aksi di menu Super User → Akun Kas untuk mengubah kode, nama, cakupan, limit auto-approval, kewajiban bukti, dan underlying document.
- Daftar akun aktif maupun nonaktif dapat diekspor ke Excel, termasuk status dan jumlah referensi transaksi/pembukuan; aktivitas ekspor tercatat di audit log.

## Perbaikan versi 1.5.3

- Akun kas yang belum pernah digunakan dapat dihapus dari kolom Aksi.
- Akun yang sudah memiliki riwayat transaksi, pembukuan, UMO, koreksi, atau pagu hanya dapat dinonaktifkan.

## Perbaikan versi 1.5.2

- Tautan approval tidak memiliki masa kedaluwarsa; keputusan tetap memerlukan PIN approver dan hanya dapat dilakukan selama pengajuan berstatus menunggu.
- Pengaturan durasi token approval dihapus karena tidak lagi digunakan.

## Perbaikan versi 1.5.1

- Restore `.kkbackup` mendukung volume database dan upload yang terpasang terpisah di Docker.
- Lampiran dipulihkan melalui area swap di dalam volume upload, tanpa memindahkan folder mount dan dengan rollback otomatis jika proses gagal.

## Fitur utama

- Pencatatan kas masuk dan kas keluar dengan bukti transaksi.
- Approval melalui tautan publik tanpa masa kedaluwarsa dan PIN approver 8 digit tanpa login.
- Hak akses granular untuk Staff, SPV, dan Super User.
- Mutasi kas per pengguna seperti rekening koran.
- Rekap total dana seluruh akun dengan filter tanggal/akun dan export Excel/PDF.
- Perbandingan dana per akun antara dua bulan dengan cakupan data sesuai role.
- Pagu kas per bulan, pembagian persentase per akun, periode terkunci, dan End of Month.
- Underlying document gambar/PDF yang dapat diwajibkan untuk akun pengeluaran tertentu.
- Transfer kas antar-staff dengan approval.
- Uang Muka Operasional (UMO) dan PDF tanda terima.
- Koreksi transaksi dengan reversal agar jejak audit tetap utuh.
- Branding, warna tema, dark mode, dan tampilan desktop/mobile.
- Export Excel/PDF, backup otomatis/manual, dan riwayat backup.
- Reset data transaksi khusus Super User dengan backup historis otomatis sebelum penghapusan.
- Export dan restore data lengkap terenkripsi (`.kkbackup`) untuk pemindahan server, termasuk database dan seluruh lampiran.

## Persyaratan

- Server Linux 64-bit.
- Git.
- Docker Engine dan plugin Docker Compose.
- Port `8090` atau port lain yang Anda tentukan di `.env`.

## Instalasi

```bash
sudo mkdir -p /opt/kas-kecil
sudo git clone https://github.com/anggapraditya100111-a11y/kas-kecil-linux.git /opt/kas-kecil
cd /opt/kas-kecil
sudo chmod +x install.sh update.sh
sudo ./install.sh
```

Installer membuat secret aplikasi dan password Administrator secara acak. Simpan password yang tampil di terminal, lalu buka:

```text
http://IP-SERVER:8090
```

Setelah login pertama, ubah password Administrator, isi nama/logo perusahaan dari menu **Pengaturan**, lalu buat akun kas, pengguna, hak akses, dan PIN approval.

## Memperbarui aplikasi

```bash
cd /opt/kas-kecil
sudo ./update.sh
```

Script pembaruan membuat backup database, mengambil perubahan terbaru dengan fast-forward, membangun image baru, dan memeriksa versi aplikasi.

## Lokasi data

Secara bawaan data persisten berada di:

- Database: `/var/lib/kas-kecil/database`
- Bukti transaksi: `/var/lib/kas-kecil/uploads`
- Backup: `/var/lib/kas-kecil/backups`

Lokasi ini dapat diubah melalui `DATA_ROOT` pada `.env`. Jangan menghapus `.env` atau folder data ketika melakukan pembaruan. Backup harian otomatis menyimpan 30 versi terakhir; backup manual dan backup sebelum reset tidak masuk rotasi tersebut.

Menu **Pemeliharaan Data** hanya tersedia bagi Super User. Reset memerlukan password aktif dan konfirmasi khusus, lalu menghapus data operasional setelah backup berhasil. Pengguna, akun, hak akses, pengaturan, logo, dan file bukti tetap dipertahankan.

Untuk migrasi server, buat **Export Data Lengkap**, instal aplikasi pada server tujuan, lalu lakukan restore menggunakan password backup. Konfigurasi keamanan yang diperlukan untuk password, PIN, dan tautan approval ikut dipulihkan dari paket terenkripsi.

## Domain dan HTTPS

Pasang reverse proxy yang mengarah ke `http://IP-SERVER:8090`, aktifkan HTTPS, kemudian ubah konfigurasi berikut pada `.env`:

```env
TRUST_PROXY=true
COOKIE_SECURE=true
MOBILE_SESSION_DAYS=30
```

Terapkan perubahan dengan `docker compose up -d`. Tautan approval harus menggunakan domain/IP yang dapat dijangkau perangkat approver. Jangan membuka aplikasi ke internet tanpa HTTPS, firewall, dan pembatasan akses yang sesuai.

`MOBILE_SESSION_DAYS` mengatur masa aktif token aplikasi Android (bawaan 30 hari). Token dapat dicabut melalui logout atau otomatis saat password pengguna diubah.

## Perintah pemeliharaan

```bash
docker compose ps
docker compose logs -f kas-kecil
docker compose restart kas-kecil
curl http://127.0.0.1:8090/api/health
```

## Pengembangan

```bash
npm ci
npm run verify
```

## Lisensi

Proyek ini tersedia dengan [Lisensi MIT](LICENSE).
