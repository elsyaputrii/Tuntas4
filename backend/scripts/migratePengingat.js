/**
 * Migrasi fitur Pengingat Email.
 *
 * Menjalankan database/add_pengingat_email.sql lalu memastikan kolom
 * notifikasi.jenis (kalau bertipe ENUM) menerima nilai 'pengingat'.
 *
 * Jalankan:  npm run migrate:pengingat
 * Aman dijalankan berulang kali.
 */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { pool } = require("../config/db");

async function main() {
  const conn = await pool.getConnection();
  try {
    // 1) Jalankan file SQL (buang baris komentar, pecah per ';')
    const sql = fs
      .readFileSync(path.join(__dirname, "../database/add_pengingat_email.sql"), "utf8")
      .split("\n")
      .filter((baris) => !baris.trim().startsWith("--"))
      .join("\n");
    const perintah = sql
      .split(/;\s*(?:\n|$)/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (const q of perintah) {
      await conn.query(q);
    }
    console.log(`✅ ${perintah.length} perintah SQL dijalankan (tabel pengingat_tugas, pengingat_log, notifikasi.id_tugas).`);

    // 2) notifikasi.jenis: kalau ENUM, tambahkan 'pengingat'
    const [[kol]] = await conn.query(
      `SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifikasi' AND COLUMN_NAME = 'jenis'`
    );
    if (!kol) {
      console.warn("⚠️ Kolom notifikasi.jenis tidak ditemukan — lewati.");
    } else if (/^enum\(/i.test(kol.COLUMN_TYPE) && !kol.COLUMN_TYPE.includes("'pengingat'")) {
      const tipeBaru = kol.COLUMN_TYPE.replace(/\)$/, ",'pengingat')");
      const nullable = kol.IS_NULLABLE === "YES" ? "NULL" : "NOT NULL";
      // COLUMN_DEFAULT: MariaDB mengembalikan sudah ber-kutip ('x') atau NULL; MySQL tanpa kutip
      let def = "";
      if (kol.COLUMN_DEFAULT !== null && kol.COLUMN_DEFAULT !== undefined) {
        const d = String(kol.COLUMN_DEFAULT);
        def = ` DEFAULT ${/^'.*'$/.test(d) ? d : conn.escape(d)}`;
      }
      await conn.query(`ALTER TABLE notifikasi MODIFY COLUMN jenis ${tipeBaru} ${nullable}${def}`);
      console.log("✅ ENUM notifikasi.jenis ditambah nilai 'pengingat'.");
    } else {
      console.log("ℹ️ notifikasi.jenis sudah menerima 'pengingat' (bukan ENUM / sudah ada).");
    }

    console.log("🎉 Migrasi pengingat selesai.");
  } finally {
    conn.release();
    await pool.end();
  }
}

main().catch((e) => {
  console.error("❌ Migrasi pengingat gagal:", e.message);
  process.exit(1);
});