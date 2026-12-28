import { useEffect, useMemo, useState } from 'react';
import { Database, Download, Plus, Save, Smartphone, Trash2, Upload, X } from 'lucide-react';
import type {
  ClientRecord,
  CompanySettings,
  ExpenseEntry,
  IncomeEntry,
  InstallationOrder,
  InternetPlan,
  PaymentRecord,
  UserProfile,
} from '../types';
import { formatUsd } from '../lib/format';
import {
  clearAllOrDemoData,
  getLocalMigrationSummary,
  isDemoMode,
  migrateLocalDataToSqlite,
  savePlan,
  saveSettings,
  updateUserRoleAdmin,
} from '../lib/dataService';
import { isSeededRecordId } from '../lib/demoStore';
import {
  downloadSqliteBackup,
  fetchSqliteStatus,
  type SqliteDbStats,
} from '../lib/sqliteClient';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsViewProps {
  settings: CompanySettings;
  plans: InternetPlan[];
  users: UserProfile[];
  clients: ClientRecord[];
  payments: PaymentRecord[];
  orders: InstallationOrder[];
  incomes: IncomeEntry[];
  expenses: ExpenseEntry[];
  currentUser: UserProfile;
  onReload: () => Promise<void>;
  onOpenImport: () => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function SettingsView({
  settings,
  plans,
  users,
  clients,
  payments,
  orders,
  incomes,
  expenses,
  currentUser,
  onReload,
  onOpenImport,
  onNotify,
}: SettingsViewProps) {
  const [form, setForm] = useState<CompanySettings>(settings);
  const [saving, setSaving] = useState(false);

  const [newPlan, setNewPlan] = useState({
    name: '',
    speedMbps: 200,
    monthlyFeeUsd: 25,
    description: '',
  });
  const [addingPlan, setAddingPlan] = useState(false);

  const [keepPlans, setKeepPlans] = useState(true);
  const [cleanupMode, setCleanupMode] = useState<'demoOnly' | 'all' | null>(null);
  const [cleaning, setCleaning] = useState(false);

  const [dbStats, setDbStats] = useState<SqliteDbStats | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [localSummary, setLocalSummary] = useState(() => getLocalMigrationSummary());
  const sqliteActive = isDemoMode();

  useEffect(() => {
    if (!sqliteActive) return;
    let active = true;
    setDbError(null);
    fetchSqliteStatus()
      .then((stats) => {
        if (active) {
          setDbStats(stats);
          setDbError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setDbError(err instanceof Error ? err.message : 'No se pudo consultar SQLite.');
        }
      });
    return () => {
      active = false;
    };
  }, [sqliteActive, clients.length, payments.length, orders.length, incomes.length, expenses.length]);

  const handleDownloadBackup = async () => {
    setDownloadingBackup(true);
    try {
      await downloadSqliteBackup();
      onNotify('Respaldo JSON descargado correctamente.');
    } catch {
      onNotify('No se pudo descargar el respaldo de la base de datos.', 'err');
    } finally {
      setDownloadingBackup(false);
    }
  };

  const handleMigrateLocal = async () => {
    setMigrating(true);
    try {
      const res = await migrateLocalDataToSqlite();
      await onReload();
      setLocalSummary({ realClients: 0, realPayments: 0, totalReal: 0 });
      onNotify(
        res.imported > 0
          ? `Se migraron ${res.imported} registros del navegador a SQLite.`
          : 'Tus datos del navegador ya estaban guardados en SQLite.'
      );
    } catch {
      onNotify('No se pudieron migrar los datos locales a SQLite.', 'err');
    } finally {
      setMigrating(false);
    }
  };

  const fmtSize = (bytes?: number) => {
    if (!bytes) return '—';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const dataCounts = useMemo(() => {
    const allItems = [...clients, ...payments, ...orders, ...incomes, ...expenses];
    const demoItems = allItems.filter((item) => isSeededRecordId(item.id)).length;
    const demoPlans = plans.filter((p) => isSeededRecordId(p.id)).length;
    return {
      totalRecords: allItems.length,
      totalDemo: demoItems + (keepPlans ? 0 : demoPlans),
      totalClients: clients.length,
      demoClients: clients.filter((c) => isSeededRecordId(c.id)).length,
      realClients: clients.filter((c) => !isSeededRecordId(c.id)).length,
      hasAnyDemo: demoItems > 0 || demoPlans > 0,
    };
  }, [clients, payments, orders, incomes, expenses, plans, keepPlans]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await saveSettings(form);
      await onReload();
      onNotify('Configuración guardada correctamente.');
    } catch {
      onNotify('No se pudo guardar la configuración.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleAddPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlan.name.trim()) return;
    setAddingPlan(true);
    try {
      await savePlan({
        ...newPlan,
        active: true,
      });
      setNewPlan({ name: '', speedMbps: 200, monthlyFeeUsd: 25, description: '' });
      await onReload();
      onNotify('Plan agregado al catálogo.');
    } catch {
      onNotify('Error al agregar plan.', 'err');
    } finally {
      setAddingPlan(false);
    }
  };

  const handleRoleChange = async (target: UserProfile, nextRole: 'admin' | 'tecnico') => {
    if (target.uid === currentUser.uid) {
      onNotify('No puedes cambiar tu propio rol.', 'err');
      return;
    }
    try {
      await updateUserRoleAdmin(target, nextRole, currentUser.uid);
      await onReload();
      onNotify(`Rol actualizado para ${target.displayName}.`);
    } catch {
      onNotify('No se pudo actualizar el rol.', 'err');
    }
  };

  const handleConfirmCleanup = async () => {
    if (!cleanupMode) return;
    setCleaning(true);
    try {
      const res = await clearAllOrDemoData({
        demoOnly: cleanupMode === 'demoOnly',
        keepPlans,
      });
      setCleanupMode(null);
      await onReload();
      onNotify(
        cleanupMode === 'demoOnly'
          ? `Se eliminaron ${res.removedCount} registros de demostración.`
          : `Se vaciaron ${res.removedCount} registros. Ya puedes subir tus clientes reales.`
      );
    } catch {
      onNotify('No se pudieron eliminar los datos seleccionados.', 'err');
    } finally {
      setCleaning(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* PWA Install Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3">
          <Smartphone className="w-5 h-5 text-[#0B4F9C] shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <h2 className="text-base font-semibold text-slate-900">Aplicación instalable (PWA)</h2>
            <p className="text-xs text-slate-500 max-w-xl">
              Instala Fibrapin en Android, iPhone o escritorio para abrirla como aplicación directa y
              consultar tus clientes incluso cuando falle la conexión.
            </p>
          </div>
        </div>
        <div className="shrink-0">
          <PWAInstallButton variant="card" onNotify={onNotify} />
        </div>
      </div>

      {/* SQLite Persistent Storage Card */}
      {sqliteActive && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
            <div className="flex items-start gap-3">
              <Database className="w-5 h-5 text-[#0B4F9C] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Base de datos SQLite en servidor
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Todos los clientes importados, pagos y fechas de corte se conservan en disco de
                  forma persistente entre sesiones, recargas y dispositivos.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={downloadingBackup}
              onClick={() => void handleDownloadBackup()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{downloadingBackup ? 'Generando...' : 'Descargar respaldo'}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
              <p className="text-slate-500">Archivo SQLite</p>
              <p className="text-xs font-semibold font-mono text-slate-900 mt-1 truncate">
                {dbStats?.fileName || 'fibrapin.sqlite'}
              </p>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
              <p className="text-slate-500">Tamaño en disco</p>
              <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {fmtSize(dbStats?.sizeBytes)}
              </p>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
              <p className="text-slate-500">Clientes guardados</p>
              <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {dbStats?.counts.clients ?? clients.length}
              </p>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
              <p className="text-slate-500">Pagos guardados</p>
              <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {dbStats?.counts.payments ?? payments.length}
              </p>
            </div>
          </div>

          {dbError && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
              Error conectando con SQLite: {dbError}
            </p>
          )}

          {dbStats?.ephemeral && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5">
              Aviso de alojamiento serverless: esta instancia usa almacenamiento temporal del
              contenedor. Descarga respaldos periódicos o inicia sesión con Google para guardar tus
              datos en PostgreSQL en la nube de forma permanente.
            </p>
          )}

          {localSummary.totalReal > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
              <p className="text-xs text-amber-800">
                Se detectaron <strong>{localSummary.realClients}</strong> clientes y{' '}
                <strong>{localSummary.realPayments}</strong> pagos reales guardados anteriormente en
                este navegador. Puedes pasarlos a SQLite con un clic.
              </p>
              <button
                type="button"
                disabled={migrating}
                onClick={() => void handleMigrateLocal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] disabled:opacity-60 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{migrating ? 'Migrando...' : 'Migrar a SQLite'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Data Cleanup & Go-Live Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Limpieza de datos y puesta en marcha
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Elimina el contenido de ejemplo para cargar tu padrón real de clientes y controlar sus
              fechas de corte.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenImport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0B4F9C] bg-white border border-[#0B4F9C]/30 hover:bg-[#0B4F9C]/5 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Importar clientes reales
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
            <p className="text-slate-500">Clientes de ejemplo (demo)</p>
            <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {dataCounts.demoClients}
            </p>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
            <p className="text-slate-500">Clientes reales registrados</p>
            <p className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
              {dataCounts.realClients}
            </p>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
            <p className="text-slate-500">Registros totales (clientes/pagos/órdenes/finanzas)</p>
            <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {dataCounts.totalRecords}
            </p>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={keepPlans}
            onChange={(e) => setKeepPlans(e.target.checked)}
            className="rounded border-slate-300 text-[#0B4F9C] focus:ring-[#0B4F9C]"
          />
          Conservar los planes de internet ({plans.length}) para usarlos al importar clientes reales
        </label>

        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100">
          <button
            type="button"
            disabled={!dataCounts.hasAnyDemo}
            onClick={() => setCleanupMode('demoOnly')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Eliminar solo datos demo
          </button>

          <button
            type="button"
            disabled={dataCounts.totalRecords === 0 && (keepPlans || plans.length === 0)}
            onClick={() => setCleanupMode('all')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Vaciar todos los datos
          </button>
        </div>
      </div>

      {/* Company & BDV Demo Settings */}
      <form
        onSubmit={handleSaveSettings}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
      >
        <div>
          <h2 className="text-base font-semibold text-slate-900">Parámetros generales y tasa BCV</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Configura los datos comerciales de Fibrapin y los parámetros de prueba para el Banco de Venezuela.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="space-y-1 text-xs font-medium text-slate-700">
            Nombre comercial
            <input
              value={form.companyName}
              onChange={(e) => setForm({ ...form, companyName: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
            />
          </label>
          <label className="space-y-1 text-xs font-medium text-slate-700">
            RIF
            <input
              value={form.rif || ''}
              onChange={(e) => setForm({ ...form, rif: e.target.value })}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
            />
          </label>
          <label className="space-y-1 text-xs font-medium text-slate-700">
            Tasa de cambio BCV (Bs. por 1 USD)
            <input
              type="number"
              step="0.01"
              min="0.01"
              value={form.bcvRate}
              onChange={(e) => setForm({ ...form, bcvRate: Number(e.target.value) || 1 })}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
            />
          </label>
          <label className="space-y-1 text-xs font-medium text-slate-700">
            Días de gracia antes de corte
            <input
              type="number"
              min="0"
              max="31"
              value={form.billingDayGrace}
              onChange={(e) => setForm({ ...form, billingDayGrace: Number(e.target.value) || 0 })}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
            />
          </label>
        </div>

        <div className="border-t border-slate-100 pt-4 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">Datos públicos receptor BDV (Demo)</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="space-y-1 text-xs font-medium text-slate-700">
              Código comercio (demo)
              <input
                value={form.bdvMerchantCode || ''}
                onChange={(e) => setForm({ ...form, bdvMerchantCode: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              Teléfono Pago Móvil
              <input
                value={form.bdvPhone || ''}
                onChange={(e) => setForm({ ...form, bdvPhone: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              Cuenta enmascarada
              <input
                value={form.bdvAccountMasked || ''}
                onChange={(e) => setForm({ ...form, bdvAccountMasked: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </label>
          </div>
          <p className="text-xs text-slate-500">
            Por seguridad, las claves privadas (API Key) del Banco de Venezuela nunca se solicitan ni
            se guardan en esta pantalla. Cuando las recibas, se configuran como variables de entorno
            en el servidor.
          </p>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] disabled:opacity-60 rounded-lg cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Guardando...' : 'Guardar configuración'}
          </button>
        </div>
      </form>

      {/* Plans Management */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Planes de internet</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Tarifas disponibles para altas de clientes y órdenes de instalación.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-medium text-slate-500">
                <th className="py-2.5 pr-4">Nombre del plan</th>
                <th className="py-2.5 px-4">Velocidad</th>
                <th className="py-2.5 px-4 text-right">Mensualidad</th>
                <th className="py-2.5 pl-4">Descripción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {plans.map((p) => (
                <tr key={p.id}>
                  <td className="py-3 pr-4 font-medium text-slate-900">{p.name}</td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-600">{p.speedMbps} Mbps</td>
                  <td className="py-3 px-4 font-mono text-xs text-right text-slate-900">
                    {formatUsd(p.monthlyFeeUsd)}
                  </td>
                  <td className="py-3 pl-4 text-xs text-slate-500">{p.description || '—'}</td>
                </tr>
              ))}
              {plans.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-xs text-slate-500">
                    Aún no hay planes creados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <form onSubmit={handleAddPlan} className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-4 border-t border-slate-100">
          <input
            required
            placeholder="Ej. Fibra Ultra 600 Mbps"
            value={newPlan.name}
            onChange={(e) => setNewPlan({ ...newPlan, name: e.target.value })}
            className="sm:col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <input
            type="number"
            min="1"
            required
            placeholder="Mbps"
            value={newPlan.speedMbps}
            onChange={(e) => setNewPlan({ ...newPlan, speedMbps: Number(e.target.value) || 100 })}
            className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
          />
          <input
            type="number"
            min="1"
            step="0.01"
            required
            placeholder="USD"
            value={newPlan.monthlyFeeUsd}
            onChange={(e) => setNewPlan({ ...newPlan, monthlyFeeUsd: Number(e.target.value) || 20 })}
            className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
          />
          <input
            placeholder="Descripción breve (opcional)"
            value={newPlan.description}
            onChange={(e) => setNewPlan({ ...newPlan, description: e.target.value })}
            className="sm:col-span-3 px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <button
            type="submit"
            disabled={addingPlan}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] rounded-lg cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Agregar plan
          </button>
        </form>
      </div>

      {/* Team Roles Management */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Usuarios y roles (Admin / Técnico)</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Todo trabajador que inicie sesión ingresa automáticamente como <strong>Técnico</strong> y
            solo ve las órdenes de instalación disponibles.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-medium text-slate-500">
                <th className="py-2.5 pr-4">Usuario</th>
                <th className="py-2.5 px-4">Correo</th>
                <th className="py-2.5 pl-4 text-right">Rol asignado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.uid}>
                  <td className="py-3 pr-4 font-medium text-slate-900">{u.displayName}</td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-600">{u.email}</td>
                  <td className="py-3 pl-4 text-right">
                    {u.uid === currentUser.uid ? (
                      <span className="text-xs font-medium text-[#0B4F9C]">Administrador (tú)</span>
                    ) : (
                      <select
                        value={u.role}
                        onChange={(e) => handleRoleChange(u, e.target.value as 'admin' | 'tecnico')}
                        className="px-2.5 py-1 text-xs border border-slate-200 rounded-md bg-white text-slate-800"
                      >
                        <option value="tecnico">Técnico (solo órdenes)</option>
                        <option value="admin">Administrador</option>
                      </select>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Confirmation Modal */}
      {cleanupMode && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-base font-semibold text-slate-900">
                {cleanupMode === 'demoOnly'
                  ? '¿Eliminar solo el contenido demo?'
                  : '¿Vaciar todos los datos?'}
              </h3>
              <button
                type="button"
                disabled={cleaning}
                onClick={() => setCleanupMode(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              {cleanupMode === 'demoOnly' ? (
                <>
                  Se eliminarán los registros precargados de demostración ({dataCounts.totalDemo}{' '}
                  elementos) y se <strong>conservarán</strong> todos los clientes y pagos reales que
                  hayas agregado o importado.
                </>
              ) : (
                <>
                  Esta acción eliminará permanentemente todos los clientes, pagos, órdenes de
                  instalación, ingresos y egresos ({dataCounts.totalRecords} registros)
                  {keepPlans ? ', conservando tus planes de internet.' : ', incluyendo los planes.'}
                </>
              )}
            </p>
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={cleaning}
                onClick={() => setCleanupMode(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={cleaning}
                onClick={() => void handleConfirmCleanup()}
                className={`px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60 cursor-pointer ${
                  cleanupMode === 'demoOnly'
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {cleaning
                  ? 'Eliminando...'
                  : cleanupMode === 'demoOnly'
                  ? 'Sí, eliminar demo'
                  : 'Sí, vaciar todo'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
