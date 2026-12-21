// FILE: backend/controllers/kepalaUnitController.js
//
// ── ALUR "DIBUKA KEMBALI KE UNIT" ──
// Keputusan akhir (Siap/Belum Siap atas hasil tindak lanjut) HANYA wewenang
// Staf P4M, lewat PATCH /api/staf/approval-hasil (fungsi setApprovalStaf di
// stafController.js).
//
// ✅ REVISI (permintaan user/dosen):
//   Tab "Laporan Hasil" sekarang menampilkan DUA jalur keputusan Ka P4M:
//     1. status_review = 'ditindaklanjuti'       (Tindak Lanjut)
//     2. status_review = 'tidak_ditindaklanjuti' (Sesuai)
//   Keduanya harus lewat Laporan Hasil dulu (status_boxing =
//   'menunggu_pelaksanaan') supaya Kepala Unit mengisi bukti pelaksanaan.
//
// ✅ FIX getLaporanMasuk:
//   Sebelumnya pakai kondisi `r.status_review = 'menunggu_keputusan_ka'`
//   yang bikin laporan yang SUDAH dikirim ke Ka P4M (status_boxing =
//   'diproses') tetap nangkring di tab "Laporan Baru" — karena
//   status_review masih 'menunggu_keputusan_ka' sampai Ka P4M kasih
//   keputusan.
//
//   Sekarang pakai `b.status = 'terdistribusi'` sebagai penanda
//   "belum pernah dikirim" — begitu Kepala Unit klik Kirim, status
//   berubah jadi 'diproses' dan laporan otomatis hilang dari "Laporan
//   Baru" (pindah ke Ka P4M).

const { pool } = require("../config/db");
const { notifikasiUntukRole } = require("../utils/notifikasi");
const { mulaiTugas, selesaikanTugas } = require("../utils/pengingat");

// ✅ FIX: akun Ka P4M otomatis dianggap Kepala Unit P4M TANPA butuh baris
// `kepala_unit` khusus. Sebelumnya fungsi ini mencari
//   kepala_unit WHERE unit = 'P4M'
// lalu mengembalikan null kalau akun "Kepala Unit P4M" sudah dihapus →
// semua halaman Kepala Unit di sisi Ka P4M error 403 "Data kepala unit tidak
// ditemukan untuk akun ini."
//
// Sekarang semua query dibatasi lewat `unit` (kolom boxing.unit_tujuan),
// bukan `id_kepala`. Skema memang mengizinkan boxing.id_kepala NULL
// ("unit tidak harus punya akun", lihat database/add_unit_tujuan.sql), jadi
// laporan unit P4M tetap ketemu walau akun/baris kepala unit-nya tidak ada
// atau sudah dibuat ulang dengan id_kepala baru.
//
// `id_kepala` tetap dikembalikan kalau barisnya masih ada (dipakai untuk
// mengisi pelaksanaan_tindakan.id_kepala), kalau tidak ada nilainya null.
//
// ✅ FIX rename unit: laporan dikaitkan ke unit lewat `id_unit` (ID tetap di
// tabel master `unit_kerja`), BUKAN lewat nama. Mengganti nama unit tidak lagi
// memutus laporan lama. Cadangan `OR (b.id_unit IS NULL AND b.unit_tujuan = ?)`
// hanya untuk baris lama yang belum sempat di-backfill (scripts/migrateUnit.js)
// dan boleh dihapus setelah tidak ada lagi baris dengan id_unit NULL.
//
// Pemakaian: `WHERE ${KONDISI_UNIT}` dengan parameter
// `[kepala.id_unit, kepala.unit]` (alias tabel boxing harus `b`).
const KONDISI_UNIT =
  "(b.id_unit = ? OR (b.id_unit IS NULL AND b.unit_tujuan = ?))";

