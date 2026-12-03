/**
 * Backfill tabel master `unit_kerja` dan kolom `id_unit`.
 *
 * PRASYARAT: database/add_tabel_unit.sql sudah dijalankan.
 *
 * Pemakaian:
 *   node scripts/migrateUnit.js            -> DRY-RUN (default): semua langkah
 *                                             dijalankan di dalam transaksi lalu
 *                                             di-ROLLBACK. Hanya menampilkan laporan.
 *   node scripts/migrateUnit.js --apply    -> terapkan (COMMIT).
 *
 * Skrip ini aman dijalankan ulang (idempotent): unit yang sudah ada dilewati
 * dan hanya baris yang id_unit-nya masih NULL yang diisi. Jalankan lagi
 * setelah deploy kalau masih ada baris NULL (mis. akun/distribusi yang dibuat
 * kode lama di antara migrasi dan deploy).
 *
 * Yang dilakukan:
 *   1. Mengumpulkan nama unit dari daftar bawaan (constants/unitsUmum.js),
 *      kepala_unit.unit, dan boxing_ketidaksesuaian.unit_tujuan.
 *   2. Menyatukan nama yang bedanya hanya huruf besar/kecil atau spasi.
 *   3. Mengisi unit_kerja, lalu mengisi kepala_unit.id_unit dan
 *      boxing_ketidaksesuaian.id_unit.
 * Tidak ada data yang dihapus.
 */
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const { pool } = require("../config/db");
const { UNIT_GROUPS } = require("../constants/unitsUmum");
const {
  KODE_P4M,
  bersihkanNama,
  namaKey,
  cariByNama,
  cariByKode,
  buatUnit,
} = require("../utils/unit");

const APPLY = process.argv.includes("--apply");

