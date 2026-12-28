import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Search,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import type { ClientRecord, CompanySettings, PaymentMethod, PaymentRecord } from '../types';
import {
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  VENEZUELAN_BANKS,
  currentMonthLabel,
  formatBs,
  formatDateShort,
  formatUsd,
  todayIso,
} from '../lib/format';
import {
  type BdvVerificationResponse,
  generateDemoBdvReference,
  simulateBdvApiVerification,
} from '../lib/bdvDemo';
import { recordConfirmedPaymentAtomic } from '../lib/dataService';
import { exportPaymentsToExcel } from '../lib/excel';
import { exportPaymentReceiptPdf } from '../lib/pdf';

interface PaymentsBdvViewProps {
  clients: ClientRecord[];
  payments: PaymentRecord[];
  settings: CompanySettings;
  userUid: string;
  onReload: () => Promise<void>;
  onOpenImport?: () => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function PaymentsBdvView({
  clients,
  payments,
  settings,
  userUid,
  onReload,
  onOpenImport,
  onNotify,
}: PaymentsBdvViewProps) {
  const [selectedClientId, setSelectedClientId] = useState(clients[0]?.id || '');
  const [method, setMethod] = useState<PaymentMethod>('pago_movil_bdv');
  const [originBank, setOriginBank] = useState(VENEZUELAN_BANKS[0]);
  const [reference, setReference] = useState(generateDemoBdvReference());
  const [payerPhone, setPayerPhone] = useState('');
  const [payerCedula, setPayerCedula] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayIso());
  const [monthCovered, setMonthCovered] = useState(currentMonthLabel());
  const [notes, setNotes] = useState('');
  const [customAmountUsd, setCustomAmountUsd] = useState('');

  const [verifying, setVerifying] = useState(false);
  const [lastBdvResponse, setLastBdvResponse] = useState<BdvVerificationResponse | null>(null);
  const [showJson, setShowJson] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'todos' | 'confirmado' | 'pendiente' | 'rechazado'>('todos');

