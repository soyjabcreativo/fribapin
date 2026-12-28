import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, FileSpreadsheet, Plus, Trash2, X } from 'lucide-react';
import type {
  CompanySettings,
  ExpenseCategory,
  ExpenseEntry,
  IncomeCategory,
  IncomeEntry,
} from '../types';
import {
  EXPENSE_CATEGORY_LABELS,
  INCOME_CATEGORY_LABELS,
  formatBs,
  formatDateShort,
  formatUsd,
  todayIso,
} from '../lib/format';
import {
  createExpense,
  createIncome,
  deleteExpense,
  deleteIncome,
} from '../lib/dataService';
import { exportFinanceToExcel } from '../lib/excel';
import { exportFinanceToPdf } from '../lib/pdf';

interface FinanceViewProps {
  incomes: IncomeEntry[];
  expenses: ExpenseEntry[];
  settings: CompanySettings;
  userUid: string;
  onReload: () => Promise<void>;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

const MONTH_NAMES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const PIE_COLORS = ['#0B4F9C', '#334155', '#0F766E', '#64748B', '#B45309', '#94A3B8', '#B91C1C', '#475569'];

export function FinanceView({
  incomes,
  expenses,
  settings,
  userUid,
  onReload,
  onNotify,
}: FinanceViewProps) {
  const [selectedMonth, setSelectedMonth] = useState<'todos' | string>('todos');
  const [ledgerTab, setLedgerTab] = useState<'ingresos' | 'egresos'>('ingresos');
  const [showModal, setShowModal] = useState<'ingreso' | 'egreso' | null>(null);
  const [saving, setSaving] = useState(false);

  const [incomeForm, setIncomeForm] = useState({
    description: '',
    category: 'mensualidad' as IncomeCategory,
    amountUsd: '',
    date: todayIso(),
    clientName: '',
    method: 'pago_movil_bdv',
  });

  const [expenseForm, setExpenseForm] = useState({
    description: '',
    category: 'enlace_troncal' as ExpenseCategory,
    amountUsd: '',
    date: todayIso(),
    vendor: '',
    paymentMethod: 'transferencia_bdv',
    receiptRef: '',
  });

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    incomes.forEach((i) => set.add(i.date.slice(0, 7)));
    expenses.forEach((e) => set.add(e.date.slice(0, 7)));
    return Array.from(set).sort().reverse();
  }, [incomes, expenses]);

  const filteredIncomes = useMemo(
    () =>
      selectedMonth === 'todos'
        ? incomes
        : incomes.filter((i) => i.date.startsWith(selectedMonth)),
    [incomes, selectedMonth]
  );

  const filteredExpenses = useMemo(
    () =>
      selectedMonth === 'todos'
        ? expenses
        : expenses.filter((e) => e.date.startsWith(selectedMonth)),
    [expenses, selectedMonth]
  );

  const summary = useMemo(() => {
    const totalIn = filteredIncomes.reduce((s, i) => s + i.amountUsd, 0);
    const totalOut = filteredExpenses.reduce((s, e) => s + e.amountUsd, 0);
    const net = totalIn - totalOut;
    const margin = totalIn > 0 ? (net / totalIn) * 100 : 0;
    return { totalIn, totalOut, net, margin };
  }, [filteredIncomes, filteredExpenses]);

  const monthlySeries = useMemo(() => {
    const map = new Map<string, { sortKey: string; label: string; ingresos: number; egresos: number }>();
    const ensure = (iso: string) => {
      const k = iso.slice(0, 7);
      if (!map.has(k)) {
        const [y, m] = k.split('-');
        map.set(k, {
          sortKey: k,
          label: `${MONTH_NAMES[Math.max(0, Number(m) - 1)]} ${y.slice(2)}`,
          ingresos: 0,
          egresos: 0,
        });
      }
      return map.get(k)!;
    };
    incomes.forEach((i) => {
      ensure(i.date).ingresos += i.amountUsd;
    });
    expenses.forEach((e) => {
      ensure(e.date).egresos += e.amountUsd;
    });
    return Array.from(map.values())
      .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
      .map((x) => ({
        ...x,
        ingresos: Number(x.ingresos.toFixed(2)),
        egresos: Number(x.egresos.toFixed(2)),
      }));
  }, [incomes, expenses]);

  const expenseBreakdown = useMemo(() => {
    const map = new Map<ExpenseCategory, number>();
    filteredExpenses.forEach((e) => {
      map.set(e.category, (map.get(e.category) || 0) + e.amountUsd);
    });
    return Array.from(map.entries())
      .map(([cat, value]) => ({
        name: EXPENSE_CATEGORY_LABELS[cat],
        value: Number(value.toFixed(2)),
      }))
      .sort((a, b) => b.value - a.value);
  }, [filteredExpenses]);

  const periodLabel = useMemo(() => {
    if (selectedMonth === 'todos') return 'Histórico acumulado';
    const [y, m] = selectedMonth.split('-');
    return `${MONTH_NAMES[Math.max(0, Number(m) - 1)]} ${y}`;
  }, [selectedMonth]);

  const handleSaveIncome = async (e: React.FormEvent) => {
    e.preventDefault();
    const usd = Number(incomeForm.amountUsd);
    if (!incomeForm.description.trim() || !Number.isFinite(usd) || usd <= 0) {
      onNotify('Completa descripción y monto válido.', 'err');
      return;
    }
    setSaving(true);
    try {
      await createIncome(
        {
          description: incomeForm.description,
          category: incomeForm.category,
          amountUsd: usd,
          amountBs: Number((usd * settings.bcvRate).toFixed(2)),
          bcvRate: settings.bcvRate,
          date: incomeForm.date,
          clientName: incomeForm.clientName,
          method: incomeForm.method,
        },
        userUid
      );
      setShowModal(null);
      setIncomeForm({
        description: '',
        category: 'mensualidad',
        amountUsd: '',
        date: todayIso(),
        clientName: '',
        method: 'pago_movil_bdv',
      });
      await onReload();
      onNotify('Ingreso registrado.');
    } catch {
      onNotify('No se pudo registrar el ingreso.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const usd = Number(expenseForm.amountUsd);
    if (!expenseForm.description.trim() || !Number.isFinite(usd) || usd <= 0) {
      onNotify('Completa descripción y monto válido.', 'err');
      return;
    }
    setSaving(true);
    try {
      await createExpense(
        {
          description: expenseForm.description,
          category: expenseForm.category,
          amountUsd: usd,
          amountBs: Number((usd * settings.bcvRate).toFixed(2)),
          bcvRate: settings.bcvRate,
          date: expenseForm.date,
          vendor: expenseForm.vendor,
          paymentMethod: expenseForm.paymentMethod,
          receiptRef: expenseForm.receiptRef,
        },
        userUid
      );
      setShowModal(null);
      setExpenseForm({
        description: '',
        category: 'enlace_troncal',
        amountUsd: '',
        date: todayIso(),
        vendor: '',
        paymentMethod: 'transferencia_bdv',
        receiptRef: '',
      });
      await onReload();
      onNotify('Egreso registrado.');
    } catch {
      onNotify('No se pudo registrar el egreso.', 'err');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-[#0B4F9C]"
            aria-label="Seleccionar período"
          >
            <option value="todos">Todos los meses</option>
            {availableMonths.map((m) => {
              const [y, mo] = m.split('-');
              return (
                <option key={m} value={m}>
                  {MONTH_NAMES[Math.max(0, Number(mo) - 1)]} {y}
                </option>
              );
            })}
          </select>
          <span className="text-xs text-slate-500 font-mono">
            Tasa BCV: {formatBs(settings.bcvRate)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => exportFinanceToExcel(filteredIncomes, filteredExpenses, periodLabel, settings.bcvRate, 'xls')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Exportar XLS
          </button>
          <button
            type="button"
            onClick={() => exportFinanceToPdf(filteredIncomes, filteredExpenses, periodLabel, settings.bcvRate)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Exportar PDF
          </button>
          <button
            type="button"
            onClick={() => setShowModal('egreso')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Registrar egreso
          </button>
          <button
            type="button"
            onClick={() => setShowModal('ingreso')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] rounded-lg whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Registrar ingreso
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Ingresos ({periodLabel})</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700">
            {formatUsd(summary.totalIn)}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            {formatBs(summary.totalIn * settings.bcvRate)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Egresos ({periodLabel})</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatUsd(summary.totalOut)}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            {formatBs(summary.totalOut * settings.bcvRate)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Utilidad neta</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums ${
              summary.net >= 0 ? 'text-[#0B4F9C]' : 'text-red-700'
            }`}
          >
            {formatUsd(summary.net)}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            {formatBs(summary.net * settings.bcvRate)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Margen operativo</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {summary.margin.toFixed(1)}%
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            {filteredIncomes.length} ingresos · {filteredExpenses.length} egresos
          </p>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-sm font-semibold text-slate-900">Evolución mensual (Ingresos vs. Egresos)</h3>
          <p className="text-xs text-slate-500 mb-5">Valores expresados en dólares estadounidenses (USD)</p>
          {monthlySeries.length > 0 ? (
            <ResponsiveContainer width="100%" height={270}>
              <BarChart data={monthlySeries} barGap={6}>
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
                  formatter={(v, name) => [
                    formatUsd(Number(v ?? 0)),
                    name === 'ingresos' ? 'Ingresos' : 'Egresos',
                  ]}
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #E2E8F0',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="ingresos" fill="#0B4F9C" radius={[4, 4, 0, 0]} maxBarSize={42} />
                <Bar dataKey="egresos" fill="#94A3B8" radius={[4, 4, 0, 0]} maxBarSize={42} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-[270px] flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
              Sin movimientos suficientes para graficar.
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col">
          <h3 className="text-sm font-semibold text-slate-900">Egresos por categoría</h3>
          <p className="text-xs text-slate-500 mb-3">Distribución de gastos operativos</p>
          {expenseBreakdown.length > 0 ? (
            <>
              <div className="h-[190px]">
                <ResponsiveContainer width="100%" height={190}>
                  <PieChart>
                    <Pie
                      data={expenseBreakdown}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={78}
                      paddingAngle={2}
                    >
                      {expenseBreakdown.map((item, idx) => (
                        <Cell key={item.name} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(val) => formatUsd(Number(val ?? 0))} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-1.5 mt-2 border-t border-slate-100 pt-3">
                {expenseBreakdown.slice(0, 5).map((item, idx) => (
                  <div key={item.name} className="flex items-center justify-between text-xs gap-2">
                    <span className="flex items-center gap-2 text-slate-600 truncate">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: PIE_COLORS[idx % PIE_COLORS.length] }}
                      />
                      <span className="truncate">{item.name}</span>
                    </span>
                    <span className="font-mono tabular-nums text-slate-900 shrink-0">
                      {formatUsd(item.value)}
                    </span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="flex-1 min-h-[190px] flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
              Sin egresos registrados.
            </div>
          )}
        </div>
      </div>

      {/* Ledger Tables */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setLedgerTab('ingresos')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                ledgerTab === 'ingresos'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Ingresos ({filteredIncomes.length})
            </button>
            <button
              type="button"
              onClick={() => setLedgerTab('egresos')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                ledgerTab === 'egresos'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Egresos ({filteredExpenses.length})
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          {ledgerTab === 'ingresos' ? (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/60 text-left text-xs font-medium text-slate-500">
                  <th className="px-5 py-3">Fecha</th>
                  <th className="px-4 py-3">Descripción</th>
                  <th className="px-4 py-3">Categoría</th>
                  <th className="px-4 py-3">Método</th>
                  <th className="px-4 py-3 text-right">USD</th>
                  <th className="px-4 py-3 text-right">Bs.</th>
                  <th className="px-5 py-3 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredIncomes.length > 0 ? (
                  filteredIncomes.map((i) => (
                    <tr key={i.id} className="hover:bg-slate-50/80">
                      <td className="px-5 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                        {formatDateShort(i.date)}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium text-slate-900">
                        {i.description}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        {INCOME_CATEGORY_LABELS[i.category]}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                        {i.method}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums text-right text-emerald-700 font-medium whitespace-nowrap">
                        {formatUsd(i.amountUsd)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums text-right text-slate-600 whitespace-nowrap">
                        {formatBs(i.amountBs)}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteIncome(i.id);
                            await onReload();
                            onNotify('Ingreso eliminado.');
                          }}
                          className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                          aria-label="Eliminar ingreso"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={7} className="px-6 py-10 text-center text-xs text-slate-500">
                      No hay ingresos registrados en este período.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/60 text-left text-xs font-medium text-slate-500">
                  <th className="px-5 py-3">Fecha</th>
                  <th className="px-4 py-3">Descripción</th>
                  <th className="px-4 py-3">Categoría</th>
                  <th className="px-4 py-3">Proveedor</th>
                  <th className="px-4 py-3 text-right">USD</th>
                  <th className="px-4 py-3 text-right">Bs.</th>
                  <th className="px-5 py-3 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredExpenses.length > 0 ? (
                  filteredExpenses.map((e) => (
                    <tr key={e.id} className="hover:bg-slate-50/80">
                      <td className="px-5 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                        {formatDateShort(e.date)}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium text-slate-900">
                        {e.description}
                        {e.receiptRef && (
                          <span className="text-slate-400 font-mono"> · {e.receiptRef}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        {EXPENSE_CATEGORY_LABELS[e.category]}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        {e.vendor || '—'}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums text-right text-slate-900 font-medium whitespace-nowrap">
                        {formatUsd(e.amountUsd)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums text-right text-slate-600 whitespace-nowrap">
                        {formatBs(e.amountBs)}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteExpense(e.id);
                            await onReload();
                            onNotify('Egreso eliminado.');
                          }}
                          className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                          aria-label="Eliminar egreso"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={7} className="px-6 py-10 text-center text-xs text-slate-500">
                      No hay egresos registrados en este período.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Create Income / Expense Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {showModal === 'ingreso' ? 'Registrar ingreso' : 'Registrar egreso'}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {showModal === 'ingreso' ? (
              <form onSubmit={handleSaveIncome} className="p-6 space-y-4">
                <label className="block space-y-1 text-xs font-medium text-slate-700">
                  Descripción *
                  <input
                    required
                    value={incomeForm.description}
                    onChange={(e) => setIncomeForm({ ...incomeForm, description: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                  />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    Categoría
                    <select
                      value={incomeForm.category}
                      onChange={(e) =>
                        setIncomeForm({ ...incomeForm, category: e.target.value as IncomeCategory })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {(Object.keys(INCOME_CATEGORY_LABELS) as IncomeCategory[]).map((k) => (
                        <option key={k} value={k}>
                          {INCOME_CATEGORY_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    Monto (USD) *
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={incomeForm.amountUsd}
                      onChange={(e) => setIncomeForm({ ...incomeForm, amountUsd: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    Fecha *
                    <input
                      type="date"
                      required
                      value={incomeForm.date}
                      onChange={(e) => setIncomeForm({ ...incomeForm, date: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    Método
                    <select
                      value={incomeForm.method}
                      onChange={(e) => setIncomeForm({ ...incomeForm, method: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="pago_movil_bdv">Pago Móvil BDV</option>
                      <option value="transferencia_bdv">Transferencia BDV</option>
                      <option value="efectivo_usd">Efectivo USD</option>
                      <option value="zelle">Zelle</option>
                    </select>
                  </label>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowModal(null)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] rounded-lg cursor-pointer"
                  >
                    {saving ? 'Guardando...' : 'Guardar ingreso'}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleSaveExpense} className="p-6 space-y-4">
                <label className="block space-y-1 text-xs font-medium text-slate-700">
                  Descripción *
                  <input
                    required
                    value={expenseForm.description}
                    onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                  />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    Categoría
                    <select
                      value={expenseForm.category}
                      onChange={(e) =>
                        setExpenseForm({ ...expenseForm, category: e.target.value as ExpenseCategory })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {(Object.keys(EXPENSE_CATEGORY_LABELS) as ExpenseCategory[]).map((k) => (
                        <option key={k} value={k}>
                          {EXPENSE_CATEGORY_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    Monto (USD) *
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={expenseForm.amountUsd}
                      onChange={(e) => setExpenseForm({ ...expenseForm, amountUsd: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    Fecha *
                    <input
                      type="date"
                      required
                      value={expenseForm.date}
                      onChange={(e) => setExpenseForm({ ...expenseForm, date: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    Proveedor
                    <input
                      value={expenseForm.vendor}
                      onChange={(e) => setExpenseForm({ ...expenseForm, vendor: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </label>
                </div>
                <label className="block space-y-1 text-xs font-medium text-slate-700">
                  N° Comprobante / Factura
                  <input
                    value={expenseForm.receiptRef}
                    onChange={(e) => setExpenseForm({ ...expenseForm, receiptRef: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </label>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowModal(null)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] rounded-lg cursor-pointer"
                  >
                    {saving ? 'Guardando...' : 'Guardar egreso'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
