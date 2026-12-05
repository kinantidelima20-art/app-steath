# Laporan Bug Hunt — Desember 2026

Tanggal: 2026-12-05
Cakupan: Control Plane (Laravel for Rust, `src/`) dan Node Agent Rust (`agent-rs/`)
Metode: baseline suite → hunt → triase → tes gagal dulu → perbaikan minimum → verifikasi ulang.
Hasil: 8 bug diperbaiki, 2 diputuskan `wontfix` dengan alasan di bawah.

## Tabel bug

| ID | file:baris | Keparahan | Status |
| --- | --- | --- | --- |
| D1 | `src/platform/restores.rs:453`, `src/console/mod.rs:58`, `src/console/worker.rs:19` | Tinggi | Selesai |
| D2 / E2 | `src/platform/projects.rs:257`, `src/platform/projects.rs:279` | Tinggi | Selesai |
| D3 | `src/platform/databases.rs:99`, `:250`, `:273`, `:297` | Sedang | Selesai |
| D4 | `src/platform/jobs.rs:76`, `:101`, `src/platform/backups.rs:431`, `src/platform/restores.rs:263` | Tinggi | Selesai |
| D5 | `src/platform/volumes.rs:190` | Sedang | Selesai |
| E3 | `src/platform/invitations.rs:90`, `:121` | Sedang | Selesai |
| E4 | `src/platform/deployments.rs:650` | Sedang | Selesai |
| E5 | `src/platform/environment_variables.rs:86` | Rendah | Selesai |
| F1 | `resources/js/components/ui.tsx` (`Modal`), `resources/js/pages/Projects/Index.tsx:154` + 9 lokasi lain | Tinggi | Selesai |
| E1 | `src/platform/organizations.rs:126` | Tinggi | Wontfix |
| E6 | routing Caddy (belum pasti) | Rendah / tidak pasti | Wontfix |

## Akar masalah dan perubahan

### D1 — Restore baru ikut digagalkan saat worker boot

`recover_orphaned_restores` dan `recover_stale_restores` memakai jalur yang sama:
setiap Restore aktif dianggap yatim. Worker yang restart saat ada Restore baru
langsung menggagalkannya.

Perubahan: pisahkan dua jalur. `recover_orphaned_restores` hanya dipanggil saat
boot worker dan menggagalkan semua Restore aktif; `recover_stale_restores`
dipanggil scheduler dan hanya menyentuh Restore yang lebih tua dari
`STALE_RESTORE_HOURS = 2` jam.

File: `src/platform/restores.rs`, `src/console/mod.rs`, `src/console/worker.rs`.

### D2 / E2 — Hapus Project meninggalkan anak-anaknya

`delete_project` hanya menghapus baris `project`. Skema PostgreSQL tidak punya
foreign key atau cascade, jadi Service, Deployment, Volume, Database, bucket,
domain, environment variable, dan dependency tetap hidup tanpa pemilik.

Perubahan: helper `delete_children(project_id)` memanggil Agent secara
best-effort (`remove_service`, `remove_hostname`, `remove_volume`,
`remove_database`, `remove_storage_bucket`), lalu menghapus baris berurutan:
environment variable, dependency, deployment, custom domain, volume, service,
database, storage bucket.

File: `src/platform/projects.rs`.

### D3 — Pengukuran palsu menimpa status Database

Saat Agent menjawab 404, jalur fallback membuat `Measurement` sintetis lalu tetap
menyimpannya. Status dan angka yang tersimpan bisa berubah menjadi nilai palsu.

Perubahan: `Measurement.observed` menandai apakah hasil datang dari Agent. Hanya
hasil yang benar-benar teramati yang di-persist; fallback mempertahankan status
tersimpan.

File: `src/platform/databases.rs`.

### D4 — Job macet tidak pernah digagalkan

`jobs::fail` menandai Job gagal tetapi tidak menggagalkan Deployment, Backup,
atau Restore yang terkait. Worker hanya memanggil `deployments::fail_stale`,
sehingga Job Backup/Restore yang macet tetap `queued` selamanya.

Perubahan: `jobs::fail` memanggil `fail_stale` internal yang mencakup
`deployments::fail_stale`, `backups::fail_stale`, dan `restores::fail_stale`.
`requeue_stale` memakai jalur yang sama; worker tidak lagi memanggil
`deployments::fail_stale` sendiri.

File: `src/platform/jobs.rs`, `src/platform/backups.rs`,
`src/platform/restores.rs`.

### D5 — Provisioning Volume gagal saat diulang

`INSERT` Volume tidak idempoten. Retry setelah timeout membuat baris kedua atau
menggagalkan operasi.

Perubahan: `ON CONFLICT DO NOTHING` pada insert Volume.

File: `src/platform/volumes.rs`.

### E3 — Undangan kedaluwarsa masih tampil dan masih bisa diterima

Daftar undangan dan pengecekan duplikat tidak memfilter `expiresAt`, sehingga
undangan kedaluwarsa tetap terlihat dan dianggap pending.

