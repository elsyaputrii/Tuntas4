// FILE: backend/utils/pengingat.js
//
// Pengingat Otomatis via Email untuk TUNTAS4.
//
// ┌──────────────────────┬────────────────────────────────────────────────────┐
// │ jenis_tugas          │ Siapa yang ditunggu, dan sampai kapan              │
// ├──────────────────────┼────────────────────────────────────────────────────┤
// │ staf_distribusi      │ Staf P4M  — laporan Civitas belum didistribusikan  │
// │ kepala_rancangan     │ Kepala Unit — laporan belum ditanggapi (belum      │
// │                      │               kirim Penyebab & Rencana)            │
// │ ka_keputusan         │ Ka P4M    — rancangan belum diputuskan             │
// │ kepala_pelaksanaan   │ Kepala Unit — sudah diputuskan Ka P4M, bukti       │
// │                      │               pelaksanaan (Laporan Hasil) belum    │
// │                      │               diisi                                │
// │ staf_penilaian       │ Staf P4M  — hasil pelaksanaan belum dinilai        │
// │                      │ (tambahan; matikan: PENGINGAT_STAF_PENILAIAN=false)│
// └──────────────────────┴────────────────────────────────────────────────────┘
//
// JADWAL: pengingat ke-1 pada hari ke-1 sejak ditugaskan, lalu hari ke-3,
// ke-5, ke-7, dst (tiap 2 hari) sampai pihak terkait bertindak. Begitu
// bertindak: tugas ditutup, pengingat berhenti, dan notifikasi lonceng
// bertipe pengingat untuk tugas itu langsung DIHAPUS.
//
// CARA KERJA
//   • Controller memanggil mulaiTugas() saat laporan ditugaskan dan
//     selesaikanTugas() saat pihak terkait bertindak (lihat hook di controller).
//   • Penjadwal (mulaiPenjadwalPengingat) berjalan tiap beberapa menit:
//       1. sinkronkanTugas()  — jaring pengaman: tutup tugas yang statusnya
//          sudah berubah, dan buat tugas untuk laporan lama yang belum punya.
//       2. prosesJatuhTempo() — kirim email pengingat yang sudah jatuh tempo.
//   • Anti duplikat: (a) hanya 1 tugas aktif per (jenis, laporan, boxing) —
//     UNIQUE di kolom kunci_aktif; (b) tiap email "diklaim" lebih dulu di
//     pengingat_log dengan UNIQUE (id_tugas, id_pengguna, nomor_pengingat);
//     (c) GET_LOCK supaya 2 instance server tidak jalan bersamaan.
//   • Penerima dicari SAAT KIRIM dari data terkini (kepala_unit.id_unit), jadi
//     kalau pejabat unit berganti, email otomatis ke orang yang baru.
//   • Semua fungsi hook TIDAK melempar error: gagalnya pengingat tidak boleh
//     membatalkan proses utama (distribusi, keputusan, dst).

const { pool } = require("../config/db");
const { cariPenerimaKepalaUnit, KODE_P4M } = require("./unit");
const { kirimEmailTercatat } = require("./notifikasi");

// ============================================================
// KONFIGURASI (.env)
// ============================================================
function angka(nilai, bawaan) {
  const n = Number(nilai);
  return Number.isFinite(n) && n > 0 ? n : bawaan;
}

// 1 "hari" = 86400 detik. Untuk uji coba, kecilkan, mis. PENGINGAT_SATUAN_DETIK=60
// supaya 1 "hari" = 1 menit.
const SATUAN_DETIK = angka(process.env.PENGINGAT_SATUAN_DETIK, 86400);
// Jarak antar pengingat setelah yang pertama: 1, 3, 5, 7 ... => 2 hari
const INTERVAL_HARI = angka(process.env.PENGINGAT_INTERVAL_HARI, 2);
const CEK_MENIT = angka(process.env.PENGINGAT_CEK_MENIT, 15);
const MAKS_PERCOBAAN = 3; // percobaan kirim ulang per email kalau SMTP gagal
const JEDA_ULANG_MENIT = 30; // jeda antar percobaan ulang
// "aktual"  : laporan lama dihitung dari waktu aslinya (bisa langsung kirim email)
// "sekarang": laporan lama dihitung mulai saat fitur ini pertama jalan
const BACKFILL_MODE = process.env.PENGINGAT_BACKFILL === "sekarang" ? "sekarang" : "aktual";