async function getKepalaInfo(req) {
  if (req.user.role === "ka_p4m") {
    // Unit P4M dikenali lewat kode tetap 'P4M' di tabel master, bukan nama.
    const [unitRows] = await pool.query(
      `SELECT id_unit FROM unit_kerja WHERE kode_unit = 'P4M' LIMIT 1`,
    );
    const idUnitP4M = unitRows[0]?.id_unit ?? null;
    const [rows] = await pool.query(
      `SELECT id_kepala FROM kepala_unit
       WHERE id_unit = ? OR unit = 'P4M'
       ORDER BY id_kepala DESC LIMIT 1`,
      [idUnitP4M],
    );
    return {
      id_kepala: rows[0]?.id_kepala ?? null,
      id_unit: idUnitP4M,
      unit: "P4M",
    };
  }
  // Nama unit selalu diambil dari tabel master (nama resmi terbaru).
  const [rows] = await pool.query(
    `SELECT k.id_kepala, k.id_unit, COALESCE(u.nama_unit, k.unit) AS unit
     FROM kepala_unit k
     LEFT JOIN unit_kerja u ON u.id_unit = k.id_unit
     WHERE k.id_pengguna = ?`,
    [req.user.id],
  );
  return rows[0] || null;
}

// ═════════════════════════════════════════════════════════════════════════════
// TAB "KETIDAKSESUAIAN MASUK"
// ═════════════════════════════════════════════════════════════════════════════