  const activeClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) || clients[0] || null,
    [clients, selectedClientId]
  );

  const amountUsd = customAmountUsd
    ? Math.max(0, Number(customAmountUsd) || 0)
    : activeClient?.monthlyFeeUsd || 0;
  const amountBs = Number((amountUsd * settings.bcvRate).toFixed(2));

  const filteredPayments = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return payments.filter((p) => {
      if (statusFilter !== 'todos' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.clientName.toLowerCase().includes(q) ||
        p.cedula.toLowerCase().includes(q) ||
        p.reference.toLowerCase().includes(q) ||
        (p.bdvConciliationId || '').toLowerCase().includes(q)
      );
    });
  }, [payments, searchTerm, statusFilter]);

  const handleSelectClient = (clientId: string) => {
    setSelectedClientId(clientId);
    const c = clients.find((x) => x.id === clientId);
    if (c) {
      setPayerPhone(c.phone);
      setPayerCedula(c.cedula);
      setCustomAmountUsd(String(c.monthlyFeeUsd));
    }
  };

  const handleVerifyAndRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClient) {
      onNotify('Primero registra al menos un cliente.', 'err');
      return;
    }
    if (reference.trim().length < 4) {
      onNotify('Ingresa un número de referencia válido.', 'err');
      return;
    }

    setVerifying(true);
    setLastBdvResponse(null);
    try {
      let bdvCode = 'MANUAL';
      let conciliationId = '';
      let finalStatus: PaymentRecord['status'] = 'confirmado';

      if (method === 'pago_movil_bdv' || method === 'transferencia_bdv') {
        const res = await simulateBdvApiVerification({
          reference: reference.trim(),
          originBank,
          payerPhone: payerPhone || activeClient.phone,
          payerCedula: payerCedula || activeClient.cedula,
          amountBs,
          paymentDate,
          merchantCode: settings.bdvMerchantCode || 'FIBRAPIN-DEMO-001',
          method,
        });
        setLastBdvResponse(res);
        bdvCode = res.code;
        conciliationId = res.conciliationId;
        finalStatus = res.ok ? 'confirmado' : 'rechazado';
      }

      await recordConfirmedPaymentAtomic({
        client: activeClient,
        reference: reference.trim(),
        originBank,
        payerPhone: payerPhone || activeClient.phone,
        payerCedula: payerCedula || activeClient.cedula,
        amountBs,
        amountUsd,
        bcvRate: settings.bcvRate,
        paymentDate,
        monthCovered,
        method,
        status: finalStatus,
        bdvResponseCode: bdvCode,
        bdvConciliationId: conciliationId,
        notes:
          notes ||
          (finalStatus === 'confirmado'
            ? 'Confirmado y fecha de corte extendida automáticamente.'
            : 'No encontrado en conciliación demo BDV.'),
        uid: userUid,
      });

      await onReload();
      if (finalStatus === 'confirmado') {
        onNotify('Pago conciliado automáticamente. Fecha de corte extendida 1 mes.');
        setReference(generateDemoBdvReference());
        setNotes('');
      } else {
        onNotify('La simulación BDV rechazó el pago. Revisa el detalle.', 'err');
      }
    } catch {
      onNotify('Error al procesar el pago.', 'err');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top BDV Demo Integration Notice (calm, clear, hairline-bordered) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-slate-900">
            Conciliación automática — Simulador API Banco de Venezuela (Demo)
          </h2>
          <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
            Mientras se activan tus credenciales oficiales del Banco de Venezuela, este simulador
            valida referencias en modo prueba, extiende automáticamente la fecha de corte del
            cliente un mes y registra el ingreso en el panel financiero. Referencias terminadas en{' '}
            <span className="font-mono font-medium text-slate-800">0000</span> simulan un rechazo
            bancario.
          </p>
        </div>
        <div className="text-xs font-mono text-slate-600 shrink-0 tabular-nums md:text-right">
          <p>Comercio: {settings.bdvMerchantCode || 'FIBRAPIN-DEMO-001'}</p>
          <p className="text-slate-500">Tasa BCV: {formatBs(settings.bcvRate)}</p>
        </div>
      </div>

      {/* Main Split: Verification Form + Live API Response Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        <form
          onSubmit={handleVerifyAndRecord}
          className="xl:col-span-2 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-base font-semibold text-slate-900">Registrar y verificar pago</h3>
            <button
              type="button"
              onClick={() => setReference(generateDemoBdvReference())}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0B4F9C] hover:text-[#083C77] whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Generar ref. demo
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="space-y-1 text-xs font-medium text-slate-700">
              Cliente *
              <select
                required
                value={activeClient?.id || ''}
                onChange={(e) => handleSelectClient(e.target.value)}
                className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B4F9C]"
              >
                {clients.length === 0 && <option value="">No hay clientes registrados</option>}
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.firstName} {c.lastName} — {c.cedula} ({formatUsd(c.monthlyFeeUsd)})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs font-medium text-slate-700">
              Canal de pago *
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B4F9C]"
              >
                <option value="pago_movil_bdv">Pago Móvil BDV (API Demo)</option>
                <option value="transferencia_bdv">Transferencia BDV (API Demo)</option>
                <option value="efectivo_usd">Efectivo USD (Manual)</option>
                <option value="zelle">Zelle (Manual)</option>
              </select>
            </label>

            <label className="space-y-1 text-xs font-medium text-slate-700">
              Número de referencia *
              <input
                required
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="Ej. 84729103"
                className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
              />
            </label>

            <label className="space-y-1 text-xs font-medium text-slate-700">
              Banco emisor
              <select
                value={originBank}
                onChange={(e) => setOriginBank(e.target.value)}
                className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B4F9C]"
              >
                {VENEZUELAN_BANKS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs font-medium text-slate-700">
              Teléfono pagador
              <input
                value={payerPhone || activeClient?.phone || ''}
                onChange={(e) => setPayerPhone(e.target.value)}
                placeholder="0414-0000000"
                className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
              />
            </label>

            <label className="space-y-1 text-xs font-medium text-slate-700">
              Cédula pagador
              <input
                value={payerCedula || activeClient?.cedula || ''}
                onChange={(e) => setPayerCedula(e.target.value)}
                placeholder="V-18456789"
                className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
              />
            </label>

            <label className="space-y-1 text-xs font-medium text-slate-700">
              Monto (USD) *
              <input
                type="number"
                step="0.01"
                min="0"
                value={customAmountUsd || (activeClient ? String(activeClient.monthlyFeeUsd) : '')}
                onChange={(e) => setCustomAmountUsd(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
              />
            </label>

            <div className="space-y-1 text-xs font-medium text-slate-700">
              <span>Equivalente en Bolívares (BCV)</span>
              <div className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 tabular-nums">
                {formatBs(amountBs)}
              </div>
            </div>

            <label className="space-y-1 text-xs font-medium text-slate-700">
              Fecha de pago *
              <input
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
              />
            </label>

            <label className="space-y-1 text-xs font-medium text-slate-700">
              Mes cubierto *
              <input
                required
                value={monthCovered}
                onChange={(e) => setMonthCovered(e.target.value)}
                className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs font-medium text-slate-700">
            Observaciones (opcional)
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej. Pago reportado por WhatsApp"
              className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
            />
          </label>

          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              Al confirmar, la fecha de corte se prorroga 1 mes automáticamente.
            </p>
            <button
              type="submit"
              disabled={verifying || !activeClient}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              {verifying
                ? 'Consultando API BDV...'
                : method === 'pago_movil_bdv' || method === 'transferencia_bdv'
                ? 'Verificar y confirmar pago (BDV)'
                : 'Registrar pago confirmado'}
            </button>
          </div>
        </form>

        {/* BDV API Response Panel */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Respuesta API Banco de Venezuela</h3>
            {lastBdvResponse && (
              <button
                type="button"
                onClick={() => setShowJson((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#0B4F9C] hover:underline cursor-pointer"
              >
                <Code2 className="w-3.5 h-3.5" />
                {showJson ? 'Ver resumen' : 'Ver JSON'}
              </button>
            )}
          </div>

          {!lastBdvResponse ? (
            <div className="border border-dashed border-slate-200 rounded-lg p-6 text-center space-y-2">
              <p className="text-xs font-medium text-slate-700">Esperando verificación</p>
              <p className="text-xs text-slate-500 leading-relaxed">
                Al verificar un Pago Móvil o Transferencia BDV aquí aparecerá el código de respuesta
                y el identificador de conciliación bancaria.
              </p>
            </div>
          ) : showJson ? (
            <pre className="text-[11px] font-mono bg-[#0F172A] text-slate-100 rounded-lg p-4 overflow-x-auto leading-relaxed">
              {JSON.stringify(lastBdvResponse.rawPayload, null, 2)}
            </pre>
          ) : (
            <div className="space-y-3">
              <div className="flex items-start gap-2.5">
                {lastBdvResponse.ok ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <ShieldAlert className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                )}
                <div>
                  <p
                    className={`text-sm font-semibold ${
                      lastBdvResponse.ok ? 'text-emerald-800' : 'text-red-800'
                    }`}
                  >
                    {lastBdvResponse.ok ? 'Pago conciliado' : 'Pago no encontrado'}
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5">{lastBdvResponse.message}</p>
                </div>
              </div>

              <dl className="divide-y divide-slate-100 text-xs border-t border-slate-100 pt-2">
                <div className="py-2 flex justify-between gap-2">
                  <dt className="text-slate-500">Código BDV</dt>
                  <dd className="font-mono font-medium text-slate-900">{lastBdvResponse.code}</dd>
                </div>
                <div className="py-2 flex justify-between gap-2">
                  <dt className="text-slate-500">Referencia</dt>
                  <dd className="font-mono font-medium text-slate-900">{lastBdvResponse.reference}</dd>
                </div>
                {lastBdvResponse.conciliationId && (
                  <div className="py-2 flex justify-between gap-2">
                    <dt className="text-slate-500">ID Conciliación</dt>
                    <dd className="font-mono text-[11px] text-slate-900 text-right break-all">
                      {lastBdvResponse.conciliationId}
                    </dd>
                  </div>
                )}
                <div className="py-2 flex justify-between gap-2">
                  <dt className="text-slate-500">Monto verificado</dt>
                  <dd className="font-mono font-medium text-slate-900 tabular-nums">
                    {formatBs(lastBdvResponse.amountBsVerified)}
                  </dd>
                </div>
              </dl>
            </div>
          )}

          <div className="border-t border-slate-100 pt-4 text-xs text-slate-500 space-y-1">
            <p className="font-medium text-slate-700">Lista de verificación para producción BDV:</p>
            <p>1. Recibir X-API-Key y código de comercio oficial.</p>
            <p>2. Configurar la clave en el servidor seguro (/api/bdv).</p>
            <p>3. Cambiar el modo de verificación a Producción.</p>
          </div>
        </div>
      </div>

      {/* Payments History Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Historial de pagos y conciliaciones</h3>
            <p className="text-xs text-slate-500">Descarga comprobantes individuales en PDF o exporta a Excel</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar referencia o cliente..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-700"
              aria-label="Filtrar estado de pago"
            >
              <option value="todos">Todos</option>
              <option value="confirmado">Confirmados</option>
              <option value="pendiente">Pendientes</option>
              <option value="rechazado">Rechazados</option>
            </select>
            {onOpenImport && (
              <button
                type="button"
                onClick={onOpenImport}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0B4F9C] bg-white border border-[#0B4F9C]/30 hover:bg-[#0B4F9C]/5 rounded-lg whitespace-nowrap cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Importar CSV
              </button>
            )}
            <button
              type="button"
              onClick={() => exportPaymentsToExcel(filteredPayments, 'xls')}
              disabled={filteredPayments.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Exportar XLS
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/60 text-left text-xs font-medium text-slate-500">
                <th className="px-5 py-3">Fecha</th>
                <th className="px-4 py-3">Cliente</th>
                <th className="px-4 py-3">Referencia</th>
                <th className="px-4 py-3">Canal</th>
                <th className="px-4 py-3 text-right">USD</th>
                <th className="px-4 py-3 text-right">Bs.</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-5 py-3 text-right">Recibo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredPayments.length > 0 ? (
                filteredPayments.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-5 py-3 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                      {formatDateShort(p.paymentDate)}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{p.clientName}</p>
                      <p className="text-xs text-slate-500 font-mono">{p.cedula}</p>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-800 whitespace-nowrap">
                      {p.reference}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                      {PAYMENT_METHOD_LABELS[p.method]}
                      {p.bdvMode === 'demo' && (
                        <span className="text-slate-400"> · Demo</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-right text-slate-900 whitespace-nowrap">
                      {formatUsd(p.amountUsd)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-right text-slate-600 whitespace-nowrap">
                      {formatBs(p.amountBs)}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium whitespace-nowrap">
                      <span
                        className={
                          p.status === 'confirmado'
                            ? 'text-emerald-700'
                            : p.status === 'pendiente'
                            ? 'text-amber-700'
                            : 'text-red-700'
                        }
                      >
                        {PAYMENT_STATUS_LABELS[p.status]}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => exportPaymentReceiptPdf(p, settings.companyName)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#0B4F9C] hover:underline cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        PDF
                      </button>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={8} className="px-6 py-10 text-center text-xs text-slate-500">
                    Aún no hay pagos registrados. Usa el verificador BDV superior para probar el flujo automático.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
