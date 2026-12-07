// FILE: backend/controllers/userController.js
// CRUD akun untuk halaman "Data Akun" (Staf P4M) — kelola Staff P4M,
// Kepala Unit, dan KA-P4M.
//
// CATATAN MAPPING ROLE:
// Tabel `pengguna.role` pakai enum: 'staf_p4m' | 'ka_p4m' | 'kepala_unit' | 'civitas'
// Frontend (data-akun) pakai key:   'staff_p4m' | 'ka_p4m' | 'kepala_unit'
// (beda 1 huruf 'f' di staf/staff) → di-mapping di sini biar konsisten.
//
// Data profil (nama, nip, unit) disimpan terpisah per role di
// tabel staf_p4m / kepala_unit / ka_p4m, masing-masing terhubung lewat
// pengguna.id_pengguna.

const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");
const { pool } = require("../config/db");
const { UnitError, cariAtauBuatUnit, tentukanUnitAkun, normalisasiGrup, bersihkanUnitYatim } = require("../utils/unit");

// ✅ FIX: path absolut terpusat, sama dengan yang dipakai middleware
// upload & server.js — lihat config/uploadDir.js untuk alasannya.
const UPLOAD_DIR = require("../config/uploadDir");

const ROLE_FE_TO_DB = { staff_p4m: "staf_p4m", kepala_unit: "kepala_unit", ka_p4m: "ka_p4m" };
const ROLE_DB_TO_FE = { staf_p4m: "staff_p4m", kepala_unit: "kepala_unit", ka_p4m: "ka_p4m" };

function generateNip() {
  // NIP sementara kalau user gak isi (biar gak bentrok UNIQUE constraint)
  return `TMP-${Date.now()}`;
}

