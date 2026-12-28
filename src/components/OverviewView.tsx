import { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Plus, Upload, WalletCards } from 'lucide-react';
import type {
  AdminTab,
  ClientRecord,
  CompanySettings,
  ExpenseEntry,
  IncomeEntry,
  InstallationOrder,
  PaymentRecord,
} from '../types';
import {
  CLIENT_STATUS_LABELS,
  formatBs,
  formatDateShort,
  formatUsd,
  getCutoffCountdown,
} from '../lib/format';

interface OverviewViewProps {
  clients: ClientRecord[];
  payments: PaymentRecord[];
  orders: InstallationOrder[];
  incomes: IncomeEntry[];
  expenses: ExpenseEntry[];
  settings: CompanySettings;
  onNavigate: (tab: AdminTab) => void;
  onOpenImport: () => void;
  onSeedDemo: () => void;
  seeding: boolean;
}

const MONTH_NAMES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

export function OverviewView({
  clients,
  payments,
  orders,
  incomes,
  expenses,
  settings,
  onNavigate,
  onOpenImport,
  onSeedDemo,
  seeding,
}: OverviewViewProps) {
  const stats = useMemo(() => {
    const active = clients.filter((c) => c.status === 'activo').length;
    const expiring = clients.filter((c) => c.status === 'por_vencer').length;
    const suspended = clients.filter((c) => c.status === 'suspendido').length;
    const availableOrders = orders.filter((o) => o.status === 'disponible').length;

    const totalInUsd = incomes.reduce((s, i) => s + i.amountUsd, 0);
    const totalOutUsd = expenses.reduce((s, e) => s + e.amountUsd, 0);
    const netUsd = totalInUsd - totalOutUsd;
    const monthlyMrr = clients
      .filter((c) => c.status !== 'suspendido')
      .reduce((s, c) => s + c.monthlyFeeUsd, 0);

    return {
      totalClients: clients.length,
      active,
      expiring,
      suspended,
      availableOrders,
      totalInUsd,
      totalOutUsd,
      netUsd,
      monthlyMrr,
      confirmedPayments: payments.filter((p) => p.status === 'confirmado').length,
    };
  }, [clients, orders, incomes, expenses, payments]);

  const monthlySeries = useMemo(() => {
    const bucket = new Map<string, { label: string; sortKey: string; ingresos: number; egresos: number }>();
    const ensure = (dateIso: string) => {
      const key = dateIso.slice(0, 7);
      if (!bucket.has(key)) {
        const [y, m] = key.split('-');
        const label = `${MONTH_NAMES[Math.max(0, Number(m) - 1)]} ${y.slice(2)}`;
        bucket.set(key, { label, sortKey: key, ingresos: 0, egresos: 0 });
      }
      return bucket.get(key)!;
    };
    incomes.forEach((i) => {
      ensure(i.date).ingresos += i.amountUsd;
    });
    expenses.forEach((e) => {
      ensure(e.date).egresos += e.amountUsd;
    });
    return Array.from(bucket.values())
      .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
      .slice(-6)
      .map((item) => ({
        ...item,
        ingresos: Number(item.ingresos.toFixed(2)),
        egresos: Number(item.egresos.toFixed(2)),
      }));
  }, [incomes, expenses]);

  const upcomingCutoffs = useMemo(
    () =>
      [...clients]
        .sort((a, b) => a.cutoffDate.localeCompare(b.cutoffDate))
        .slice(0, 6),
    [clients]
  );

  const openOrders = useMemo(
    () => orders.filter((o) => o.status === 'disponible' || o.status === 'en_progreso').slice(0, 5),
    [orders]
  );

  const isEmpty =
    clients.length === 0 && incomes.length === 0 && expenses.length === 0 && orders.length === 0;

  return (
    <div className="space-y-6">
      {/* First-run empty state banner */}
      {isEmpty && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">
              Bienvenido al panel de {settings.companyName}
            </h2>
            <p className="text-sm text-slate-600 max-w-xl">
              Puedes comenzar cargando datos de demostración para explorar gráficos, pagos BDV y
              órdenes técnicas, o importar directamente tu hoja de clientes en Excel.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onSeedDemo}
              disabled={seeding}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {seeding ? 'Cargando datos...' : 'Cargar datos de prueba'}
            </button>
            <button
              type="button"
              onClick={onOpenImport}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              Importar Excel / CSV
            </button>
          </div>
        </div>
      )}

      {/* Primary KPI Strip (Single-level elevation, tabular figures) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-500">Clientes registrados</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {stats.totalClients.toLocaleString('es-VE')}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            <span className="text-emerald-700 font-medium">{stats.active} activos</span>
            <span className="mx-1.5 text-slate-300">·</span>
            <span className="text-amber-700 font-medium">{stats.expiring} por vencer</span>
            <span className="mx-1.5 text-slate-300">·</span>
            <span className="text-red-700 font-medium">{stats.suspended} cortados</span>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-500">Ingresos acumulados</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatUsd(stats.totalInUsd)}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            {formatBs(stats.totalInUsd * settings.bcvRate)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-500">Utilidad neta</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums ${
              stats.netUsd >= 0 ? 'text-slate-900' : 'text-red-700'
            }`}
          >
            {formatUsd(stats.netUsd)}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            Egresos: <span className="font-mono">{formatUsd(stats.totalOutUsd)}</span>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-500">Órdenes de instalación</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {stats.availableOrders}
          </p>
          <p className="text-xs text-slate-500">
            Disponibles para cuadrillas técnicas
          </p>
        </div>
      </div>

      {/* Main Chart + Quick Actions */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-stretch">
        <div className="xl:col-span-2 bg-white border border-slate-200 rounded-xl p-6 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-6">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Ingresos frente a egresos</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Comparativo mensual en USD · Tasa BCV actual {formatBs(settings.bcvRate)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('finanzas')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0B4F9C] hover:text-[#083C77] whitespace-nowrap cursor-pointer"
            >
              Ver finanzas y exportar
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex-1 min-h-[260px] w-full">
            {monthlySeries.length > 0 ? (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={monthlySeries} barGap={6} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#64748B', fontSize: 12 }}
                    axisLine={{ stroke: '#E2E8F0' }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => `$${v}`}
                  />
                  <Tooltip
                    formatter={(val, name) => [
                      formatUsd(Number(val ?? 0)),
                      name === 'ingresos' ? 'Ingresos' : 'Egresos',
                    ]}
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #E2E8F0',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="ingresos" name="ingresos" fill="#0B4F9C" radius={[4, 4, 0, 0]} maxBarSize={38} />
                  <Bar dataKey="egresos" name="egresos" fill="#94A3B8" radius={[4, 4, 0, 0]} maxBarSize={38} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-[260px] flex items-center justify-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-lg">
                Registra ingresos o egresos para visualizar la gráfica mensual.
              </div>
            )}
          </div>
          <div className="flex items-center gap-6 mt-4 pt-3 border-t border-slate-100 text-xs text-slate-600">
            <span className="inline-flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#0B4F9C]" />
              Ingresos (USD)
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#94A3B8]" />
              Egresos (USD)
            </span>
          </div>
        </div>

        {/* Operational Snapshot */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Accesos directos</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Acciones frecuentes de operación diaria
              </p>
            </div>
            <div className="divide-y divide-slate-100">
              <button
                type="button"
                onClick={() => onNavigate('pagos')}
                className="w-full py-3 flex items-center justify-between text-left hover:bg-slate-50/70 -mx-2 px-2 rounded-lg transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <WalletCards className="w-4 h-4 text-[#0B4F9C] shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-slate-900">Conciliar pago BDV</p>
                    <p className="text-xs text-slate-500">Demo API Banco de Venezuela</p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400" />
              </button>

              <button
                type="button"
                onClick={onOpenImport}
                className="w-full py-3 flex items-center justify-between text-left hover:bg-slate-50/70 -mx-2 px-2 rounded-lg transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <Upload className="w-4 h-4 text-[#0B4F9C] shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-slate-900">Importar clientes Excel</p>
                    <p className="text-xs text-slate-500">Carga masiva .xlsx / .xls / .csv</p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400" />
              </button>

              <button
                type="button"
                onClick={() => onNavigate('instalaciones')}
                className="w-full py-3 flex items-center justify-between text-left hover:bg-slate-50/70 -mx-2 px-2 rounded-lg transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <Plus className="w-4 h-4 text-[#0B4F9C] shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-slate-900">Nueva orden de instalación</p>
                    <p className="text-xs text-slate-500">Visible al instante para técnicos</p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400" />
              </button>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-4 space-y-1">
            <p className="text-xs text-slate-500">Facturación mensual recurrente estimada</p>
            <p className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {formatUsd(stats.monthlyMrr)}
            </p>
            <p className="text-xs text-slate-500 font-mono tabular-nums">
              {stats.confirmedPayments} pagos conciliados · MRR activo
            </p>
          </div>
        </div>
      </div>

      {/* Bottom Split Tables: Cutoffs & Installations */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Upcoming Cutoffs */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Próximas fechas de corte</h2>
              <p className="text-xs text-slate-500">Ordenados por vencimiento más cercano</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('clientes')}
              className="text-xs font-medium text-[#0B4F9C] hover:text-[#083C77] whitespace-nowrap cursor-pointer"
            >
              Ver todos
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-medium text-slate-500">
                  <th className="px-6 py-3">Cliente</th>
                  <th className="px-4 py-3">Fecha corte</th>
                  <th className="px-4 py-3 text-right">Mensualidad</th>
                  <th className="px-6 py-3 text-right">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {upcomingCutoffs.length > 0 ? (
                  upcomingCutoffs.map((c) => {
                    const cd = getCutoffCountdown(c.cutoffDate);
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-6 py-3">
                          <p className="font-medium text-slate-900">
                            {c.firstName} {c.lastName}
                          </p>
                          <p className="text-xs text-slate-500 font-mono tabular-nums">{c.cedula}</p>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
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
                        </td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums text-right text-slate-900">
                          {formatUsd(c.monthlyFeeUsd)}
                        </td>
                        <td className="px-6 py-3 text-right text-xs font-medium whitespace-nowrap">
                          <span
                            className={
                              c.status === 'suspendido'
                                ? 'text-red-700'
                                : c.status === 'por_vencer'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                            }
                          >
                            {CLIENT_STATUS_LABELS[c.status]}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={4} className="px-6 py-8 text-center text-xs text-slate-500">
                      Aún no hay clientes registrados. Importa tu hoja Excel o CSV para ver sus fechas de corte.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Open Installations */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Órdenes de instalación activas</h2>
              <p className="text-xs text-slate-500">Sincronizadas con el panel de técnicos</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('instalaciones')}
              className="text-xs font-medium text-[#0B4F9C] hover:text-[#083C77] whitespace-nowrap cursor-pointer"
            >
              Gestionar órdenes
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-medium text-slate-500">
                  <th className="px-6 py-3">Cliente / Zona</th>
                  <th className="px-4 py-3">Plan</th>
                  <th className="px-4 py-3">Fecha</th>
                  <th className="px-6 py-3 text-right">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {openOrders.length > 0 ? (
                  openOrders.map((o) => (
                    <tr key={o.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-6 py-3">
                        <p className="font-medium text-slate-900">{o.clientName}</p>
                        <p className="text-xs text-slate-500">{o.zone || o.address}</p>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                        {o.planName}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                        {formatDateShort(o.scheduledDate)}
                      </td>
                      <td className="px-6 py-3 text-right text-xs font-medium whitespace-nowrap">
                        <span
                          className={
                            o.status === 'disponible' ? 'text-[#0B4F9C]' : 'text-amber-700'
                          }
                        >
                          {o.status === 'disponible' ? 'Disponible' : 'En progreso'}
                        </span>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} className="px-6 py-8 text-center text-xs text-slate-500">
                      Sin órdenes pendientes en este momento.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