const JENIS_TUGAS = {
  staf_distribusi: {
    role: "staf_p4m",
    aktif: true,
    hariPertama: angka(process.env.PENGINGAT_HARI_STAF_DISTRIBUSI, 1),
  },
  kepala_rancangan: {
    role: "kepala_unit",
    aktif: true,
    hariPertama: angka(process.env.PENGINGAT_HARI_KEPALA_RANCANGAN, 1),
  },
  ka_keputusan: {
    role: "ka_p4m",
    aktif: true,
    hariPertama: angka(process.env.PENGINGAT_HARI_KA_KEPUTUSAN, 1),
  },
  // Kepala Unit terkait Ka P4M: setelah Ka P4M memutuskan, Kepala Unit wajib isi
  // Laporan Hasil. Jumlah hari pertama bisa diatur lewat env berikut.
  kepala_pelaksanaan: {
    role: "kepala_unit",
    aktif: true,
    hariPertama: angka(process.env.PENGINGAT_HARI_KEPALA_PELAKSANAAN, 1),
  },
  staf_penilaian: {
    role: "staf_p4m",
    aktif: process.env.PENGINGAT_STAF_PENILAIAN !== "false",
    hariPertama: angka(process.env.PENGINGAT_HARI_STAF_PENILAIAN, 1),
  },
};