// ── GET /api/users — list semua akun (gabungan 3 role) ──────────────
async function getUsers(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT
        p.id_pengguna AS id,
        p.nama        AS name,
        p.email       AS email,
        p.role        AS role,
        p.status      AS status,
        p.tanda_tangan AS tandaTangan,
        p.created_at  AS createdAt,
        COALESCE(s.nip, k.nip, kp.nip)         AS nip,
        COALESCE(uk.nama_unit, k.unit, '')     AS unit,
        uk.grup                                AS grup_unit
      FROM pengguna p
      LEFT JOIN staf_p4m    s  ON s.id_pengguna  = p.id_pengguna AND p.role = 'staf_p4m'
      LEFT JOIN kepala_unit k  ON k.id_pengguna  = p.id_pengguna AND p.role = 'kepala_unit'
      LEFT JOIN unit_kerja  uk ON uk.id_unit     = k.id_unit
      LEFT JOIN ka_p4m      kp ON kp.id_pengguna = p.id_pengguna AND p.role = 'ka_p4m'
      WHERE p.role IN ('staf_p4m', 'kepala_unit', 'ka_p4m')
      ORDER BY p.created_at DESC`
    );

    const data = rows.map((row) => ({
      ...row,
      role: ROLE_DB_TO_FE[row.role] || row.role,
      lastLogin: "-", // belum ada tracking last login di sistem
    }));

    return res.status(200).json(data);
  } catch (error) {
    console.error("Error getUsers:", error);
    return res.status(500).json({ success: false, message: "Gagal mengambil data akun." });
  }
}

// ── POST /api/users — tambah akun baru ───────────────────────────────
async function createUser(req, res) {
  const { name, email, role, nip, unit, grup_unit, status, password } = req.body;

  if (!name || !email || !role || !password) {
    return res.status(400).json({ success: false, message: "Nama, email, role, dan password wajib diisi." });
  }

  const roleDb = ROLE_FE_TO_DB[role];
  if (!roleDb) {
    return res.status(400).json({ success: false, message: "Role tidak valid." });
  }

  const conn = await pool.getConnection();
  try {
    const [existing] = await conn.query("SELECT id_pengguna FROM pengguna WHERE email = ?", [email]);
    if (existing.length > 0) {
      conn.release();
      return res.status(409).json({ success: false, message: "Email sudah terdaftar." });
    }

    await conn.beginTransaction();

    const hashed = await bcrypt.hash(password, 10);
    const finalNip = nip?.trim() || generateNip();

    // ✅ wajib_ganti_password dipaksa = 1 di sini, jangan andalkan default
    // kolom di database. Ini penting kalau aplikasinya di-deploy ulang ke
    // instalasi baru (mis. server milik pembeli) — akun yang baru dibuat
    // Staf P4M harus SELALU disuruh ganti password sekali di login
    // pertama, apa pun default kolomnya di DB masing-masing instalasi.
    const [result] = await conn.query(
      `INSERT INTO pengguna (nama, email, password, role, status, nip, wajib_ganti_password)
       VALUES (?, ?, ?, ?, ?, ?, 1)`,
      [name, email, hashed, roleDb, status || "active", finalNip]
    );
    const idPengguna = result.insertId;

    if (roleDb === "staf_p4m") {
      await conn.query(
        `INSERT INTO staf_p4m (id_pengguna, nama, nip, email) VALUES (?, ?, ?, ?)`,
        [idPengguna, name, finalNip, email]
      );
    } else if (roleDb === "kepala_unit") {
      // Unit dicari/dibuat di tabel master supaya tidak muncul unit ganda
      // dan akun terhubung lewat id_unit (bukan lewat teks nama).
      // grup_unit (dari dropdown form) dipakai sebagai grup awal kalau unit-nya baru.
      const unitRow = unit?.trim()
        ? await cariAtauBuatUnit(conn, unit, (await normalisasiGrup(conn, grup_unit)) || undefined)
        : null;
      await conn.query(
        `INSERT INTO kepala_unit (id_pengguna, nama, nip, unit, id_unit) VALUES (?, ?, ?, ?, ?)`,
        [idPengguna, name, finalNip, unitRow ? unitRow.nama_unit : "", unitRow ? unitRow.id_unit : null]
      );
    } else if (roleDb === "ka_p4m") {
      await conn.query(
        `INSERT INTO ka_p4m (id_pengguna, nama, nip) VALUES (?, ?, ?)`,
        [idPengguna, name, finalNip]
      );
    }

    await conn.commit();
    return res.status(201).json({ success: true, message: "Akun berhasil ditambahkan.", id: idPengguna });
  } catch (error) {
    await conn.rollback();
    console.error("Error createUser:", error);
    if (error instanceof UnitError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ success: false, message: "Email atau NIP sudah dipakai." });
    }
    return res.status(500).json({ success: false, message: "Gagal menambahkan akun." });
  } finally {
    conn.release();
  }
}

// ── PUT /api/users/:id — edit akun ───────────────────────────────────
async function updateUser(req, res) {
  const { id } = req.params;
  const { name, email, role, nip, unit, grup_unit, status, password } = req.body;

  const roleDb = ROLE_FE_TO_DB[role];
  if (!roleDb) {
    return res.status(400).json({ success: false, message: "Role tidak valid." });
  }

  const conn = await pool.getConnection();
  try {
    const [existing] = await conn.query("SELECT * FROM pengguna WHERE id_pengguna = ?", [id]);
    if (existing.length === 0) {
      conn.release();
      return res.status(404).json({ success: false, message: "Akun tidak ditemukan." });
    }

    await conn.beginTransaction();

    if (password?.trim()) {
      const hashed = await bcrypt.hash(password, 10);
      // Staf P4M nyetel password baru buat akun ORANG LAIN (mis. reset
      // password) → tandai wajib_ganti_password = 1 lagi, supaya pas
      // login berikutnya pemilik akun diarahkan ganti password (atau
      // boleh skip pakai password yang baru disiapkan ini).
      await conn.query(
        `UPDATE pengguna SET nama=?, email=?, role=?, status=?, nip=?, password=?, wajib_ganti_password=1 WHERE id_pengguna=?`,
        [name, email, roleDb, status || "active", nip || existing[0].nip, hashed, id]
      );
    } else {
      await conn.query(
        `UPDATE pengguna SET nama=?, email=?, role=?, status=?, nip=? WHERE id_pengguna=?`,
        [name, email, roleDb, status || "active", nip || existing[0].nip, id]
      );
    }

    // Sinkronkan ke tabel profil sesuai role (insert kalau belum ada baris-nya)
    if (roleDb === "staf_p4m") {
      await conn.query(
        `INSERT INTO staf_p4m (id_pengguna, nama, nip, email)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE nama=?, nip=?, email=?`,
        [id, name, nip, email, name, nip, email]
      );
    } else if (roleDb === "kepala_unit") {
      // ✅ FIX rename unit: dulu hanya kepala_unit.unit yang diubah sehingga
      // laporan lama (unit_tujuan = nama lama) terputus dan unit ganda muncul.
      // Sekarang unit ditentukan lewat tabel master unit_kerja:
      //   - nama sama               -> tidak ada perubahan
      //   - nama unit lain yg ada   -> akun dipindah ke unit itu
      //   - nama baru               -> NAMA unit diganti (id_unit tetap), nama
      //                                baru ikut disalin ke laporan lama dalam
      //                                transaksi yang sama.
      const unitRow = await tentukanUnitAkun(conn, id, unit, req.user?.id ?? null, grup_unit);
      await conn.query(
        `INSERT INTO kepala_unit (id_pengguna, nama, nip, unit, id_unit)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE nama=?, nip=?, unit=?, id_unit=?`,
        [
          id, name, nip, unitRow ? unitRow.nama_unit : "", unitRow ? unitRow.id_unit : null,
          name, nip, unitRow ? unitRow.nama_unit : "", unitRow ? unitRow.id_unit : null,
        ]
      );
    } else if (roleDb === "ka_p4m") {
      await conn.query(
        `INSERT INTO ka_p4m (id_pengguna, nama, nip)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE nama=?, nip=?`,
        [id, name, nip, name, nip]
      );
    }

    await conn.commit();
    return res.status(200).json({ success: true, message: "Akun berhasil diperbarui." });
  } catch (error) {
    await conn.rollback();
    console.error("Error updateUser:", error);
    if (error instanceof UnitError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ success: false, message: "Email atau NIP sudah dipakai akun lain." });
    }
    return res.status(500).json({ success: false, message: "Gagal memperbarui akun." });
  } finally {
    conn.release();
  }
}

// ── Helper: ambil data profil lengkap 1 akun (gabung tabel per-role) ──
async function fetchProfileById(id) {
  const [rows] = await pool.query(
    `SELECT
      p.id_pengguna AS id,
      p.nama        AS nama_lengkap,
      p.email       AS email,
      p.role        AS role,
      p.username    AS username,
      p.created_at  AS created_at,
      p.foto_profil AS foto_profil,
      p.tanggal_bergabung AS tanggal_bergabung,
      p.wajib_ganti_password AS wajib_ganti_password,
      COALESCE(uk.nama_unit, ku.unit) AS unit_kepala
    FROM pengguna p
    LEFT JOIN kepala_unit ku ON ku.id_pengguna = p.id_pengguna
    LEFT JOIN unit_kerja  uk ON uk.id_unit     = ku.id_unit
    WHERE p.id_pengguna = ?`,
    [id]
  );
  if (rows.length === 0) return null;

  const row = rows[0];
  const UNIT_DEFAULT = { staf_p4m: "P4M", ka_p4m: "P4M" };

  return {
    id: row.id,
    nama_lengkap: row.nama_lengkap,
    email: row.email,
    role: row.role,
    unit: row.unit_kepala || UNIT_DEFAULT[row.role] || "-",
    username: row.username || row.email.split("@")[0],
    created_at: row.created_at,
    foto_profil: row.foto_profil || null,
    // Fallback ke created_at kalau kolom baru ini belum keisi (akun lama
    // sebelum migration, atau belum sempat di-UPDATE backfill-nya)
    tanggal_bergabung: row.tanggal_bergabung || row.created_at,
    wajibGantiPassword: !!row.wajib_ganti_password,
  };
}

// ── GET /api/users/profile — profil akun yang sedang login ───────────
// Dipakai halaman "Profil Saya" (Staf P4M, Kepala Unit, KA-P4M) untuk
// menampilkan data akun milik user itu sendiri (bukan CRUD akun lain).
async function getProfile(req, res) {
  try {
    const profile = await fetchProfileById(req.user.id);
    if (!profile) {
      return res.status(404).json({ success: false, message: "Akun tidak ditemukan." });
    }
    return res.status(200).json(profile);
  } catch (error) {
    console.error("Error getProfile:", error);
    return res.status(500).json({ success: false, message: "Gagal mengambil data profil." });
  }
}

// ── PUT /api/users/profile — update profil akun yang sedang login ────
async function updateProfile(req, res) {
  const userId = req.user.id;
  const { nama_lengkap, email, tanggal_bergabung } = req.body;

  if (!nama_lengkap?.trim() || !email?.trim()) {
    return res.status(400).json({ success: false, message: "Nama dan email wajib diisi." });
  }

  // tanggal_bergabung sifatnya opsional — kalau dikirim, harus format
  // YYYY-MM-DD (bawaan <input type="date"> di frontend) dan bukan tanggal
  // masa depan.
  if (tanggal_bergabung) {
    const validFormat = /^\d{4}-\d{2}-\d{2}$/.test(tanggal_bergabung);
    const notFuture = new Date(tanggal_bergabung) <= new Date();
    if (!validFormat || !notFuture) {
      return res.status(400).json({ success: false, message: "Tanggal bergabung tidak valid." });
    }
  }

  const conn = await pool.getConnection();
  try {
    const [existing] = await conn.query("SELECT role FROM pengguna WHERE id_pengguna = ?", [userId]);
    if (existing.length === 0) {
      conn.release();
      return res.status(404).json({ success: false, message: "Akun tidak ditemukan." });
    }
    const role = existing[0].role;

    await conn.beginTransaction();

    if (tanggal_bergabung) {
      await conn.query(
        "UPDATE pengguna SET nama = ?, email = ?, tanggal_bergabung = ? WHERE id_pengguna = ?",
        [nama_lengkap, email, tanggal_bergabung, userId]
      );
    } else {
      await conn.query("UPDATE pengguna SET nama = ?, email = ? WHERE id_pengguna = ?", [
        nama_lengkap,
        email,
        userId,
      ]);
    }

    // Sinkronkan juga ke tabel profil per-role biar data nama/email konsisten
    if (role === "staf_p4m") {
      await conn.query("UPDATE staf_p4m SET nama = ?, email = ? WHERE id_pengguna = ?", [
        nama_lengkap,
        email,
        userId,
      ]);
    } else if (role === "kepala_unit") {
      await conn.query("UPDATE kepala_unit SET nama = ? WHERE id_pengguna = ?", [nama_lengkap, userId]);
    } else if (role === "ka_p4m") {
      await conn.query("UPDATE ka_p4m SET nama = ? WHERE id_pengguna = ?", [nama_lengkap, userId]);
    }

    await conn.commit();

    const updated = await fetchProfileById(userId);
    return res.status(200).json(updated);
  } catch (error) {
    await conn.rollback();
    console.error("Error updateProfile:", error);
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ success: false, message: "Email sudah dipakai akun lain." });
    }
    return res.status(500).json({ success: false, message: "Gagal menyimpan perubahan." });
  } finally {
    conn.release();
  }
}

// ── PUT /api/users/change-password — ganti password akun sendiri ─────
// Dipakai halaman "Pengaturan". Beda dari updateUser/:id (itu buat Staf
// P4M ganti password akun ORANG LAIN); ini user ganti password DIRI
// SENDIRI, jadi wajib verifikasi password lama dulu.
async function changePassword(req, res) {
  const userId = req.user.id;
  const { oldPassword, newPassword } = req.body;

  if (!oldPassword || !newPassword) {
    return res.status(400).json({ success: false, message: "Password lama dan baru wajib diisi." });
  }
  if (newPassword.length > 12) {
    return res.status(400).json({ success: false, message: "Password boleh kurang dari 12 karakter, tapi tidak boleh lebih dari 12 karakter." });
  }

  try {
    const [rows] = await pool.query("SELECT password FROM pengguna WHERE id_pengguna = ?", [userId]);
    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: "Akun tidak ditemukan." });
    }

    const cocok = await bcrypt.compare(oldPassword, rows[0].password);
    if (!cocok) {
      return res.status(400).json({ success: false, message: "Password lama tidak sesuai." });
    }

    const hashed = await bcrypt.hash(newPassword, 10);
    // User ganti password sendiri → matikan flag wajib_ganti_password,
    // apapun nilainya sebelumnya (baik ini ganti password wajib pas
    // login pertama, maupun ganti password biasa lewat halaman Pengaturan).
    await pool.query(
      "UPDATE pengguna SET password = ?, wajib_ganti_password = 0 WHERE id_pengguna = ?",
      [hashed, userId]
    );

    return res.status(200).json({ success: true, message: "Password berhasil diubah." });
  } catch (error) {
    console.error("Error changePassword:", error);
    return res.status(500).json({ success: false, message: "Gagal mengubah password." });
  }
}

// ── PUT /api/users/lewati-ganti-password — skip ganti password wajib ─
// Dipakai halaman "Ubah Password" (muncul wajib pas login pertama /
// pas password baru direset Staf P4M). User boleh pilih lewati dan
// tetap pakai password yang sudah disiapkan — cukup matikan flag-nya,
// TIDAK perlu verifikasi password lama karena tidak ada perubahan.
async function lewatiGantiPassword(req, res) {
  const userId = req.user.id;
  try {
    const [existing] = await pool.query(
      "SELECT id_pengguna FROM pengguna WHERE id_pengguna = ?",
      [userId]
    );
    if (existing.length === 0) {
      return res.status(404).json({ success: false, message: "Akun tidak ditemukan." });
    }

    await pool.query("UPDATE pengguna SET wajib_ganti_password = 0 WHERE id_pengguna = ?", [userId]);

    return res.status(200).json({ success: true, message: "Berhasil dilewati. Password lama tetap dipakai." });
  } catch (error) {
    console.error("Error lewatiGantiPassword:", error);
    return res.status(500).json({ success: false, message: "Gagal melewati proses ganti password." });
  }
}

// ── POST /api/users/profile/foto — upload foto profil akun sendiri ───
// Beda dari uploadTandaTangan (itu tanda tangan akun ORANG LAIN, dikelola
// Staf P4M lewat Data Akun); ini user upload foto profil DIRI SENDIRI,
// dipakai halaman "Profil Saya" untuk semua role.
async function uploadFotoProfil(req, res) {
  const userId = req.user.id;

  if (!req.file) {
    return res.status(400).json({ success: false, message: "Tidak ada file foto yang diunggah." });
  }

  try {
    const [existing] = await pool.query(
      "SELECT foto_profil FROM pengguna WHERE id_pengguna = ?",
      [userId]
    );
    if (existing.length === 0) {
      fs.unlink(path.join(UPLOAD_DIR, req.file.filename), () => {});
      return res.status(404).json({ success: false, message: "Akun tidak ditemukan." });
    }

    // Hapus foto lama (kalau ada) supaya folder uploads tidak menumpuk
    const fotoLama = existing[0].foto_profil;
    if (fotoLama) {
      fs.unlink(path.join(UPLOAD_DIR, fotoLama), () => {});
    }

    await pool.query("UPDATE pengguna SET foto_profil = ? WHERE id_pengguna = ?", [
      req.file.filename,
      userId,
    ]);

    return res.status(200).json({
      success: true,
      message: "Foto profil berhasil diunggah.",
      foto_profil: req.file.filename,
    });
  } catch (error) {
    fs.unlink(path.join(UPLOAD_DIR, req.file.filename), () => {});
    console.error("Error uploadFotoProfil:", error);
    return res.status(500).json({ success: false, message: "Gagal mengunggah foto profil." });
  }
}

// ── DELETE /api/users/profile/foto — hapus foto profil akun sendiri ──
async function deleteFotoProfil(req, res) {
  const userId = req.user.id;
  try {
    const [existing] = await pool.query(
      "SELECT foto_profil FROM pengguna WHERE id_pengguna = ?",
      [userId]
    );
    if (existing.length === 0) {
      return res.status(404).json({ success: false, message: "Akun tidak ditemukan." });
    }

    const fotoLama = existing[0].foto_profil;
    if (fotoLama) {
      fs.unlink(path.join(UPLOAD_DIR, fotoLama), () => {});
    }

    await pool.query("UPDATE pengguna SET foto_profil = NULL WHERE id_pengguna = ?", [userId]);
    return res.status(200).json({ success: true, message: "Foto profil berhasil dihapus." });
  } catch (error) {
    console.error("Error deleteFotoProfil:", error);
    return res.status(500).json({ success: false, message: "Gagal menghapus foto profil." });
  }
}

// ── DELETE /api/users/:id — hapus akun ───────────────────────────────
async function deleteUser(req, res) {
  const { id } = req.params;
  const conn = await pool.getConnection();
  try {
    const [existing] = await conn.query("SELECT role FROM pengguna WHERE id_pengguna = ?", [id]);
    if (existing.length === 0) {
      conn.release();
      return res.status(404).json({ success: false, message: "Akun tidak ditemukan." });
    }

    await conn.beginTransaction();

    // FIX: catat unit milik akun ini SEBELUM barisnya dihapus, supaya unitnya
    // bisa dibersihkan dari daftar "Unit yang dituju" kalau jadi yatim.
    const [unitAkun] = await conn.query(
      "SELECT id_unit FROM kepala_unit WHERE id_pengguna = ?",
      [id]
    );

    // Tidak ada ON DELETE CASCADE di database — hapus manual dulu row
    // terkait di tabel profil per-role, biar NIP/email-nya nggak nyangkut
    // (nyangkut = bikin "Email atau NIP sudah dipakai" pas bikin akun baru).
    await conn.query("DELETE FROM staf_p4m WHERE id_pengguna = ?", [id]);
    await conn.query("DELETE FROM kepala_unit WHERE id_pengguna = ?", [id]);
    await conn.query("DELETE FROM ka_p4m WHERE id_pengguna = ?", [id]);

    await conn.query("DELETE FROM pengguna WHERE id_pengguna = ?", [id]);

    // Unit yang tidak punya akun lagi dinonaktifkan (hilang dari dropdown
    // "Unit yang dituju"). Unit bawaan & P4M tidak disentuh; laporan lama aman.
    for (const row of unitAkun) {
      await bersihkanUnitYatim(conn, row.id_unit);
    }

    await conn.commit();
    return res.status(200).json({ success: true, message: "Akun berhasil dihapus." });
  } catch (error) {
    await conn.rollback();
    console.error("Error deleteUser:", error);
    return res.status(500).json({ success: false, message: "Gagal menghapus akun." });
  } finally {
    conn.release();
  }
}

// ── POST /api/users/:id/tanda-tangan — upload gambar TTD akun ────────
// Dipakai halaman Data Akun agar Staf P4M / Ka P4M / Kepala Unit punya
// tanda tangan digital yang otomatis ditempel di dokumen PDF (mis.
// PDF Rekapitulasi), mirip tanda tangan digital di dokumen bank.
async function uploadTandaTangan(req, res) {
  const { id } = req.params;

  if (!req.file) {
    return res.status(400).json({ success: false, message: "Tidak ada file tanda tangan yang diunggah." });
  }

  try {
    const [existing] = await pool.query(
      "SELECT id_pengguna, tanda_tangan FROM pengguna WHERE id_pengguna = ?",
      [id]
    );
    if (existing.length === 0) {
      // hapus file yang sudah kepalang di-upload multer karena akun tidak ada
      fs.unlink(path.join(UPLOAD_DIR, req.file.filename), () => {});
      return res.status(404).json({ success: false, message: "Akun tidak ditemukan." });
    }

    // hapus file TTD lama (kalau ada) supaya folder uploads tidak menumpuk
    const fileLama = existing[0].tanda_tangan;
    if (fileLama) {
      fs.unlink(path.join(UPLOAD_DIR, fileLama), () => {});
    }

    await pool.query("UPDATE pengguna SET tanda_tangan = ? WHERE id_pengguna = ?", [
      req.file.filename,
      id,
    ]);

    return res.status(200).json({
      success: true,
      message: "Tanda tangan berhasil diunggah.",
      tandaTangan: req.file.filename,
    });
  } catch (error) {
    console.error("Error uploadTandaTangan:", error);
    return res.status(500).json({ success: false, message: "Gagal mengunggah tanda tangan." });
  }
}

// ── DELETE /api/users/:id/tanda-tangan — hapus gambar TTD akun ───────
async function deleteTandaTangan(req, res) {
  const { id } = req.params;
  try {
    const [existing] = await pool.query(
      "SELECT tanda_tangan FROM pengguna WHERE id_pengguna = ?",
      [id]
    );
    if (existing.length === 0) {
      return res.status(404).json({ success: false, message: "Akun tidak ditemukan." });
    }

    const fileLama = existing[0].tanda_tangan;
    if (fileLama) {
      fs.unlink(path.join(UPLOAD_DIR, fileLama), () => {});
    }

    await pool.query("UPDATE pengguna SET tanda_tangan = NULL WHERE id_pengguna = ?", [id]);
    return res.status(200).json({ success: true, message: "Tanda tangan berhasil dihapus." });
  } catch (error) {
    console.error("Error deleteTandaTangan:", error);
    return res.status(500).json({ success: false, message: "Gagal menghapus tanda tangan." });
  }
}

module.exports = {
  getUsers,
  createUser,
  updateUser,
  deleteUser,
  uploadTandaTangan,
  deleteTandaTangan,
  getProfile,
  updateProfile,
  changePassword,
  lewatiGantiPassword,
  uploadFotoProfil,
  deleteFotoProfil,
};