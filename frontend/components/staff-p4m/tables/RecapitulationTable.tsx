"use client";
// FILE: frontend/components/staff-p4m/tables/RecapitulationTable.tsx

import { useState, useEffect, useCallback, useRef } from "react";
import { stafApi, userApi } from "@/lib/api";
import { exportExcel } from "@/lib/exportExcel";
import { exportPDFRekap, bukaJendelaCetak, type PdfKategori } from "@/lib/exportPdf";
import {
  fmtTgl, toLocalDate, sameDay, sameWeekOfMonth, getWeekOfMonth,
  getMonthWeeks, labelStatusLengkap, parseTglArsip,
} from "@/lib/exportHelpers";
import type { RekapItem, ProsesItem, ArsipItem, LaporanMasukItem } from "@/lib/exportTypes";
import {
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  FileText,
  Calendar,
  CalendarDays,
  FolderArchive,
  Upload,
  X,
  Image as ImageIcon,
  ChevronLeft,
  ChevronRight,
  Inbox,
  Download,
} from "lucide-react";

const BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace("/api", "") ||
  "http://localhost:5000";

const BULAN_PANJANG = [
  "Januari","Februari","Maret","April","Mei","Juni",
  "Juli","Agustus","September","Oktober","November","Desember",
];

type FilterMode = "semua"|"harian"|"mingguan"|"bulanan"|"tahunan";

function formatTglAman(v: string | null): string {
  if (!v) return "—";
  const d = new Date(v);
  return isNaN(d.getTime()) ? v : fmtTgl(v);
}

const BULAN_ID_SINGKAT: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, jun: 6,
  jul: 7, agu: 8, ags: 8, sep: 9, okt: 10, nov: 11, des: 12,
};

