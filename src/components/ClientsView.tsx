import { useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ClientRecord, ClientStatus, InternetPlan } from '../types';
import {
  CLIENT_STATUS_LABELS,
  addOneMonth,
  computeClientStatus,
  formatDateShort,
  formatUsd,
  todayIso,
} from '../lib/format';
import {
  batchImportClients,
  removeClient,
  saveClient,
} from '../lib/dataService';
import {
  type ClientImportResult,
  downloadClientsTemplateExcel,
  exportClientsToExcel,
  parseClientsExcelFile,
} from '../lib/excel';
import { exportClientsToPdf } from '../lib/pdf';

interface ClientsViewProps {
  clients: ClientRecord[];
  plans: InternetPlan[];
  userUid: string;
  onReload: () => Promise<void>;
  showImportModal: boolean;
  setShowImportModal: (open: boolean) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

const PAGE_SIZE = 25;

export function ClientsView({
  clients,
  plans,
  userUid,
  onReload,
  showImportModal,
  setShowImportModal,
  onNotify,
}: ClientsViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'todos' | ClientStatus>('todos');
  const [planFilter, setPlanFilter] = useState<string>('todos');
  const [page, setPage] = useState(1);

  const [editing, setEditing] = useState<ClientRecord | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ClientRecord | null>(null);

  // Client form state
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    cedula: '',
    address: '',
    zone: '',
    phone: '',
    email: '',
    planName: plans[0]?.name || 'Fibra Hogar 200 Mbps',
    planSpeedMbps: plans[0]?.speedMbps || 200,
    monthlyFeeUsd: plans[0]?.monthlyFeeUsd || 25,
    installationDate: todayIso(),
    cutoffDate: addOneMonth(todayIso()),
    status: 'activo' as ClientStatus,
  });

  // Excel import state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importFileName, setImportFileName] = useState('');
  const [importResult, setImportResult] = useState<ClientImportResult | null>(null);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState({ done: 0, total: 0 });

  const planOptions = useMemo(() => {
    const names = new Set<string>(plans.map((p) => p.name));
    clients.forEach((c) => c.planName && names.add(c.planName));
    return Array.from(names);
  }, [plans, clients]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return clients.filter((c) => {
      if (statusFilter !== 'todos' && c.status !== statusFilter) return false;
      if (planFilter !== 'todos' && c.planName !== planFilter) return false;
      if (!q) return true;
      return (
        c.firstName.toLowerCase().includes(q) ||
        c.lastName.toLowerCase().includes(q) ||
        `${c.firstName} ${c.lastName}`.toLowerCase().includes(q) ||
        c.cedula.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.address.toLowerCase().includes(q) ||
        (c.zone || '').toLowerCase().includes(q)
      );
    });
  }, [clients, searchTerm, statusFilter, planFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const openNewForm = () => {
    const defaultPlan = plans[0] || { name: 'Fibra Familia 200 Mbps', speedMbps: 200, monthlyFeeUsd: 25 };
    const inst = todayIso();
    setEditing(null);
    setForm({
      firstName: '',
      lastName: '',
      cedula: '',
      address: '',
      zone: '',
      phone: '',
      email: '',
      planName: defaultPlan.name,
      planSpeedMbps: defaultPlan.speedMbps,
      monthlyFeeUsd: defaultPlan.monthlyFeeUsd,
      installationDate: inst,
      cutoffDate: addOneMonth(inst),
      status: 'activo',
    });
    setShowForm(true);
  };

  const openEditForm = (client: ClientRecord) => {
    setEditing(client);
    setForm({
      firstName: client.firstName,
      lastName: client.lastName,
      cedula: client.cedula,
      address: client.address,
      zone: client.zone || '',
      phone: client.phone,
      email: client.email || '',
      planName: client.planName,
      planSpeedMbps: client.planSpeedMbps || 0,
      monthlyFeeUsd: client.monthlyFeeUsd,
      installationDate: client.installationDate,
      cutoffDate: client.cutoffDate,
      status: client.status,
    });
    setShowForm(true);
  };

  const handlePlanSelect = (planName: string) => {
    const found = plans.find((p) => p.name === planName);
    if (found) {
      setForm((prev) => ({
        ...prev,
        planName: found.name,
        planSpeedMbps: found.speedMbps,
        monthlyFeeUsd: found.monthlyFeeUsd,
      }));
    } else {
      setForm((prev) => ({ ...prev, planName }));
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.firstName.trim() || !form.lastName.trim() || form.cedula.trim().length < 4) {
      onNotify('Completa nombre, apellido y cédula válida.', 'err');
      return;
    }
    setSaving(true);
    try {
      await saveClient(
        {
          ...form,
          lastPaymentDate: editing?.lastPaymentDate || '',
          status: form.status || computeClientStatus(form.cutoffDate),
        },
        userUid,
        editing?.id
      );
      setShowForm(false);
      await onReload();
      onNotify(editing ? 'Cliente actualizado correctamente.' : 'Cliente registrado con éxito.');
    } catch {
      onNotify('No se pudo guardar el cliente.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await removeClient(deleteTarget.id);
      setDeleteTarget(null);
      await onReload();
      onNotify('Cliente eliminado del padrón.');
    } catch {
      onNotify('No se pudo eliminar el cliente.', 'err');
    }
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setImportFileName(file.name);
    const existingCedulas = new Set(
      clients.map((c) => c.cedula.toUpperCase().replace(/[^A-Z0-9]/g, ''))
    );
    try {
      const parsed = await parseClientsExcelFile(file, plans, existingCedulas);
      setImportResult(parsed);
    } catch {
      onNotify('Error leyendo el archivo Excel. Verifica el formato.', 'err');
    }
  };

  const handleCommitImport = async () => {
    if (!importResult || importResult.valid.length === 0) return;
    setImporting(true);
    setImportProgress({ done: 0, total: importResult.valid.length });
    try {
      const count = await batchImportClients(importResult.valid, userUid, (done, total) => {
        setImportProgress({ done, total });
      });
      await onReload();
      setImportResult(null);
      setImportFileName('');
      setShowImportModal(false);
      onNotify(`Se importaron ${count.toLocaleString('es-VE')} clientes correctamente.`);
    } catch {
      onNotify('Ocurrió un error al importar el lote de clientes.', 'err');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPage(1);
              }}
              placeholder="Buscar nombre, cédula, teléfono o zona..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F9C]/20 focus:border-[#0B4F9C]"
            />
          </div>

          <select
            value={planFilter}
            onChange={(e) => {
              setPlanFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0B4F9C]/20"
            aria-label="Filtrar por plan"
          >
            <option value="todos">Todos los planes</option>
            {planOptions.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => exportClientsToExcel(filtered, 'xls')}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Exportar XLS
          </button>
          <button
            type="button"
            onClick={() => exportClientsToPdf(filtered)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            PDF
          </button>
          <button
            type="button"
            onClick={() => setShowImportModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0B4F9C] bg-white border border-[#0B4F9C]/30 hover:bg-[#0B4F9C]/5 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Importar Excel
          </button>
          <button
            type="button"
            onClick={openNewForm}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Nuevo cliente
          </button>
        </div>
      </div>

      {/* Segmented status filter tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          {(['todos', 'activo', 'por_vencer', 'suspendido'] as const).map((st) => {
            const count =
              st === 'todos' ? clients.length : clients.filter((c) => c.status === st).length;
            const active = statusFilter === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() => {
                  setStatusFilter(st);
                  setPage(1);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'todos' ? 'Todos' : CLIENT_STATUS_LABELS[st]}{' '}
                <span className="font-mono tabular-nums text-slate-400 ml-0.5">{count}</span>
              </button>
            );
          })}
        </div>

        <p className="text-xs text-slate-500 tabular-nums">
          Mostrando {pageRows.length} de {filtered.length.toLocaleString('es-VE')} resultados
        </p>
      </div>

      {/* High-density Client Data Grid */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-left text-xs font-medium text-slate-500">
                <th className="px-5 py-3">Nombre y apellido</th>
                <th className="px-4 py-3">Cédula</th>
                <th className="px-4 py-3">Teléfono</th>
                <th className="px-4 py-3">Dirección</th>
                <th className="px-4 py-3">Plan adquirido</th>
                <th className="px-4 py-3 text-right">Tarifa</th>
                <th className="px-4 py-3">Instalación</th>
                <th className="px-4 py-3">Corte</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-5 py-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pageRows.length > 0 ? (
                pageRows.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-5 py-3 whitespace-nowrap">
                      <p className="font-medium text-slate-900">
                        {c.firstName} {c.lastName}
                      </p>
                      {c.zone && <p className="text-xs text-slate-500">{c.zone}</p>}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                      {c.cedula}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                      {c.phone}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 max-w-[220px] truncate" title={c.address}>
                      {c.address}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-800 whitespace-nowrap">
                      {c.planName}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-right text-slate-900 whitespace-nowrap">
                      {formatUsd(c.monthlyFeeUsd)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                      {formatDateShort(c.installationDate)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-900 whitespace-nowrap">
                      {formatDateShort(c.cutoffDate)}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium whitespace-nowrap">
                      <span
                        className={
                          c.status === 'activo'
                            ? 'text-emerald-700'
                            : c.status === 'por_vencer'
                            ? 'text-amber-700'
                            : 'text-red-700'
                        }
                      >
                        {CLIENT_STATUS_LABELS[c.status]}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditForm(c)}
                          className="p-1.5 text-slate-500 hover:text-[#0B4F9C] hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                          aria-label={`Editar ${c.firstName} ${c.lastName}`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(c)}
                          className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                          aria-label={`Eliminar ${c.firstName} ${c.lastName}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={10} className="px-6 py-12 text-center space-y-2">
                    <p className="text-sm font-medium text-slate-700">
                      No se encontraron clientes con estos filtros.
                    </p>
                    <p className="text-xs text-slate-500">
                      Agrega tu primer suscriptor manualmente o importa una hoja Excel (.xlsx / .xls).
                    </p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {totalPages > 1 && (
          <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
            <span className="tabular-nums">
              Página {currentPage} de {totalPages}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Anterior
              </button>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                Siguiente
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Add / Edit Client Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {editing ? 'Editar cliente' : 'Registrar nuevo cliente'}
              </h3>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1 text-xs font-medium text-slate-700">
                  Nombre *
                  <input
                    required
                    value={form.firstName}
                    onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium text-slate-700">
                  Apellido *
                  <input
                    required
                    value={form.lastName}
                    onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium text-slate-700">
                  Cédula / RIF *
                  <input
                    required
                    placeholder="V-18456789"
                    value={form.cedula}
                    onChange={(e) => setForm({ ...form, cedula: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium text-slate-700">
                  Teléfono *
                  <input
                    required
                    placeholder="0414-0000000"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="sm:col-span-2 space-y-1 text-xs font-medium text-slate-700">
                  Dirección *
                  <input
                    required
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium text-slate-700">
                  Zona / Sector
                  <input
                    value={form.zone}
                    onChange={(e) => setForm({ ...form, zone: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="sm:col-span-2 space-y-1 text-xs font-medium text-slate-700">
                  Plan adquirido *
                  <select
                    value={form.planName}
                    onChange={(e) => handlePlanSelect(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B4F9C]"
                  >
                    {planOptions.length === 0 && (
                      <option value="Fibra Hogar 200 Mbps">Fibra Hogar 200 Mbps</option>
                    )}
                    {planOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1 text-xs font-medium text-slate-700">
                  Mensualidad (USD) *
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={form.monthlyFeeUsd}
                    onChange={(e) =>
                      setForm({ ...form, monthlyFeeUsd: Number(e.target.value) || 0 })
                    }
                    className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="space-y-1 text-xs font-medium text-slate-700">
                  Fecha de instalación *
                  <input
                    type="date"
                    required
                    value={form.installationDate}
                    onChange={(e) => setForm({ ...form, installationDate: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium text-slate-700">
                  Fecha de corte *
                  <input
                    type="date"
                    required
                    value={form.cutoffDate}
                    onChange={(e) => {
                      const next = e.target.value;
                      setForm({
                        ...form,
                        cutoffDate: next,
                        status: computeClientStatus(next),
                      });
                    }}
                    className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium text-slate-700">
                  Estado
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm({ ...form, status: e.target.value as ClientStatus })
                    }
                    className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B4F9C]"
                  >
                    <option value="activo">Activo</option>
                    <option value="por_vencer">Por vencer</option>
                    <option value="suspendido">Suspendido</option>
                  </select>
                </label>
              </div>

              <label className="block space-y-1 text-xs font-medium text-slate-700">
                Correo electrónico (opcional)
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                />
              </label>

              <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-sm font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {saving ? 'Guardando...' : editing ? 'Guardar cambios' : 'Registrar cliente'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Excel Import Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Importar clientes desde hoja Excel
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Compatible con archivos .xlsx, .xls y .csv (carga masiva de 1.000+ filas)
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!importing) {
                    setShowImportModal(false);
                    setImportResult(null);
                    setImportFileName('');
                  }
                }}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg p-4">
                <div className="text-xs text-slate-600 leading-relaxed">
                  <p className="font-semibold text-slate-800 mb-1">Columnas reconocidas automáticamente:</p>
                  <p className="font-mono text-[11px]">
                    NOMBRE · APELLIDO · CEDULA · DIRECCION · TELEFONO · PLAN · MENSUALIDAD_USD · FECHA_INSTALACION · FECHA_CORTE
                  </p>
                </div>
                <button
                  type="button"
                  onClick={downloadClientsTemplateExcel}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0B4F9C] bg-white border border-[#0B4F9C]/30 hover:bg-[#0B4F9C]/5 rounded-lg shrink-0 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Descargar plantilla
                </button>
              </div>

              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleFileSelected(e.dataTransfer.files?.[0]);
                }}
                className="border border-dashed border-slate-300 rounded-xl p-8 text-center space-y-3 hover:border-[#0B4F9C]/50 transition-colors"
              >
                <FileSpreadsheet className="w-8 h-8 text-[#0B4F9C] mx-auto" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-slate-800">
                    {importFileName || 'Arrastra tu archivo Excel aquí o selecciónalo'}
                  </p>
                  <p className="text-xs text-slate-500">
                    Se validarán cédulas duplicadas y formatos de fecha antes de guardar.
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={(e) => handleFileSelected(e.target.files?.[0])}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#0B4F9C] hover:bg-[#083C77] rounded-lg cursor-pointer"
                >
                  Seleccionar archivo
                </button>
              </div>

              {importResult && (
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div className="border border-slate-200 rounded-lg p-3">
                      <p className="text-xl font-bold font-mono tabular-nums text-emerald-700">
                        {importResult.valid.length}
                      </p>
                      <p className="text-xs text-slate-500">Listos para importar</p>
                    </div>
                    <div className="border border-slate-200 rounded-lg p-3">
                      <p className="text-xl font-bold font-mono tabular-nums text-amber-700">
                        {importResult.duplicates.length}
                      </p>
                      <p className="text-xs text-slate-500">Duplicados omitidos</p>
                    </div>
                    <div className="border border-slate-200 rounded-lg p-3">
                      <p className="text-xl font-bold font-mono tabular-nums text-red-700">
                        {importResult.errors.length}
                      </p>
                      <p className="text-xs text-slate-500">Filas con error</p>
                    </div>
                  </div>

                  {importResult.valid.length > 0 && (
                    <div className="border border-slate-200 rounded-lg overflow-hidden max-h-56 overflow-y-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 text-left sticky top-0">
                          <tr>
                            <th className="px-3 py-2">Cliente</th>
                            <th className="px-3 py-2">Cédula</th>
                            <th className="px-3 py-2">Teléfono</th>
                            <th className="px-3 py-2">Plan</th>
                            <th className="px-3 py-2">Corte</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {importResult.valid.slice(0, 15).map((r) => (
                            <tr key={r.rowIndex}>
                              <td className="px-3 py-2 font-medium text-slate-800">
                                {r.firstName} {r.lastName}
                              </td>
                              <td className="px-3 py-2 font-mono">{r.cedula}</td>
                              <td className="px-3 py-2 font-mono">{r.phone}</td>
                              <td className="px-3 py-2">{r.planName}</td>
                              <td className="px-3 py-2 font-mono">{formatDateShort(r.cutoffDate)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {importResult.errors.length > 0 && (
                    <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3 max-h-28 overflow-y-auto space-y-1">
                      {importResult.errors.slice(0, 10).map((err) => (
                        <p key={`${err.rowIndex}-${err.reason}`}>
                          Fila {err.rowIndex} ({err.rawName}): {err.reason}
                        </p>
                      ))}
                    </div>
                  )}

                  {importing && (
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs text-slate-600 tabular-nums">
                        <span>Guardando clientes en la nube...</span>
                        <span>
                          {importProgress.done} / {importProgress.total}
                        </span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#0B4F9C] transition-all"
                          style={{
                            width: `${
                              importProgress.total > 0
                                ? Math.round((importProgress.done / importProgress.total) * 100)
                                : 0
                            }%`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      disabled={importing}
                      onClick={() => {
                        setImportResult(null);
                        setImportFileName('');
                      }}
                      className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      Cambiar archivo
                    </button>
                    <button
                      type="button"
                      disabled={importing || importResult.valid.length === 0}
                      onClick={handleCommitImport}
                      className="px-5 py-2 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] disabled:opacity-50 rounded-lg cursor-pointer"
                    >
                      {importing
                        ? 'Importando...'
                        : `Confirmar e importar ${importResult.valid.length} clientes`}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-sm w-full space-y-4">
            <h3 className="text-base font-semibold text-slate-900">Eliminar cliente</h3>
            <p className="text-sm text-slate-600">
              ¿Deseas eliminar a{' '}
              <span className="font-semibold text-slate-900">
                {deleteTarget.firstName} {deleteTarget.lastName}
              </span>{' '}
              ({deleteTarget.cedula})? Esta acción no se puede deshacer.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
              >
                Eliminar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
