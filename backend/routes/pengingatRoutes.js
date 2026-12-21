// FILE: backend/routes/pengingatRoutes.js
//
// Riwayat & status Pengingat Otomatis (read-only) untuk Staf P4M dan Ka P4M.
//   GET /api/pengingat/riwayat?id_laporan=&status=&limit=   riwayat email pengingat
//   GET /api/pengingat/aktif                                tugas yang pengingatnya masih berjalan

const express = require("express");
const router = express.Router();
const { pool } = require("../config/db");
const { authMiddleware, roleMiddleware } = require("../middleware/authMiddleware");

router.use(authMiddleware);
router.use(roleMiddleware("staf_p4m", "ka_p4m"));

router.get("/riwayat", async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
    const kondisi = [];
    const params = [];

    if (req.query.id_laporan) {
      kondisi.push("g.id_laporan = ?");
      params.push(Number(req.query.id_laporan));
    }
    if (["terkirim", "gagal", "dilewati", "mengirim"].includes(req.query.status)) {
      kondisi.push("g.status = ?");
      params.push(req.query.status);
    }

    const [rows] = await pool.query(
      `SELECT g.id_log, g.id_tugas, g.jenis_tugas, g.nomor_pengingat, g.status,
              g.percobaan, g.pesan_error, g.jatuh_tempo_at, g.dikirim_at, g.created_at,
              g.email_tujuan, p.nama AS nama_penerima, p.role AS role_penerima,
              l.id_laporan, l.kode_laporan, b.unit_tujuan
       FROM pengingat_log g
       LEFT JOIN pengguna p ON p.id_pengguna = g.id_pengguna
       LEFT JOIN laporan_ketidaksesuaian l ON l.id_laporan = g.id_laporan
       LEFT JOIN boxing_ketidaksesuaian b ON b.id_boxing = g.id_boxing
       ${kondisi.length ? "WHERE " + kondisi.join(" AND ") : ""}
       ORDER BY g.created_at DESC, g.id_log DESC
       LIMIT ?`,
      [...params, limit]
    );
    return res.status(200).json({ success: true, data: rows });
  } catch (error) {
    console.error("Error getRiwayatPengingat:", error);
    return res.status(500).json({ success: false, message: "Gagal mengambil riwayat pengingat." });
  }
});

router.get("/aktif", async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT t.id_tugas, t.jenis_tugas, t.role_penerima, t.mulai_at,
              t.pengingat_terakhir_no, t.pengingat_terakhir_at,
              TIMESTAMPDIFF(HOUR, t.mulai_at, NOW()) AS jam_menunggu,
              l.id_laporan, l.kode_laporan, b.unit_tujuan
       FROM pengingat_tugas t
       LEFT JOIN laporan_ketidaksesuaian l ON l.id_laporan = t.id_laporan
       LEFT JOIN boxing_ketidaksesuaian b ON b.id_boxing = t.id_boxing
       WHERE t.status = 'aktif'
       ORDER BY t.mulai_at ASC`
    );
    return res.status(200).json({ success: true, data: rows });
  } catch (error) {
    console.error("Error getPengingatAktif:", error);
    return res.status(500).json({ success: false, message: "Gagal mengambil pengingat aktif." });
  }
});

module.exports = router;