const TEAM = ['STAFF', 'SPV', 'SUPER_USER'];
const APPROVERS = ['SPV', 'SUPER_USER'];
const ADMIN = ['SUPER_USER'];
const DELEGATE = ['DELEGATE'];

// Access metadata stays on the server. Only eligible articles are returned.
const topics = [
  {
    id: 'mulai', category: 'Akun & Masuk', title: 'Masuk dan menemukan menu',
    keywords: 'login masuk akun akses menu bantuan help profil hp desktop navigasi', page: 'profile', onboarding: true,
    summary: 'Kenali cara masuk dan letak menu di komputer atau HP.',
    steps: [
      'Untuk akun internal, gunakan Masuk dengan AXINDO ID jika tersedia. Pada pemasangan mandiri tanpa AXINDO Access, masuk dengan akun lokal yang diberikan pengelola.',
      'Di komputer, buka kelompok menu di sidebar. Di HP, gunakan navigasi bawah atau menu samping. Akun → Help menampilkan petunjuk sesuai izin Anda.',
      'Jika menu tidak muncul, pastikan masuk dengan akun yang benar. Hubungi Super User jika tugas Anda memerlukan izin tambahan.'
    ],
    roles: TEAM
  },
  {
    id: 'keamanan-akun', category: 'Akun & Masuk', title: 'Password dan keluar dari akun',
    keywords: 'password kata sandi ganti reset logout keluar sso', page: 'profile', onboarding: true,
    summary: 'Perbarui password di tempat yang sesuai dengan jenis akun.',
    steps: [
      'Untuk AXINDO ID, kelola password melalui AXINDO Access. Password AXINDO ID tidak diubah dari Kas Kecil.',
      'Untuk akun lokal, buka Akun → Keamanan Akun. Masukkan password lama, password baru, dan konfirmasi. Setelah tersimpan, masuk kembali.',
      'Saat memilih Keluar pada sesi AXINDO ID, gunakan pilihan keluar dari Kas Kecil saja atau sekaligus dari AXINDO Access sesuai kebutuhan.'
    ],
    roles: TEAM
  },
  {
    id: 'delegasi-masuk', category: 'Akun & Masuk', title: 'Login Personal dan ganti password awal',
    keywords: 'akun pegawai delegasi login personal masuk password lupa kata sandi', page: 'profile', onboarding: true,
    summary: 'Akun pegawai delegasi memakai kredensial lokal, terpisah dari AXINDO ID.',
    steps: [
      'Pada halaman masuk, pilih Login Personal lalu gunakan username dan password dari pengelola.',
      'Saat pertama masuk atau setelah reset, buka Keamanan Akun. Isi password awal, buat password baru minimal 8 karakter dengan huruf dan angka, lalu ulangi password baru.',
      'Setelah berhasil, masuk lagi lewat Login Personal. Jika lupa password atau akun tidak aktif, hubungi SPV atau Super User.'
    ],
    roles: DELEGATE
  },
  {
    id: 'dashboard', category: 'Transaksi & Saldo', title: 'Membaca Dashboard dan saldo',
    keywords: 'beranda dashboard saldo mata kas ringkasan periode sembunyi', page: 'dashboard', any: ['dashboard.view'], roles: TEAM,
    summary: 'Lihat saldo kas, pergerakan, dan transaksi terbaru.',
    steps: [
      'Buka Dashboard atau Beranda di HP. Jika saldo disamarkan, tekan ikon mata untuk melihatnya dan tekan lagi untuk menyembunyikan.',
      'Pilih rentang tanggal untuk melihat ringkasan. Jika tersedia pemilih pengguna, pilih staf di dalam cakupan akses Anda.',
      'Saldo kas mengikuti mutasi yang sudah dibukukan. Pengajuan berstatus Pending belum menjadi mutasi kas.'
    ]
  },
  {
    id: 'kas-masuk-keluar', category: 'Transaksi & Saldo', title: 'Mencatat Kas Masuk atau Pengeluaran',
    keywords: 'input transaksi kas keluar pembayaran penerimaan nominal keterangan bukti foto dokumen', page: 'transaction',
    any: ['transactions.create'], roles: TEAM,
    summary: 'Isi jenis, tanggal, akun, nominal, keterangan, dan dokumen pendukung.',
    steps: [
      'Buka Input Transaksi. Di HP, tekan Transaksi (+) lalu pilih Kas Masuk atau Pengeluaran.',
      'Pilih tanggal dalam periode yang masih terbuka, pilih akun kas yang sesuai dengan jenis transaksi, lalu isi nominal dan keterangan yang mudah dicari.',
      'Tambahkan bukti dan underlying document jika diminta. Periksa tanggal, kategori, nominal, dan bukti, lalu tekan Simpan satu kali.',
      'Catat nomor transaksi. Approved berarti sudah dibukukan; Pending berarti menunggu persetujuan, misalnya karena melewati limit transaksi atau target akun.'
    ]
  },
  {
    id: 'lampiran', category: 'Transaksi & Saldo', title: 'Mengunggah beberapa foto bukti dan underlying document',
    keywords: 'lampiran bukti transaksi foto kamera galeri nota kuitansi pdf jpg jpeg png webp file unggah upload underlying dokumen pendukung',
    page: 'transaction', any: ['transactions.create'], roles: TEAM,
    summary: 'Pakai foto dari perangkat, kamera, atau file PDF yang didukung.',
    steps: [
      'Di formulir transaksi, tekan Tambah Bukti Transaksi untuk memilih dari perangkat atau Ambil dari kamera untuk memotret langsung.',
      'Ulangi Tambah Bukti Transaksi untuk menyertakan beberapa foto. Cek pratinjau, hapus file yang keliru, dan ikuti jumlah serta batas ukuran per file yang tertera. Bukti bisa memuat paling banyak satu PDF.',
      'Jika akun mewajibkan underlying document, gunakan bagian Underlying Document untuk mengunggah dokumen dasar seperti surat tugas atau dokumen persetujuan. Bagian ini terpisah dari bukti pembayaran.',
      'Setelah tersimpan, buka Bukti atau Underlying dari transaksi yang bisa Anda akses untuk memeriksa file.'
    ]
  },
  {
    id: 'buku-kas', category: 'Transaksi & Saldo', title: 'Mencari transaksi di Buku Kas atau Aktivitas',
    keywords: 'riwayat rincian histori transaksi status pending approved rejected corrected bukti underlying buku kas aktivitas',
    page: 'ledger', any: ['ledger.view_self', 'ledger.view_all'], roles: TEAM,
    summary: 'Temukan transaksi, baca status, dan buka lampirannya.',
    steps: [
      'Buka Buku Kas. Filter tanggal, status, atau jenis transaksi, lalu tekan Terapkan. Cari dengan nomor transaksi atau sebagian keterangan.',
      'Di HP, buka Aktivitas untuk melihat transaksi terbaru. Buka rincian atau lampiran dari tombol yang tersedia dan sesuai izin Anda.',
      'Approved berarti disetujui, Pending menunggu tindakan, Rejected ditolak, dan Corrected menandai transaksi yang telah dikoreksi.'
    ]
  },
  {
    id: 'mutasi', category: 'Laporan', title: 'Membaca Mutasi Kas dan saldo berjalan',
    keywords: 'riwayat mutasi rekening koran saldo masuk keluar referensi sumber export excel pdf', page: 'mutations',
    any: ['mutations.view_self', 'mutations.view_all'], roles: TEAM,
    summary: 'Lacak uang masuk, keluar, sumber mutasi, dan saldo setelah setiap pencatatan.',
    steps: [
      'Buka Mutasi Kas. Pilih rentang tanggal, sumber transaksi, dan akun sesuai kebutuhan. Jika tersedia, pilih pemegang kas.',
      'Cocokkan nomor referensi, tanggal, keterangan, kolom Masuk/Keluar, dan saldo berjalan. Gunakan Aktivitas atau Buku Kas untuk pengajuan yang masih Pending.',
      'Sebelum membagikan laporan, cek rentang tanggal dan pengguna yang dipilih. Bila tombol ekspor tersedia, pilih Excel atau PDF.'
    ]
  },
  {
    id: 'ekspor', category: 'Laporan', title: 'Mengunduh laporan Excel atau PDF',
    keywords: 'download unduh excel xlsx pdf ekspor export buku kas mutasi laporan tanggal', page: 'ledger',
    any: ['reports.export_self', 'reports.export_all'], roles: TEAM,
    summary: 'Unduh data sesuai filter dan hak akses Anda.',
    steps: [
      'Di Buku Kas, pilih rentang tanggal dan filter yang sesuai, lalu tinjau transaksi yang muncul.',
      'Gunakan tombol Excel atau PDF. Untuk mutasi, gunakan tombol ekspor di menu Mutasi Kas jika tersedia.',
      'Periksa isi file setelah diunduh, termasuk periode dan pemegang kas. Bagikan hanya kepada pihak yang berwenang.'
    ]
  },
  {
    id: 'akun-limit', category: 'Pagu & Periode', title: 'Melihat akun kas, dokumen wajib, dan limit',
    keywords: 'daftar akun kode kategori akun limit batas coa bukti underlying', page: 'account-list',
    any: ['accounts.view'], roles: TEAM,
    summary: 'Kenali akun yang tepat sebelum mencatat transaksi.',
    steps: [
      'Buka Daftar Akun dan temukan baris yang sesuai melalui kode, nama akun kas, atau COA.',
      'Perhatikan apakah akun dapat dipakai untuk Kas Masuk, Kas Keluar, atau keduanya. Cek aturan bukti, underlying document, serta limit nominal.',
      'Limit per transaksi dan target akun bulanan adalah aturan yang berbeda. Pelampauan saat mengajukan pengeluaran dapat memerlukan persetujuan.'
    ]
  },
  {
    id: 'pagu-lihat', category: 'Pagu & Periode', title: 'Membaca Pagu Kas bulanan',
    keywords: 'budget pagu target nominal bulanan gabungan per pemegang kas realisasi sisa pending limit periode', page: 'budget',
    any: ['budgets.view'], roles: TEAM,
    summary: 'Bedakan target, realisasi yang disetujui, dan pengajuan yang masih pending.',
    steps: [
      'Buka Pagu Kas dan pilih periode. Jika tersedia, pilih pemegang kas untuk melihat penggunaan staf tersebut.',
      'Perhatikan apakah targetnya Gabungan atau Per Pemegang Kas. Pada mode Gabungan, penggunaan yang terlihat bagi staf mengikuti cakupan akun, bukan total staf lain.',
      'Target, Approved, dan Pending bukan saldo kas. Sisa setelah pending hanya tampil bila tersedia untuk cakupan yang Anda lihat.',
      'Jika akun pengeluaran melewati target, transaksi tetap dapat diajukan untuk approval. Jika tanggal berada di luar periode terbuka, cek bulan aktifnya terlebih dahulu.'
    ]
  },
  {
    id: 'pagu-atur', category: 'Pagu & Periode', title: 'Menetapkan target bulanan per pemegang kas',
    keywords: 'kelola pagu simpan target nominal bulanan 0 kosong persetujuan melebihi target', page: 'budget',
    all: ['budgets.view', 'budgets.manage'], roles: APPROVERS,
    summary: 'Atur target total dan target tiap akun untuk pemegang kas yang boleh dikelola.',
    steps: [
      'Pada mode Per Pemegang Kas, buka Pagu Kas, pilih pemegang kas dan periode terbuka atau periode mendatang yang tersedia.',
      'Isi target bulanan total dan nominal setiap akun. Kosongkan target akun bila tidak berlaku pemicu target; isi 0 bila setiap pengeluaran di akun itu perlu approval karena target.',
      'Pilih Simpan Target Bulanan. Nilai berlaku mulai periode yang dipilih dan berulang sampai diperbarui. Periode yang ditutup tidak diedit.',
      'SPV hanya dapat mengelola staf yang ditugaskan. Mengubah mode dan target gabungan dilakukan oleh Super User.'
    ]
  },
  {
    id: 'eom', category: 'Pagu & Periode', title: 'Menutup buku bulanan (End of Month)',
    keywords: 'eom end of month tutup buku periode terbuka pilih pemegang kas terlebih dahulu pending saldo awal',
    page: 'budget', all: ['budgets.view', 'periods.close'], roles: APPROVERS,
    summary: 'Tutup satu pemegang kas per tindakan, setelah bulan berakhir.',
    steps: [
      'Di Pagu Kas, pilih nama pemegang kas, bukan Ringkasan / Pagu Gabungan. Pilih periode yang berstatus Terbuka untuk staf tersebut.',
      'Jika muncul “Pilih pemegang kas terlebih dahulu”, gunakan akun Super User atau SPV yang berwenang lalu periksa pemilihan nama. Staf baru tidak perlu EOM jika periodenya sudah bulan berjalan.',
      'Selesaikan transaksi, transfer, UMO, atau koreksi pending yang menghambat periode. Bila bulan aktif masih bulan berjalan, belum perlu EOM.',
      'Tekan Jalankan End of Month dan periksa konfirmasi sebelum melanjutkan. Saldo akhir menjadi saldo awal periode berikutnya untuk staf tersebut.',
      'Ulangi untuk bulan berikutnya hanya jika bulan itu juga sudah berakhir. Periode staf lain tidak ikut ditutup dan akun delegasi mengikuti staf induknya.'
    ]
  },
  {
    id: 'transfer-buat', category: 'Operasional', title: 'Mengajukan Transfer Kas antar-staf',
    keywords: 'transfer kas pindah dana staf pengirim penerima saldo tanggal pending', page: 'transfers',
    any: ['transfers.create'], roles: TEAM,
    summary: 'Pindahkan kas ke staf lain dengan persetujuan.',
    steps: [
      'Di Transfer Kas, pilih staf penerima, isi tanggal, nominal, dan alasan. Pastikan saldo tersedia mencukupi.',
      'Gunakan bulan yang masih terbuka di kedua pihak. Jika muncul pesan periode penerima, minta pengelola memeriksa periode keduanya.',
      'Simpan pengajuan dan pantau status. Setelah disetujui, mutasi mencatat keluar untuk pengirim dan masuk untuk penerima. Untuk dana ke akun delegasi, gunakan Kas Delegasi.'
    ]
  },
  {
    id: 'transfer-lihat', category: 'Operasional', title: 'Memantau transfer dan statusnya',
    keywords: 'transfer kas riwayat approve sender penerima pengirim saldo pending', page: 'transfers',
    any: ['transfers.view_self', 'transfers.view_all'], roles: TEAM,
    summary: 'Cocokkan nomor transfer, pihak terkait, nominal, dan hasil persetujuan.',
    steps: [
      'Buka Transfer Kas dan temukan nomor referensinya. Cek nama pengirim, penerima, tanggal, dan nominal.',
      'Transfer Pending belum tercatat di mutasi. Jika disetujui, periksa pos keluar dan masuk pada pemegang kas terkait.',
      'Untuk approval transfer, pengajuan mengikuti penugasan SPV pengirim atau diproses oleh Super User.'
    ]
  },
  {
    id: 'umo-buat', category: 'Operasional', title: 'Membuat dan mempertanggungjawabkan UMO',
    keywords: 'uang muka operasional umo bon panjar pengajuan sementara pencairan jatuh tempo pertanggungjawaban realisasi nota sisa selisih',
    page: 'umo', any: ['umo.create'], roles: TEAM,
    summary: 'Ajukan uang muka, lalu catat realisasi akhir berikut bukti.',
    steps: [
      'Buka Uang Muka Operasional. Isi tanggal, batas pertanggungjawaban, pembawa uang, keperluan, dan nominal. Tekan Catat UMO.',
      'Jika melebihi limit, tunggu approval sampai status menjadi Open. Gunakan tanda terima pencairan bila dibutuhkan.',
      'Pada UMO yang Open, buka Pertanggungjawaban. Tambahkan rincian akun, nominal, dan keterangan untuk setiap realisasi, lalu unggah nota.',
      'Cek sisa yang dikembalikan atau tambahan yang perlu dibayarkan. Tambahan dan biaya yang melampaui limit atau target akun dapat membutuhkan approval lanjutan. Pastikan status akhirnya Settled.'
    ]
  },
  {
    id: 'umo-pantau', category: 'Operasional', title: 'Memantau UMO dan bukti realisasi',
    keywords: 'panjar muka umo open pending settled settlement jatuh tempo tanda terima pdf nota', page: 'umo',
    any: ['umo.view_self', 'umo.view_all'], roles: TEAM,
    summary: 'Lihat pencairan, tenggat, dan tahapan pertanggungjawaban.',
    steps: [
      'Buka Daftar UMO. Periksa keperluan, pembawa uang, nominal dan batas pertanggungjawaban.',
      'Open berarti sudah dicairkan tetapi belum selesai dipertanggungjawabkan. Settlement Pending menunggu approval atas realisasi; Settled berarti selesai.',
      'Gunakan tanda terima atau bukti realisasi pada baris terkait jika file tersedia dan Anda berhak mengaksesnya.'
    ]
  },
  {
    id: 'koreksi', category: 'Operasional', title: 'Mengoreksi transaksi yang sudah disetujui',
    keywords: 'koreksi transaksi salah input hapus batal reversal pembalik pengganti approval ditolak', page: 'corrections',
    any: ['corrections.create'], roles: TEAM,
    summary: 'Perbaiki pencatatan lewat pengajuan koreksi agar jejak transaksi tetap ada.',
    steps: [
      'Buka Koreksi Transaksi dan pilih transaksi Approved yang masih bisa dikoreksi pada periode terbuka.',
      'Pilih Reversal jika hanya perlu membalik pencatatan; pilih penggantian jika juga perlu memasukkan data transaksi yang benar.',
      'Isi alasan dengan jelas. Untuk penggantian, cek tanggal, akun, jenis, nominal, keterangan, dan lampiran sebelum simpan.',
      'Pantau persetujuan. Setelah diproses, cek status di Buku Kas dan pergerakan pembalik atau pengganti di Mutasi Kas. Hubungi Super User jika periode sudah ditutup.'
    ]
  },
  {
    id: 'koreksi-pantau', category: 'Operasional', title: 'Memeriksa pengajuan koreksi',
    keywords: 'koreksi reversal asal pengganti jejak audit pantau', page: 'corrections',
    roles: APPROVERS, any: ['corrections.view_all'],
    summary: 'Tinjau transaksi asal dan perubahan yang diminta.',
    steps: [
      'Buka Koreksi Transaksi untuk melihat nomor referensi, keterangan asal, alasan koreksi, dan status.',
      'Bandingkan pencatatan lama dengan usulan penggantinya serta bukti yang tersedia.',
      'Bila perlu keputusan dan Anda berwenang, lanjutkan dari antrean Approval. Jangan mengubah langsung angka transaksi lama.'
    ]
  },
  {
    id: 'approval-antrean', category: 'Persetujuan', title: 'Meninjau antrean Approval dan lampiran',
    keywords: 'approval persetujuan antrian antrean pending spv bukti nominal underlying target pengajuan',
    page: 'approval', any: ['approvals.view'], roles: APPROVERS,
    summary: 'Tinjau pengajuan staf dalam cakupan tugas Anda.',
    steps: [
      'Buka Approval, lalu temukan pengajuan di daftar melalui nomor referensi atau nama staf pemegang kas.',
      'Periksa tanggal, akun, keterangan, nominal, alasan perlu approval, dan lampiran bukti atau underlying. Pada UMO, cek rincian realisasi dan selisih.',
      'Jika daftar SPV kosong, konfirmasi penugasan pemegang kas dengan Super User. Pengajuan delegasi masih harus ditinjau oleh staf induk sebelum muncul untuk SPV jika perlu approval lanjutan.'
    ]
  },
  {
    id: 'approval-keputusan', category: 'Persetujuan', title: 'Setujui atau tolak, termasuk lewat tautan dan PIN',
    keywords: 'approve approval reject tolak setujui pin 8 digit link tautan persetujuan whatsapp', page: 'approval',
    all: ['approvals.decide', 'approvals.view'], roles: APPROVERS,
    summary: 'Putuskan pengajuan setelah rincian dan dokumennya diperiksa.',
    steps: [
      'Dari antrean Approval, pastikan pengajuan masih Pending dan memang dalam penugasan Anda. Setelah meninjau bukti, pilih Setujui atau Tolak.',
      'Masukkan alasan jika menolak. Cek status akhir sebelum menutup halaman.',
      'Jika membuka tautan tanpa sesi login, masukkan PIN Approval pribadi 8 digit untuk membaca rincian. Saat memutuskan lewat tautan, masukkan PIN lagi. SPV di luar penugasan tidak dapat membuka rincian atau memutuskan.',
      'Untuk membuat atau mereset PIN akun AXINDO ID, hubungi Super User. Jangan bagikan PIN kepada pengaju atau lewat grup chat.'
    ]
  },
  {
    id: 'delegasi-induk', category: 'Delegasi', title: 'Mendanai dan meninjau pengeluaran akun delegasi',
    keywords: 'staf induk topup tarik saldo kas delegasi transfer internal setujui pending kelola hak akses',
    page: 'delegate-staff', any: ['delegates.own'], roles: TEAM,
    summary: 'Pisahkan saldo yang dititipkan kepada pegawai tanpa menggandakan biaya kas.',
    steps: [
      'Buka Kas Delegasi, pilih pegawai, lalu gunakan Perpindahan Dana untuk memberi atau menarik kembali dana. Isi nominal dan keterangan.',
      'Gunakan Atur Akses untuk memilih akun yang diizinkan pengelola atau menjeda input pegawai. Dana yang masih dicadangkan pengajuan pending tidak bisa ditarik.',
      'Pada Pengajuan Pengeluaran, buka detail dan cek bukti. Pilih Setujui atau Tolak; isi alasan jika menolak.',
      'Saat perlu approval tambahan karena limit atau target akun, pengajuan diteruskan ke SPV yang ditugaskan. Pengeluaran menjadi bagian dari buku dan pagu staf induk setelah disetujui final.'
    ]
  },
  {
    id: 'delegasi-admin', category: 'Delegasi', title: 'Membuat dan mengelola User Delegasi',
    keywords: 'buat tambah user delegasi pegawai akun kas reset password staf induk nonaktif', page: 'delegate-admin',
    any: ['delegates.manage'], roles: APPROVERS,
    summary: 'Tentukan satu staf induk, kredensial awal, dan akun pengeluaran yang boleh dipakai.',
    steps: [
      'Buka User Delegasi, pilih staf induk dalam cakupan tugas Anda, isi nama pegawai, username, dan password awal.',
      'Centang akun Kas Keluar yang boleh dipakai serta izin input bila diperlukan. Bagikan kredensial awal secara pribadi; pengguna wajib mengganti password saat masuk pertama kali.',
      'Dari daftar User Delegasi, buka Kelola untuk mengubah izin, menonaktifkan akun, atau mereset password. Hubungan dengan staf induk tidak dapat dipindah pada akun delegasi yang sama.'
    ]
  },
  {
    id: 'delegasi-saldo', category: 'Delegasi', title: 'Mengecek saldo dan riwayat Kas Delegasi Saya',
    keywords: 'delegasi saldo tersedia cadangan pending riwayat dana notifikasi penolakan', page: 'delegate-home', roles: DELEGATE,
    summary: 'Lihat dana yang dititipkan, jumlah yang bisa dibelanjakan, dan status pengajuan.',
    steps: [
      'Buka Kas Delegasi Saya untuk melihat staf induk, saldo, dana tercadang, dan saldo tersedia.',
      'Pada Riwayat Dana, cek dana masuk dari staf dan pengembalian. Pada Riwayat Pengeluaran, buka pengajuan untuk melihat rincian dan bukti.',
      'Pengajuan menunggu peninjauan staf induk. Jika perlu approval lanjutan, statusnya tetap Pending sampai disetujui. Jika hak input dijeda atau saldo tidak cukup, hubungi staf induk.'
    ]
  },
  {
    id: 'delegasi-input', category: 'Delegasi', title: 'Mengajukan pengeluaran sebagai pegawai delegasi',
    keywords: 'delegasi kas keluar nota bukti foto kamera simpan transaksi staf induk pending', page: 'transaction',
    roles: DELEGATE, when: 'delegateCanTransact',
    summary: 'Catat pengeluaran dari saldo delegasi melalui akun kas yang diizinkan.',
    steps: [
      'Buka Input Transaksi atau Transaksi (+) → Pengeluaran. Akun delegasi hanya mencatat Kas Keluar.',
      'Pilih tanggal pada periode terbuka staf induk dan akun yang diizinkan. Isi nominal dalam batas saldo tersedia serta keterangan.',
      'Tambahkan bukti dari perangkat atau kamera. Jika diminta, unggah underlying document secara terpisah. Periksa data lalu tekan Simpan satu kali.',
      'Pengajuan masuk ke staf induk terlebih dulu. Pantau hasilnya di Kas Delegasi Saya. Hubungi staf induk jika pengajuan ditolak atau data perlu diperbaiki.'
    ]
  },
  {
    id: 'laporan-rekap', category: 'Laporan', title: 'Rekap Dana per COA dan Akun',
    keywords: 'laporan rekap dana akun kode coa excel pdf periode filter jumlah', page: 'account-summary',
    any: ['account_summary.view'], roles: TEAM,
    summary: 'Ringkas pencatatan sesuai akun kas dan nomor COA.',
    steps: [
      'Buka Rekap Dana per COA & Akun. Tentukan rentang tanggal dan pilih COA atau akun kas yang ingin diperiksa.',
      'Baca total masuk, keluar, penyesuaian, dan nilai neto. Pada SPV, data laporan mengikuti penugasan staf.',
      'Jika izin ekspor rekap tersedia, unduh Excel atau PDF dari halaman rekap dan periksa filter yang dipakai.'
    ]
  },
  {
    id: 'laporan-banding', category: 'Laporan', title: 'Membandingkan dana per akun antarbulan',
    keywords: 'laporan banding compare perbandingan akun transaksi dua bulan selisih', page: 'account-comparison',
    any: ['account_comparison.view'], roles: TEAM,
    summary: 'Bandingkan nilai transaksi akun pada dua periode.',
    steps: [
      'Buka Perbandingan Dana per Akun, pilih dua bulan, lalu terapkan filter.',
      'Jika tersedia, pilih pemegang kas sesuai cakupan akses Anda. Jika tidak ada pilihan tersebut, laporan mengikuti akun Anda.',
      'Cek akun dengan selisih terbesar dan telusuri transaksi dari Buku Kas atau Mutasi Kas pada bulan yang sama.'
    ]
  },
  {
    id: 'super-penugasan', category: 'Administrasi', title: 'Menetapkan SPV lewat checklist Pemegang Kas',
    keywords: 'super admin super user supervisor spv pengguna checkbox checklist approval staf penugasan data pindah', page: 'users',
    all: ['users.manage', 'database.manage'], roles: ADMIN,
    summary: 'Tentukan siapa yang melihat data dan menyetujui pengajuan tiap staf.',
    steps: [
      'Buka Pengguna. Temukan SPV aktif dan pilih Pemegang Kas pada barisnya.',
      'Centang staf yang ditangani, lalu Simpan Penugasan. Satu staf hanya punya satu SPV utama; satu SPV boleh menangani beberapa staf.',
      'Jika staf dipindahkan, pengajuan Pending mengikuti penugasan baru. Riwayat persetujuan lama tetap tercatat.',
      'Bila staf belum ditugaskan, Super User tetap dapat memproses pengajuannya. Akun delegasi mengikuti penugasan staf induk.'
    ]
  },
  {
    id: 'super-pengguna', category: 'Administrasi', title: 'Mengelola Pengguna, PIN, dan Hak Akses',
    keywords: 'pengguna akses permission super user staff spv axindo id login role reset pin 8 digit', page: 'users',
    all: ['users.manage', 'permissions.manage', 'database.manage'], roles: ADMIN,
    summary: 'Kelola identitas di sumbernya dan pemberian izin di Kas Kecil.',
    steps: [
      'Untuk pengguna AXINDO ID, tetapkan akses aplikasi dan role di AXINDO Access. Pada Kas Kecil, cek Pengguna setelah akun masuk; gunakan email yang sama jika menautkan pengguna lokal lama.',
      'Gunakan Hak Akses untuk menyesuaikan izin yang memang dapat diatur untuk kebutuhan tugas. Uji dengan akun berizin sesuai sebelum memberikan akses lebih luas.',
      'Jika pengguna bertugas menyetujui, pilih Buat PIN atau Reset PIN. PIN harus unik dan tepat 8 digit serta tidak dibagikan ke pengaju.'
    ]
  },
  {
    id: 'super-pagu', category: 'Pagu & Periode', title: 'Mengubah mode target bulanan atau mengatur pagu gabungan',
    keywords: 'super admin mode pagu gabungan global per pemegang kas ubah bulan efektif jadwal target', page: 'budget',
    all: ['budgets.view', 'budgets.manage', 'database.manage'], roles: ADMIN,
    summary: 'Pilih target bersama atau target terpisah tanpa mengubah riwayat.',
    steps: [
      'Buka Pagu Kas → Mode target bulanan. Pilih Gabungan atau Per Pemegang Kas, lalu pilih Simpan Mode.',
      'Mode baru mulai bulan berikutnya sesuai tanggal yang ditampilkan. Target gabungan tidak otomatis disalin ke masing-masing staf.',
      'Untuk mode Gabungan, pilih Ringkasan / Pagu Gabungan dan periode yang bisa diubah. Untuk mode Per Pemegang Kas, pilih nama staf dan isi targetnya satu per satu untuk periode efektif.',
      'Periksa daftar periode dan tanggal mulai yang ditampilkan sebelum beralih. EOM tetap per pemegang kas pada kedua mode.'
    ]
  },
  {
    id: 'super-reopen', category: 'Pagu & Periode', title: 'Membuka kembali periode yang ditutup',
    keywords: 'reopen buka kembali periode ditutup eom saldo backup alasan pin', page: 'budget',
    all: ['budgets.view', 'periods.reopen', 'database.manage'], roles: ADMIN,
    summary: 'Gunakan hanya untuk koreksi atas periode terakhir yang memenuhi syarat.',
    steps: [
      'Di Pagu Kas, pilih pemegang kas yang benar. Pada riwayat periode, pilih Buka kembali hanya pada periode terakhir yang memenuhi syarat.',
      'Isi alasan dan verifikasi dengan PIN Approval Super User jika menggunakan AXINDO ID, atau password Super User pada pemasangan lokal.',
      'Sistem membuat backup sebelum membuka kembali. Periode lama tidak bisa dibuka jika periode baru pemegang kas itu sudah memiliki aktivitas; riwayat EOM global lama hanya dapat dilihat.',
      'Setelah pekerjaan koreksi selesai, pastikan pengajuan terkait tidak Pending, lalu lakukan EOM ulang untuk pemegang kas tersebut.'
    ]
  },
  {
    id: 'super-coa', category: 'Administrasi', title: 'Menyiapkan Master COA dan Akun Kas',
    keywords: 'coa chart of accounts kode akuntansi master nomor nama akun relasi limit aktif', page: 'coa',
    any: ['accounts.manage'], roles: ADMIN,
    summary: 'Kelola kode akuntansi terpisah dari kode akun operasional kas.',
    steps: [
      'Buka Master COA. Tambahkan nomor dan nama akun akuntansi yang benar dan unik.',
      'Buka Akun Kas. Isi kode akun kas yang unik, nama, cakupan Masuk/Keluar, limit, syarat lampiran, lalu pilih satu COA.',
      'Buka kembali Master COA untuk melihat akun kas yang terhubung. Satu COA boleh terhubung ke banyak akun kas; satu akun kas hanya boleh memilih satu COA.',
      'Jika akun sudah dipakai transaksi, gunakan nonaktifkan bila tidak lagi dibutuhkan; riwayat tetap tersimpan.'
    ]
  },
  {
    id: 'super-pengaturan', category: 'Administrasi', title: 'Mengatur profil, branding, dan ketentuan aplikasi',
    keywords: 'pengaturan settings logo nama warna branding tema limit umo upload maksimal', page: 'settings',
    any: ['settings.manage'], roles: ADMIN,
    summary: 'Periksa identitas aplikasi dan pengaturan operasional yang bisa diubah.',
    steps: [
      'Buka Pengaturan. Periksa nama aplikasi, perusahaan, logo, dan warna tema sebelum menyimpan perubahan branding.',
      'Tinjau batas unggahan dan ketentuan UMO jika terlihat pada pengaturan. Beri tahu pengguna jika ketentuan operasional berubah.',
      'Muat ulang halaman setelah menyimpan untuk memeriksa tampilan dan pengaturan terbaru.'
    ]
  },
  {
    id: 'super-backup', category: 'Administrasi', title: 'Backup, migrasi, dan pemeliharaan data',
    keywords: 'backup restore ekspor export data lengkap terenkripsi pemindahan pemeliharaan reset database', page: 'database',
    any: ['database.manage'], roles: ADMIN,
    summary: 'Simpan salinan yang bisa dipulihkan sebelum memindahkan atau memelihara data.',
    steps: [
      'Untuk cadangan rutin database, buka Pemeliharaan Data, buat backup manual, lalu cek file dan waktu pembuatan di riwayat backup.',
      'Untuk pemindahan server beserta lampiran, gunakan Export Data Lengkap, simpan arsip terenkripsi dan password backup secara terpisah di lokasi yang aman.',
      'Restore mengganti data di server tujuan. Verifikasi server, versi, arsip, dan backup sebelum melanjutkan. Setelah restart, periksa login, saldo, transaksi, dan lampiran.',
      'Reset data bukan cara membetulkan satu transaksi. Gunakan Koreksi Transaksi untuk transaksi tertentu dan lakukan reset hanya dengan otorisasi serta rencana pemulihan.'
    ]
  },
  {
    id: 'super-audit', category: 'Administrasi', title: 'Menelusuri Audit Log',
    keywords: 'audit aktivitas log riwayat siapa perubahan pelacakan waktu persetujuan', page: 'audit',
    all: ['audit.view', 'database.manage'], roles: ADMIN,
    summary: 'Cari siapa yang melakukan tindakan dan kapan tindakan dicatat.',
    steps: [
      'Buka Audit Log. Cocokkan waktu, pengguna, jenis tindakan, dan referensi entitas yang dicatat.',
      'Bandingkan dengan nomor transaksi, transfer, atau approval pada halaman terkait untuk menelusuri perubahan.',
      'Catat referensi yang diperlukan saat melapor masalah, tanpa menyertakan password, PIN, atau tautan approval.'
    ]
  },
  {
    id: 'kendala-simpan', category: 'Kendala Umum', title: 'Loading lama, transaksi belum jelas tersimpan, atau tidak bisa input',
    keywords: 'loading buffering spinner muter lingkaran lambat koneksi timeout dobel ganda duplikat tidak bisa transaksi periode oktober saldo',
    any: ['transactions.create', 'transfers.create', 'umo.create', 'corrections.create'], roles: TEAM,
    summary: 'Periksa hasil penyimpanan sebelum membuat transaksi baru.',
    steps: [
      'Tunggu proses simpan dan jangan menekan tombol berulang atau membuka formulir baru. Jika muncul pesan koneksi, status penyimpanan mungkin belum diketahui.',
      'Periksa Aktivitas, Buku Kas, Mutasi, atau daftar pengajuan terkait berdasarkan nominal, tanggal, dan keterangan. Jika masih di formulir yang sama dan perlu mencoba lagi, jangan ubah isinya.',
      'Jika tanggal ditolak, cek periode terbuka milik pemegang kas yang bertransaksi. Staf lain yang masih di bulan lama tidak otomatis mengunci akun baru.',
      'Jika masih gagal, catat waktu, menu, dan pesan yang tampil. Hubungi pengelola dengan informasi itu tanpa mengirim PIN atau password.'
    ]
  },
  {
    id: 'delegasi-kendala', category: 'Kendala Umum', title: 'Tombol Pengeluaran tidak muncul atau simpan tertahan',
    keywords: 'delegasi tidak bisa input tombol hilang dijeda saldo tersedia loading dobel buffering spinner transaksi',
    roles: DELEGATE, page: 'delegate-home',
    summary: 'Cek izin, saldo, periode staf induk, dan riwayat sebelum mencoba kembali.',
    steps: [
      'Selesaikan perubahan password awal. Jika sudah masuk ulang tetapi tidak ada Pengeluaran, minta staf induk mengecek izin input dan akun kas yang dibuka untuk Anda.',
      'Periksa saldo tersedia, bukan saldo total; pengajuan pending memakai dana tercadang. Tanggal juga harus masuk bulan terbuka staf induk.',
      'Jika simpan lama atau koneksi putus, periksa Riwayat Pengeluaran sebelum membuat pengajuan baru. Bila masih di formulir yang sama, jangan ubah data saat mencoba kembali.'
    ]
  }
];

function helpTopics({ user, permissions, delegation }, { delegateCanTransact = Boolean(delegation?.can_transact && !delegation?.staff_paused) } = {}) {
  const role = user.auth_source === 'DELEGATE' ? 'DELEGATE' : user.role;
  return topics.filter(topic => {
    if (!topic.roles.includes(role)) return false;
    if (role === 'DELEGATE' && user.must_change_password && !topic.onboarding) return false;
    if (topic.when === 'delegateCanTransact' && !delegateCanTransact) return false;
    if (topic.all && !topic.all.every(code => permissions.has(code))) return false;
    if (topic.any && !topic.any.some(code => permissions.has(code))) return false;
    return true;
  }).map(({ id, category, title, keywords, page, summary, steps }) => ({ id, category, title, keywords, page, summary, steps }));
}

module.exports = { helpTopics };
