// FILE: backend/utils/unit.js
//
// Helper terpusat untuk tabel master `unit_kerja`.
//
// Prinsip: unit dikenali lewat id_unit / kode_unit yang TETAP, bukan lewat
// nama. Nama (nama_unit) hanyalah label yang boleh diganti. Ketika nama
// diganti (renameUnit), nama baru ikut disalin ke kolom lama
// (kepala_unit.unit dan boxing_ketidaksesuaian.unit_tujuan) dalam SATU
// transaksi, jadi semua query/tampilan lama yang masih membaca kolom itu
// tetap konsisten, dan laporan lama tetap terhubung lewat id_unit.
//
// Semua fungsi menerima `conn` (koneksi/pool mysql2/promise). Fungsi yang
// menulis data harus dipanggil di dalam transaksi milik pemanggil.

// Unit khusus: P4M ditangani Ka P4M dan boleh tidak punya akun Kepala Unit
// (boxing.id_kepala NULL). Dikenali lewat kode, bukan nama.
const KODE_P4M = "P4M";

// Grup resmi di constants/unitsUmum.js ditambah "Unit Lainnya" (untuk unit yang
// tidak masuk grup mana pun). Admin juga boleh mengetik grup baru lewat form
// (lihat normalisasiGrup), jadi daftar ini bukan pembatas.
const { UNIT_GROUPS } = require("../constants/unitsUmum");
const GRUP_LAINNYA = "Unit Lainnya";
const DAFTAR_GRUP = [...UNIT_GROUPS.map((g) => g.grup), GRUP_LAINNYA];

class UnitError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "UnitError";
    this.status = status;
  }
}

