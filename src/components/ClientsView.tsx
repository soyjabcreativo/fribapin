import { useEffect, useMemo, useRef, useState } from 'react';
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
import type { ClientRecord, ClientStatus, GeoMunicipality, InternetPlan } from '../types';
import {
  CLIENT_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  addOneMonth,
  computeClientStatus,
  formatDateShort,
  formatUsd,
  getCutoffCountdown,
  todayIso,
} from '../lib/format';
import {
  batchImportClients,
  batchImportLegacyCsv,
  clearAllOrDemoData,
  removeClient,
  saveClient,
} from '../lib/dataService';
import { isSeededRecordId } from '../lib/demoStore';
import {
  type ClientImportResult,
  type LegacyCsvImportResult,
  downloadClientsTemplateExcel,
  downloadLegacyTemplateCsv,
  exportClientsToExcel,
  parseClientsOrLegacyFile,
} from '../lib/excel';
import { exportClientsToPdf } from '../lib/pdf';
import { fetchDeltaAmacuroGeo, fetchSectorsForParish } from '../lib/publicApis';
import type { PaymentRecord } from '../types';

interface ClientsViewProps {
  clients: ClientRecord[];
  payments: PaymentRecord[];
  plans: InternetPlan[];
  bcvRate: number;
  userUid: string;
  onReload: () => Promise<void>;
  showImportModal: boolean;
  setShowImportModal: (open: boolean) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

const PAGE_SIZE = 25;

export function ClientsView({
  clients,
  payments,
  plans,
  bcvRate,
  userUid,
  onReload,
  showImportModal,
  setShowImportModal,
  onNotify,
}: ClientsViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'todos' | ClientStatus>('todos');
  const [planFilter, setPlanFilter] = useState<string>('todos');
  const [sortBy, setSortBy] = useState<'cutoff_asc' | 'cutoff_desc' | 'name_asc' | 'overdue_first'>('cutoff_asc');
  const [page, setPage] = useState(1);

  const [editing, setEditing] = useState<ClientRecord | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ClientRecord | null>(null);
  const [confirmClearDemo, setConfirmClearDemo] = useState(false);
  const [clearingDemo, setClearingDemo] = useState(false);

  // Delta Amacuro public API geography state
  const [geoMunicipios, setGeoMunicipios] = useState<GeoMunicipality[]>([]);
  const [geoSource, setGeoSource] = useState<string>('');
  const [sectorOptions, setSectorOptions] = useState<string[]>([]);
  const [loadingSectors, setLoadingSectors] = useState(false);
  const [customSectorMode, setCustomSectorMode] = useState(false);

  // Client form state
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    cedula: '',
    address: '',
    state: 'Delta Amacuro',
    municipality: 'Tucupita',
    city: 'Tucupita',
    parish: 'San José',
    sector: 'Centro',
    zone: 'Centro',
    phone: '',
    email: '',
    planName: plans[0]?.name || 'Fibra Hogar 200 Mbps',
    planSpeedMbps: plans[0]?.speedMbps || 200,
    monthlyFeeUsd: plans[0]?.monthlyFeeUsd || 25,
    installationDate: todayIso(),
    cutoffDate: addOneMonth(todayIso()),
    status: 'activo' as ClientStatus,
  });

  useEffect(() => {
    let cancelled = false;
    void fetchDeltaAmacuroGeo().then((data) => {
      if (cancelled) return;
      setGeoMunicipios(data.municipios);
      setGeoSource(data.source);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedMunicipioObj = useMemo(
    () => geoMunicipios.find((m) => m.municipio === form.municipality) || geoMunicipios[0],
    [geoMunicipios, form.municipality]
  );

  const cityOptions = useMemo(() => {
    const list = selectedMunicipioObj?.ciudades || [];
    if (form.city && !list.includes(form.city)) {
      return [form.city, ...list];
    }
    return list;
  }, [selectedMunicipioObj, form.city]);

  const parishOptions = useMemo(() => {
    const list = selectedMunicipioObj?.parroquias.map((p) => p.nombre) || [];
    if (form.parish && !list.includes(form.parish)) {
      return [form.parish, ...list];
    }
    return list;
  }, [selectedMunicipioObj, form.parish]);

  useEffect(() => {
    if (!showForm || !form.municipality || !form.parish) return;
    let cancelled = false;
    setLoadingSectors(true);
    void fetchSectorsForParish(form.municipality, form.parish)
      .then((list) => {
        if (cancelled) return;
        const merged = form.sector && !list.includes(form.sector) ? [form.sector, ...list] : list;
        setSectorOptions(merged);
      })
      .finally(() => {
        if (!cancelled) setLoadingSectors(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showForm, form.municipality, form.parish]);

  // Excel / Legacy CSV import state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importFileName, setImportFileName] = useState('');
  const [importResult, setImportResult] = useState<ClientImportResult | null>(null);
  const [legacyResult, setLegacyResult] = useState<LegacyCsvImportResult | null>(null);
  const [legacyPreviewTab, setLegacyPreviewTab] = useState<'clientes' | 'pagos'>('clientes');
  const [includeIncomes, setIncludeIncomes] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState({ done: 0, total: 0 });

  const planOptions = useMemo(() => {
    const names = new Set<string>(plans.map((p) => p.name));
    clients.forEach((c) => c.planName && names.add(c.planName));
    return Array.from(names);
  }, [plans, clients]);

  const demoClientsCount = useMemo(
    () => clients.filter((c) => isSeededRecordId(c.id)).length,
    [clients]
  );

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = clients.filter((c) => {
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
        (c.municipality || '').toLowerCase().includes(q) ||
        (c.city || '').toLowerCase().includes(q) ||
        (c.parish || '').toLowerCase().includes(q) ||
        (c.sector || '').toLowerCase().includes(q) ||
        (c.zone || '').toLowerCase().includes(q)
      );
    });
    const statusWeight: Record<ClientStatus, number> = {
      suspendido: 0,
      por_vencer: 1,
      activo: 2,
    };
    return [...list].sort((a, b) => {
      if (sortBy === 'cutoff_asc') return a.cutoffDate.localeCompare(b.cutoffDate);
      if (sortBy === 'cutoff_desc') return b.cutoffDate.localeCompare(a.cutoffDate);
      if (sortBy === 'name_asc') {
        return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`, 'es');
      }
      const sw = statusWeight[a.status] - statusWeight[b.status];
      return sw !== 0 ? sw : a.cutoffDate.localeCompare(b.cutoffDate);
    });
  }, [clients, searchTerm, statusFilter, planFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const openNewForm = () => {
    const defaultPlan = plans[0] || { name: 'Fibra Familia 200 Mbps', speedMbps: 200, monthlyFeeUsd: 25 };
    const defaultMun = geoMunicipios[0];
    const defaultCity = defaultMun?.ciudades[0] || 'Tucupita';
    const defaultParish = defaultMun?.parroquias[0]?.nombre || 'San José';
    const defaultSector = defaultMun?.parroquias[0]?.sectores[0] || 'Centro';
    const inst = todayIso();
    setEditing(null);
    setCustomSectorMode(false);
    setForm({
      firstName: '',
      lastName: '',
      cedula: '',
      address: '',
      state: 'Delta Amacuro',
      municipality: defaultMun?.municipio || 'Tucupita',
      city: defaultCity,
      parish: defaultParish,
      sector: defaultSector,
      zone: defaultSector,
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
    setCustomSectorMode(false);
    const defaultMun = geoMunicipios[0];
    const mun = client.municipality || defaultMun?.municipio || 'Tucupita';
    const city = client.city || defaultMun?.ciudades[0] || 'Tucupita';
    const parish = client.parish || defaultMun?.parroquias[0]?.nombre || 'San José';
    const sector = client.sector || client.zone || 'Centro';
    setForm({
      firstName: client.firstName,
      lastName: client.lastName,
      cedula: client.cedula,
      address: client.address,
      state: client.state || 'Delta Amacuro',
      municipality: mun,
      city,
      parish,
      sector,
      zone: sector,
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
          zone: form.sector || form.zone,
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

  const resetImportModalState = () => {
    setImportResult(null);
    setLegacyResult(null);
    setImportFileName('');
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setImportFileName(file.name);
    setImportResult(null);
    setLegacyResult(null);
    try {
      const parsed = await parseClientsOrLegacyFile(file, plans, clients, payments);
      if (parsed.mode === 'legacy') {
        setLegacyResult(parsed.result);
      } else {
        setImportResult(parsed.result);
      }
    } catch (err) {
      const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
      onNotify(`Error leyendo el archivo Excel/CSV. Verifica el formato.${detail}`, 'err');
    }
  };

  const handleCommitImport = async () => {
    if (legacyResult) {
      if (
        legacyResult.payments.length === 0 &&
        legacyResult.newClients.length === 0 &&
        legacyResult.existingMatches.length === 0
      ) {
        return;
      }
      setImporting(true);
      const totalOps =
        legacyResult.newClients.length +
        legacyResult.existingMatches.length +
        legacyResult.payments.length +
        (includeIncomes ? legacyResult.payments.length : 0);
      setImportProgress({ done: 0, total: Math.max(1, totalOps) });
      try {
        const res = await batchImportLegacyCsv(
          legacyResult,
          userUid,
          bcvRate,
          includeIncomes,
          (done, total) => setImportProgress({ done, total })
        );
        await onReload();
        resetImportModalState();
        setShowImportModal(false);
        onNotify(
          `Importación completa: ${res.clientsCreated} clientes nuevos, ${res.clientsUpdated} actualizados y ${res.paymentsCreated} pagos registrados.`
        );
      } catch (err) {
        const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
        onNotify(`Ocurrió un error al importar el CSV del sistema anterior.${detail}`, 'err');
      } finally {
        setImporting(false);
      }
      return;
    }

    if (!importResult || importResult.valid.length === 0) return;
    setImporting(true);
    setImportProgress({ done: 0, total: importResult.valid.length });
    try {
      const count = await batchImportClients(importResult.valid, userUid, (done, total) => {
        setImportProgress({ done, total });
      });
      await onReload();
      resetImportModalState();
      setShowImportModal(false);
      onNotify(`Se importaron ${count.toLocaleString('es-VE')} clientes correctamente.`);
    } catch (err) {
      const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
      onNotify(`Ocurrió un error al importar el lote de clientes.${detail}`, 'err');
    } finally {
      setImporting(false);
    }
  };

  const handleQuickClearDemo = async () => {
    setClearingDemo(true);
    try {
      const res = await clearAllOrDemoData({ demoOnly: true, keepPlans: true });
      setConfirmClearDemo(false);
      await onReload();
      onNotify(`Se eliminaron ${res.removedCount} registros de ejemplo. Ya puedes importar tus clientes reales.`);
    } catch {
      onNotify('No se pudieron eliminar los datos demo.', 'err');
    } finally {
      setClearingDemo(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Subtle Demo Cleanup Notice */}
      {demoClientsCount > 0 && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <p className="text-xs text-amber-900">
            Hay <strong>{demoClientsCount} clientes de demostración</strong> cargados. Puedes
            eliminarlos conservando tus planes y clientes reales.
          </p>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmClearDemo(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-900 bg-white border border-amber-300 hover:bg-amber-100/70 rounded-lg whitespace-nowrap cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Eliminar datos demo
            </button>
            <button
              type="button"
              onClick={() => setShowImportModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] rounded-lg whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Importar clientes reales
            </button>
          </div>
        </div>
      )}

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
              placeholder="Buscar nombre, cédula, municipio, parroquia o sector..."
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

          <select
            value={sortBy}
            onChange={(e) => {
              setSortBy(e.target.value as typeof sortBy);
              setPage(1);
            }}
            className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0B4F9C]/20"
            aria-label="Ordenar clientes"
          >
            <option value="cutoff_asc">Corte más próximo</option>
            <option value="cutoff_desc">Corte más lejano</option>
            <option value="overdue_first">Vencidos primero</option>
            <option value="name_asc">Nombre A–Z</option>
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
            Importar Excel / CSV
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
                      <p className="text-xs text-slate-500">
                        {[c.municipality, c.parish, c.sector || c.zone].filter(Boolean).join(' · ') || 'Delta Amacuro'}
                      </p>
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
                    <td className="px-4 py-3 whitespace-nowrap">
                      {(() => {
                        const cd = getCutoffCountdown(c.cutoffDate);
                        return (
                          <div className="leading-tight">
                            <p className="font-mono text-xs tabular-nums text-slate-900">
                              {formatDateShort(c.cutoffDate)}
                            </p>
                            <p
                              className={`text-[11px] tabular-nums mt-0.5 ${
                                cd.tone === 'err'
                                  ? 'text-red-700 font-medium'
                                  : cd.tone === 'warn'
                                  ? 'text-amber-700 font-medium'
                                  : 'text-slate-500'
                              }`}
                            >
                              {cd.label}
                            </p>
                          </div>
                        );
                      })()}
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

      {/* Quick Confirm Clear Demo Modal */}
      {confirmClearDemo && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              ¿Eliminar todos los datos demo?
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Se eliminarán los registros de demostración (incluyendo los {demoClientsCount} clientes
              de ejemplo) conservando tus planes de internet y cualquier cliente real que hayas
              cargado.
            </p>
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={clearingDemo}
                onClick={() => setConfirmClearDemo(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={clearingDemo}
                onClick={() => void handleQuickClearDemo()}
                className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {clearingDemo ? 'Eliminando...' : 'Sí, eliminar demo'}
              </button>
            </div>
          </div>
        </div>
      )}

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

              {/* Cascading Delta Amacuro Location Selector (Public APIs) */}
              <div className="bg-slate-50/70 border border-slate-200 rounded-lg p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    Ubicación · Estado Delta Amacuro
                  </span>
                  {geoSource && (
                    <span className="text-[11px] text-slate-500">
                      {loadingSectors ? 'Consultando sectores...' : geoSource}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    Municipio *
                    <select
                      required
                      value={form.municipality}
                      onChange={(e) => {
                        const munName = e.target.value;
                        const found = geoMunicipios.find((m) => m.municipio === munName);
                        const nextCity = found?.ciudades[0] || munName;
                        const nextParish = found?.parroquias[0]?.nombre || '';
                        const nextSector = found?.parroquias[0]?.sectores[0] || 'Centro';
                        setCustomSectorMode(false);
                        setForm((prev) => ({
                          ...prev,
                          municipality: munName,
                          city: nextCity,
                          parish: nextParish,
                          sector: nextSector,
                          zone: nextSector,
                        }));
                      }}
                      className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B4F9C]"
                    >
                      {geoMunicipios.length === 0 ? (
                        <option value="Tucupita">Tucupita</option>
                      ) : (
                        geoMunicipios.map((m) => (
                          <option key={m.municipio} value={m.municipio}>
                            {m.municipio}
                          </option>
                        ))
                      )}
                    </select>
                  </label>

                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    Ciudad *
                    <select
                      required
                      value={form.city}
                      onChange={(e) => setForm((prev) => ({ ...prev, city: e.target.value }))}
                      className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B4F9C]"
                    >
                      {cityOptions.length === 0 ? (
                        <option value={form.city || 'Tucupita'}>{form.city || 'Tucupita'}</option>
                      ) : (
                        cityOptions.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))
                      )}
                    </select>
                  </label>

                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    Parroquia *
                    <select
                      required
                      value={form.parish}
                      onChange={(e) => {
                        const parishName = e.target.value;
                        const pObj = selectedMunicipioObj?.parroquias.find(
                          (p) => p.nombre === parishName
                        );
                        const nextSector = pObj?.sectores[0] || 'Centro';
                        setCustomSectorMode(false);
                        setForm((prev) => ({
                          ...prev,
                          parish: parishName,
                          sector: nextSector,
                          zone: nextSector,
                        }));
                      }}
                      className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B4F9C]"
                    >
                      {parishOptions.length === 0 ? (
                        <option value={form.parish || 'San José'}>{form.parish || 'San José'}</option>
                      ) : (
                        parishOptions.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))
                      )}
                    </select>
                  </label>

                  <div className="space-y-1 text-xs font-medium text-slate-700">
                    <div className="flex items-center justify-between gap-2">
                      <span>Sector *</span>
                      <button
                        type="button"
                        onClick={() => setCustomSectorMode((v) => !v)}
                        className="text-[11px] font-medium text-[#0B4F9C] hover:underline cursor-pointer"
                      >
                        {customSectorMode ? 'Elegir de la lista' : 'Escribir otro'}
                      </button>
                    </div>
                    {customSectorMode ? (
                      <input
                        required
                        placeholder="Escribe el sector o urbanización"
                        value={form.sector}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            sector: e.target.value,
                            zone: e.target.value,
                          }))
                        }
                        className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B4F9C]"
                      />
                    ) : (
                      <select
                        required
                        value={form.sector}
                        onChange={(e) => {
                          if (e.target.value === '__custom__') {
                            setCustomSectorMode(true);
                            setForm((prev) => ({ ...prev, sector: '', zone: '' }));
                          } else {
                            setForm((prev) => ({
                              ...prev,
                              sector: e.target.value,
                              zone: e.target.value,
                            }));
                          }
                        }}
                        className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B4F9C]"
                      >
                        {sectorOptions.length === 0 ? (
                          <option value={form.sector || 'Centro'}>{form.sector || 'Centro'}</option>
                        ) : (
                          sectorOptions.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))
                        )}
                        <option value="__custom__">Otro sector (escribir)...</option>
                      </select>
                    )}
                  </div>
                </div>

                <label className="block space-y-1 text-xs font-medium text-slate-700">
                  Dirección exacta (calle, casa, referencia) *
                  <input
                    required
                    placeholder="Ej. Calle Bolívar, Casa 14 frente a la plaza"
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B4F9C]"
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

      {/* Excel / Legacy CSV Import Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Importar clientes y pagos (Excel / CSV)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Detecta automáticamente el formato Fibrapin y el CSV de tu sistema anterior (.csv, .xlsx, .xls)
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!importing) {
                    setShowImportModal(false);
                    resetImportModalState();
                  }
                }}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-slate-600">
                  <div className="space-y-1">
                    <p className="font-semibold text-slate-800">Formato de tu sistema anterior (CSV):</p>
                    <p className="font-mono text-[11px] leading-relaxed">
                      Fecha Pago · Mes · Cliente · Sector · Telefono · Plan · Monto ($) · Metodo · Referencia
                    </p>
                  </div>
                  <div className="space-y-1">
                    <p className="font-semibold text-slate-800">Formato padrón Fibrapin (Excel):</p>
                    <p className="font-mono text-[11px] leading-relaxed">
                      NOMBRE · APELLIDO · CEDULA · MUNICIPIO · CIUDAD · PARROQUIA · SECTOR · TELEFONO · PLAN · FECHA_CORTE
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/70">
                  <button
                    type="button"
                    onClick={downloadLegacyTemplateCsv}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0B4F9C] bg-white border border-[#0B4F9C]/30 hover:bg-[#0B4F9C]/5 rounded-lg whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Ejemplo CSV anterior
                  </button>
                  <button
                    type="button"
                    onClick={downloadClientsTemplateExcel}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Plantilla Excel Fibrapin
                  </button>
                </div>
              </div>

              {!importResult && !legacyResult && (
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    void handleFileSelected(e.dataTransfer.files?.[0]);
                  }}
                  className="border border-dashed border-slate-300 rounded-xl p-8 text-center space-y-3 hover:border-[#0B4F9C]/50 transition-colors"
                >
                  <FileSpreadsheet className="w-8 h-8 text-[#0B4F9C] mx-auto" />
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-slate-800">
                      {importFileName || 'Arrastra tu archivo CSV o Excel aquí'}
                    </p>
                    <p className="text-xs text-slate-500">
                      Admite delimitadores por coma o punto y coma, y fechas DD/MM/AAAA sin errores.
                    </p>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.xlsx,.xls,.txt"
                    className="hidden"
                    onChange={(e) => {
                      void handleFileSelected(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-4 py-2 text-xs font-medium text-white bg-[#0B4F9C] hover:bg-[#083C77] rounded-lg cursor-pointer"
                  >
                    Seleccionar archivo
                  </button>
                </div>
              )}

              {/* Legacy CSV Preview */}
              {legacyResult && (
                <div className="space-y-4">
                  <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 leading-relaxed">
                    <span className="font-semibold text-slate-900">
                      Archivo detectado: sistema anterior ({importFileName}).
                    </span>{' '}
                    Se verifican las fechas reales y el <strong>Mes</strong> cubierto (respetando
                    columnas opcionales de <em>Estado</em>, <em>Día de corte</em> o{' '}
                    <em>Fecha de corte</em> si existen). Las filas sin fecha de pago no se marcan
                    como pagadas hoy.
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                    <div className="border border-slate-200 rounded-lg p-3">
                      <p className="text-xl font-bold font-mono tabular-nums text-[#0B4F9C]">
                        {legacyResult.newClients.length}
                      </p>
                      <p className="text-xs text-slate-500">Clientes nuevos</p>
                    </div>
                    <div className="border border-slate-200 rounded-lg p-3">
                      <p className="text-xl font-bold font-mono tabular-nums text-slate-800">
                        {legacyResult.existingMatches.length}
                      </p>
                      <p className="text-xs text-slate-500">Ya existentes</p>
                    </div>
                    <div className="border border-slate-200 rounded-lg p-3">
                      <p className="text-xl font-bold font-mono tabular-nums text-emerald-700">
                        {legacyResult.payments.length}
                      </p>
                      <p className="text-xs text-slate-500">
                        Pagos ({formatUsd(legacyResult.totalUsd)})
                      </p>
                    </div>
                    <div className="border border-slate-200 rounded-lg p-3">
                      <p className="text-xl font-bold font-mono tabular-nums text-amber-700">
                        {legacyResult.duplicatePayments.length + legacyResult.errors.length}
                      </p>
                      <p className="text-xs text-slate-500">Omitidos / error</p>
                    </div>
                  </div>

                  {/* Verification breakdown: Al día / Pendientes / Vencidos */}
                  <div className="grid grid-cols-3 gap-3 text-center bg-slate-50/70 border border-slate-200 rounded-lg p-3">
                    <div>
                      <p className="text-lg font-bold font-mono tabular-nums text-emerald-700">
                        {legacyResult.statusCounts.activo}
                      </p>
                      <p className="text-[11px] font-medium text-slate-600">Al día</p>
                    </div>
                    <div className="border-x border-slate-200">
                      <p className="text-lg font-bold font-mono tabular-nums text-amber-700">
                        {legacyResult.statusCounts.por_vencer}
                      </p>
                      <p className="text-[11px] font-medium text-slate-600">Pendientes / Por vencer</p>
                    </div>
                    <div>
                      <p className="text-lg font-bold font-mono tabular-nums text-red-700">
                        {legacyResult.statusCounts.suspendido}
                      </p>
                      <p className="text-[11px] font-medium text-slate-600">Vencidos</p>
                    </div>
                  </div>

                  <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer select-none px-1">
                    <input
                      type="checkbox"
                      checked={includeIncomes}
                      onChange={(e) => setIncludeIncomes(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-[#0B4F9C] focus:ring-[#0B4F9C]"
                    />
                    <span>
                      Registrar también estos{' '}
                      <strong className="font-mono tabular-nums">{legacyResult.payments.length}</strong>{' '}
                      pagos en <strong>Ingresos (Finanzas)</strong> para que aparezcan en los gráficos y
                      reportes PDF / XLS.
                    </span>
                  </label>

                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setLegacyPreviewTab('clientes')}
                        className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                          legacyPreviewTab === 'clientes'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Clientes y cortes ({legacyResult.newClients.length + legacyResult.existingMatches.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setLegacyPreviewTab('pagos')}
                        className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                          legacyPreviewTab === 'pagos'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Pagos ({legacyResult.payments.length})
                      </button>
                    </div>
                  </div>

                  {legacyPreviewTab === 'clientes' ? (
                    <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-60 overflow-y-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 text-left sticky top-0">
                          <tr>
                            <th className="px-3 py-2">Cliente</th>
                            <th className="px-3 py-2 whitespace-nowrap">Últ. pago</th>
                            <th className="px-3 py-2 whitespace-nowrap">Mes cubierto</th>
                            <th className="px-3 py-2 whitespace-nowrap">Fecha corte</th>
                            <th className="px-3 py-2 whitespace-nowrap">Días</th>
                            <th className="px-3 py-2">Estado</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {[...legacyResult.newClients, ...legacyResult.existingMatches]
                            .sort((a, b) => a.cutoffDate.localeCompare(b.cutoffDate))
                            .slice(0, 40)
                            .map((c) => {
                              const cd = getCutoffCountdown(c.cutoffDate);
                              return (
                                <tr key={c.clientKey}>
                                  <td className="px-3 py-2 font-medium text-slate-800 whitespace-nowrap">
                                    {c.fullName}
                                  </td>
                                  <td className="px-3 py-2 font-mono tabular-nums whitespace-nowrap text-slate-600">
                                    {formatDateShort(c.lastPaymentDate)}
                                  </td>
                                  <td className="px-3 py-2 whitespace-nowrap text-slate-600">
                                    {c.lastMonthCovered}
                                  </td>
                                  <td className="px-3 py-2 font-mono tabular-nums whitespace-nowrap text-slate-900">
                                    {formatDateShort(c.cutoffDate)}
                                  </td>
                                  <td
                                    className={`px-3 py-2 tabular-nums whitespace-nowrap ${
                                      cd.tone === 'err'
                                        ? 'text-red-700 font-medium'
                                        : cd.tone === 'warn'
                                        ? 'text-amber-700 font-medium'
                                        : 'text-slate-500'
                                    }`}
                                  >
                                    {cd.label}
                                  </td>
                                  <td className="px-3 py-2 whitespace-nowrap font-medium">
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
                                </tr>
                              );
                            })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    legacyResult.payments.length > 0 && (
                      <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-60 overflow-y-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 text-left sticky top-0">
                            <tr>
                              <th className="px-3 py-2 whitespace-nowrap">Fecha Pago</th>
                              <th className="px-3 py-2 whitespace-nowrap">Mes</th>
                              <th className="px-3 py-2">Cliente</th>
                              <th className="px-3 py-2">Sector</th>
                              <th className="px-3 py-2">Plan</th>
                              <th className="px-3 py-2 text-right">Monto</th>
                              <th className="px-3 py-2">Método</th>
                              <th className="px-3 py-2">Referencia</th>
                              <th className="px-3 py-2">Ficha</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {legacyResult.payments.slice(0, 30).map((p) => (
                              <tr key={`${p.rowIndex}-${p.reference}`}>
                                <td className="px-3 py-2 font-mono tabular-nums whitespace-nowrap">
                                  {formatDateShort(p.paymentDate)}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap">{p.monthCovered}</td>
                                <td className="px-3 py-2 font-medium text-slate-800 whitespace-nowrap">
                                  {p.fullName}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap text-slate-600">
                                  {p.sector}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap">{p.planName}</td>
                                <td className="px-3 py-2 font-mono tabular-nums text-right whitespace-nowrap">
                                  {formatUsd(p.amountUsd)}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap text-slate-600">
                                  {PAYMENT_METHOD_LABELS[p.method]}
                                </td>
                                <td className="px-3 py-2 font-mono whitespace-nowrap">
                                  {p.reference}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap font-medium">
                                  <span className={p.isNewClient ? 'text-[#0B4F9C]' : 'text-slate-500'}>
                                    {p.isNewClient ? 'Nuevo' : 'Existente'}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )
                  )}

                  {legacyPreviewTab === 'clientes' &&
                    legacyResult.newClients.length + legacyResult.existingMatches.length > 40 && (
                      <p className="text-[11px] text-slate-500 text-right tabular-nums">
                        Mostrando los primeros 40 clientes ordenados por fecha de corte más próxima.
                      </p>
                    )}

                  {legacyPreviewTab === 'pagos' && legacyResult.payments.length > 30 && (
                    <p className="text-[11px] text-slate-500 text-right tabular-nums">
                      Mostrando las primeras 30 de {legacyResult.payments.length} filas válidas.
                    </p>
                  )}

                  {legacyResult.errors.length > 0 && (
                    <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3 max-h-28 overflow-y-auto space-y-1">
                      {legacyResult.errors.slice(0, 10).map((err) => (
                        <p key={`${err.rowIndex}-${err.reason}`}>
                          Fila {err.rowIndex} ({err.rawName}): {err.reason}
                        </p>
                      ))}
                    </div>
                  )}

                  {importing && (
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs text-slate-600 tabular-nums">
                        <span>Importando clientes y pagos...</span>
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
                      onClick={resetImportModalState}
                      className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      Cambiar archivo
                    </button>
                    <button
                      type="button"
                      disabled={
                        importing ||
                        (legacyResult.payments.length === 0 &&
                          legacyResult.newClients.length === 0 &&
                          legacyResult.existingMatches.length === 0)
                      }
                      onClick={handleCommitImport}
                      className="px-5 py-2 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] disabled:opacity-50 rounded-lg cursor-pointer"
                    >
                      {importing
                        ? 'Importando...'
                        : `Importar ${legacyResult.newClients.length} clientes y ${legacyResult.payments.length} pagos`}
                    </button>
                  </div>
                </div>
              )}

              {/* Standard Fibrapin Excel Preview */}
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

                  {/* Verification breakdown: Al día / Pendientes / Vencidos */}
                  <div className="grid grid-cols-3 gap-3 text-center bg-slate-50/70 border border-slate-200 rounded-lg p-3">
                    <div>
                      <p className="text-lg font-bold font-mono tabular-nums text-emerald-700">
                        {importResult.statusCounts.activo}
                      </p>
                      <p className="text-[11px] font-medium text-slate-600">Al día</p>
                    </div>
                    <div className="border-x border-slate-200">
                      <p className="text-lg font-bold font-mono tabular-nums text-amber-700">
                        {importResult.statusCounts.por_vencer}
                      </p>
                      <p className="text-[11px] font-medium text-slate-600">Pendientes / Por vencer</p>
                    </div>
                    <div>
                      <p className="text-lg font-bold font-mono tabular-nums text-red-700">
                        {importResult.statusCounts.suspendido}
                      </p>
                      <p className="text-[11px] font-medium text-slate-600">Vencidos</p>
                    </div>
                  </div>

                  {importResult.valid.length > 0 && (
                    <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-56 overflow-y-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 text-left sticky top-0">
                          <tr>
                            <th className="px-3 py-2">Cliente</th>
                            <th className="px-3 py-2">Cédula</th>
                            <th className="px-3 py-2">Teléfono</th>
                            <th className="px-3 py-2">Plan</th>
                            <th className="px-3 py-2">Corte</th>
                            <th className="px-3 py-2">Estado</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {importResult.valid.slice(0, 30).map((r) => (
                            <tr key={r.rowIndex}>
                              <td className="px-3 py-2 font-medium text-slate-800 whitespace-nowrap">
                                {r.firstName} {r.lastName}
                              </td>
                              <td className="px-3 py-2 font-mono whitespace-nowrap">{r.cedula}</td>
                              <td className="px-3 py-2 font-mono whitespace-nowrap">{r.phone}</td>
                              <td className="px-3 py-2 whitespace-nowrap">{r.planName}</td>
                              <td className="px-3 py-2 font-mono whitespace-nowrap">{formatDateShort(r.cutoffDate)}</td>
                              <td className="px-3 py-2 whitespace-nowrap font-medium">
                                <span
                                  className={
                                    r.status === 'activo'
                                      ? 'text-emerald-700'
                                      : r.status === 'por_vencer'
                                      ? 'text-amber-700'
                                      : 'text-red-700'
                                  }
                                >
                                  {CLIENT_STATUS_LABELS[r.status]}
                                </span>
                              </td>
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
                      onClick={resetImportModalState}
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