// ============================================================
// UTIL
// ============================================================
function escapeHtml(teks) {
  return String(teks ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Berapa pengingat yang SUDAH jatuh tempo setelah `detik` detik sejak mulai?
// hariPertama=1, interval=2  =>  jatuh tempo di hari ke 1, 3, 5, 7, ...
function hitungNomorJatuhTempo(detik, hariPertama) {
  const pertama = hariPertama * SATUAN_DETIK;
  if (detik < pertama) return 0;
  return Math.floor((detik - pertama) / (INTERVAL_HARI * SATUAN_DETIK)) + 1;
}

// Offset (detik sejak mulai_at) jatuh tempo pengingat ke-n
function offsetJatuhTempo(nomor, hariPertama) {
  return Math.round((hariPertama + (nomor - 1) * INTERVAL_HARI) * SATUAN_DETIK);
}

// ============================================================
// HOOK: dipanggil dari controller. `conn` = pool ATAU koneksi transaksi.
// ============================================================

// Mulai pengingat untuk 1 tugas. Idempoten: kalau tugas yang sama masih aktif,
// waktu mulainya TIDAK diubah (mis. Kepala Unit mengedit rancangan sebelum
// Ka P4M memutuskan => hitungan Ka P4M tidak ikut ter-reset).
async function mulaiTugas(conn, { jenis, id_laporan, id_boxing = null, id_unit = null }) {
  const cfg = JENIS_TUGAS[jenis];
  if (!cfg || !cfg.aktif || !id_laporan) return false;
  try {
    const [r] = await conn.query(
      `INSERT IGNORE INTO pengingat_tugas
         (jenis_tugas, id_laporan, id_boxing, id_unit, role_penerima, mulai_at)
       VALUES (?, ?, ?, ?, ?, NOW())`,
      [jenis, id_laporan, id_boxing, id_unit, cfg.role]
    );
    return r.affectedRows > 0;
  } catch (error) {
    console.error(`❌ [pengingat] Gagal memulai tugas ${jenis}:`, error.message);
    return false;
  }
}

// Hentikan pengingat: pihak terkait sudah bertindak. Notifikasi lonceng bertipe
// pengingat untuk tugas-tugas itu ikut dihapus. Wajib salah satu: id_boxing / id_laporan.
async function selesaikanTugas(
  conn,
  { jenis = null, id_laporan = null, id_boxing = null, oleh = null, status = "selesai", catatan = null }
) {
  if (id_boxing == null && id_laporan == null) return 0;
  try {
    const kondisi = ["status = 'aktif'"];
    const params = [];
    if (jenis) {
      kondisi.push("jenis_tugas IN (?)");
      params.push([].concat(jenis));
    }
    if (id_boxing != null) {
      kondisi.push("id_boxing = ?");
      params.push(id_boxing);
    } else {
      kondisi.push("id_laporan = ?");
      params.push(id_laporan);
    }

    const [rows] = await conn.query(
      `SELECT id_tugas FROM pengingat_tugas WHERE ${kondisi.join(" AND ")}`,
      params
    );
    if (rows.length === 0) return 0;
    const ids = rows.map((r) => r.id_tugas);

    await conn.query(
      `UPDATE pengingat_tugas
       SET status = ?, selesai_at = NOW(), selesai_oleh = ?, catatan = ?
       WHERE id_tugas IN (?) AND status = 'aktif'`,
      [status, oleh, catatan, ids]
    );
    // "notif langsung hilang" begitu sudah ditindaklanjuti
    await conn.query(`DELETE FROM notifikasi WHERE id_tugas IN (?)`, [ids]);
    return ids.length;
  } catch (error) {
    console.error("❌ [pengingat] Gagal menyelesaikan tugas:", error.message);
    return 0;
  }
}

// Laporan (boxing) dialihkan ke unit lain: tugas Kepala Unit yang masih aktif
// dibatalkan lalu dibuat ulang untuk unit baru dengan waktu mulai = sekarang
// (nomor pengingat mulai dari 1 lagi). Riwayat tugas & email lama tetap tersimpan.
// Panggil SETELAH boxing.id_unit diperbarui.
async function alihkanTugas(conn, { id_boxing, id_unit_baru, oleh = null }) {
  try {
    const [lama] = await conn.query(
      `SELECT jenis_tugas, id_laporan FROM pengingat_tugas
       WHERE id_boxing = ? AND status = 'aktif' AND role_penerima = 'kepala_unit'`,
      [id_boxing]
    );
    if (lama.length === 0) return 0;

    await selesaikanTugas(conn, {
      jenis: lama.map((t) => t.jenis_tugas),
      id_boxing,
      oleh,
      status: "dibatalkan",
      catatan: "Laporan dialihkan ke unit lain",
    });
    for (const t of lama) {
      await mulaiTugas(conn, {
        jenis: t.jenis_tugas,
        id_laporan: t.id_laporan,
        id_boxing,
        id_unit: id_unit_baru,
      });
    }
    return lama.length;
  } catch (error) {
    console.error("❌ [pengingat] Gagal mengalihkan tugas:", error.message);
    return 0;
  }
}

// ============================================================
// SINKRONISASI: jaring pengaman terhadap status laporan yang sebenarnya
// ============================================================

// Kondisi "tugas ini masih benar-benar menunggu" (alias tabel tugas = t)
const MASIH_MENUNGGU = {
  staf_distribusi: `EXISTS (SELECT 1 FROM laporan_ketidaksesuaian l
                     WHERE l.id_laporan = t.id_laporan AND l.status = 'menunggu')`,
  kepala_rancangan: `EXISTS (SELECT 1 FROM boxing_ketidaksesuaian b
                     WHERE b.id_boxing = t.id_boxing AND b.status = 'terdistribusi')`,
  ka_keputusan: `EXISTS (SELECT 1 FROM boxing_ketidaksesuaian b
                     JOIN rancangan_tindakan r ON r.id_boxing = b.id_boxing
                     WHERE b.id_boxing = t.id_boxing AND b.status = 'diproses'
                       AND r.status_review = 'menunggu_keputusan_ka')`,
  kepala_pelaksanaan: `EXISTS (SELECT 1 FROM boxing_ketidaksesuaian b
                     WHERE b.id_boxing = t.id_boxing AND b.status = 'menunggu_pelaksanaan')`,
  staf_penilaian: `EXISTS (SELECT 1 FROM boxing_ketidaksesuaian b
                     WHERE b.id_boxing = t.id_boxing AND b.status = 'di_staff'
                       AND b.approval_staf = 'menunggu')`,
};

// Laporan yang SEKARANG menunggu tapi belum punya tugas (data lama / hook terlewat).
// Kolom: id_laporan, id_boxing, id_unit, mulai
const CARI_YANG_MENUNGGU = {
  staf_distribusi: `SELECT l.id_laporan, NULL AS id_boxing, NULL AS id_unit, l.created_at AS mulai
                    FROM laporan_ketidaksesuaian l WHERE l.status = 'menunggu'`,
  kepala_rancangan: `SELECT b.id_laporan, b.id_boxing, b.id_unit,
                            COALESCE(b.updated_at, b.created_at) AS mulai
                     FROM boxing_ketidaksesuaian b WHERE b.status = 'terdistribusi'`,
  ka_keputusan: `SELECT b.id_laporan, b.id_boxing, b.id_unit,
                        COALESCE(r.updated_at, b.updated_at, b.created_at) AS mulai
                 FROM boxing_ketidaksesuaian b
                 JOIN rancangan_tindakan r ON r.id_boxing = b.id_boxing
                 WHERE b.status = 'diproses' AND r.status_review = 'menunggu_keputusan_ka'`,
  kepala_pelaksanaan: `SELECT b.id_laporan, b.id_boxing, b.id_unit,
                              COALESCE(b.updated_at, b.created_at) AS mulai
                       FROM boxing_ketidaksesuaian b WHERE b.status = 'menunggu_pelaksanaan'`,
  staf_penilaian: `SELECT b.id_laporan, b.id_boxing, b.id_unit,
                          COALESCE(b.updated_at, b.created_at) AS mulai
                   FROM boxing_ketidaksesuaian b
                   WHERE b.status = 'di_staff' AND b.approval_staf = 'menunggu'`,
};

async function sinkronkanTugas() {
  let ditutup = 0;
  let dibuat = 0;

  for (const [jenis, cfg] of Object.entries(JENIS_TUGAS)) {
    // 1) tutup tugas aktif yang statusnya sudah tidak menunggu lagi
    try {
      const [basi] = await pool.query(
        `SELECT t.id_tugas FROM pengingat_tugas t
         WHERE t.status = 'aktif' AND t.jenis_tugas = ? AND NOT ${MASIH_MENUNGGU[jenis]}`,
        [jenis]
      );
      if (basi.length > 0) {
        const ids = basi.map((r) => r.id_tugas);
        await pool.query(
          `UPDATE pengingat_tugas
           SET status = 'selesai', selesai_at = NOW(),
               catatan = 'Ditutup otomatis: status laporan sudah berubah'
           WHERE id_tugas IN (?) AND status = 'aktif'`,
          [ids]
        );
        await pool.query(`DELETE FROM notifikasi WHERE id_tugas IN (?)`, [ids]);
        ditutup += ids.length;
      }
    } catch (error) {
      console.error(`❌ [pengingat] Sinkron (tutup) ${jenis}:`, error.message);
    }

    // 2) buat tugas untuk laporan yang menunggu tapi belum punya tugas aktif
    if (!cfg.aktif) continue;
    try {
      const [r] = await pool.query(
        `INSERT IGNORE INTO pengingat_tugas
           (jenis_tugas, id_laporan, id_boxing, id_unit, role_penerima, mulai_at)
         SELECT ?, x.id_laporan, x.id_boxing, x.id_unit, ?, ${
           BACKFILL_MODE === "sekarang" ? "NOW()" : "x.mulai"
         }
         FROM (${CARI_YANG_MENUNGGU[jenis]}) x`,
        [jenis, cfg.role]
      );
      dibuat += r.affectedRows;
    } catch (error) {
      console.error(`❌ [pengingat] Sinkron (buat) ${jenis}:`, error.message);
    }
  }

  if (ditutup || dibuat) {
    console.log(`🔄 [pengingat] Sinkron: ${dibuat} tugas dibuat, ${ditutup} tugas ditutup.`);
  }
  return { dibuat, ditutup };
}

// ============================================================
// PENERIMA & ISI EMAIL
// ============================================================
async function cariPenerima(t) {
  const cfg = JENIS_TUGAS[t.jenis_tugas];
  const ids = [];
  const roles = [];

  if (cfg.role === "kepala_unit") {
    const idsKepala = await cariPenerimaKepalaUnit(pool, {
      id_unit: t.id_unit || t.boxing_id_unit,
      id_kepala: t.id_kepala,
    });
    ids.push(...idsKepala);
    // Unit P4M ditangani Ka P4M (sama seperti saat distribusi)
    if (t.kode_unit === KODE_P4M) roles.push("ka_p4m");
  } else {
    roles.push(cfg.role);
  }

  const kondisi = [];
  const params = [];
  if (ids.length) {
    kondisi.push("p.id_pengguna IN (?)");
    params.push(ids);
  }
  if (roles.length) {
    kondisi.push("p.role IN (?)");
    params.push(roles);
  }
  if (kondisi.length === 0) return [];

  const [rows] = await pool.query(
    `SELECT p.id_pengguna, p.nama, p.email, p.role
     FROM pengguna p
     WHERE COALESCE(p.status, 'active') NOT IN ('inactive', 'nonaktif', 'disabled')
       AND (${kondisi.join(" OR ")})`,
    params
  );
  return rows;
}

function susunIsi(t, nomor, rolePenerima) {
  const hari = Math.floor(t.detik / SATUAN_DETIK);
  const lama = hari >= 1 ? `${hari} hari` : "beberapa waktu";
  const kode = t.kode_laporan;
  const unit = t.unit_tujuan || "-";
  const sebagaiKa = rolePenerima === "ka_p4m"; // Ka P4M membuka menu Kepala Unit via /ka-p4m/kepala-unit
  const prefixKepala = sebagaiKa ? "/ka-p4m/kepala-unit" : "/kepala-unit";

  let judul;
  let isi;
  let link;
  switch (t.jenis_tugas) {
    case "staf_distribusi":
      judul = `Pengingat: Laporan ${kode} belum diproses`;
      isi = `Laporan ${kode} dari Civitas sudah ${lama} belum diproses (didistribusikan ke unit). Mohon segera diperiksa dan didistribusikan.`;
      link = "/staff-p4m/laporan-masuk";
      break;
    case "kepala_rancangan":
      judul = `Pengingat: Laporan ${kode} belum ditanggapi`;
      isi = `Laporan ${kode} untuk unit ${unit} sudah ${lama} belum ditanggapi. Mohon isi Penyebab dan Rencana Tindak Lanjut.`;
      link = `${prefixKepala}/ketidaksesuaian-masuk`;
      break;
    case "ka_keputusan":
      judul = `Pengingat: Rancangan laporan ${kode} belum diputuskan`;
      isi = `Rancangan tindakan unit ${unit} untuk laporan ${kode} sudah ${lama} menunggu keputusan Ka P4M (ditindaklanjuti atau tidak).`;
      link = "/ka-p4m/proses-pengaduan";
      break;
    case "kepala_pelaksanaan":
      judul = `Pengingat: Laporan Hasil ${kode} belum diisi`;
      isi = `Rancangan tindakan unit ${unit} untuk laporan ${kode} sudah ${lama} disetujui Ka P4M, tetapi bukti pelaksanaan belum diisi di tab Laporan Hasil.`;
      link = `${prefixKepala}/laporan-hasil`;
      break;
    case "staf_penilaian":
      judul = `Pengingat: Hasil tindak lanjut ${kode} belum dinilai`;
      isi = `Hasil pelaksanaan unit ${unit} untuk laporan ${kode} sudah ${lama} menunggu penilaian Staf P4M (selesai atau belum).`;
      link = "/staff-p4m/proses-pantau";
      break;
    default:
      judul = `Pengingat: Laporan ${kode}`;
      isi = `Laporan ${kode} menunggu tindakan Anda.`;
      link = null;
  }

  const penutup = ` Ini pengingat ke-${nomor}. Pengingat akan dikirim lagi setiap ${INTERVAL_HARI} hari sampai ada tindakan.`;
  return { judul: `${judul} (ke-${nomor})`, pesan: isi + penutup, link };
}

// ============================================================
// KIRIM: klaim dulu di pengingat_log (anti duplikat), baru kirim
// ============================================================
async function klaimKirim(t, penerima, nomor, offsetDetik) {
  // 1) klaim baru — UNIQUE (id_tugas, id_pengguna, nomor_pengingat) menolak duplikat
  const [ins] = await pool.query(
    `INSERT IGNORE INTO pengingat_log
       (id_tugas, id_laporan, id_boxing, jenis_tugas, id_pengguna, email_tujuan,
        nomor_pengingat, jatuh_tempo_at, status, percobaan)
     SELECT t.id_tugas, t.id_laporan, t.id_boxing, t.jenis_tugas, ?, ?, ?,
            DATE_ADD(t.mulai_at, INTERVAL ? SECOND), 'mengirim', 1
     FROM pengingat_tugas t WHERE t.id_tugas = ?`,
    [penerima.id_pengguna, penerima.email || null, nomor, offsetDetik, t.id_tugas]
  );
  if (ins.affectedRows === 1) return { klaim: true, percobaan: 1, final: false };

  // 2) sudah ada: boleh dicoba ulang hanya kalau gagal / macet, belum melewati
  //    batas percobaan, dan sudah lewat jeda
  const [upd] = await pool.query(
    `UPDATE pengingat_log
     SET status = 'mengirim', percobaan = percobaan + 1, pesan_error = NULL, email_tujuan = ?
     WHERE id_tugas = ? AND id_pengguna = ? AND nomor_pengingat = ?
       AND status IN ('gagal', 'mengirim') AND percobaan < ?
       AND updated_at < (NOW() - INTERVAL ? MINUTE)`,
    [penerima.email || null, t.id_tugas, penerima.id_pengguna, nomor, MAKS_PERCOBAAN, JEDA_ULANG_MENIT]
  );
  const [[baris]] = await pool.query(
    `SELECT status, percobaan FROM pengingat_log
     WHERE id_tugas = ? AND id_pengguna = ? AND nomor_pengingat = ?`,
    [t.id_tugas, penerima.id_pengguna, nomor]
  );
  if (upd.affectedRows === 1) {
    return { klaim: true, percobaan: baris?.percobaan ?? 2, final: false };
  }
  const final =
    !baris || ["terkirim", "dilewati"].includes(baris.status) || baris.percobaan >= MAKS_PERCOBAAN;
  return { klaim: false, final };
}

async function masihAktif(id_tugas) {
  const [rows] = await pool.query(`SELECT status FROM pengingat_tugas WHERE id_tugas = ?`, [id_tugas]);
  return rows.length > 0 && rows[0].status === "aktif";
}

async function prosesSatuTugas(t, ringkas) {
  const cfg = JENIS_TUGAS[t.jenis_tugas];
  if (!cfg || !cfg.aktif) return;

  const nomor = hitungNomorJatuhTempo(t.detik, cfg.hariPertama);
  if (nomor < 1 || nomor <= t.pengingat_terakhir_no) return; // belum jatuh tempo / sudah beres

  const penerimaList = await cariPenerima(t);
  if (penerimaList.length === 0) {
    console.warn(`⚠️ [pengingat] Tugas ${t.id_tugas} (${t.jenis_tugas}): tidak ada penerima aktif.`);
    return;
  }

  const offset = offsetJatuhTempo(nomor, cfg.hariPertama);
  let semuaFinal = true;

  for (const p of penerimaList) {
    const klaim = await klaimKirim(t, p, nomor, offset);
    if (!klaim.klaim) {
      if (!klaim.final) semuaFinal = false;
      continue;
    }

    // Tugas bisa saja baru ditutup (pihak terkait baru bertindak) — jangan kirim lagi
    if (!(await masihAktif(t.id_tugas))) {
      await pool.query(
        `UPDATE pengingat_log SET status = 'dilewati', pesan_error = 'Tugas sudah selesai sebelum dikirim'
         WHERE id_tugas = ? AND id_pengguna = ? AND nomor_pengingat = ?`,
        [t.id_tugas, p.id_pengguna, nomor]
      );
      return;
    }

    const isi = susunIsi(t, nomor, p.role);

    // Notifikasi lonceng: 1 per tugas per orang (yang lama diganti)
    try {
      await pool.query(`DELETE FROM notifikasi WHERE id_tugas = ? AND id_pengguna = ?`, [
        t.id_tugas,
        p.id_pengguna,
      ]);
      await pool.query(
        `INSERT INTO notifikasi (id_pengguna, judul, pesan, jenis, link, id_tugas)
         VALUES (?, ?, ?, 'pengingat', ?, ?)`,
        [p.id_pengguna, isi.judul, isi.pesan, isi.link, t.id_tugas]
      );
    } catch (error) {
      console.error("❌ [pengingat] Gagal membuat notifikasi lonceng:", error.message);
    }

    const hasil = await kirimEmailTercatat({
      to: p.email,
      judul: escapeHtml(isi.judul),
      pesan: escapeHtml(isi.pesan),
      link: isi.link,
    });

    await pool.query(
      `UPDATE pengingat_log
       SET status = ?, pesan_error = ?, dikirim_at = ${hasil.status === "terkirim" ? "NOW()" : "NULL"}
       WHERE id_tugas = ? AND id_pengguna = ? AND nomor_pengingat = ?`,
      [hasil.status, hasil.error || null, t.id_tugas, p.id_pengguna, nomor]
    );

    if (hasil.status === "terkirim") {
      ringkas.terkirim++;
      console.log(`📧 [pengingat] ${t.jenis_tugas} #${nomor} → ${p.email} (${t.kode_laporan})`);
    } else if (hasil.status === "gagal") {
      ringkas.gagal++;
      if (klaim.percobaan < MAKS_PERCOBAAN) semuaFinal = false;
      console.warn(`⚠️ [pengingat] Gagal kirim ke ${p.email}: ${hasil.error}`);
    } else {
      ringkas.dilewati++;
    }
  }

  if (semuaFinal) {
    await pool.query(
      `UPDATE pengingat_tugas
       SET pengingat_terakhir_no = ?, pengingat_terakhir_at = NOW()
       WHERE id_tugas = ? AND status = 'aktif' AND pengingat_terakhir_no < ?`,
      [nomor, t.id_tugas, nomor]
    );
  }
}

async function prosesJatuhTempo() {
  const ringkas = { terkirim: 0, gagal: 0, dilewati: 0 };
  const [daftar] = await pool.query(
    `SELECT t.id_tugas, t.jenis_tugas, t.id_laporan, t.id_boxing, t.id_unit,
            t.pengingat_terakhir_no,
            TIMESTAMPDIFF(SECOND, t.mulai_at, NOW()) AS detik,
            l.kode_laporan,
            b.unit_tujuan, b.id_unit AS boxing_id_unit, b.id_kepala,
            u.kode_unit
     FROM pengingat_tugas t
     JOIN laporan_ketidaksesuaian l ON l.id_laporan = t.id_laporan
     LEFT JOIN boxing_ketidaksesuaian b ON b.id_boxing = t.id_boxing
     LEFT JOIN unit_kerja u ON u.id_unit = COALESCE(t.id_unit, b.id_unit)
     WHERE t.status = 'aktif'`
  );

  for (const t of daftar) {
    try {
      await prosesSatuTugas(t, ringkas);
    } catch (error) {
      console.error(`❌ [pengingat] Tugas ${t.id_tugas} gagal diproses:`, error.message);
    }
  }
  return ringkas;
}

// ============================================================
// SIKLUS + PENJADWAL
// ============================================================
let sedangJalan = false;

async function jalankanSiklusPengingat() {
  if (sedangJalan) return null;
  sedangJalan = true;
  let conn;
  try {
    conn = await pool.getConnection();
    // Lock level database: kalau ada 2 instance server, hanya satu yang memproses
    const [[kunci]] = await conn.query(`SELECT GET_LOCK('tuntas_pengingat', 0) AS dapat`);
    if (!kunci.dapat) return null;
    try {
      const sinkron = await sinkronkanTugas();
      const kirim = await prosesJatuhTempo();
      return { ...sinkron, ...kirim };
    } finally {
      await conn.query(`SELECT RELEASE_LOCK('tuntas_pengingat')`).catch(() => {});
    }
  } catch (error) {
    console.error("❌ [pengingat] Siklus gagal:", error.message);
    return null;
  } finally {
    if (conn) conn.release();
    sedangJalan = false;
  }
}

function mulaiPenjadwalPengingat() {
  if (process.env.PENGINGAT_AKTIF === "false") {
    console.warn("⚠️ Pengingat otomatis dimatikan (PENGINGAT_AKTIF=false).");
    return;
  }
  const detail = Object.entries(JENIS_TUGAS)
    .filter(([, c]) => c.aktif)
    .map(([j, c]) => `${j}: hari ke-${c.hariPertama}`)
    .join(", ");
  console.log(
    `⏰ Pengingat otomatis aktif — cek tiap ${CEK_MENIT} menit, ulang tiap ${INTERVAL_HARI} hari (${detail}).`
  );

  // jalan pertama 30 dtk setelah server start (beri waktu SMTP verify)
  setTimeout(jalankanSiklusPengingat, 30 * 1000).unref?.();
  setInterval(jalankanSiklusPengingat, CEK_MENIT * 60 * 1000).unref?.();
}

module.exports = {
  // hook controller
  mulaiTugas,
  selesaikanTugas,
  alihkanTugas,
  // penjadwal
  mulaiPenjadwalPengingat,
  jalankanSiklusPengingat,
  // untuk uji
  sinkronkanTugas,
  prosesJatuhTempo,
  hitungNomorJatuhTempo,
};