Perubahan: filter `expiresAt > now()` pada daftar dan pada pengecekan undangan
pending.

File: `src/platform/invitations.rs`.

### E4 — Polling Deployment berhenti karena error baca sesaat

`wait_for_build` menghentikan polling pada setiap balasan selain `Accepted` dan
`404`. Node yang restart atau sesaat tidak terjangkau membuat build dianggap
selesai.

Perubahan: error baca selain 404 (`Refused(_)` dan `Unreachable`) diabaikan dan
polling berlanjut sampai batas 120 percobaan.

File: `src/platform/deployments.rs`.

### E5 — Validasi panjang Environment Variable menghitung byte

`value.len()` menolak nilai Unicode yang panjang karakternya masih di bawah
batas.

Perubahan: `value.chars().count()`.

File: `src/platform/environment_variables.rs`.

### F1 — Form di dalam Modal tidak bisa disubmit

`Modal` dari Kumo me-render isinya lewat portal ke `document.body`. Semua form
modal menulis `<Form>` **di luar** `<Modal>`, sehingga elemen `<form>` tidak
berisi input maupun tombol submit. Klik "Buat Project" tidak mengirim apa pun:
tidak ada request, tidak ada error, modal tetap terbuka.

Perubahan: komponen `FormModal` menaruh `<Form>` di dalam `<Modal>`, dengan
tombol Batal/Simpan di dalam form. Dipakai di 10 lokasi: pembuatan Project,
Service, Environment Variable, pemulihan Backup, hapus Project/Service/Database/
Bucket, hapus Organization, dan seluruh `ConfirmModal` yang memakai `action`.

Bug masuk lewat commit `ea6d72d` (2026-12-05 00:58, refactor Kumo). Project
terakhir yang berhasil dibuat lewat UI adalah 2026-12-03 23:33, sebelum refactor
itu — konsisten dengan laporan "tidak bisa buat Project baru".

File: `resources/js/components/ui.tsx`, `resources/js/pages/Projects/Index.tsx`,
`resources/js/pages/Projects/Show.tsx`, `resources/js/pages/Services/Show.tsx`,
`resources/js/pages/Backups/Index.tsx`,
`resources/js/pages/EnvironmentVariables/Index.tsx`,
`resources/js/pages/Settings/Index.tsx`.

## Bug tidak diperbaiki

### E1 — Hapus Organization tidak menghapus Project dan turunannya

`organizations::delete` menghapus `session.activeOrganizationId`, `invitation`,
`member`, lalu baris `organization`. Project, Service, Deployment, Database,
Volume, bucket, dan domain milik Organization tetap ada.

Alasan `wontfix`: perbaikannya menyentuh banyak tabel sekaligus dan memerlukan
kebijakan urutan penghapusan lintas modul (Project, Database, Storage, Domain,
serta pemanggilan Agent). D2 sudah menyediakan `delete_children(project_id)`,
tetapi E1 tetap perubahan arsitektural yang lebih besar daripada perbaikan bedah
dan berisiko pada data produksi. Keputusan pemilik: dicatat, tidak dikerjakan
sekarang.

### E6 — Dugaan celah routing Caddy

Temuan ini tidak dapat dipastikan dari kode dan kontrak Agent; kemungkinan besar
disengaja untuk komunikasi internal Caddy.

Alasan `wontfix`: tidak ada bukti perilaku salah yang dapat direproduksi.
Mengubah routing tanpa bukti berisiko memutus TLS/rute tenant.

## Baseline vs akhir

| Pemeriksaan | Baseline | Akhir |
| --- | --- | --- |
| `cargo test` (Control Plane) | 99 lulus | 109 lulus (105 integrasi + 4 lib), 0 gagal |
| `cargo fmt --check` | hijau | hijau |
| `cargo clippy --all-targets -- -D warnings` | hijau | hijau |
| `npm run types:check` | hijau | hijau |
| `npm run check` | hijau | hijau |
| `npm run build` | hijau | hijau |
| `cargo test` (agent-rs) | 44 lulus | 44 lulus |
| Produksi `/api/health` | ok | ok |

10 tes baru ditambahkan, masing-masing gagal sebelum perbaikan dan lulus
sesudahnya: `tests/backups.rs`, `tests/projects.rs`, `tests/databases.rs`,
`tests/volumes.rs`, `tests/invitations.rs`, `tests/deployments.rs`,
`tests/environment_variables.rs`.

## Deploy

Perbaikan berjalan di produksi `https://console.nazxf.my.id`:

- Commit kode: `789bc17` (`fix(platform): close the eight bugs from the December audit`).
- Perbaikan UI F1: `b1a3893` (`fix(ui): submit modal forms inside the dialog portal`).
- Binary di container `stealth-control-plane-1` identik dengan binary host
  (sha256 `78baecaeb41e422d…`).
- Penanda kode live: `make_interval(hours =>` (D1), `ON CONFLICT DO NOTHING`
  (D5), `Worker berhenti sebelum Restore selesai.` (D4).
- `GET /api/health` → `{"status":"ok","database":"ok","migrations":"ok"}`.
