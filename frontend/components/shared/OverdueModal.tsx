'use client';

// FILE: frontend/components/shared/OverdueModal.tsx
//
// Daftar laporan Overdue yang muncul saat kartu "Overdue" di dashboard diklik.
// Dipakai oleh dashboard Staff P4M, Kepala Unit, Ka P4M, dan Ka P4M (menu Kepala Unit).

import React, { useEffect } from "react";
import Link from "next/link";
import { AlertCircle, CalendarClock, X } from "lucide-react";

// Batas waktu (SLA) sebelum laporan yang belum selesai dianggap "Overdue".
// Ubah angka ini kalau aturan SLA di kampus berbeda (berlaku untuk semua dashboard).
export const SLA_HARI = 7;

export interface OverdueSumber {
  id?: string | number;
  kode_laporan?: string | null;
  isi_laporan?: string | null;
  status?: string;
  tanggal_submit?: string | null;
  nama_unit?: string | null;
}

export interface OverdueItem extends OverdueSumber {
  hariBerjalan: number;
}

/**
 * Ambil laporan yang sudah lewat SLA dan belum selesai, diurutkan dari yang
 * paling lama menunggu. `selesai` menentukan laporan mana yang dianggap beres.
 */
export function hitungOverdue<T extends OverdueSumber>(
  data: T[],
  selesai: (item: T) => boolean,
  slaHari: number = SLA_HARI
): (T & { hariBerjalan: number })[] {
  const sekarang = Date.now();
  return data
    .map((item) => {
      if (selesai(item) || !item.tanggal_submit) return null;
      const masuk = new Date(item.tanggal_submit).getTime();
      if (isNaN(masuk)) return null;
      const hari = (sekarang - masuk) / (1000 * 60 * 60 * 24);
      return hari > slaHari ? { ...item, hariBerjalan: Math.floor(hari) } : null;
    })
    .filter((x): x is T & { hariBerjalan: number } => x !== null)
    .sort((a, b) => b.hariBerjalan - a.hariBerjalan);
}

function formatTanggal(iso?: string | null) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

interface Props {
  open: boolean;
  onClose: () => void;
  items: OverdueItem[];
  slaHari?: number;
  // Tautan opsional ke halaman kerja, mis. { href: "/staff-p4m/laporan-masuk", label: "Buka Laporan Masuk" }
  tautan?: { href: string; label: string };
}

export default function OverdueModal({ open, onClose, items, slaHari = SLA_HARI, tautan }: Props) {
  // Tutup dengan tombol Esc
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Daftar laporan overdue"
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-slate-800"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 p-5 dark:border-slate-700">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-red-100 p-2 text-red-600 dark:bg-red-900/40 dark:text-red-300">
              <AlertCircle size={22} />
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-800 dark:text-white">
                Laporan Overdue ({items.length})
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Belum selesai lebih dari {slaHari} hari sejak tanggal laporan masuk.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            <X size={20} />
          </button>
        </div>

        {/* Daftar */}
        <div className="flex-1 overflow-y-auto p-5">
          {items.length === 0 ? (
            <p className="py-10 text-center text-slate-500 dark:text-slate-400">
              Tidak ada laporan overdue. 🎉
            </p>
          ) : (
            <ul className="space-y-3">
              {items.map((item, i) => (
                <li
                  key={`${item.id ?? item.kode_laporan ?? "x"}-${i}`}
                  className="rounded-xl border border-slate-200 p-4 dark:border-slate-700"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-800 dark:text-white">
                        {item.kode_laporan || "(tanpa kode)"}
                      </span>
                      {item.status && (
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-700 dark:text-slate-200">
                          {item.status}
                        </span>
                      )}
                    </div>
                    <span className="rounded-md bg-red-100 px-2 py-0.5 text-xs font-bold text-red-600 dark:bg-red-900/40 dark:text-red-300">
                      {item.hariBerjalan} hari
                    </span>
                  </div>

                  {item.isi_laporan && (
                    <p className="mt-2 line-clamp-2 text-sm text-slate-600 dark:text-slate-300">
                      {item.isi_laporan}
                    </p>
                  )}

                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock size={14} /> Masuk {formatTanggal(item.tanggal_submit)}
                    </span>
                    {item.nama_unit && <span>Unit: {item.nama_unit}</span>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 border-t border-slate-200 p-4 dark:border-slate-700">
          {tautan && (
            <Link
              href={tautan.href}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
            >
              {tautan.label}
            </Link>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}