async function main() {
  const conn = await pool.getConnection();
  try {
    // Pastikan DDL sudah dijalankan
    const [cek] = await conn.query(`SHOW TABLES LIKE 'unit_kerja'`);
    if (cek.length === 0) {
      console.error(
        "Tabel unit_kerja belum ada. Jalankan dulu: mysql -u root -p tuntas4 < database/add_tabel_unit.sql",
      );
      process.exitCode = 1;
      return;
    }

    console.log(APPLY ? "MODE: APPLY (akan di-COMMIT)\n" : "MODE: DRY-RUN (akan di-ROLLBACK)\n");
    await conn.beginTransaction();

    // 1) Kumpulkan kandidat nama ------------------------------------
    // key -> { nama, grup, sumber:Set, variasi:Set }
    const kandidat = new Map();
    const tambah = (namaMentah, sumber, grup = null, pakaiSebagaiNama = false) => {
      const nama = bersihkanNama(namaMentah);
      if (!nama) return;
      const key = namaKey(nama);
      if (!kandidat.has(key)) {
        kandidat.set(key, { nama, grup: grup || "Unit Lainnya", sumber: new Set(), variasi: new Set() });
      }
      const k = kandidat.get(key);
      k.sumber.add(sumber);
      k.variasi.add(String(namaMentah));
      if (grup) k.grup = grup;
      // Nama bawaan (daftar resmi) menang sebagai nama tampilan
      if (pakaiSebagaiNama) k.nama = nama;
    };

    const [kepalaRows] = await conn.query(
      `SELECT unit, COUNT(*) AS n FROM kepala_unit
       WHERE unit IS NOT NULL AND TRIM(unit) <> '' GROUP BY unit`,
    );
    const [boxingRows] = await conn.query(
      `SELECT unit_tujuan AS unit, COUNT(*) AS n FROM boxing_ketidaksesuaian
       WHERE unit_tujuan IS NOT NULL AND TRIM(unit_tujuan) <> '' GROUP BY unit_tujuan`,
    );

    // Urutan penting: daftar bawaan dulu (menentukan urutan di dropdown)
    for (const g of UNIT_GROUPS) {
      for (const u of g.units) tambah(u, "bawaan", g.grup, true);
    }
    for (const r of kepalaRows) tambah(r.unit, "kepala_unit");
    for (const r of boxingRows) tambah(r.unit, "boxing");

    // 2) Isi unit_kerja ----------------------------------------------
    let dibuat = 0;
    let sudahAda = 0;
    for (const [, k] of kandidat) {
      const ada = await cariByNama(conn, k.nama);
      if (ada) {
        sudahAda++;
        continue;
      }
      await buatUnit(conn, k.nama, k.grup);
      dibuat++;
    }

    // Pastikan unit P4M ada dengan kode tetap 'P4M'
    const p4m = await cariByKode(conn, KODE_P4M);
    if (!p4m) {
      await buatUnit(conn, "P4M", "Umum");
      dibuat++;
    }

    // 3) Isi id_unit di kepala_unit dan boxing ---------------------
    const isiId = async (tabel, kolomNama) => {
      const [rows] = await conn.query(
        `SELECT DISTINCT ${kolomNama} AS unit FROM ${tabel}
         WHERE id_unit IS NULL AND ${kolomNama} IS NOT NULL AND TRIM(${kolomNama}) <> ''`,
      );
      let total = 0;
      for (const r of rows) {
        const unit = await cariByNama(conn, r.unit);
        if (!unit) continue;
        // Set id_unit dan samakan teks nama dengan nama resmi unit
        const [upd] = await conn.query(
          `UPDATE ${tabel} SET id_unit = ?, ${kolomNama} = ?
           WHERE id_unit IS NULL AND ${kolomNama} = ?`,
          [unit.id_unit, unit.nama_unit, r.unit],
        );
        total += upd.affectedRows;
      }
      return total;
    };

    const kepalaTerisi = await isiId("kepala_unit", "unit");
    const boxingTerisi = await isiId("boxing_ketidaksesuaian", "unit_tujuan");

    // 4) Laporan ----------------------------------------------------
    const [[sisaKepala]] = await conn.query(
      `SELECT COUNT(*) AS n FROM kepala_unit
       WHERE id_unit IS NULL AND unit IS NOT NULL AND TRIM(unit) <> ''`,
    );
    const [[sisaBoxing]] = await conn.query(
      `SELECT COUNT(*) AS n FROM boxing_ketidaksesuaian
       WHERE id_unit IS NULL AND unit_tujuan IS NOT NULL AND TRIM(unit_tujuan) <> ''`,
    );
    const [[totalBoxing]] = await conn.query(
      `SELECT COUNT(*) AS n FROM boxing_ketidaksesuaian`,
    );

    const variasi = [...kandidat.values()].filter((k) => k.variasi.size > 1);
    const hanyaDiData = [...kandidat.values()].filter((k) => !k.sumber.has("bawaan"));

    console.log("== HASIL ==");
    console.log(`Unit baru dibuat di unit_kerja     : ${dibuat}`);
    console.log(`Unit yang sudah ada (dilewati)     : ${sudahAda}`);
    console.log(`kepala_unit.id_unit terisi         : ${kepalaTerisi}`);
    console.log(`boxing.id_unit terisi              : ${boxingTerisi} dari total ${totalBoxing.n} baris`);
    console.log(`kepala_unit belum terisi (harus 0) : ${sisaKepala.n}`);
    console.log(`boxing belum terisi (harus 0)      : ${sisaBoxing.n}`);

    if (variasi.length > 0) {
      console.log("\nNama yang ditulis berbeda-beda (huruf besar/kecil/spasi), disatukan jadi 1 unit:");
      for (const k of variasi) {
        console.log(`  - ${k.nama}  <=  ${[...k.variasi].map((v) => `"${v}"`).join(", ")}`);
      }
    }
    if (hanyaDiData.length > 0) {
      console.log("\nUnit yang TIDAK ada di daftar bawaan (berasal dari data akun/laporan):");
      for (const k of hanyaDiData) {
        console.log(`  - ${k.nama}  [${[...k.sumber].join(", ")}]`);
      }
    }

    if (APPLY) {
      await conn.commit();
      console.log("\nSELESAI: perubahan DI-COMMIT.");
    } else {
      await conn.rollback();
      console.log("\nDRY-RUN selesai: tidak ada perubahan yang disimpan.");
      console.log("Kalau hasil di atas sudah sesuai: node scripts/migrateUnit.js --apply");
    }
  } catch (err) {
    await conn.rollback();
    console.error("Gagal migrasi (di-rollback, tidak ada perubahan):", err.message);
    process.exitCode = 1;
  } finally {
    conn.release();
    await pool.end();
  }
}

main();