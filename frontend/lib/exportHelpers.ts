// FILE: frontend/lib/exportHelpers.ts
// Fungsi-fungsi pembantu bersama untuk export Excel & PDF
//
// ── FIX (kalender "ngebug") ──────────────────────────────────────────────
// Sebelumnya toLocalDate() memotong string ISO mentah-mentah ("2026-06-02..."
// → "2026-06-02") TANPA konversi timezone. Padahal nilai created_at dari
// MySQL itu disimpan dalam UTC. Untuk laporan yang masuk jam 00:00–06:59 WIB,
// nilai UTC-nya masih menunjukkan TANGGAL SEBELUMNYA, sehingga kalender
// menandai titik biru di hari yang salah dan filter "Harian" tidak
// menemukan data yang seharusnya cocok.
//
// Sekarang toLocalDate() membuat objek Date asli dari string ISO (otomatis
// terkonversi ke timezone browser/lokal — WIB jika user di Indonesia), lalu
// mengambil komponen tanggal LOKAL (getFullYear/getMonth/getDate), bukan
// dari string UTC mentah.

const BULAN_PANJANG = [
  "Januari","Februari","Maret","April","Mei","Juni",
  "Juli","Agustus","September","Oktober","November","Desember",
];

/** Format tanggal → "15 Juni 2026" */
export function fmtTgl(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${d.getDate()} ${BULAN_PANJANG[d.getMonth()]} ${d.getFullYear()}`;
}

/** Format tanggal + waktu → "15 Juni 2026, 08:30" */
export function fmtTglWaktu(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const jam  = String(d.getHours()).padStart(2, "0");
  const mnt  = String(d.getMinutes()).padStart(2, "0");
  return `${fmtTgl(iso)}, ${jam}:${mnt}`;
}

/** Nomor minggu ISO (dalam setahun) — dipertahankan untuk kompatibilitas, tapi
 *  UI filter sekarang pakai getMonthWeeks/getWeekOfMonth (minggu dalam BULAN,
 *  lebih gampang dipahami: "Minggu 1", "Minggu 2" dst per bulan berjalan). */
export function getWeekNumber(d: Date): number {
  const date = new Date(d);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + 3 - ((date.getDay() + 6) % 7));
  const week1 = new Date(date.getFullYear(), 0, 4);
  return (
    1 +
    Math.round(
      ((date.getTime() - week1.getTime()) / 86400000 -
        3 +
        ((week1.getDay() + 6) % 7)) /
        7
    )
  );
}

export interface WeekOfMonth {
  weekNum: number;
  start: Date;
  end: Date;
}

/** Pecah satu bulan jadi blok Senin–Minggu (dipotong di awal/akhir bulan),
 *  diberi nomor 1,2,3,... mulai dari awal bulan itu sendiri.
 *  Contoh Juli 2026 (1 Jul = Rabu): Minggu 1 = 1–5 Jul, Minggu 2 = 6–12 Jul, dst. */
export function getMonthWeeks(year: number, month: number): WeekOfMonth[] {
  const lastDate = new Date(year, month + 1, 0).getDate();
  const weeks: WeekOfMonth[] = [];
  let cursor = 1;
  let weekNum = 1;
  while (cursor <= lastDate) {
    const start = new Date(year, month, cursor);
    const dayOfWeek = (start.getDay() + 6) % 7; // 0 = Senin
    const daysUntilSunday = 6 - dayOfWeek;
    let endDay = cursor + daysUntilSunday;
    if (endDay > lastDate) endDay = lastDate;
    const end = new Date(year, month, endDay);
    weeks.push({ weekNum, start, end });
    cursor = endDay + 1;
    weekNum += 1;
  }
  return weeks;
}

/** Cari blok minggu (dalam bulan yang sama dengan tanggal itu) yang memuat tanggal ini */
export function getWeekOfMonth(d: Date): WeekOfMonth {
  const weeks = getMonthWeeks(d.getFullYear(), d.getMonth());
  const day = d.getDate();
  return weeks.find((w) => day >= w.start.getDate() && day <= w.end.getDate()) ?? weeks[weeks.length - 1];
}

/** Dua tanggal dianggap "satu minggu yang sama" kalau tahun+bulan sama DAN
 *  masuk ke blok minggu (dalam bulan) yang sama. */
export function sameWeekOfMonth(a: Date, b: Date): boolean {
  if (a.getFullYear() !== b.getFullYear() || a.getMonth() !== b.getMonth()) return false;
  return getWeekOfMonth(a).weekNum === getWeekOfMonth(b).weekNum;
}

/**
 * ✅ FIX: Konversi ISO string dari DB (UTC) ke Date LOKAL dengan benar.
 *
 * SEBELUMNYA (SALAH):
 *   const part = iso.slice(0, 10); // ambil "2026-06-02" dari string UTC
 *   → ini masih tanggal UTC, BUKAN tanggal lokal WIB.
 *   Contoh bug: created_at UTC "2026-06-01T20:30:00.000Z"
 *               = jam 03:30 WIB tanggal 2 Juni.
 *   Kode lama mengambil "2026-06-01" (salah, harusnya 2 Juni).
 *
 * SEKARANG (BENAR):
 *   new Date(iso) otomatis dikonversi browser ke timezone lokal (WIB),
 *   lalu kita ambil getFullYear()/getMonth()/getDate() yang SUDAH lokal.
 */
export function toLocalDate(iso: string): Date {
  const utcDate = new Date(iso);
  return new Date(
    utcDate.getFullYear(),
    utcDate.getMonth(),
    utcDate.getDate()
  );
}

/** Cek apakah dua Date dalam hari yang sama (berdasarkan komponen lokal) */
export function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth()    === b.getMonth()    &&
    a.getDate()     === b.getDate()
  );
}

/** Label bahasa Indonesia untuk status_review.
 *  ⚠️ PENTING: nilai mentahnya sering disalahsangka dari namanya. Sesuai
 *  keputusan Ka P4M di KaP4MReviewTable.tsx & ProcessMonitorTable.tsx:
 *    - "ditindaklanjuti"       = 🔄 Perbaikan Berkelanjutan → laporan MASIH
 *      berjalan/dipantau terus, BELUM selesai.
 *    - "tidak_ditindaklanjuti" = ✅ Sesuai → laporan sudah diputuskan tidak
 *      perlu tindak lanjut lagi, alias SUDAH selesai/ditindaklanjuti.
 *  Jadi label yang ditampilkan sengaja "dibalik" dari nama field mentahnya
 *  supaya sesuai maknanya, dan konsisten dengan Rekap Status Tindak Lanjut
 *  di RecapitulationTable.tsx. */
export function labelStatusReview(sr: string | null | undefined): string {
  switch (sr) {
    case "tidak_ditindaklanjuti": return "Ditindaklanjuti";
    case "ditindaklanjuti":       return "Menunggu / Proses";
    case "menunggu_keputusan_ka": return "Menunggu Ka P4M";
    default: return "—";
  }
}

/** Label bahasa Indonesia untuk status_boxing */
export function labelStatusBoxing(sb: string | null | undefined): string {
  switch (sb) {
    case "selesai":              return "Selesai";
    case "di_staff":             return "Di Staf P4M";
    case "menunggu_pelaksanaan": return "Menunggu Unit";
    case "diproses":             return "Diproses";
    case "terdistribusi":        return "Terdistribusi";
    default: return "—";
  }
}

/**
 * ✅ FITUR "Buka lagi ke unit" DIHAPUS (2026): fungsi getReopenAction
 * dulunya dipakai RecapitulationTable.tsx untuk tombol "↻ Buka ke
 * Unit" / "↻ Tindak ulang". Fitur ini sudah tidak diperlukan lagi dan
 * sudah dicabut dari UI — fungsinya dihapus di sini juga. Endpoint
 * backend PATCH /staf/keputusan-boxing (setKeputusanBoxing) masih ada
 * tapi sudah tidak dipanggil dari frontend.
 */

/**
 * ✅ label status yang LEBIH AKURAT daripada cuma "Dipantau" generik.
 *
 * Sebelumnya RecapitulationTable.tsx menandai SEMUA laporan yang belum
 * status_boxing='selesai' dengan label "⏳ Dipantau" yang sama, tanpa
 * membedakan kondisi sebenarnya. Akibatnya laporan yang SEBENARNYA sudah
 * berada di tahap "menunggu Keputusan Staff" (sudah dikerjakan Kepala
 * Unit, tinggal diputuskan Staf P4M sendiri lewat tab "Proses & Pantau")
 * terlihat sama persis dengan laporan yang masih di tahap awal/macet —
 * sehingga membingungkan.
 *
 * Fungsi ini memetakan kombinasi (status_boxing, status_review,
 * approval_staf) ke label + warna yang mencerminkan tahap SEBENARNYA:
 *
 *   di_staff + approval='menunggu'   → "Menunggu Keputusan Staf P4M" (kuning, info saja — aksinya ada di tab Proses & Pantau)
 *   di_staff + approval='ditolak'    → "Belum Siap — Revisi Unit"    (merah)
 *   menunggu_pelaksanaan             → "Diproses Kepala Unit"        (biru, masih di unit)
 *   diproses/terdistribusi           → "Diproses Kepala Unit"        (biru)
 *   review='menunggu_keputusan_ka'   → "Menunggu Ka P4M"             (kuning)
 *   default (fallback)               → "Dipantau"                    (kuning)
 *
 * ✅ Ditegaskan: fungsi ini TIDAK PERNAH menghasilkan status yang berarti
 * "Staf P4M harus klik approve/tolak" DI SINI (Rekapitulasi) — keputusan
 * ✅ Siap / ❌ Belum Siap tetap harus lewat tab "Proses & Pantau"
 * (ProcessMonitorTable.tsx), Rekapitulasi murni menampilkan status apa
 * adanya. approval_staf='diterima' juga TIDAK akan pernah sampai ke
 * fungsi ini lagi — 'diterima' langsung membuat status_boxing='selesai',
 * yang ditangani terpisah sebagai "✓ Selesai" oleh pemanggil (lihat
 * RecapitulationTable.tsx).
 */
export interface StatusLengkap {
  label: string;
  cls: string; // className tailwind untuk badge
  // ✅ FITUR DIKEMBALIKAN: field ini menandakan laporan sedang menunggu
  // Keputusan Staff (✅ Siap / ❌ Belum Siap) di tab "Proses & Pantau"
  // milik Staf P4M sendiri (bukan lagi wewenang Ka P4M). Dipakai
  // pemanggil (mis. RecapitulationTable.tsx) untuk menampilkan teks
  // info "menunggu Keputusan Staff" alih-alih tombol aksi apa pun.
  butuhAksiStaf: boolean;
}

export function labelStatusLengkap(
  statusBoxing: string | null | undefined,
  statusReview: string | null | undefined,
  approvalStaf: string | null | undefined
): StatusLengkap {
  if (statusBoxing === "di_staff") {
    if (approvalStaf === "ditolak") {
      return { label: "❌ Belum Siap — Revisi Unit", cls: "bg-red-100 text-red-700", butuhAksiStaf: false };
    }
    // ✅ FIX LABEL: approvalStaf null/"menunggu"/undefined → laporan
    // sudah dikerjakan unit, sedang menunggu Keputusan Staff (✅ Siap /
    // ❌ Belum Siap) dari Staf P4M sendiri lewat tab "Proses & Pantau".
    return { label: "⏳ Menunggu TindakanStaf P4M", cls: "bg-amber-100 text-amber-700", butuhAksiStaf: true };
  }

  if (statusBoxing === "menunggu_pelaksanaan" || statusBoxing === "diproses" || statusBoxing === "terdistribusi") {
    if (statusReview === "menunggu_keputusan_ka" || !statusReview) {
      return { label: "⏳ Menunggu Ka P4M", cls: "bg-yellow-100 text-yellow-700", butuhAksiStaf: false };
    }
    return { label: "🔄 Diproses Kepala Unit", cls: "bg-blue-100 text-blue-700", butuhAksiStaf: false };
  }

  if (statusBoxing === "selesai") {
    return { label: "✓ Selesai", cls: "bg-green-100 text-green-700", butuhAksiStaf: false };
  }

  return { label: "⏳ Dipantau", cls: "bg-amber-100 text-amber-700", butuhAksiStaf: false };
}

// ─────────────────────────────────────────────────────────────
// ✅ BARU: helper untuk data arsip (hasil import Excel) & PDF
// ─────────────────────────────────────────────────────────────
const BULAN_SINGKAT: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, jun: 6,
  jul: 7, agu: 8, ags: 8, sep: 9, okt: 10, nov: 11, des: 12,
};

/** Parse tanggal TEKS arsip ("2025-06-15", "15/06/2025", "15 Juni 2025", ISO) → Date lokal.
 *  null kalau tidak bisa dibaca (mis. "—"). */
export function parseTglArsip(teks: string | null | undefined): Date | null {
  if (!teks) return null;
  const s = String(teks).trim();
  let mt: RegExpExecArray | null;
  if ((mt = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) return new Date(+mt[1], +mt[2] - 1, +mt[3]);
  if ((mt = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/.exec(s))) return new Date(+mt[3], +mt[2] - 1, +mt[1]);
  if ((mt = /^(\d{1,2})\s+([A-Za-z]+)\.?\s+(\d{4})/.exec(s))) {
    const m = BULAN_SINGKAT[mt[2].slice(0, 3).toLowerCase()];
    if (m) return new Date(+mt[3], m - 1, +mt[1]);
  }
  return null;
}

/** Escape teks sebelum dimasukkan ke HTML (PDF). Newline → <br>. */
export function escHtml(v: string | number | null | undefined): string {
  if (v == null) return "";
  return String(v)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/\r?\n/g, "<br/>");
}

/** Status arsip dianggap selesai kalau mengandung selesai/close/ditindaklanjuti/sesuai (case-insensitive). */
export function arsipSelesai(statusBoxing?: string | null, statusReview?: string | null): boolean {
  const t = `${statusBoxing ?? ""} ${statusReview ?? ""}`.toLowerCase();
  if (/menunggu|proses|dipantau|open/.test(t) && !/selesai|close/.test(t)) return false;
  return /selesai|close|ditindaklanjuti|sesuai/.test(t);
}

// ─────────────────────────────────────────────────────────────
// ✅ BARU: identitas borang REKAPITULASI (dipakai Excel & PDF rekap
// supaya keduanya selalu sama persis dengan form resmi).
// Kalau nomor/tanggal borang berubah, cukup ganti di sini.
// ─────────────────────────────────────────────────────────────
export const BORANG_REKAP_NOMOR   = "No.BO.34.3.1-V7";
export const BORANG_REKAP_JUDUL   = "Borang Pengelolaan Ketidaksesuaian dan Tindakan Perbaikan/Pencegahan";
export const BORANG_REKAP_TANGGAL = "27 Oktober 2026";
export const JUDUL_LAPORAN_REKAP  = "LAPORAN KETIDAKSESUAIAN DAN TINDAKAN PERBAIKAN/PENCEGAHAN";

// ─────────────────────────────────────────────────────────────
// ✅ BARU: rekap per JENIS laporan (format borang BO.34.3.1-V7, sheet
// "Rekapitulasi Ketidaksesuaian"). Dipakai Excel & tabel di halaman web
// supaya angkanya selalu sama.
//   open  = laporan yang sedang ditindaklanjuti / dalam proses
//   close = laporan yang sudah selesai
//   tidak = laporan yang belum diproses (masih di menu "Laporan Masuk")
// Jenis laporan diambil dari yang dipilih civitas saat mengadu.
// ─────────────────────────────────────────────────────────────
export const KATEGORI_REKAP = ["Pengaduan", "Kritik", "Saran/Masukan"] as const;
export type KategoriRekap = (typeof KATEGORI_REKAP)[number];

export interface BarisRekapJenis {
  label: KategoriRekap;
  open: number;
  close: number;
  tidak: number;
}

export interface ItemRekapJenis {
  jenis: string | null | undefined;
  status: "open" | "close" | "tidak";
}

/** "pengaduan" → Pengaduan, "kritik" → Kritik, "masukan"/"saran" → Saran/Masukan, lainnya → null (tidak dihitung) */
export function kategoriRekap(jenis: string | null | undefined): KategoriRekap | null {
  const j = (jenis ?? "").toLowerCase();
  if (j.includes("pengaduan")) return "Pengaduan";
  if (j.includes("kritik"))    return "Kritik";
  if (j.includes("masukan") || j.includes("saran")) return "Saran/Masukan";
  return null;
}

export function hitungRekapJenis(items: ItemRekapJenis[]): BarisRekapJenis[] {
  const hasil: BarisRekapJenis[] = KATEGORI_REKAP.map((label) => ({ label, open: 0, close: 0, tidak: 0 }));
  items.forEach((it) => {
    const kat = kategoriRekap(it.jenis);
    const baris = kat ? hasil.find((h) => h.label === kat) : undefined;
    if (baris) baris[it.status]++;
  });
  return hasil;
}