async function getLaporanMasuk(req, res) {
  try {
    const kepala = await getKepalaInfo(req);
    if (!kepala) {
      return res.status(403).json({
        success: false,
        message: "Data kepala unit tidak ditemukan untuk akun ini.",
      });
    }
    const [rows] = await pool.query(
      `SELECT
        b.id_boxing, b.unit_tujuan, b.status AS status_boxing, b.approval_staf,
        b.catatan_approval,
        b.created_at AS tanggal_distribusi,
        l.id_laporan, l.kode_laporan, l.jenis_laporan, l.deskripsi AS isi_laporan,
        l.lampiran AS lampiran_laporan, l.status AS status_laporan,
        l.created_at,
        COALESCE(l.tanggal_kejadian, l.created_at) AS tanggal_laporan,
        r.id_rancangan,
        r.penyebab,
        r.deskripsi AS rencana_tindakan,
        r.tanggal_rencana,
        r.status_review, r.aksi_masukan, r.catatan AS catatan_review
      FROM boxing_ketidaksesuaian b
      JOIN laporan_ketidaksesuaian l ON l.id_laporan = b.id_laporan
      LEFT JOIN rancangan_tindakan r ON r.id_boxing = b.id_boxing
      WHERE ${KONDISI_UNIT}
        AND b.status <> 'selesai'
        AND (
          -- (a) Laporan baru didistribusikan ke unit
          b.status = 'terdistribusi'
          -- (b) Laporan sudah dikirim ke Ka P4M, tapi belum ditindaklanjuti
          OR COALESCE(r.status_review, '') IN (
            '',
            'menunggu_keputusan_ka'
          )
        )
      ORDER BY b.created_at DESC`,
      [kepala.id_unit, kepala.unit],
    );
    return res.status(200).json({ success: true, data: rows });
  } catch (error) {
    console.error("Error getLaporanMasuk:", error);
    return res.status(500).json({
      success: false,
      message: "Gagal mengambil data laporan masuk.",
    });
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// SUBMIT RANCANGAN (kirim ke Ka P4M)
// ═════════════════════════════════════════════════════════════════════════════

async function submitRancangan(req, res) {
  const { id_boxing, penyebab } = req.body;

  if (!id_boxing || !penyebab) {
    return res.status(400).json({
      success: false,
      message: "id_boxing dan penyebab wajib diisi.",
    });
  }

  try {
    const kepala = await getKepalaInfo(req);
    if (!kepala) {
      return res.status(403).json({
        success: false,
        message: "Data kepala unit tidak ditemukan.",
      });
    }

    const [boxingRows] = await pool.query(
      `SELECT id_boxing, id_laporan, status FROM boxing_ketidaksesuaian b
       WHERE b.id_boxing = ? AND ${KONDISI_UNIT}`,
      [id_boxing, kepala.id_unit, kepala.unit],
    );
    if (boxingRows.length === 0) {
      return res.status(403).json({
        success: false,
        message: "Laporan ini tidak ditujukan ke unit Anda.",
      });
    }

    const [rencanaRows] = await pool.query(
      `SELECT teks, tanggal FROM rencana_tindak_lanjut
       WHERE id_boxing = ? ORDER BY urutan ASC, id ASC`,
      [id_boxing],
    );

    if (rencanaRows.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Minimal 1 rancangan tindak lanjut harus ditambahkan.",
      });
    }

    const gabunganTeks = rencanaRows
      .map((r, i) => {
        const tgl = new Date(r.tanggal).toLocaleDateString("id-ID", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
        });
        return `Rencana ${i + 1}: ${r.teks} (${tgl})`;
      })
      .join("\n");

    const tanggalTerakhir = rencanaRows.reduce((max, r) => {
      const t = new Date(r.tanggal);
      return t > max ? t : max;
    }, new Date(rencanaRows[0].tanggal));
    const tanggalTerakhirStr = tanggalTerakhir.toISOString().split("T")[0];

    const [existing] = await pool.query(
      `SELECT id_rancangan, status_review FROM rancangan_tindakan WHERE id_boxing = ?`,
      [id_boxing],
    );

    if (existing.length > 0) {
      if (existing[0].status_review !== "menunggu_keputusan_ka") {
        return res.status(400).json({
          success: false,
          message:
            "Rancangan sudah ditinjau Ka P4M dan tidak bisa diubah dari sini.",
        });
      }
      await pool.query(
        `UPDATE rancangan_tindakan
         SET penyebab = ?, deskripsi = ?, tanggal_rencana = ?, updated_at = NOW()
         WHERE id_boxing = ?`,
        [penyebab, gabunganTeks, tanggalTerakhirStr, id_boxing],
      );
    } else {
      await pool.query(
        `INSERT INTO rancangan_tindakan (id_boxing, penyebab, deskripsi, tanggal_rencana, status_review)
         VALUES (?, ?, ?, ?, 'menunggu_keputusan_ka')`,
        [id_boxing, penyebab, gabunganTeks, tanggalTerakhirStr],
      );
    }

    await pool.query(
      `UPDATE boxing_ketidaksesuaian SET status = 'diproses' WHERE id_boxing = ?`,
      [id_boxing],
    );

    // ⏰ Pengingat: Kepala Unit sudah menanggapi -> pengingat berhenti;
    // sekarang giliran Ka P4M memutuskan (mulai hitung untuk Ka P4M).
    const id_laporan_rancangan = boxingRows[0].id_laporan;
    await selesaikanTugas(pool, { jenis: "kepala_rancangan", id_boxing, oleh: req.user?.id ?? null });
    await mulaiTugas(pool, { jenis: "ka_keputusan", id_laporan: id_laporan_rancangan, id_boxing, id_unit: kepala.id_unit });

    notifikasiUntukRole("ka_p4m", {
      judul: "Rancangan Tindakan Perlu Ditinjau",
      pesan: `Kepala unit ${kepala.unit} mengirim rancangan tindakan yang perlu tinjauan Anda (ditindaklanjuti atau tidak).`,
      jenis: "rancangan_masuk",
      link: "/ka-p4m/proses-pengaduan",
    });

    return res.status(200).json({
      success: true,
      message:
        "Rancangan dikirim ke Ka P4M untuk tinjauan ditindaklanjuti atau tidak.",
    });
  } catch (error) {
    console.error("Error submitRancangan:", error);
    return res
      .status(500)
      .json({ success: false, message: "Gagal menyimpan rancangan." });
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// TAB "LAPORAN HASIL"
// ═════════════════════════════════════════════════════════════════════════════

async function getLaporanHasil(req, res) {
  try {
    const kepala = await getKepalaInfo(req);
    if (!kepala) {
      return res.status(403).json({
        success: false,
        message: "Data kepala unit tidak ditemukan.",
      });
    }
    const [rows] = await pool.query(
      `SELECT
        b.id_boxing, b.unit_tujuan, b.status AS status_boxing, b.approval_staf,
        b.catatan_approval,
        l.id_laporan, l.kode_laporan, l.jenis_laporan, l.deskripsi AS isi_laporan,
        r.id_rancangan, r.penyebab, r.deskripsi AS rencana_tindakan,
        r.tanggal_rencana,
        r.status_review, r.aksi_masukan, r.updated_at AS tanggal_ditindaklanjuti,
        COALESCE(l.tanggal_kejadian, l.created_at) AS tanggal_laporan,
        p.id_pelaksanaan, p.deskripsi AS hasil_tindakan,
        p.lampiran AS lampiran_hasil, p.tanggal AS tanggal_pelaksanaan
      FROM boxing_ketidaksesuaian b
      JOIN laporan_ketidaksesuaian l ON l.id_laporan = b.id_laporan
      JOIN rancangan_tindakan r ON r.id_boxing = b.id_boxing
      LEFT JOIN pelaksanaan_tindakan p ON p.id_boxing = b.id_boxing
      WHERE ${KONDISI_UNIT}
        AND r.status_review IN ('ditindaklanjuti', 'tidak_ditindaklanjuti')
        AND (
          b.status = 'menunggu_pelaksanaan'
          -- Sudah dikirim ke Staf P4M tapi belum diputuskan: tetap tampil
          -- & masih bisa diedit. Hilang hanya setelah Staf memutuskan
          -- (diterima -> 'selesai'; ditolak -> balik 'menunggu_pelaksanaan').
          OR (
            b.status = 'di_staff'
            AND b.approval_staf = 'menunggu'
            AND p.id_pelaksanaan IS NOT NULL
          )
        )
      ORDER BY b.created_at DESC`,
      [kepala.id_unit, kepala.unit],
    );
    return res.status(200).json({ success: true, data: rows });
  } catch (error) {
    console.error("Error getLaporanHasil:", error);
    return res.status(500).json({
      success: false,
      message: "Gagal mengambil data laporan hasil.",
    });
  }
}

async function submitPelaksanaan(req, res) {
  const { id_boxing, deskripsi, tanggal } = req.body;
  const lampiran = req.file ? req.file.filename : null;

  if (!id_boxing || !deskripsi || !tanggal) {
    return res.status(400).json({
      success: false,
      message: "id_boxing, deskripsi, dan tanggal wajib diisi.",
    });
  }

  try {
    const kepala = await getKepalaInfo(req);
    if (!kepala) {
      return res.status(403).json({
        success: false,
        message: "Data kepala unit tidak ditemukan.",
      });
    }

    const [boxingRows] = await pool.query(
      `SELECT b.id_boxing, b.id_laporan, b.status AS status_boxing, b.approval_staf,
              COALESCE(l.tanggal_kejadian, l.created_at) AS tanggal_laporan, r.updated_at AS tanggal_ditindaklanjuti
       FROM boxing_ketidaksesuaian b
       JOIN rancangan_tindakan r ON r.id_boxing = b.id_boxing
       JOIN laporan_ketidaksesuaian l ON l.id_laporan = b.id_laporan
       WHERE b.id_boxing = ? AND ${KONDISI_UNIT}
         AND r.status_review IN ('ditindaklanjuti', 'tidak_ditindaklanjuti')
         AND (
           b.status = 'menunggu_pelaksanaan'
           OR (b.status = 'di_staff' AND b.approval_staf = 'menunggu')
         )`,
      [id_boxing, kepala.id_unit, kepala.unit],
    );

    if (boxingRows.length === 0) {
      return res.status(403).json({
        success: false,
        message:
          "Laporan tidak bisa diubah: tidak ditemukan, belum disetujui Ka P4M, atau sudah diputuskan oleh Staf P4M.",
      });
    }

    const id_laporan = boxingRows[0].id_laporan;

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tanggalInput = new Date(tanggal);
    tanggalInput.setHours(0, 0, 0, 0);
    if (isNaN(tanggalInput.getTime())) {
      return res.status(400).json({
        success: false,
        message: "Tanggal pelaksanaan tidak valid.",
      });
    }
    if (tanggalInput > today) {
      return res.status(400).json({
        success: false,
        message: "Tanggal pelaksanaan tidak boleh di masa depan.",
      });
    }

    const [existingPelaksanaan] = await pool.query(
       `SELECT id_pelaksanaan, lampiran FROM pelaksanaan_tindakan WHERE id_boxing = ?`,
      [id_boxing],
    );

     // Saat mengedit laporan yang sudah dikirim, lampiran lama dipertahankan
    // kalau tidak ada file baru. Lampiran hanya wajib untuk pengiriman pertama.
    const lampiranFinal =
      lampiran ||
      (existingPelaksanaan.length > 0 ? existingPelaksanaan[0].lampiran : null);

    if (!lampiranFinal) {
      return res.status(400).json({
        success: false,
        message: "Gambar bukti pelaksanaan wajib diunggah.",
      });
    }

    if (existingPelaksanaan.length > 0) {
      await pool.query(
        `UPDATE pelaksanaan_tindakan
         SET deskripsi = ?, tanggal = ?, lampiran = ?, updated_at = NOW()
         WHERE id_boxing = ?`,
        [deskripsi, tanggal, lampiranFinal, id_boxing],
      );
    } else {
      await pool.query(
        `INSERT INTO pelaksanaan_tindakan (id_boxing, id_kepala, deskripsi, lampiran, tanggal)
         VALUES (?, ?, ?, ?, ?)`,
        [id_boxing, kepala.id_kepala, deskripsi, lampiranFinal, tanggal],
      );
    }

    await pool.query(
      `UPDATE boxing_ketidaksesuaian SET status = 'di_staff', approval_staf = 'menunggu' WHERE id_boxing = ?`,
      [id_boxing],
    );
    await pool.query(
      `UPDATE laporan_ketidaksesuaian SET status = 'diproses' WHERE id_laporan = ?`,
      [id_laporan],
    );

    // ⏰ Pengingat: Kepala Unit sudah mengisi Laporan Hasil -> pengingat berhenti;
    // sekarang giliran Staf P4M menilai.
    await selesaikanTugas(pool, { jenis: "kepala_pelaksanaan", id_boxing, oleh: req.user?.id ?? null });
    await mulaiTugas(pool, { jenis: "staf_penilaian", id_laporan, id_boxing, id_unit: kepala.id_unit });

    notifikasiUntukRole("staf_p4m", {
      judul: "Hasil Tindak Lanjut Perlu Dinilai",
      pesan: `Unit ${kepala.unit} mengirim hasil pelaksanaan tindak lanjut. Mohon dinilai selesai atau belum.`,
      jenis: "pelaksanaan_masuk",
      link: "/staff-p4m/proses-pantau",
    });

    return res.status(200).json({
      success: true,
      message:
        "Hasil tindak lanjut dikirim ke Staf P4M untuk penilaian selesai atau belum.",
    });
  } catch (error) {
    console.error("Error submitPelaksanaan:", error);
    return res
      .status(500)
      .json({ success: false, message: "Gagal menyimpan pelaksanaan." });
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// TAB "RIWAYAT"
// ═════════════════════════════════════════════════════════════════════════════

async function getRiwayat(req, res) {
  try {
    const kepala = await getKepalaInfo(req);
    if (!kepala) {
      return res.status(403).json({
        success: false,
        message: "Data kepala unit tidak ditemukan.",
      });
    }
    const [rows] = await pool.query(
      `SELECT
        b.id_boxing, b.unit_tujuan AS nama_unit, b.status AS status_boxing,
        b.approval_staf, b.catatan_approval, b.created_at AS tanggal_distribusi,
        l.id_laporan, l.kode_laporan, l.jenis_laporan, l.deskripsi AS isi_laporan,
        COALESCE(l.tanggal_kejadian, l.created_at) AS tanggal_laporan,
        r.penyebab, r.deskripsi AS rencana_tindakan, r.tanggal_rencana,
        r.status_review, r.aksi_masukan,
        p.id_pelaksanaan, p.deskripsi AS hasil_tindakan, p.lampiran AS lampiran_hasil,
        p.tanggal AS tanggal_pelaksanaan, p.created_at AS tanggal_kirim_hasil
      FROM boxing_ketidaksesuaian b
      JOIN laporan_ketidaksesuaian l ON l.id_laporan = b.id_laporan
      LEFT JOIN rancangan_tindakan r ON r.id_boxing = b.id_boxing
      LEFT JOIN pelaksanaan_tindakan p ON p.id_boxing = b.id_boxing
      WHERE ${KONDISI_UNIT}
      ORDER BY COALESCE(p.tanggal, b.created_at) DESC, b.id_boxing DESC`,
      [kepala.id_unit, kepala.unit],
    );

    const total = rows.length;
    const selesai = rows.filter((d) => d.status_boxing === "selesai").length;
    const persentase = total > 0 ? Math.round((selesai / total) * 100) : 0;

    return res.status(200).json({
      success: true,
      data: rows,
      unit: kepala.unit,
      stats: { total, selesai, persentase },
    });
  } catch (error) {
    console.error("Error getRiwayat:", error);
    return res.status(500).json({
      success: false,
      message: "Gagal mengambil data riwayat.",
    });
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// ✅ CRUD Rencana Tindak Lanjut (multi-item per laporan)
// ═════════════════════════════════════════════════════════════════════════════

// GET /api/kepala-unit/rencana/:id_boxing
async function getRencana(req, res) {
  const { id_boxing } = req.params;
  try {
    const kepala = await getKepalaInfo(req);
    if (!kepala) {
      return res.status(403).json({
        success: false,
        message: "Data kepala unit tidak ditemukan.",
      });
    }

    const [boxingRows] = await pool.query(
      `SELECT id_boxing FROM boxing_ketidaksesuaian b
       WHERE b.id_boxing = ? AND ${KONDISI_UNIT}`,
      [id_boxing, kepala.id_unit, kepala.unit],
    );
    if (boxingRows.length === 0) {
      return res.status(403).json({
        success: false,
        message: "Laporan ini tidak ditujukan ke unit Anda.",
      });
    }

    const [rows] = await pool.query(
      `SELECT id, id_boxing, teks, tanggal, urutan, 
              created_at, updated_at
       FROM rencana_tindak_lanjut
       WHERE id_boxing = ?
       ORDER BY urutan ASC, id ASC`,
      [id_boxing],
    );

    return res.status(200).json({ success: true, data: rows });
  } catch (error) {
    console.error("Error getRencana:", error);
    return res.status(500).json({
      success: false,
      message: "Gagal mengambil data rencana.",
    });
  }
}

// POST /api/kepala-unit/rencana
async function addRencana(req, res) {
  const { id_boxing, teks, tanggal } = req.body;

  if (!id_boxing || !teks || !tanggal) {
    return res.status(400).json({
      success: false,
      message: "id_boxing, teks, dan tanggal wajib diisi.",
    });
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tgl = new Date(tanggal);
  tgl.setHours(0, 0, 0, 0);
  if (isNaN(tgl.getTime())) {
    return res.status(400).json({
      success: false,
      message: "Tanggal tidak valid.",
    });
  }

  if (tgl < today) {
    return res.status(400).json({
      success: false,
      message: "Tanggal rencana tidak boleh tanggal yang sudah lewat.",
    });
  }

  try {
    const kepala = await getKepalaInfo(req);
    if (!kepala) {
      return res.status(403).json({
        success: false,
        message: "Data kepala unit tidak ditemukan.",
      });
    }

    const [boxingRows] = await pool.query(
      `SELECT id_boxing FROM boxing_ketidaksesuaian b
       WHERE b.id_boxing = ? AND ${KONDISI_UNIT}`,
      [id_boxing, kepala.id_unit, kepala.unit],
    );
    if (boxingRows.length === 0) {
      return res.status(403).json({
        success: false,
        message: "Laporan ini tidak ditujukan ke unit Anda.",
      });
    }

    const [existing] = await pool.query(
      `SELECT status_review FROM rancangan_tindakan WHERE id_boxing = ?`,
      [id_boxing],
    );
    if (existing.length > 0 && 
        existing[0].status_review !== "menunggu_keputusan_ka") {
      return res.status(400).json({
        success: false,
        message: "Rancangan sudah ditinjau Ka P4M, tidak bisa diubah lagi.",
      });
    }

    const [maxUrut] = await pool.query(
      `SELECT COALESCE(MAX(urutan), -1) + 1 AS next_urutan 
       FROM rencana_tindak_lanjut WHERE id_boxing = ?`,
      [id_boxing],
    );
    const urutan = maxUrut[0].next_urutan;

    const [result] = await pool.query(
      `INSERT INTO rencana_tindak_lanjut (id_boxing, teks, tanggal, urutan)
       VALUES (?, ?, ?, ?)`,
      [id_boxing, teks.trim(), tanggal, urutan],
    );

    return res.status(200).json({
      success: true,
      message: "Rencana berhasil ditambahkan.",
      data: { id: result.insertId, id_boxing, teks, tanggal, urutan },
    });
  } catch (error) {
    console.error("Error addRencana:", error);
    return res.status(500).json({
      success: false,
      message: "Gagal menambah rencana.",
    });
  }
}

// PUT /api/kepala-unit/rencana/:id
async function updateRencana(req, res) {
  const { id } = req.params;
  const { teks, tanggal } = req.body;

  if (!teks || !tanggal) {
    return res.status(400).json({
      success: false,
      message: "teks dan tanggal wajib diisi.",
    });
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tgl = new Date(tanggal);
  tgl.setHours(0, 0, 0, 0);
  if (isNaN(tgl.getTime())) {
    return res.status(400).json({
      success: false,
      message: "Tanggal tidak valid.",
    });
  }

  if (tgl < today) {
    return res.status(400).json({
      success: false,
      message: "Tanggal rencana tidak boleh tanggal yang sudah lewat.",
    });
  }

  try {
    const kepala = await getKepalaInfo(req);
    if (!kepala) {
      return res.status(403).json({
        success: false,
        message: "Data kepala unit tidak ditemukan.",
      });
    }

    const [rows] = await pool.query(
      `SELECT r.id, r.id_boxing, ra.status_review
       FROM rencana_tindak_lanjut r
       JOIN boxing_ketidaksesuaian b ON b.id_boxing = r.id_boxing
       LEFT JOIN rancangan_tindakan ra ON ra.id_boxing = r.id_boxing
       WHERE r.id = ? AND ${KONDISI_UNIT}`,
      [id, kepala.id_unit, kepala.unit],
    );
    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Rencana tidak ditemukan.",
      });
    }
    if (rows[0].status_review && 
        rows[0].status_review !== "menunggu_keputusan_ka") {
      return res.status(400).json({
        success: false,
        message: "Rancangan sudah ditinjau Ka P4M, tidak bisa diubah lagi.",
      });
    }

    await pool.query(
      `UPDATE rencana_tindak_lanjut 
       SET teks = ?, tanggal = ?, updated_at = NOW()
       WHERE id = ?`,
      [teks.trim(), tanggal, id],
    );

    return res.status(200).json({
      success: true,
      message: "Rencana berhasil diperbarui.",
    });
  } catch (error) {
    console.error("Error updateRencana:", error);
    return res.status(500).json({
      success: false,
      message: "Gagal memperbarui rencana.",
    });
  }
}

// DELETE /api/kepala-unit/rencana/:id
async function deleteRencana(req, res) {
  const { id } = req.params;
  try {
    const kepala = await getKepalaInfo(req);
    if (!kepala) {
      return res.status(403).json({
        success: false,
        message: "Data kepala unit tidak ditemukan.",
      });
    }

    const [rows] = await pool.query(
      `SELECT r.id, ra.status_review
       FROM rencana_tindak_lanjut r
       JOIN boxing_ketidaksesuaian b ON b.id_boxing = r.id_boxing
       LEFT JOIN rancangan_tindakan ra ON ra.id_boxing = r.id_boxing
       WHERE r.id = ? AND ${KONDISI_UNIT}`,
      [id, kepala.id_unit, kepala.unit],
    );
    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Rencana tidak ditemukan.",
      });
    }
    if (rows[0].status_review && 
        rows[0].status_review !== "menunggu_keputusan_ka") {
      return res.status(400).json({
        success: false,
        message: "Rancangan sudah ditinjau Ka P4M, tidak bisa dihapus.",
      });
    }

    await pool.query(
      `DELETE FROM rencana_tindak_lanjut WHERE id = ?`,
      [id],
    );

    return res.status(200).json({
      success: true,
      message: "Rencana berhasil dihapus.",
    });
  } catch (error) {
    console.error("Error deleteRencana:", error);
    return res.status(500).json({
      success: false,
      message: "Gagal menghapus rencana.",
    });
  }
}

module.exports = {
  getLaporanMasuk,
  submitRancangan,
  getLaporanHasil,
  getRiwayat,
  submitPelaksanaan,
  getRencana,
  addRencana,
  updateRencana,
  deleteRencana,
};