function tglMasukArsip(teks: string | null, tahun: number): string {
  const fallback = `${tahun}-06-15`;
  if (!teks) return fallback;
  const s = String(teks).trim();
  const pad = (n: number) => String(n).padStart(2, "0");
  let y = 0, m = 0, d = 0;
  let mt: RegExpExecArray | null;

  if ((mt = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) {
    y = +mt[1]; m = +mt[2]; d = +mt[3];
  } else if ((mt = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/.exec(s))) {
    d = +mt[1]; m = +mt[2]; y = +mt[3];
  } else if ((mt = /^(\d{1,2})\s+([A-Za-z]+)\.?\s+(\d{4})/.exec(s))) {
    const bln = BULAN_ID_SINGKAT[mt[2].slice(0, 3).toLowerCase()];
    if (bln) { d = +mt[1]; m = bln; y = +mt[3]; }
  }

  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return fallback;
  if (y !== tahun) return fallback;
  return `${y}-${pad(m)}-${pad(d)}`;
}

interface RencanaItem {
  nomor: string;
  teks: string;
  tanggal: string;
}

function parseRencana(rencana: string | null | undefined): RencanaItem[] {
  if (!rencana) return [];
  const cleanText = rencana.replace(/\r/g, "").trim();
  const parts = cleanText
    .split(/(?=Rencana\s*\d+\s*:)/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const items: RencanaItem[] = [];

  for (const part of parts) {
    const matchPrefix = /^Rencana\s*(\d+)\s*:\s*/i.exec(part);
    if (!matchPrefix) continue;

    const nomor = matchPrefix[1];
    let body = part.slice(matchPrefix[0].length).trim();

    let tanggal = "";
    const matchTgl = /\(([^)]*)\)\s*$/.exec(body);
    if (matchTgl) {
      tanggal = matchTgl[1].trim();
      body = body.slice(0, matchTgl.index).trim();
    }

    items.push({ nomor, teks: body, tanggal });
  }

  return items;
}

function RencanaList({
  rencana,
  emptyText = "—",
  textClass = "text-[10px]",
}: {
  rencana: string | null | undefined;
  emptyText?: string;
  textClass?: string;
}) {
  const items = parseRencana(rencana);

  if (items.length === 0) {
    return (
      <p className={`italic text-gray-400 ${textClass}`}>
        {emptyText}
      </p>
    );
  }

  return (
    <div className={`${textClass} text-gray-800 space-y-2`}>
      {items.map((r, i) => (
        <div key={i} className="leading-relaxed">
          <p className="font-bold text-gray-800">Rencana {r.nomor}:</p>
          <p className="text-gray-700 text-justify whitespace-pre-wrap wrap-break-words">
            {r.teks}
          </p>
          {r.tanggal && (
            <p className="text-[9px] text-gray-500 mt-0.5">{r.tanggal}</p>
          )}
        </div>
      ))}
    </div>
  );
}

// ══════════════════════════════════════════════════════════
// KOMPONEN KALENDER & PICKER PERIODE
// ══════════════════════════════════════════════════════════

interface CalendarProps {
  selectedDate: Date;
  onSelectDate: (d: Date) => void;
  highlightedDates: Set<string>;
}

function MiniCalendar({ selectedDate, onSelectDate, highlightedDates }: CalendarProps) {
  const [viewDate, setViewDate] = useState(new Date(selectedDate));
  const year  = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const rawFirstDay = new Date(year, month, 1).getDay();
  const startOffset = rawFirstDay === 0 ? 6 : rawFirstDay - 1;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const today = new Date(); today.setHours(0,0,0,0);
  const isCurrentViewMonth = year === today.getFullYear() && month === today.getMonth();
  const isFutureViewMonth  = year > today.getFullYear() || (year === today.getFullYear() && month > today.getMonth());

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-3 shadow-sm w-full">
      <div className="flex items-center justify-between mb-2">
        <button onClick={()=>setViewDate(new Date(year,month-1,1))}
          className="w-7 h-7 rounded-full hover:bg-gray-100 flex items-center justify-center text-gray-600 font-bold">
          <ChevronLeft size={14} />
        </button>
        <span className="text-xs font-semibold text-gray-700">{BULAN_PANJANG[month]} {year}</span>
        <button onClick={()=>setViewDate(new Date(year,month+1,1))}
          disabled={isCurrentViewMonth}
          title={isCurrentViewMonth ? "Tidak bisa melihat bulan setelah hari ini" : undefined}
          className="w-7 h-7 rounded-full hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent disabled:cursor-not-allowed flex items-center justify-center text-gray-600 font-bold">
          <ChevronRight size={14} />
        </button>
      </div>
      <div className="grid grid-cols-7 mb-1">
        {["Sen","Sel","Rab","Kam","Jum","Sab","Min"].map(d=>(
          <div key={d} className="text-center text-[9px] text-gray-400 font-medium py-0.5">{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {Array.from({length:startOffset}).map((_,i)=><div key={`e${i}`}/>)}
        {Array.from({length:daysInMonth}).map((_,i)=>{
          const day=i+1;
          const thisDate=new Date(year,month,day); thisDate.setHours(0,0,0,0);
          const key=`${year}-${String(month+1).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
          const isSelected=sameDay(thisDate,selectedDate);
          const isToday=sameDay(thisDate,today);
          const hasData=highlightedDates.has(key);
          const isFuture=thisDate.getTime()>today.getTime();
          return (
            <button key={day} onClick={()=>{ if(!isFuture) onSelectDate(new Date(year,month,day)); }}
              disabled={isFuture}
              title={isFuture ? "Tidak bisa memilih tanggal setelah hari ini" : undefined}
              className={`w-7 h-7 text-[10px] rounded-full flex items-center justify-center mx-auto relative transition-all
                ${isFuture?"text-gray-300 cursor-not-allowed":isSelected?"bg-dark-header text-white font-bold":isToday?"bg-blue-100 text-blue-700 font-semibold":"hover:bg-gray-100 text-gray-700"}`}>
              {day}
              {hasData&&!isFuture&&<span className={`absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full ${isSelected?"bg-white/70":"bg-blue-polibatam"}`}/>}
            </button>
          );
        })}
      </div>
      {isFutureViewMonth && (
        <p className="text-[9px] text-amber-600 text-center mt-1 italic">Menampilkan bulan mendatang — belum ada data</p>
      )}
      <button onClick={()=>{setViewDate(new Date());onSelectDate(new Date());}}
        className="w-full mt-2 text-[10px] text-dark-header font-semibold hover:underline">Hari Ini</button>
    </div>
  );
}

interface DailyPickerProps {
  selectedDate: Date;
  onChange: (d: Date) => void;
}

function DailyPicker({ selectedDate, onChange }: DailyPickerProps) {
  const today = new Date(); today.setHours(0,0,0,0);
  const currentYear = today.getFullYear();
  const years = Array.from({ length: 6 }, (_, i) => currentYear - i);

  const selYear  = selectedDate.getFullYear();
  const selMonth = selectedDate.getMonth();
  const selDay   = selectedDate.getDate();

  const daysInMonth = new Date(selYear, selMonth + 1, 0).getDate();
  const isCurrentMonth = selYear === today.getFullYear() && selMonth === today.getMonth();
  const maxDay = isCurrentMonth ? today.getDate() : daysInMonth;
  const maxMonth = selYear === currentYear ? today.getMonth() : 11;

  function set(day: number, month: number, year: number) {
    let d = new Date(year, month, day);
    if (d.getTime() > today.getTime()) d = new Date(today);
    onChange(d);
  }

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-3 shadow-sm w-full">
      <p className="text-[10px] font-semibold text-gray-500 uppercase mb-2 inline-flex items-center gap-1">
        <Calendar size={12} /> Pilih Tanggal
      </p>
      <div className="grid grid-cols-3 gap-2">
        <select value={selDay} onChange={(e)=>set(Number(e.target.value), selMonth, selYear)}
          className="w-full text-xs border border-gray-200 rounded-lg px-1.5 py-1.5 text-gray-700 focus:outline-none focus:ring-2 focus:ring-dark-header/30">
          {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => (
            <option key={d} value={d} disabled={d > maxDay}>{d}</option>
          ))}
        </select>
        <select value={selMonth}
          onChange={(e)=>set(Math.min(selDay, new Date(selYear, Number(e.target.value)+1, 0).getDate()), Number(e.target.value), selYear)}
          className="w-full text-xs border border-gray-200 rounded-lg px-1.5 py-1.5 text-gray-700 focus:outline-none focus:ring-2 focus:ring-dark-header/30">
          {BULAN_PANJANG.map((b, i) => (
            <option key={b} value={i} disabled={selYear === currentYear && i > maxMonth}>{b}</option>
          ))}
        </select>
        <select value={selYear}
          onChange={(e)=>{
            const y = Number(e.target.value);
            const m = y === currentYear ? Math.min(selMonth, today.getMonth()) : selMonth;
            const dim = new Date(y, m + 1, 0).getDate();
            const d = y === currentYear && m === today.getMonth() ? Math.min(selDay, today.getDate()) : Math.min(selDay, dim);
            set(d, m, y);
          }}
          className="w-full text-xs border border-gray-200 rounded-lg px-1.5 py-1.5 text-gray-700 focus:outline-none focus:ring-2 focus:ring-dark-header/30">
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
      </div>
      <button onClick={()=>onChange(new Date())}
        className="w-full mt-2 text-[10px] text-dark-header font-semibold hover:underline">Hari Ini</button>
    </div>
  );
}

interface WeeklyPickerProps {
  selectedDate: Date;
  onChange: (d: Date) => void;
}

function fmtRange(d: Date) {
  return `${d.getDate()} ${BULAN_PANJANG[d.getMonth()].slice(0,3)}`;
}

function WeeklyPicker({ selectedDate, onChange }: WeeklyPickerProps) {
  const today = new Date(); today.setHours(0,0,0,0);
  const currentYear = today.getFullYear();
  const years = Array.from({ length: 6 }, (_, i) => currentYear - i);

  const selYear  = selectedDate.getFullYear();
  const selMonth = selectedDate.getMonth();
  const maxMonth = selYear === currentYear ? today.getMonth() : 11;

  const allWeeks = getMonthWeeks(selYear, selMonth);
  const isCurrentMonth = selYear === today.getFullYear() && selMonth === today.getMonth();
  const weeks = isCurrentMonth
    ? allWeeks.filter((w) => w.start.getTime() <= today.getTime())
    : allWeeks;
  const activeWeekNum = getWeekOfMonth(selectedDate).weekNum;
  const activeWeek = weeks.find((w) => w.weekNum === activeWeekNum) ?? weeks[weeks.length - 1];

  function goToMonth(year: number, month: number) {
    const ws = getMonthWeeks(year, month).filter(
      (w) => !(year === today.getFullYear() && month === today.getMonth()) || w.start.getTime() <= today.getTime()
    );
    const last = ws[ws.length - 1];
    if (last) onChange(new Date(last.start));
  }

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-3 shadow-sm w-full">
      <p className="text-[10px] font-semibold text-gray-500 uppercase mb-2 inline-flex items-center gap-1">
        <CalendarDays size={12} /> Pilih Minggu
      </p>
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <select value={selMonth} onChange={(e)=>goToMonth(selYear, Number(e.target.value))}
            className="w-full text-xs border border-gray-200 rounded-lg px-1.5 py-1.5 text-gray-700 focus:outline-none focus:ring-2 focus:ring-dark-header/30">
            {BULAN_PANJANG.map((b, i) => (
              <option key={b} value={i} disabled={selYear === currentYear && i > maxMonth}>{b}</option>
            ))}
          </select>
          <select value={selYear}
            onChange={(e)=>{
              const y = Number(e.target.value);
              const m = y === currentYear ? Math.min(selMonth, today.getMonth()) : selMonth;
              goToMonth(y, m);
            }}
            className="w-full text-xs border border-gray-200 rounded-lg px-1.5 py-1.5 text-gray-700 focus:outline-none focus:ring-2 focus:ring-dark-header/30">
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <select value={activeWeek?.weekNum ?? 1}
          onChange={(e)=>{
            const w = weeks.find((w)=>w.weekNum === Number(e.target.value));
            if (w) onChange(new Date(w.start));
          }}
          className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 text-gray-700 focus:outline-none focus:ring-2 focus:ring-dark-header/30">
          {weeks.map((w) => (
            <option key={w.weekNum} value={w.weekNum}>
              Minggu {w.weekNum} · {fmtRange(w.start)} – {fmtRange(w.end)}
            </option>
          ))}
        </select>
      </div>
      <button onClick={()=>onChange(new Date())}
        className="w-full mt-2 text-[10px] text-dark-header font-semibold hover:underline">Minggu Ini</button>
    </div>
  );
}

interface MonthYearPickerProps {
  selectedDate: Date;
  onChange: (d: Date) => void;
}

function MonthYearPicker({ selectedDate, onChange }: MonthYearPickerProps) {
  const today = new Date();
  const currentYear = today.getFullYear();
  const years = Array.from({ length: 6 }, (_, i) => currentYear - i);
  const selYear  = selectedDate.getFullYear();
  const selMonth = selectedDate.getMonth();
  const maxMonth = selYear === currentYear ? today.getMonth() : 11;

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-3 shadow-sm w-full">
      <p className="text-[10px] font-semibold text-gray-500 uppercase mb-2 inline-flex items-center gap-1">
        <Calendar size={12} /> Pilih Bulan
      </p>
      <div className="grid grid-cols-2 gap-2">
        <select value={selMonth} onChange={(e)=>{ onChange(new Date(selYear, Number(e.target.value), 1)); }}
          className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 text-gray-700 focus:outline-none focus:ring-2 focus:ring-dark-header/30">
          {BULAN_PANJANG.map((b, i) => (
            <option key={b} value={i} disabled={selYear === currentYear && i > maxMonth}>{b}</option>
          ))}
        </select>
        <select value={selYear}
          onChange={(e)=>{
            const y = Number(e.target.value);
            const m = y === currentYear ? Math.min(selMonth, today.getMonth()) : selMonth;
            onChange(new Date(y, m, 1));
          }}
          className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 text-gray-700 focus:outline-none focus:ring-2 focus:ring-dark-header/30">
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
      </div>
      <button onClick={()=>onChange(new Date(currentYear, today.getMonth(), 1))}
        className="w-full mt-2 text-[10px] text-dark-header font-semibold hover:underline">Bulan Ini</button>
    </div>
  );
}

interface YearPickerProps {
  selectedDate: Date;
  onChange: (d: Date) => void;
}

function YearPicker({ selectedDate, onChange }: YearPickerProps) {
  const today = new Date();
  const currentYear = today.getFullYear();
  const years = Array.from({ length: 8 }, (_, i) => currentYear - i);
  const selYear = selectedDate.getFullYear();

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-3 shadow-sm w-full">
      <p className="text-[10px] font-semibold text-gray-500 uppercase mb-2 inline-flex items-center gap-1">
        <FolderArchive size={12} /> Pilih Tahun
      </p>
      <select value={selYear}
        onChange={(e)=>onChange(new Date(Number(e.target.value), selectedDate.getMonth(), selectedDate.getDate()))}
        className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 text-gray-700 focus:outline-none focus:ring-2 focus:ring-dark-header/30">
        {years.map((y) => <option key={y} value={y}>{y}</option>)}
      </select>
      <button onClick={()=>onChange(new Date())}
        className="w-full mt-2 text-[10px] text-dark-header font-semibold hover:underline">Tahun Ini</button>
    </div>
  );
}

// ══════════════════════════════════════════════════════════
// KOMPONEN UPLOAD & HAPUS DATA ARSIP
// ══════════════════════════════════════════════════════════

interface ArsipDataManagerProps {
  onDeleteSuccess?: (tahun: number) => void;
}

function ArsipDataManager({ onDeleteSuccess }: ArsipDataManagerProps) {
  const tahunSekarang = new Date().getFullYear();
  const tahunPilihanArsip = Array.from({ length: 11 }, (_, i) => tahunSekarang - i);

  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [showUploadArsip, setShowUploadArsip] = useState(false);

  const [uploadTahun, setUploadTahun] = useState<number>(tahunSekarang - 1);
  const [uploadingArsip, setUploadingArsip] = useState(false);
  const [fileArsipTerpilih, setFileArsipTerpilih] = useState<File | null>(null);
  const fileArsipRef = useRef<HTMLInputElement>(null);

  const [hapusTahun, setHapusTahun] = useState<number>(tahunSekarang - 1);
  const [deletingArsip, setDeletingArsip] = useState(false);
  const [confirmHapusArsip, setConfirmHapusArsip] = useState(false);

  async function handlePilihFileArsip(file: File) {
    setUploadingArsip(true); setError(""); setMsg("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("tahun", String(uploadTahun));
      const res = await stafApi.uploadArsipRekap(formData);
      setMsg(res.message ?? `Berhasil mengimpor data arsip tahun ${uploadTahun}.`);
      setTimeout(()=>setMsg(""),6000);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Gagal mengunggah file arsip.");
      setTimeout(()=>setError(""),5000);
    } finally {
      setUploadingArsip(false);
      setFileArsipTerpilih(null);
      if (fileArsipRef.current) fileArsipRef.current.value = "";
    }
  }

  async function handleHapusArsip() {
    setDeletingArsip(true); setError(""); setMsg("");
    try {
      const res = await stafApi.deleteArsipRekap(hapusTahun);
      setMsg(res.message ?? `Berhasil menghapus data arsip tahun ${hapusTahun}.`);
      setTimeout(()=>setMsg(""),6000);
      onDeleteSuccess?.(hapusTahun);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Gagal menghapus data arsip.");
      setTimeout(()=>setError(""),5000);
    } finally {
      setDeletingArsip(false);
      setConfirmHapusArsip(false);
    }
  }

  return (
    <div className="relative">
      <button
        onClick={()=>setShowUploadArsip(v=>!v)}
        disabled={uploadingArsip}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-700 hover:bg-blue-800 disabled:bg-blue-300 text-white text-[10px] font-bold rounded transition-all">
        {uploadingArsip ? (
          <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin"/>
        ) : (
          <Upload size={12} />
        )}
        Upload Data Lama
      </button>

      {showUploadArsip && (
        <div className="absolute bottom-full left-0 mb-2 z-9999 w-80 bg-white p-4 rounded-xl shadow-2xl border border-gray-200">
          {msg && (
            <p className="text-green-700 text-[10px] font-bold px-2 py-1.5 bg-green-50 border border-green-200 rounded">✅ {msg}</p>
          )}
          {error && (
            <p className="text-red-600 text-[10px] font-bold px-2 py-1.5 bg-red-50 border border-red-200 rounded">❌ {error}</p>
          )}

          <p className="text-[10px] font-semibold text-black uppercase">🗃️ Upload Data Excel Tahun Lalu</p>
          <p className="text-[9px] text-black leading-snug text-justify">
            Pilih tahun datanya, lalu pilih file Excel (.xlsx/.xls) yang kolomnya
            seperti hasil export ini (Kode Laporan, Uraian, Penyebab, dst).
            Bisa untuk 1 sampai 10 tahun ke belakang. Selain file Excel tidak
            akan bisa dipilih.
          </p>
          <select value={uploadTahun} onChange={(e)=>setUploadTahun(Number(e.target.value))}
            className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white text-black focus:outline-none focus:ring-2 focus:ring-dark-header/30">
            {tahunPilihanArsip.map((y)=> <option key={y} value={y}>{y}</option>)}
          </select>

          <input
            ref={fileArsipRef}
            type="file"
            accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            onChange={(e)=>{
              const file = e.target.files?.[0];
              if(!file){ setFileArsipTerpilih(null); return; }
              if(!/\.(xlsx|xls)$/i.test(file.name)){
                setError("Hanya file Excel (.xlsx / .xls) yang diperbolehkan.");
                setTimeout(()=>setError(""),5000);
                setFileArsipTerpilih(null);
                if (fileArsipRef.current) fileArsipRef.current.value = "";
                return;
              }
              setFileArsipTerpilih(file);
            }}
            className="hidden"
          />
          <label onClick={()=>fileArsipRef.current?.click()}
            className="w-full block cursor-pointer text-center text-[10px] font-bold bg-blue-50 text-blue-700 hover:bg-blue-100 rounded py-1.5 px-2">
            📁 {fileArsipTerpilih ? fileArsipTerpilih.name : "Pilih File Excel"}
          </label>

          <button onClick={()=>{ if(fileArsipTerpilih) handlePilihFileArsip(fileArsipTerpilih); }}
            disabled={!fileArsipTerpilih || uploadingArsip}
            className="w-full text-[10px] font-bold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-300 rounded py-1.5 text-center transition-all">
            {uploadingArsip?<span className="inline-block w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin"/>:"⬆️ Upload"}
          </button>

          <div className="border-t border-gray-200 pt-2 mt-2 space-y-2">
            <p className="text-[10px] font-semibold text-red-700 uppercase">🗑️ Hapus Data Arsip</p>
            <p className="text-[9px] text-black leading-snug text-justify">
              Pilih tahun datanya, lalu hapus data arsip tahun tsb yang
              sudah pernah diupload sebelumnya.
            </p>
            <select value={hapusTahun}
              onChange={(e)=>{ setHapusTahun(Number(e.target.value)); setConfirmHapusArsip(false); }}
              className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white text-black focus:outline-none focus:ring-2 focus:ring-red-400/30">
              {tahunPilihanArsip.map((y)=> <option key={y} value={y}>{y}</option>)}
            </select>

            {confirmHapusArsip ? (
              <div className="space-y-1.5">
                <p className="text-[9px] text-red-700 font-semibold text-center">
                  Yakin hapus semua data arsip tahun {hapusTahun}?
                </p>
                <div className="flex gap-1.5">
                  <button onClick={handleHapusArsip} disabled={deletingArsip}
                    className="flex-1 text-[10px] font-bold text-white bg-red-600 hover:bg-red-700 disabled:bg-red-300 rounded py-1.5 text-center transition-all">
                    {deletingArsip?<span className="inline-block w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin"/>:"Ya, Hapus"}
                  </button>
                  <button onClick={()=>setConfirmHapusArsip(false)} disabled={deletingArsip}
                    className="flex-1 text-[10px] font-bold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded py-1.5 text-center transition-all">
                    Batal
                  </button>
                </div>
              </div>
            ) : (
              <button onClick={()=>setConfirmHapusArsip(true)} disabled={deletingArsip}
                className="w-full text-[10px] font-bold text-white bg-red-600 hover:bg-red-700 disabled:bg-red-300 rounded py-1.5 text-center transition-all">
                🗑️ Hapus Data Tahun {hapusTahun}
              </button>
            )}
          </div>

          <button onClick={()=>{setShowUploadArsip(false); setFileArsipTerpilih(null); setConfirmHapusArsip(false);}}
            className="w-full text-[10px] text-black hover:text-gray-600 text-center">Tutup</button>
        </div>
      )}
    </div>
  );
}

// ══════════════════════════════════════════════════════════
// IMAGE MODAL
// ══════════════════════════════════════════════════════════
function ImageModal({ src, onClose }: { src: string; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-9999 flex items-center justify-center bg-black/80 p-4" onClick={onClose}>
      <div className="relative" style={{ width: "85vw", maxWidth: "1100px" }} onClick={(e) => e.stopPropagation()}>
        <button onClick={onClose} className="absolute -top-10 right-0 text-white hover:text-gray-300 z-10" aria-label="Tutup">
          <X size={32} strokeWidth={2.5} />
        </button>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt="Lampiran"
          style={{
            width: "100%",
            maxHeight: "85vh",
            objectFit: "contain",
            background: "white",
            borderRadius: "8px",
          }}
        />
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════
// TIPE DATA BARIS TABEL HASIL
// ══════════════════════════════════════════════════════════

interface DisplayItem {
  id_boxing: number;
  kode: string;
  jenis: string;
  uraian: string;
  unit: string;
  penyebab: string;
  rencana: string;
  hasil: string;
  tglPelaksanaan: string;
  tglRencana: string;
  statusReview: string;
  statusBoxing: string;
  approvalStaf: string | null;
  tglMasuk: string | null;
  isSelesai: boolean;
  lampiranLaporan: string | null;
  lampiranHasil: string | null;
}

// ══════════════════════════════════════════════════════════
// KOMPONEN UTAMA
// ══════════════════════════════════════════════════════════

export default function RecapitulationTable() {
  const [rekapData,  setRekapData]  = useState<RekapItem[]>([]);
  const [prosesData, setProsesData] = useState<ProsesItem[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState("");
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  const [calendarResetKey, setCalendarResetKey] = useState(0);
  const [filterMode,   setFilterMode]   = useState<FilterMode>("semua");
  const [exportingExcelLoading, setExportingExcelLoading] = useState(false);
  const [exportingPDF, setExportingPDF] = useState<PdfKategori|null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const [kaP4M, setKaP4M] = useState<{ nama: string | null; tandaTangan: string | null } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [arsipData, setArsipData] = useState<ArsipItem[]>([]);
  const [loadingArsip, setLoadingArsip] = useState(false);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const ITEMS_PER_PAGE = 15;
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    userApi.getUsers()
      .then((list: Array<{ role: string; name: string; tandaTangan?: string | null }>) => {
        const kepalaP4M = list.find((u) => u.role === "ka_p4m");
        if (kepalaP4M) {
          setKaP4M({ nama: kepalaP4M.name, tandaTangan: kepalaP4M.tandaTangan ?? null });
        }
      })
      .catch(() => { /* nonfatal */ });
  }, []);

  const fetchData = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [rekapRes, prosesRes] = await Promise.all([
        stafApi.getRekapitulasi(),
        stafApi.getProsesMonitor(),
      ]);
      setRekapData(rekapRes.data ?? []);
      setProsesData(prosesRes.data ?? []);
    } catch { setError("Gagal memuat data rekapitulasi."); }
    finally  { setLoading(false); }
  }, []);

  useEffect(()=>{ fetchData(); },[fetchData]);

  const fetchArsipTahun = useCallback((tahun: number) => {
    setLoadingArsip(true);
    return stafApi.getArsipRekap(tahun)
      .then((res) => setArsipData(res.data ?? []))
      .catch(() => setArsipData([]))
      .finally(() => setLoadingArsip(false));
  }, []);

  useEffect(() => {
    if (filterMode !== "tahunan") { setArsipData([]); return; }
    let batal = false;
    setLoadingArsip(true);
    stafApi.getArsipRekap(selectedDate.getFullYear())
      .then((res) => { if (!batal) setArsipData(res.data ?? []); })
      .catch(() => { if (!batal) setArsipData([]); })
      .finally(() => { if (!batal) setLoadingArsip(false); });
    return () => { batal = true; };
  }, [filterMode, selectedDate]);

  function handleArsipDeleted(tahun: number) {
    if (filterMode === "tahunan" && selectedDate.getFullYear() === tahun) {
      fetchArsipTahun(tahun);
    }
  }

  function getImageUrl(lampiran: string | null): string {
    if (!lampiran) return "";
    if (lampiran.startsWith("http")) return lampiran;
    if (lampiran.startsWith("uploads/")) return `${BASE_URL}/${lampiran}`;
    return `${BASE_URL}/uploads/${lampiran}`;
  }

  const selesaiBoxingIds = new Set(rekapData.map(d=>d.id_boxing));
  const dipantauData     = prosesData.filter(p=>!selesaiBoxingIds.has(p.id_boxing));

  const allItems: DisplayItem[] = [
    ...rekapData.map(d=>({
      id_boxing:d.id_boxing, kode:d.kode_laporan, jenis:d.jenis_laporan??"—",
      uraian:d.uraian_ketidaksesuaian??"—", unit:d.nama_unit??"—",
      penyebab:d.penyebab??"—", rencana:d.rencana_tindakan??"—",
      hasil:d.hasil_tindakan??"—", tglPelaksanaan:fmtTgl(d.tanggal_pelaksanaan),
      tglRencana: formatTglAman(d.tanggal_perencanaan ?? null),
      statusReview:d.status_review??"", statusBoxing:d.status_boxing??"selesai",
      approvalStaf: null as string | null,
      tglMasuk:d.created_at??null, isSelesai:d.status_boxing==="selesai",
      lampiranLaporan: d.lampiran_laporan ?? null,
      lampiranHasil: d.lampiran_hasil ?? null,
    })),
    ...dipantauData.map(p=>({
      id_boxing:p.id_boxing, kode:p.kode_laporan, jenis:p.jenis_laporan??"—",
      uraian:p.isi_laporan??"—", unit:p.nama_unit??"—",
      penyebab:p.penyebab??"—", rencana:p.rencana_tindakan??"—",
      hasil:p.hasil_tindakan??"—", tglPelaksanaan:fmtTgl(p.tanggal_pelaksanaan),
      tglRencana: formatTglAman(p.tanggal_perencanaan ?? null),
      statusReview:p.status_review??"", statusBoxing:p.status_boxing??"",
      approvalStaf: p.approval_staf ?? null,
      tglMasuk:p.created_at??null,
      isSelesai: p.status_boxing === "selesai",
      lampiranLaporan: p.lampiran_laporan ?? null,
      lampiranHasil: p.lampiran_hasil ?? null,
    })),
    ...arsipData.map((a,i)=>{
      const statusRevLower = (a.status_review ?? "").toLowerCase();
      const statusBoxLower = (a.status_boxing ?? "").toLowerCase();

      const isCloseOrSelesai = 
        statusRevLower.includes("close") || statusRevLower.includes("selesai") ||
        statusBoxLower.includes("close") || statusBoxLower.includes("selesai");

      return {
        id_boxing: -1000000 - i,
        kode: a.kode_laporan ?? "—",
        jenis: a.jenis_laporan ?? "—",
        uraian: a.uraian_ketidaksesuaian ?? "—",
        unit: a.unit ?? "—",
        penyebab: a.penyebab ?? "—",
        rencana: a.rencana_tindakan ?? "—",
        hasil: a.hasil_tindakan ?? "—",
        tglPelaksanaan: formatTglAman(a.tgl_pelaksanaan),
        tglRencana: "—",
        statusReview: a.status_review ?? "",
        statusBoxing: a.status_boxing ?? (isCloseOrSelesai ? "selesai" : "menunggu"),
        approvalStaf: null as string | null,
        tglMasuk: tglMasukArsip(a.tgl_masuk, a.tahun),
        isSelesai: isCloseOrSelesai,
        // ✅ FIX: gambar hasil import Excel sebelumnya dibuang (null) → sekarang ditampilkan
        lampiranLaporan: a.lampiran_laporan ?? null,
        lampiranHasil: a.lampiran_hasil ?? null,
      };
    }),
  ];

  const highlightedDates = new Set<string>(
    allItems
      .filter(d => d.tglMasuk && !isNaN(Date.parse(d.tglMasuk)))
      .map(d => {
        const dt = toLocalDate(d.tglMasuk!);
        return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
      })
  );

  function isInFilter(tglMasuk:string|null):boolean{
    if(filterMode==="semua") return true;
    if(!tglMasuk) return false;
    const d = toLocalDate(tglMasuk);
    if(filterMode==="harian")   return sameDay(d,selectedDate);
    if(filterMode==="mingguan") return sameWeekOfMonth(d,selectedDate);
    if(filterMode==="bulanan")  return d.getFullYear()===selectedDate.getFullYear()&&d.getMonth()===selectedDate.getMonth();
    return d.getFullYear()===selectedDate.getFullYear();
  }

  const filteredItems = allItems.filter((d) => {
    const passFilter = isInFilter(d.tglMasuk);
    if (!passFilter) return false;

    if (!searchQuery.trim()) return true;

    const q = searchQuery.toLowerCase();
    return (
      d.kode.toLowerCase().includes(q) ||
      d.jenis.toLowerCase().includes(q) ||
      d.uraian.toLowerCase().includes(q) ||
      d.unit.toLowerCase().includes(q) ||
      d.penyebab.toLowerCase().includes(q) ||
      d.rencana.toLowerCase().includes(q) ||
      d.hasil.toLowerCase().includes(q)
    );
  });
  const totalAll        = filteredItems.length;
  const ditindakCount   = filteredItems.filter(d=>d.isSelesai).length;
  const menungguCount   = filteredItems.filter(d=>!d.isSelesai).length;

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / ITEMS_PER_PAGE));

  const paginatedItems = filteredItems.slice(
    (currentPage - 1) * ITEMS_PER_PAGE,
    currentPage * ITEMS_PER_PAGE
  );

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, filterMode, selectedDate]);

  const mingguSelected = getWeekOfMonth(selectedDate);
  const labelFilter:Record<FilterMode,string>={
    semua:"Semua Waktu", harian:fmtTgl(selectedDate.toISOString()),
    mingguan:`Minggu ${mingguSelected.weekNum} · ${mingguSelected.start.getDate()}–${mingguSelected.end.getDate()} ${BULAN_PANJANG[selectedDate.getMonth()]} ${selectedDate.getFullYear()}`,
    bulanan:`${BULAN_PANJANG[selectedDate.getMonth()]} ${selectedDate.getFullYear()}`,
    tahunan:`Tahun ${selectedDate.getFullYear()}`,
  };

  function statusFor(item: DisplayItem) {
    const { butuhAksiStaf } = labelStatusLengkap(item.statusBoxing, item.statusReview, item.approvalStaf);

    let label: string, cls: string, Icon: typeof CheckCircle2;
    if (item.isSelesai) {
      label = "Ditindaklanjuti";
      cls = "bg-green-100 text-green-700";
      Icon = CheckCircle2;
    } else {
      label = "Menunggu / Proses";
      cls = "bg-yellow-100 text-yellow-700";
      Icon = Clock;
    }
    const statusInfo = { label, cls, Icon, butuhAksiStaf };
    return { statusInfo };
  }

  if(loading) return(
    <div className="w-full border-2 border-black bg-white p-10 text-center text-sm text-gray-400 italic">
      Memuat data rekapitulasi…
    </div>
  );

  return(
    <div className="w-full space-y-4 px-3">
      {selectedImage && (
        <ImageModal src={selectedImage} onClose={() => setSelectedImage(null)} />
      )}

      {error && (
        <p className="text-red-500 text-xs font-bold px-3 py-2 bg-red-50 border border-red-200 rounded">❌ {error}</p>
      )}

      <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
        {(["harian","mingguan","bulanan","tahunan","semua"] as FilterMode[]).map(mode=>{
          const emojiMap: Record<FilterMode, string> = {
            semua: "📋", harian: "📅", mingguan: "🗓️", bulanan: "📆", tahunan: "🗃️",
          };
          const labelMap: Record<FilterMode, string> = {
            semua: "Semua", harian: "Harian", mingguan: "Mingguan", bulanan: "Bulanan", tahunan: "Tahunan",
          };
          return (
            <button key={mode} onClick={()=>{ setFilterMode(mode); setCalendarResetKey(k=>k+1); }}
              className={`shrink-0 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition-all inline-flex items-center gap-1.5
                ${filterMode===mode?"bg-dark-header text-white border-dark-header shadow":"bg-white text-gray-600 border-gray-300 hover:bg-gray-50"}`}>
              <span>{emojiMap[mode]}</span>
              {labelMap[mode]}
            </button>
          );
        })}
      </div>

      <button
        onClick={()=>setShowPicker(v=>!v)}
        className="sm:hidden w-full flex items-center justify-between px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs font-semibold text-gray-600 shadow-sm"
      >
        <span>📅 {showPicker ? "Sembunyikan Kalender & Filter" : "Kalender & Filter Periode"}</span>
        <span>{showPicker ? "▲" : "▼"}</span>
      </button>

      <div className="flex flex-col sm:flex-row gap-4">
        <div className={`${showPicker ? "block" : "hidden"} sm:block sm:w-56 md:w-60 shrink-0 space-y-3`}>
          {filterMode === "harian" && (
            <DailyPicker selectedDate={selectedDate} onChange={(d)=>setSelectedDate(d)} />
          )}
          {filterMode === "mingguan" && (
            <WeeklyPicker selectedDate={selectedDate} onChange={(d)=>setSelectedDate(d)} />
          )}
          {filterMode === "bulanan" && (
            <MonthYearPicker selectedDate={selectedDate} onChange={(d)=>setSelectedDate(d)} />
          )}
          {filterMode === "tahunan" && (
            <div className="flex items-center gap-2">
              <YearPicker selectedDate={selectedDate} onChange={(d)=>setSelectedDate(d)} />
              {loadingArsip && (
                <span className="text-[10px] text-gray-400 inline-flex items-center gap-1">
                  <span className="w-3 h-3 border-2 border-gray-300 border-t-transparent rounded-full animate-spin" />
                  Memuat arsip...
                </span>
              )}
            </div>
          )}
          <MiniCalendar
            key={calendarResetKey}
            selectedDate={selectedDate}
            onSelectDate={(d)=>{setSelectedDate(d);setFilterMode("harian");}}
            highlightedDates={highlightedDates}
          />
        </div>

        <div className="flex-1 min-w-0 space-y-3">
          <div className="bg-white border border-gray-200 rounded-xl p-3 sm:p-4 shadow-sm">
            <p className="text-[11px] font-bold text-gray-500 uppercase mb-3">📋 Rekap Status Tindak Lanjut</p>
            <table className="w-full text-[10px] border-collapse">
              <thead>
                <tr className="bg-dark-header text-white">
                  <th className="p-2 text-left border border-[#3a4d5e]">Status</th>
                  <th className="p-2 text-center border border-[#3a4d5e]">Jumlah</th>
                  <th className="p-2 text-center border border-[#3a4d5e]">Persentase</th>
                </tr>
              </thead>
              <tbody>
                {[
                  {label:"✅ Ditindaklanjuti",count:ditindakCount,cls:"bg-green-50 text-green-800"},
                  {label:"⏳ Menunggu / Proses",count:menungguCount,cls:"bg-yellow-50 text-yellow-800"},
                  {label:"📂 Total",count:totalAll,cls:"bg-gray-50 text-gray-800 font-bold"},
                ].map(r=>(
                  <tr key={r.label} className={r.cls}>
                    <td className="p-2 border border-gray-200">{r.label}</td>
                    <td className="p-2 border border-gray-200 text-center font-bold text-sm">{r.count}</td>
                    <td className="p-2 border border-gray-200 text-center">
                      {totalAll>0?`${((r.count/totalAll)*100).toFixed(1)}%`:"—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* ✅ Toolbar Export — bagian ini saja yang Lucide */}
      <div className="bg-white border border-gray-200 rounded-xl p-3 shadow-sm flex flex-wrap gap-2 items-center">
        <span className="text-[10px] text-gray-500 uppercase tracking-wide font-bold w-full sm:w-auto inline-flex items-center gap-1">
          <Download size={12} /> Export:
        </span>
        
        <button
          onClick={async ()=>{
            setExportingExcelLoading(true);
            try{
              const filteredRekap = rekapData.filter(d=>isInFilter(d.created_at??null));
              const idsSelesai = new Set(rekapData.map(d=>d.id_boxing));
              const filteredDipantau = prosesData.filter(p=>!idsSelesai.has(p.id_boxing)&&isInFilter(p.created_at??null));

              // Arsip HANYA untuk tahun yang dituju (tahun dari tanggal yang dipilih; mode "Semua" → tahun berjalan).
              // Arsip tahun lain (mis. 2025) baru ikut ke Excel kalau tahun itu yang dipilih.
              const semua = filterMode === "semua";
              const tahunFilter = semua ? undefined : selectedDate.getFullYear();
              const tahunArsip  = tahunFilter ?? new Date().getFullYear();
              const bulanFilter = (filterMode === "bulanan" || filterMode === "mingguan" || filterMode === "harian")
                ? selectedDate.getMonth() + 1 : undefined;

              let arsipExport: ArsipItem[] = [];
              try {
                const arsipRes = await stafApi.getArsipRekap(tahunArsip, bulanFilter);
                arsipExport = (arsipRes.data ?? []).filter((a: ArsipItem) => Number(a.tahun) === tahunArsip);
              } catch { /* nonfatal */ }

              // harian/mingguan: backend hanya menyaring per bulan → saring lagi per hari/minggu di sini
              if (filterMode === "harian" || filterMode === "mingguan") {
                arsipExport = arsipExport.filter((a) => {
                  const dt = parseTglArsip(a.tgl_masuk);
                  return !dt || isInFilter(dt.toISOString());
                });
              }

              const labelPeriode = semua ? undefined : labelFilter[filterMode];
              // Laporan yang belum diproses (masih di menu "Laporan Masuk") → kolom "Tidak Ditindaklanjuti"
              let laporanMasuk: LaporanMasukItem[] = [];
              try {
                const masukRes = await stafApi.getLaporanMasuk();
                laporanMasuk = (masukRes.data ?? []).filter((m: LaporanMasukItem) => isInFilter(m.created_at ?? null));
              } catch { /* nonfatal */ }

              await exportExcel(filteredRekap, filteredDipantau, arsipExport, tahunFilter, labelPeriode, laporanMasuk);
            } finally {
              setTimeout(()=>setExportingExcelLoading(false),1200);
            }
          }}
          disabled={exportingExcelLoading||filteredItems.length===0}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-green-700 hover:bg-green-800 disabled:bg-green-300 text-white text-[10px] font-bold rounded transition-all">
          {exportingExcelLoading ? (
            <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin"/>
          ) : (
            <FileSpreadsheet size={12} />
          )}
          Excel
        </button>

        <ArsipDataManager onDeleteSuccess={handleArsipDeleted} />

        <span className="text-[9px] text-gray-400">PDF:</span>
        {(["harian","mingguan","bulanan","tahunan"] as PdfKategori[]).map(kat=>(
          <button key={kat}
            onClick={async ()=>{
              // ✅ FIX: buka jendela cetak SEKARANG (sinkron, sebelum await) supaya tidak diblokir popup-blocker
              const jendela = bukaJendelaCetak();
              setExportingPDF(kat);
              try{
                let arsipForPdf: ArsipItem[] = [];
                try{
                  const tahunFilter = selectedDate.getFullYear();
                  const bulanFilter = kat === "tahunan" ? undefined : selectedDate.getMonth() + 1;
                  const arsipRes = await stafApi.getArsipRekap(tahunFilter, bulanFilter);
                  arsipForPdf = arsipRes.data ?? [];
                }catch{ /* nonfatal */ }
                await exportPDFRekap(rekapData,prosesData,kat,selectedDate,kaP4M,arsipForPdf,jendela);
              } finally {
                setExportingPDF(null);
              }
            }}
            disabled={exportingPDF===kat}
            className="inline-flex items-center gap-1 px-3 py-1.5 bg-red-600 hover:bg-red-700 disabled:bg-red-300 text-white text-[10px] font-bold rounded transition-all">
            {exportingPDF===kat ? (
              <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin"/>
            ) : (
              <FileText size={12} />
            )}
            {kat.charAt(0).toUpperCase()+kat.slice(1)}
          </button>
        ))}

        <div className="ml-auto flex items-center gap-3">
          <div className="w-full sm:w-56">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari kode, uraian, unit..."
              className="w-full px-3 py-1.5 text-xs bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-dark-header/30 text-gray-800 placeholder-gray-400"
            />
          </div>

          <span className="text-[9px] text-gray-400 italic whitespace-nowrap hidden sm:block">
            {filteredItems.length} laporan · {labelFilter[filterMode]}
          </span>
        </div>
      </div>

      {/* Tabel — DESKTOP */}
      <div className="hidden md:block w-full border-2 border-black bg-white overflow-x-auto text-xs">
        <div className="flex min-w-175 font-bold uppercase bg-gray-50 border-b-2 border-black text-center text-[10px]">
          <div className="w-10 border-r-2 border-black p-2 align-top">No</div>
          <div className="w-78 border-r-2 border-black p-2 align-top">Uraian Ketidaksesuaian</div>
          <div className="w-50 border-r-2 border-black p-2 align-top">Penyebab</div>
          <div className="w-50 border-r-2 border-black p-2 align-top">Rencana</div>
          <div className="w-28 border-r-2 border-black p-2 align-top">Status</div>
          <div className="w-78 border-r-2 border-black p-2 align-top">Hasil Tindak Lanjut</div>
          <div className="w-24 p-2 align-top">Status Proses</div>
        </div>
        {filteredItems.length===0?(
          <div className="flex p-8 justify-center border-t-2 border-black">
            <p className="text-gray-400 italic text-sm inline-flex items-center gap-2">
              <Inbox size={16} /> Tidak ada data untuk periode ini.
            </p>
          </div>
        ):(
          paginatedItems.map((item,index)=>{
            const { statusInfo } = statusFor(item);
            return (
              <div key={`d-${item.id_boxing}-${index}`} className="flex min-w-175 border-t-2 border-black text-[11px]">
                <div className="w-10 border-r-2 border-black p-3 flex items-start justify-center pt-6">
                  <span className="font-bold text-sm">{(currentPage - 1) * ITEMS_PER_PAGE + index + 1}</span>
                </div>
                <div className="w-78 border-r-2 border-black p-3 align-top">
                  <p className="text-[9px] text-gray-400 italic mb-1">{item.kode}{item.unit!=="—"&&` · ${item.unit}`}</p>
                  <div className="border border-gray-400 p-2 min-h-20 text-[10px] leading-relaxed text-justify whitespace-pre-wrap wrap-break-words">
                    {item.uraian}
                  </div>
                  {item.lampiranLaporan && (
                    <button
                      type="button"
                      onClick={() => setSelectedImage(getImageUrl(item.lampiranLaporan))}
                      className="mt-1 inline-flex items-center gap-1 text-[9px] text-blue-600 hover:underline"
                    >
                      <ImageIcon size={11} /> Lihat Gambar Awal
                    </button>
                  )}
                </div>
                <div className="w-50 border-r-2 border-black p-3 align-top">
                  <div className="text-gray-600 text-[10px] leading-relaxed text-justify whitespace-pre-wrap wrap-break-words">
                    {item.penyebab}
                  </div>
                </div>
                <div className="w-50 border-r-2 border-black p-3 align-top">
                  <div className="text-gray-600 text-[10px]">
                    <RencanaList rencana={item.rencana} textClass="text-[10px]" />
                    {item.tglRencana !== "—" && (
                      <span className="not-italic font-semibold text-gray-400 text-[9px] mt-1 inline-flex items-center gap-1">
                        <Calendar size={10} /> Direncanakan: {item.tglRencana}
                      </span>
                    )}
                  </div>
                </div>
                <div className="w-28 border-r-2 border-black p-3 flex items-start justify-center pt-6">
                  <span className={`text-[8px] font-bold text-center px-1.5 py-1 rounded leading-tight ${statusInfo.cls}`}>
                    {statusInfo.label}
                  </span>
                </div>
                <div className="w-78 border-r-2 border-black p-3 align-top">
                  <div className="border border-gray-400 p-2 min-h-20 text-gray-600 leading-relaxed text-justify whitespace-pre-wrap wrap-break-words">
                    {item.tglPelaksanaan!=="—"&&<span className="block font-bold not-italic text-gray-700 mb-1 text-[9px]">{item.tglPelaksanaan}</span>}
                    {item.hasil}
                  </div>
                  {item.lampiranHasil && (
                    <button
                      type="button"
                      onClick={() => setSelectedImage(getImageUrl(item.lampiranHasil))}
                      className="mt-1 inline-flex items-center gap-1 text-[9px] text-blue-600 hover:underline"
                    >
                      <ImageIcon size={11} /> Lihat Gambar Hasil
                    </button>
                  )}
                </div>
                <div className="w-24 p-3 flex flex-col items-center justify-start gap-1.5 pt-6">
                  {item.isSelesai ? (
                    <span className="text-[9px] text-green-600 italic text-center font-semibold">✓ Selesai</span>
                  ) : statusInfo.butuhAksiStaf ? (
                    <span className="text-[9px] text-blue-600 italic text-center font-semibold">⏳ Menunggu Tindakan Staf</span>
                  ) : (
                    <span className="text-[9px] text-gray-400 italic text-center">Menunggu proses</span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Tabel — MOBILE card */}
      <div className="md:hidden w-full border-2 border-black bg-white text-xs">
        <div className="border-b-2 border-black px-3 py-2 bg-gray-50 text-[10px] font-bold uppercase text-gray-500">
          Daftar Laporan · {filteredItems.length} item
        </div>
        {filteredItems.length===0 ? (
          <div className="p-8 text-center text-gray-400 italic">Tidak ada data untuk periode ini.</div>
        ) : (
          paginatedItems.map((item,index)=>{
            const { statusInfo } = statusFor(item);
            return (
              <div key={`m-${item.id_boxing}-${index}`} className="border-t-2 border-black p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <span className="text-[10px] font-bold text-gray-600">{(currentPage - 1) * ITEMS_PER_PAGE + index + 1}. {item.kode}</span>
                    {item.unit!=="—"&&<span className="text-[10px] text-gray-400 ml-1">· {item.unit}</span>}
                  </div>
                  <span className={`text-[9px] font-bold px-2 py-0.5 rounded ${statusInfo.cls}`}>{statusInfo.label}</span>
                </div>
                <div className="border border-gray-300 p-2 text-[11px] font-semibold bg-gray-50 rounded min-h-20 leading-relaxed text-justify whitespace-pre-wrap wrap-break-words">
                  {item.uraian}
                </div>
                {item.lampiranLaporan && (
                  <button
                    type="button"
                    onClick={() => setSelectedImage(getImageUrl(item.lampiranLaporan))}
                    className="inline-flex items-center gap-1 text-[10px] text-blue-600 hover:underline"
                  >
                    <ImageIcon size={11} /> Lihat Gambar Awal
                  </button>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <p className="text-[9px] font-bold text-gray-400 uppercase mb-1">Penyebab</p>
                    <div className="text-[10px] text-gray-600 border border-gray-200 p-1.5 rounded min-h-10 leading-relaxed text-justify whitespace-pre-wrap wrap-break-words">
                      {item.penyebab}
                    </div>
                  </div>
                  <div>
                    <p className="text-[9px] font-bold text-gray-400 uppercase mb-1">Rencana</p>
                    <div className="text-[10px] text-gray-600 border border-gray-200 p-1.5 rounded min-h-10">
                      <RencanaList rencana={item.rencana} textClass="text-[10px]" />
                      {item.tglRencana !== "—" && (
                        <span className="not-italic font-semibold text-gray-400 text-[9px] mt-1 inline-flex items-center gap-1">
                          <Calendar size={10} /> {item.tglRencana}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div>
                  <p className="text-[9px] font-bold text-gray-400 uppercase mb-1">Hasil Tindak Lanjut</p>
                  <div className="border border-gray-200 p-2 text-[10px] text-gray-600 rounded min-h-16 leading-relaxed text-justify whitespace-pre-wrap wrap-break-words">
                    {item.tglPelaksanaan!=="—"&&<span className="block font-bold not-italic text-gray-700 mb-1">{item.tglPelaksanaan}</span>}
                    {item.hasil}
                  </div>
                  {item.lampiranHasil && (
                    <button
                      type="button"
                      onClick={() => setSelectedImage(getImageUrl(item.lampiranHasil))}
                      className="mt-1 inline-flex items-center gap-1 text-[10px] text-blue-600 hover:underline"
                    >
                      <ImageIcon size={11} /> Lihat Gambar Hasil
                    </button>
                  )}
                </div>
                <div>
                  {item.isSelesai ? (
                    <span className="text-[10px] text-green-600 italic font-semibold">✓ Selesai</span>
                  ) : statusInfo.butuhAksiStaf ? (
                    <span className="text-[10px] text-blue-600 italic font-semibold">⏳ Menunggu Tindakan Staf</span>
                  ) : (
                    <span className="text-[10px] text-gray-400 italic">Menunggu proses</span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* PAGINATION */}
      {filteredItems.length > ITEMS_PER_PAGE && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 py-3">
          <p className="text-[10px] text-gray-500">
            Menampilkan <span className="font-semibold text-gray-700">{(currentPage - 1) * ITEMS_PER_PAGE + 1}</span>
            {" - "}
            <span className="font-semibold text-gray-700">{Math.min(currentPage * ITEMS_PER_PAGE, filteredItems.length)}</span>
            {" dari "}
            <span className="font-semibold text-gray-700">{filteredItems.length}</span> laporan
          </p>

          <div className="flex items-center gap-1">
            <button
              onClick={() => setCurrentPage((page) => Math.max(1, page - 1))} disabled={currentPage === 1}
              className="px-2.5 py-1.5 text-[10px] font-semibold rounded border border-gray-300 bg-white text-gray-600 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed">
              ‹ Prev
            </button>

            {Array.from({ length: totalPages }, (_, i) => i + 1)
              .filter((page) => {
                if (totalPages <= 7) return true;
                if (page === 1 || page === totalPages) return true;
                return Math.abs(page - currentPage) <= 1;
              })
              .map((page, index, pages) => {
                const previousPage = pages[index - 1];
                return (
                  <div key={page} className="flex items-center gap-1">
                    {previousPage && page - previousPage > 1 && (
                      <span className="px-1 text-gray-400 text-[10px]">...</span>
                    )}
                    <button
                      onClick={() => setCurrentPage(page)}
                      className={`min-w-8 px-2.5 py-1.5 text-[10px] font-semibold rounded border transition-all ${
                        currentPage === page
                          ? "bg-dark-header text-white border-dark-header"
                          : "bg-white text-gray-600 border-gray-300 hover:bg-gray-50"
                      }`}
                    >
                      {page}
                    </button>
                  </div>
                );
              })}

            <button
              onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
              disabled={currentPage === totalPages}
              className="px-2.5 py-1.5 text-[10px] font-semibold rounded border border-gray-300 bg-white text-gray-600 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed">
              Next ›
            </button>
          </div>
        </div>
      )}
    </div>
  );
}