// Rapikan nama untuk disimpan/ditampilkan: trim + spasi ganda jadi satu.
function bersihkanNama(nama) {
  return String(nama ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

// Kunci pembanding: huruf kecil + spasi dirapikan. Dua nama yang bedanya
// cuma huruf besar/kecil atau spasi dianggap unit yang sama.
function namaKey(nama) {
  return bersihkanNama(nama).toLowerCase();
}

// Buat kode dasar dari nama: "Prodi IF" -> "PRODI_IF"
function buatKodeDasar(nama) {
  const kode = bersihkanNama(nama)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 50);
  return kode || "UNIT";
}

// Rapikan grup kiriman form. Kosong/undefined -> null (artinya "tidak diisi").
// Admin boleh mengetik nama grup BARU (mis. "Jurusan Akuntansi"). Supaya tidak
// muncul grup ganda gara-gara beda huruf besar/kecil atau spasi, nama dicocokkan
// dulu dengan grup resmi dan grup yang sudah dipakai unit lain; kalau cocok,
// ejaan yang sudah ada yang dipakai.
async function normalisasiGrup(conn, grupInput) {
  const grup = bersihkanNama(grupInput);
  if (!grup) return null;
  if (grup.length > 100) {
    throw new UnitError("Nama grup maksimal 100 karakter.");
  }
  const resmi = DAFTAR_GRUP.find((g) => namaKey(g) === namaKey(grup));
  if (resmi) return resmi;
  // Kolom grup memakai collation utf8mb4_unicode_ci (tidak peka huruf besar/kecil)
  const [rows] = await conn.query(
    `SELECT grup FROM unit_kerja WHERE grup = ? LIMIT 1`,
    [grup],
  );
  return rows[0] ? rows[0].grup : grup;
}

async function cariByNama(conn, nama) {
  const key = namaKey(nama);
  if (!key) return null;
  const [rows] = await conn.query(
    `SELECT id_unit, kode_unit, nama_unit, grup, aktif
     FROM unit_kerja WHERE nama_key = ? LIMIT 1`,
    [key],
  );
  return rows[0] || null;
}

async function cariById(conn, idUnit, { kunci = false } = {}) {
  if (!idUnit) return null;
  const [rows] = await conn.query(
    `SELECT id_unit, kode_unit, nama_unit, grup, aktif
     FROM unit_kerja WHERE id_unit = ? LIMIT 1${kunci ? " FOR UPDATE" : ""}`,
    [idUnit],
  );
  return rows[0] || null;
}

async function cariByKode(conn, kode) {
  const [rows] = await conn.query(
    `SELECT id_unit, kode_unit, nama_unit, grup, aktif
     FROM unit_kerja WHERE kode_unit = ? LIMIT 1`,
    [kode],
  );
  return rows[0] || null;
}

// Kode harus unik. Kalau bentrok, tambahkan akhiran _2, _3, ...
async function buatKodeUnik(conn, nama) {
  const dasar = buatKodeDasar(nama);
  let kode = dasar;
  for (let i = 2; i < 1000; i++) {
    const ada = await cariByKode(conn, kode);
    if (!ada) return kode;
    kode = `${dasar}_${i}`;
  }
  throw new UnitError("Gagal membuat kode unit yang unik.", 500);
}

async function buatUnit(conn, nama, grup = "Unit Lainnya") {
  const namaBersih = bersihkanNama(nama);
  if (!namaBersih) throw new UnitError("Nama unit tidak boleh kosong.");
  if (namaBersih.length > 100) {
    // boxing.unit_tujuan hanya VARCHAR(100)
    throw new UnitError("Nama unit maksimal 100 karakter.");
  }
  const kode = await buatKodeUnik(conn, namaBersih);
  const [result] = await conn.query(
    `INSERT INTO unit_kerja (kode_unit, nama_unit, nama_key, grup)
     VALUES (?, ?, ?, ?)`,
    [kode, namaBersih, namaKey(namaBersih), grup],
  );
  return {
    id_unit: result.insertId,
    kode_unit: kode,
    nama_unit: namaBersih,
    grup,
    aktif: 1,
  };
}

// Unit yang pernah dinonaktifkan (mis. sisa percobaan) harus aktif lagi begitu
// dipakai akun. Kalau tidak, unit tetap tersembunyi dari daftar "Unit yang dituju".
async function pastikanAktif(conn, unit) {
  if (!unit || unit.aktif) return unit;
  await conn.query(`UPDATE unit_kerja SET aktif = 1 WHERE id_unit = ?`, [
    unit.id_unit,
  ]);
  return { ...unit, aktif: 1 };
}

// Cari unit dengan nama ini; kalau belum ada, buat unit baru di grup yang
// dipilih.
// FIX: kalau unit SUDAH ada:
//   - unit nonaktif diaktifkan lagi (dulu tetap tersembunyi);
//   - grup pilihan admin diterapkan (dulu diabaikan). Pilihan default
//     "Unit Lainnya" tidak dipakai untuk memindahkan unit yang sudah
//     punya grup, supaya grup unit tidak turun tanpa sengaja.
async function cariAtauBuatUnit(conn, nama, grup = GRUP_LAINNYA) {
  const ada = await cariByNama(conn, nama);
  if (ada) {
    let unit = await pastikanAktif(conn, ada);
    if (grup && grup !== GRUP_LAINNYA) {
      unit = await ubahGrupUnit(conn, unit, grup);
    }
    return unit;
  }
  return buatUnit(conn, nama, grup || GRUP_LAINNYA);
}

// Pindahkan unit ke grup lain. Unit P4M tidak dipindah (selalu grup Umum).
async function ubahGrupUnit(conn, unit, grupBaru) {
  if (!grupBaru || unit.kode_unit === KODE_P4M || unit.grup === grupBaru) {
    return unit;
  }
  await conn.query(`UPDATE unit_kerja SET grup = ? WHERE id_unit = ?`, [
    grupBaru,
    unit.id_unit,
  ]);
  return { ...unit, grup: grupBaru };
}

// Ganti nama unit. Hanya nama tampilan yang berubah; id_unit dan kode_unit
// tetap, jadi hubungan ke laporan lama tidak putus.
async function gantiNamaUnit(conn, idUnit, namaBaruInput, diubahOleh = null) {
  const namaBaru = bersihkanNama(namaBaruInput);
  if (!namaBaru) throw new UnitError("Nama unit tidak boleh kosong.");
  if (namaBaru.length > 100) {
    throw new UnitError("Nama unit maksimal 100 karakter.");
  }

  const unit = await cariById(conn, idUnit, { kunci: true });
  if (!unit) throw new UnitError("Unit tidak ditemukan.", 404);

  if (unit.kode_unit === KODE_P4M) {
    throw new UnitError(
      "Unit P4M tidak boleh diganti namanya. Untuk memindahkan akun ke unit lain, " +
        "gunakan nama unit yang sudah terdaftar.",
    );
  }

  // Nama baru tidak boleh dipakai unit lain (mencegah unit ganda).
  const bentrok = await cariByNama(conn, namaBaru);
  if (bentrok && bentrok.id_unit !== unit.id_unit) {
    throw new UnitError(
      `Nama unit "${namaBaru}" sudah dipakai unit lain.`,
      409,
    );
  }

  if (namaBaru === unit.nama_unit) {
    return { unit, berubah: false, kepala: 0, boxing: 0 };
  }

  await conn.query(
    `UPDATE unit_kerja SET nama_unit = ?, nama_key = ? WHERE id_unit = ?`,
    [namaBaru, namaKey(namaBaru), unit.id_unit],
  );

  // Sinkronkan kolom nama lama supaya semua tampilan/query lama konsisten.
  const [rKepala] = await conn.query(
    `UPDATE kepala_unit SET unit = ? WHERE id_unit = ?`,
    [namaBaru, unit.id_unit],
  );
  const [rBoxing] = await conn.query(
    `UPDATE boxing_ketidaksesuaian SET unit_tujuan = ? WHERE id_unit = ?`,
    [namaBaru, unit.id_unit],
  );

  await conn.query(
    `INSERT INTO unit_kerja_riwayat_nama (id_unit, nama_lama, nama_baru, diubah_oleh)
     VALUES (?, ?, ?, ?)`,
    [unit.id_unit, unit.nama_unit, namaBaru, diubahOleh],
  );

  return {
    unit: { ...unit, nama_unit: namaBaru },
    berubah: true,
    kepala: rKepala.affectedRows,
    boxing: rBoxing.affectedRows,
  };
}

// Nonaktifkan unit buatan admin yang sudah tidak punya akun (selain akun yang
// sedang diedit) dan tidak punya laporan, supaya tidak jadi sisa di daftar
// "Unit yang dituju". Unit bawaan (daftar resmi) dan P4M tidak pernah disentuh.
async function bersihkanUnitYatim(conn, idUnit, kecualiIdPengguna = null) {
  if (!idUnit) return;
  const unit = await cariById(conn, idUnit);
  if (!unit || !unit.aktif || unit.kode_unit === KODE_P4M) return;

  const bawaan = UNIT_GROUPS.flatMap((g) => g.units).map(namaKey);
  if (bawaan.includes(namaKey(unit.nama_unit))) return;

  const [[akun]] = await conn.query(
    `SELECT COUNT(*) AS n FROM kepala_unit WHERE id_unit = ? AND id_pengguna <> ?`,
    [idUnit, kecualiIdPengguna ?? 0],
  );
  if (akun.n > 0) return;

  const [[lap]] = await conn.query(
    `SELECT COUNT(*) AS n FROM boxing_ketidaksesuaian WHERE id_unit = ?`,
    [idUnit],
  );
  if (lap.n > 0) return;

  await conn.query(`UPDATE unit_kerja SET aktif = 0 WHERE id_unit = ?`, [idUnit]);
}

// Tentukan unit untuk sebuah akun Kepala Unit berdasarkan nama yang diisi
// admin di form akun.
//   - nama sama dengan unit akun saat ini        -> tidak ada perubahan
//   - nama = unit lain yang sudah terdaftar      -> akun dipindah ke unit itu
//   - nama belum terdaftar dan akun sudah punya unit -> NAMA UNIT diganti
//     (id_unit tetap, laporan lama tetap terhubung)
//   - akun belum punya unit                      -> cari / buat unit
// Grup (opsional, dari dropdown form) dipakai untuk:
//   - unit BARU yang dibuat           -> grup awal unit itu
//   - unit milik akun itu sendiri     -> memindahkan grup unit (nama sama / rename)
// Grup TIDAK dipakai saat akun dipindah ke unit lain yang sudah ada, supaya
// grup unit lain itu tidak berubah tanpa sengaja.
// Mengembalikan { id_unit, nama_unit, grup, ... } atau null kalau nama kosong.
async function tentukanUnitAkun(
  conn,
  idPengguna,
  namaInput,
  diubahOleh = null,
  grupInput = null,
) {
  const nama = bersihkanNama(namaInput);
  if (!nama) return null;
  const grup = await normalisasiGrup(conn, grupInput);

  let unitSaatIni = null;
  const [rows] = await conn.query(
    `SELECT id_unit, unit FROM kepala_unit WHERE id_pengguna = ? LIMIT 1 FOR UPDATE`,
    [idPengguna],
  );
  if (rows.length > 0) {
    unitSaatIni = rows[0].id_unit
      ? await cariById(conn, rows[0].id_unit)
      : rows[0].unit
        ? await cariByNama(conn, rows[0].unit)
        : null;
  }

  if (!unitSaatIni) {
    return cariAtauBuatUnit(conn, nama, grup || GRUP_LAINNYA);
  }

  if (namaKey(nama) === namaKey(unitSaatIni.nama_unit)) {
    return ubahGrupUnit(conn, await pastikanAktif(conn, unitSaatIni), grup);
  }

  const unitLain = await cariByNama(conn, nama);
  if (unitLain) {
    // FIX: dulu grup dari dropdown diabaikan saat akun dipindah ke unit yang
    // sudah ada, sehingga unit itu tetap di "Unit Lainnya".
    // Form selalu mengirim grup akun saat ini. Kalau dropdown tidak diubah,
    // grup sama dengan grup unit lama akun -> jangan disentuh.
    // Kalau admin mengubahnya (mis. ke "Umum"), terapkan ke unit tujuan.
    let target = await pastikanAktif(conn, unitLain);
    if (grup && grup !== unitSaatIni.grup) {
      target = await ubahGrupUnit(conn, target, grup);
    }
    // Akun meninggalkan unit lama -> nonaktifkan kalau jadi yatim.
    if (unitSaatIni.id_unit !== target.id_unit) {
      await bersihkanUnitYatim(conn, unitSaatIni.id_unit, idPengguna);
    }
    return target; // pindah akun ke unit yang sudah ada
  }

  const hasil = await gantiNamaUnit(conn, unitSaatIni.id_unit, nama, diubahOleh);
  return ubahGrupUnit(conn, hasil.unit, grup);
}

// Daftar akun pejabat (id_pengguna) yang aktif memegang sebuah unit.
// Dipakai untuk notifikasi, supaya pejabat baru ikut dikabari walaupun
// laporan lama dibuat saat pejabat sebelumnya.
async function cariPenerimaKepalaUnit(conn, { id_unit, id_kepala }) {
  if (id_unit) {
    const [rows] = await conn.query(
      `SELECT id_pengguna FROM kepala_unit WHERE id_unit = ?`,
      [id_unit],
    );
    if (rows.length > 0) return rows.map((r) => r.id_pengguna);
  }
  if (id_kepala) {
    const [rows] = await conn.query(
      `SELECT id_pengguna FROM kepala_unit WHERE id_kepala = ?`,
      [id_kepala],
    );
    return rows.map((r) => r.id_pengguna);
  }
  return [];
}

module.exports = {
  KODE_P4M,
  GRUP_LAINNYA,
  DAFTAR_GRUP,
  UnitError,
  normalisasiGrup,
  ubahGrupUnit,
  bersihkanNama,
  namaKey,
  buatKodeDasar,
  cariByNama,
  cariById,
  cariByKode,
  buatUnit,
  cariAtauBuatUnit,
  gantiNamaUnit,
  tentukanUnitAkun,
  bersihkanUnitYatim,
  cariPenerimaKepalaUnit,
};