'use client';

import React, { useState, useEffect } from "react";
import { userApi } from "@/lib/api";
import { UNIT_GROUPS } from "@/lib/unitsUmum";
import {
  Edit,
  Trash2,
  Search,
  UserPlus,
  UserCheck,
  Users,
  Mail,
  Crown,
  Briefcase,
  UserCog,
  X,
} from "lucide-react";

interface User {
  id: number;
  name: string;
  email: string;
  role: "staff_p4m" | "kepala_unit" | "ka_p4m";
  nip: string;
  unit: string;
  grup_unit?: string | null;
  status: "active" | "inactive";
  lastLogin: string;
  createdAt: string;
  password?: string;
}

// Grup unit Kepala Unit: grup resmi, grup buatan admin (diambil dari akun yang
// sudah ada), dan "Unit Lainnya" (di sini admin bisa mengetik nama grup sendiri).
const GRUP_LAINNYA = "Unit Lainnya";
// Bertipe string[] (bukan union literal dari `as const`) supaya bisa dicek dengan
// nama grup bebas lewat .includes().
const GRUP_RESMI: string[] = UNIT_GROUPS.map((g) => g.grup);

export default function DataAkunPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedRoleFilter, setSelectedRoleFilter] = useState<string>("all");
  const [selectedStatus, setSelectedStatus] = useState<string>("all");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  // Nama grup yang diketik admin saat memilih "Unit Lainnya"
  const [grupBaru, setGrupBaru] = useState("");
  const [formData, setFormData] = useState<Partial<User>>({
    name: "",
    email: "",
    role: "staff_p4m",
    nip: "",
    unit: "",
    grup_unit: GRUP_LAINNYA,
    status: "active",
    password: "",
  });

  useEffect(() => {
    fetchUsers();
  }, []);

  const fetchUsers = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await userApi.getUsers();
      setUsers(data);
    } catch (error) {
      console.error("Gagal ambil data:", error);
      setError("Gagal memuat data akun. Pastikan backend berjalan.");
      setUsers([]);
    } finally {
      setLoading(false);
    }
  };

  const filteredUsers = users.filter((user) => {
    // FIX: pencarian sekarang juga mencakup Unit dan Grup Unit, supaya akun
    // bisa dicari lewat nama unitnya (mis. "Program Studi Teknik Informatika").
    const q = searchTerm.trim().toLowerCase();
    const matchesSearch =
      !q ||
      (user.name || "").toLowerCase().includes(q) ||
      (user.email || "").toLowerCase().includes(q) ||
      (user.nip || "").toLowerCase().includes(q) ||
      (user.unit || "").toLowerCase().includes(q) ||
      (user.grup_unit || "").toLowerCase().includes(q);
    const matchesRole = selectedRoleFilter === "all" || user.role === selectedRoleFilter;
    const matchesStatus = selectedStatus === "all" || user.status === selectedStatus;
    return matchesSearch && matchesRole && matchesStatus;
  });

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>
  ) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value,
    });
  };

  // Grup buatan admin yang sudah dipakai akun lain ikut jadi pilihan dropdown.
  const grupKustom = Array.from(
    new Set(
      users
        .map((u) => (u.grup_unit || "").trim())
        .filter((g) => g && g !== GRUP_LAINNYA && !GRUP_RESMI.includes(g))
    )
  );
  const pilihanGrup = [...GRUP_RESMI, ...grupKustom, GRUP_LAINNYA];

  // Grup yang dikirim ke backend: kalau "Unit Lainnya" dipilih dan admin
  // mengetik nama grup, pakai ketikan itu; kalau kosong tetap "Unit Lainnya".
  const grupFinal =
    (formData.grup_unit || GRUP_LAINNYA) === GRUP_LAINNYA
      ? grupBaru.trim() || GRUP_LAINNYA
      : formData.grup_unit;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!selectedUser && !formData.password) {
      alert("Password wajib diisi untuk akun baru!");
      return;
    }

    try {
      if (selectedUser) {
        await userApi.updateUser(selectedUser.id, {
          name: formData.name,
          email: formData.email,
          role: formData.role,
          nip: formData.nip,
          unit: formData.role === "kepala_unit" ? formData.unit : undefined,
          grup_unit: formData.role === "kepala_unit" ? grupFinal || undefined : undefined,
          status: formData.status,
          password: formData.password || undefined,
        });
      } else {
        await userApi.createUser({
          name: formData.name || "",
          email: formData.email || "",
          password: formData.password || "",
          role: formData.role || "staff_p4m",
          nip: formData.nip,
          unit: formData.role === "kepala_unit" ? formData.unit : undefined,
          grup_unit:
            formData.role === "kepala_unit" ? grupFinal || GRUP_LAINNYA : undefined,
          status: formData.status,
        });
      }
      fetchUsers();
      closeModal();
    } catch (error) {
      console.error("Error:", error);
      alert(
        `Gagal menyimpan data: ${
          error instanceof Error ? error.message : "Silakan coba lagi"
        }`
      );
    }
  };

  const handleDelete = async () => {
    if (!selectedUser) return;
    try {
      await userApi.deleteUser(selectedUser.id);
      setUsers(users.filter((user) => user.id !== selectedUser.id));
      setIsDeleteModalOpen(false);
      setSelectedUser(null);
    } catch (error) {
      console.error("Error:", error);
      alert("Gagal menghapus akun. Silakan coba lagi.");
    }
  };

  const openEditModal = (user: User) => {
    setSelectedUser(user);
    setGrupBaru("");
    setFormData({ ...user, password: "" });
    setIsModalOpen(true);
  };

  const openAddModal = () => {
    setSelectedUser(null);
    setGrupBaru("");
    setFormData({
      name: "",
      email: "",
      role: "staff_p4m",
      nip: "",
      unit: "",
      grup_unit: GRUP_LAINNYA,
      status: "active",
      password: "",
    });
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setSelectedUser(null);
  };

  const stats = {
    total: users.length,
    staffP4M: users.filter((u) => u.role === "staff_p4m").length,
    kepalaUnit: users.filter((u) => u.role === "kepala_unit").length,
    kaP4M: users.filter((u) => u.role === "ka_p4m").length,
    active: users.filter((u) => u.status === "active").length,
  };

  const getRoleIcon = (role: string) => {
    switch (role) {
      case "staff_p4m":
        return <Briefcase size={16} />;
      case "kepala_unit":
        return <UserCog size={16} />;
      case "ka_p4m":
        return <Crown size={16} />;
      default:
        return <Users size={16} />;
    }
  };

  const getRoleLabel = (role: string) => {
    switch (role) {
      case "staff_p4m":
        return "Staff P4M";
      case "kepala_unit":
        return "Kepala Unit";
      case "ka_p4m":
        return "KA-P4M";
      default:
        return role;
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-125">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-blue-400 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-blue-500">Memuat data akun...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center h-125">
        <div className="text-center p-6 bg-rose-50 rounded-xl max-w-md border border-rose-200">
          <p className="text-rose-600 font-semibold mb-2">⚠️ {error}</p>
          <button
            onClick={fetchUsers}
            className="mt-4 px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600"
          >
            Coba Lagi
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="p-6 bg-amber-50/30 min-h-screen">
        {/* Header */}
        <div className="mb-6">
          <h2 className="text-2xl font-bold text-gray-800 mb-2">
            Kelola Akun Pengguna
          </h2>
          <p className="text-gray-500">
            Kelola akun untuk Staff P4M, Kepala Unit, dan KA-P4M yang mengakses sistem
          </p>
        </div>

        {/* Statistik Cards — 5 warna berbeda, pastel */}
        <div className="grid grid-cols-1 md:grid-cols-5 gap-4 mb-6">
          <div
            className="bg-linear-to-r from-blue-400 to-blue-500 rounded-xl p-4 text-white cursor-pointer hover:shadow-lg hover:shadow-blue-200 transition"
            onClick={() => setSelectedRoleFilter("all")}
          >
            <div className="flex justify-between items-start">
              <div>
                <p className="text-blue-50 text-sm">Seluruh Akun</p>
                <p className="text-3xl font-bold">{stats.total}</p>
              </div>
              <Users size={32} className="text-blue-100" />
            </div>
          </div>

          <div
            className="bg-linear-to-r from-emerald-400 to-emerald-500 rounded-xl p-4 text-white cursor-pointer hover:shadow-lg hover:shadow-emerald-200 transition"
            onClick={() => setSelectedRoleFilter("staff_p4m")}
          >
            <div className="flex justify-between items-start">
              <div>
                <p className="text-emerald-50 text-sm">Staff P4M</p>
                <p className="text-3xl font-bold">{stats.staffP4M}</p>
              </div>
              <Briefcase size={32} className="text-emerald-100" />
            </div>
          </div>

          <div
            className="bg-linear-to-r from-violet-400 to-violet-500 rounded-xl p-4 text-white cursor-pointer hover:shadow-lg hover:shadow-violet-200 transition"
            onClick={() => setSelectedRoleFilter("kepala_unit")}
          >
            <div className="flex justify-between items-start">
              <div>
                <p className="text-violet-50 text-sm">Kepala Unit</p>
                <p className="text-3xl font-bold">{stats.kepalaUnit}</p>
              </div>
              <UserCog size={32} className="text-violet-100" />
            </div>
          </div>

          <div
            className="bg-linear-to-r from-pink-400 to-pink-500 rounded-xl p-4 text-white cursor-pointer hover:shadow-lg hover:shadow-pink-200 transition"
            onClick={() => setSelectedRoleFilter("ka_p4m")}
          >
            <div className="flex justify-between items-start">
              <div>
                <p className="text-pink-50 text-sm">KA-P4M</p>
                <p className="text-3xl font-bold">{stats.kaP4M}</p>
              </div>
              <Crown size={32} className="text-pink-100" />
            </div>
          </div>

          <div className="bg-linear-to-r from-amber-400 to-amber-500 rounded-xl p-4 text-white shadow-amber-200">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-amber-50 text-sm">Aktif</p>
                <p className="text-3xl font-bold">{stats.active}</p>
              </div>
              <UserCheck size={32} className="text-amber-100" />
            </div>
          </div>
        </div>

        {/* Filter dan Search */}
        <div className="flex flex-wrap gap-4 mb-6">
          <div className="flex-1 min-w-50px">
            <div className="relative">
              <Search
                className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400"
                size={18}
              />
              <input
                type="text"
                placeholder="Cari nama, email, NIP, atau unit..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-4 py-2 border border-gray-200 rounded-lg bg-white text-gray-700 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-300"
              />
            </div>
          </div>
          <select
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            className="px-4 py-2 border border-gray-200 rounded-lg bg-white text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-300"
          >
            <option value="all">Semua Status</option>
            <option value="active">Aktif</option>
            <option value="inactive">Tidak Aktif</option>
          </select>
          <button
            onClick={openAddModal}
            className="flex items-center gap-2 px-4 py-2 bg-linear-to-r from-blue-400 to-blue-500 text-white rounded-lg hover:from-blue-500 hover:to-blue-600 transition-all shadow-md shadow-blue-200"
          >
            <UserPlus size={18} />
            Tambah Akun
          </button>
        </div>

        {/* Tabel */}
        <div className="overflow-x-auto bg-white rounded-xl shadow-md shadow-amber-100 border border-gray-100">
          <table className="w-full">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                  Nama / Kontak
                </th>
                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                  Role
                </th>
                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                  NIP
                </th>
                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                  Unit
                </th>
                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                  Status
                </th>
                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                  Last Login
                </th>
                <th className="px-6 py-3 text-right text-xs font-semibold text-gray-600 uppercase tracking-wider">
                  Aksi
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredUsers.map((user) => (
                <tr
                  key={user.id}
                  className="hover:bg-blue-50/40 transition duration-150"
                >
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-linear-to-r from-blue-400 to-blue-500 flex items-center justify-center text-white font-semibold shadow-md shadow-blue-200">
                        {user.name.charAt(0)}
                      </div>
                      <div>
                        <p className="font-medium text-gray-800">
                          {user.name}
                        </p>
                        <p className="text-sm text-gray-400 flex items-center gap-1">
                          <Mail size={12} className="text-gray-300" /> {user.email}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <span
                      className={`inline-flex items-center gap-1 px-3 py-1 text-xs rounded-full font-medium border ${
                        user.role === "staff_p4m"
                          ? "bg-emerald-50 text-emerald-600 border-emerald-200"
                          : user.role === "kepala_unit"
                          ? "bg-violet-50 text-violet-600 border-violet-200"
                          : "bg-pink-50 text-pink-600 border-pink-200"
                      }`}
                    >
                      {getRoleIcon(user.role)}
                      {getRoleLabel(user.role)}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600">{user.nip}</td>
                  <td className="px-6 py-4 text-sm text-gray-600">{user.unit}</td>
                  <td className="px-6 py-4">
                    <span
                      className={`inline-block whitespace-nowrap px-3 py-1 text-xs rounded-full font-medium border ${
                        user.status === "active"
                          ? "bg-emerald-50 text-emerald-600 border-emerald-200"
                          : "bg-rose-50 text-rose-600 border-rose-200"
                      }`}
                    >
                      {user.status === "active" ? "Aktif" : "Tidak Aktif"}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-400">
                    {user.lastLogin}
                  </td>
                  <td className="px-6 py-4 text-right">
                    <div className="flex justify-end gap-1">
                      <button
                        onClick={() => openEditModal(user)}
                        className="p-2 text-blue-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-all duration-200"
                        title="Edit"
                      >
                        <Edit size={16} />
                      </button>
                      <button
                        onClick={() => {
                          setSelectedUser(user);
                          setIsDeleteModalOpen(true);
                        }}
                        className="p-2 text-rose-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-all duration-200"
                        title="Hapus"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredUsers.length === 0 && (
            <div className="text-center py-12 text-gray-400">
              Tidak ada data akun yang ditemukan
            </div>
          )}
        </div>
      </div>

      {/* Modal Tambah/Edit Akun */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-gray-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto border border-gray-100">
            <div className="sticky top-0 bg-linear-to-r from-blue-400 to-blue-500 border-b border-blue-300 px-6 py-4 flex items-center justify-between rounded-t-2xl">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-white/20 text-white">
                  {selectedUser ? <Edit size={20} /> : <UserPlus size={20} />}
                </div>
                <h3 className="text-xl font-semibold text-white">
                  {selectedUser ? "Edit Akun" : "Tambah Akun Baru"}
                </h3>
              </div>
              <button
                onClick={closeModal}
                className="p-2 hover:bg-white/20 rounded-lg transition-colors text-white"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="col-span-2">
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Nama Lengkap <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    name="name"
                    value={formData.name || ""}
                    onChange={handleInputChange}
                    required
                    placeholder="Masukkan nama lengkap"
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg bg-white text-gray-700 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-300"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Email <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="email"
                    name="email"
                    value={formData.email || ""}
                    onChange={handleInputChange}
                    required
                    placeholder="Masukkan alamat email"
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg bg-white text-gray-700 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-300"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Role <span className="text-rose-400">*</span>
                  </label>
                  <select
                    name="role"
                    value={formData.role || "staff_p4m"}
                    onChange={handleInputChange}
                    required
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg bg-white text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-300"
                  >
                    <option value="staff_p4m">Staff P4M</option>
                    <option value="kepala_unit">Kepala Unit</option>
                    <option value="ka_p4m">KA-P4M</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Status <span className="text-rose-400">*</span>
                  </label>
                  <select
                    name="status"
                    value={formData.status || "active"}
                    onChange={handleInputChange}
                    required
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg bg-white text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-300"
                  >
                    <option value="active">Aktif</option>
                    <option value="inactive">Tidak Aktif</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    NIP <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    name="nip"
                    value={formData.nip || ""}
                    onChange={handleInputChange}
                    required
                    placeholder="Masukkan NIP"
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg bg-white text-gray-700 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-300"
                  />
                </div>
                {/* FIX: Unit hanya relevan untuk Kepala Unit, jadi hanya tampil &
                    wajib diisi untuk role itu. */}
                {formData.role === "kepala_unit" && (
                  <div className="col-span-2">
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Unit <span className="text-rose-400">*</span>
                    </label>
                    <input
                      type="text"
                      name="unit"
                      value={formData.unit || ""}
                      onChange={handleInputChange}
                      required
                      placeholder="Masukkan unit kerja"
                      className="w-full px-4 py-2 border border-gray-200 rounded-lg bg-white text-gray-700 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-300"
                    />
                  </div>
                )}
                {/* FIX: Grup Unit selalu tampil (juga di Tambah Akun). Aktif hanya
                    untuk role Kepala Unit; role lain tampil nonaktif + keterangan. */}
                {(() => {
                  const isKepalaUnit = formData.role === "kepala_unit";
                  return (
                  <div className="col-span-2">
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Grup Unit
                      {!isKepalaUnit && (
                        <span className="text-sm text-gray-400 ml-2">
                          (Pilih role Kepala Unit untuk mengaktifkan)
                        </span>
                      )}
                    </label>
                    <select
                      name="grup_unit"
                      value={formData.grup_unit || GRUP_LAINNYA}
                      onChange={handleInputChange}
                      disabled={!isKepalaUnit}
                      className="w-full px-4 py-2 border border-gray-200 rounded-lg bg-white text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-300 disabled:bg-gray-50 disabled:text-gray-400 disabled:cursor-not-allowed"
                    >
                      {pilihanGrup.map((grup) => (
                        <option key={grup} value={grup}>
                          {grup}
                        </option>
                      ))}
                    </select>
                    {isKepalaUnit && (formData.grup_unit || GRUP_LAINNYA) === GRUP_LAINNYA && (
                      <input
                        type="text"
                        value={grupBaru}
                        onChange={(e) => setGrupBaru(e.target.value)}
                        maxLength={100}
                        placeholder='Ketik nama grup sendiri, mis. "Jurusan Akuntansi"'
                        className="mt-2 w-full px-4 py-2 border border-gray-200 rounded-lg bg-white text-gray-700 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-300"
                      />
                    )}
                    <p className="mt-1 text-xs text-gray-400">
                      Menentukan posisi unit di daftar &quot;Unit yang dituju&quot; pada Laporan
                      Masuk. Pilih &quot;Unit Lainnya&quot; lalu ketik nama grup untuk membuat
                      grup baru, atau kosongkan agar tetap di Unit Lainnya. Berlaku untuk unit
                      baru, atau untuk memindahkan grup unit (juga unit yang sudah terdaftar)
                      jika grup di sini Anda ubah.
                    </p>
                  </div>
                  );
                })()}
                <div className="col-span-2">
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Password {!selectedUser && <span className="text-rose-400">*</span>}
                    {selectedUser && (
                      <span className="text-sm text-gray-400 ml-2">
                        (Kosongkan jika tidak diubah)
                      </span>
                    )}
                  </label>
                  <input
                    type="password"
                    name="password"
                    value={formData.password || ""}
                    onChange={handleInputChange}
                    required={!selectedUser}
                    placeholder={
                      selectedUser
                        ? "Masukkan password baru (opsional)"
                        : "Masukkan password"
                    }
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg bg-white text-gray-700 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-300"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-100">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-6 py-2 border border-gray-200 rounded-lg text-gray-600 hover:bg-gray-50 transition-colors"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-6 py-2 bg-linear-to-r from-blue-400 to-blue-500 text-white rounded-lg hover:from-blue-500 hover:to-blue-600 transition-colors shadow-md shadow-blue-200 flex items-center gap-2"
                >
                  {selectedUser ? <Edit size={18} /> : <UserPlus size={18} />}
                  {selectedUser ? "Simpan Perubahan" : "Tambah Akun"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus */}
      {isDeleteModalOpen && selectedUser && (
        <div className="fixed inset-0 bg-gray-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md border border-gray-100">
            <div className="p-6">
              <div className="flex items-center justify-center mb-4">
                <div className="p-3 bg-rose-50 rounded-full">
                  <Trash2 size={32} className="text-rose-500" />
                </div>
              </div>
              <h3 className="text-xl font-semibold text-center text-gray-800 mb-2">
                Konfirmasi Hapus Akun
              </h3>
              <p className="text-center text-gray-500 mb-6">
                Apakah Anda yakin ingin menghapus akun <br />
                <span className="font-semibold text-gray-700">
                  {selectedUser.name}
                </span>
                ?
                <br />
                <span className="text-sm text-rose-400">
                  Tindakan ini tidak dapat dibatalkan!
                </span>
              </p>
              <div className="flex items-center justify-center gap-3">
                <button
                  onClick={() => {
                    setIsDeleteModalOpen(false);
                    setSelectedUser(null);
                  }}
                  className="px-6 py-2 border border-gray-200 rounded-lg text-gray-600 hover:bg-gray-50 transition-colors"
                >
                  Batal
                </button>
                <button
                  onClick={handleDelete}
                  className="px-6 py-2 bg-linear-to-r from-rose-400 to-rose-500 text-white rounded-lg hover:from-rose-500 hover:to-rose-600 transition-colors shadow-md shadow-rose-200 flex items-center gap-2"
                >
                  <Trash2 size={18} />
                  Hapus Akun
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}