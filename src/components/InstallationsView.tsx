import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  MapPin,
  Phone,
  Plus,
  Trash2,
  Undo2,
  Wrench,
  X,
} from 'lucide-react';
import type { InstallationOrder, InternetPlan, OrderStatus, UserProfile } from '../types';
import { ORDER_STATUS_LABELS, formatDateShort, todayIso } from '../lib/format';
import {
  claimInstallationOrder,
  completeInstallationOrder,
  createInstallationOrder,
  deleteInstallationOrder,
  releaseInstallationOrder,
} from '../lib/dataService';

interface InstallationsViewProps {
  orders: InstallationOrder[];
  plans: InternetPlan[];
  user: UserProfile;
  isTechnicianMode: boolean;
  onReload: () => Promise<void>;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function InstallationsView({
  orders,
  plans,
  user,
  isTechnicianMode,
  onReload,
  onNotify,
}: InstallationsViewProps) {
  const [filter, setFilter] = useState<'todas' | OrderStatus>(
    isTechnicianMode ? 'disponible' : 'todas'
  );
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [completingOrder, setCompletingOrder] = useState<InstallationOrder | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Admin create order form
  const [form, setForm] = useState({
    clientName: '',
    cedula: '',
    phone: '',
    address: '',
    zone: '',
    planName: plans[0]?.name || 'Fibra Familia 200 Mbps',
    planSpeedMbps: plans[0]?.speedMbps || 200,
    scheduledDate: todayIso(),
    notes: '',
  });

  // Technician completion form
  const [completion, setCompletion] = useState({
    ontSerial: '',
    powerDbm: '-18.5 dBm',
    completionNotes: '',
  });

  const visibleOrders = useMemo(() => {
    if (filter === 'todas') return orders;
    return orders.filter((o) => o.status === filter);
  }, [orders, filter]);

  const counts = useMemo(
    () => ({
      disponible: orders.filter((o) => o.status === 'disponible').length,
      en_progreso: orders.filter((o) => o.status === 'en_progreso').length,
      completada: orders.filter((o) => o.status === 'completada').length,
    }),
    [orders]
  );

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.clientName.trim() || !form.address.trim() || form.phone.trim().length < 5) {
      onNotify('Completa los datos obligatorios de la instalación.', 'err');
      return;
    }
    setSubmitting(true);
    try {
      await createInstallationOrder(form, user.uid);
      setShowCreateModal(false);
      setForm({
        clientName: '',
        cedula: '',
        phone: '',
        address: '',
        zone: '',
        planName: plans[0]?.name || 'Fibra Familia 200 Mbps',
        planSpeedMbps: plans[0]?.speedMbps || 200,
        scheduledDate: todayIso(),
        notes: '',
      });
      await onReload();
      onNotify('Nueva orden creada y publicada en el panel de técnicos.');
    } catch {
      onNotify('No se pudo crear la orden.', 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClaim = async (order: InstallationOrder) => {
    try {
      await claimInstallationOrder(order.id, user.uid, user.displayName);
      await onReload();
      onNotify(`Orden de ${order.clientName} asignada a tu cuadrilla.`);
    } catch {
      onNotify('No se pudo tomar la orden. Puede que ya haya sido asignada.', 'err');
    }
  };

  const handleRelease = async (order: InstallationOrder) => {
    try {
      await releaseInstallationOrder(order.id);
      await onReload();
      onNotify('Orden devuelta a disponibles.');
    } catch {
      onNotify('No se pudo liberar la orden.', 'err');
    }
  };

  const handleCompleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completingOrder) return;
    setSubmitting(true);
    try {
      await completeInstallationOrder(
        completingOrder.id,
        completion.ontSerial,
        completion.powerDbm,
        completion.completionNotes
      );
      setCompletingOrder(null);
      setCompletion({ ontSerial: '', powerDbm: '-18.5 dBm', completionNotes: '' });
      await onReload();
      onNotify('Instalación marcada como completada.');
    } catch {
      onNotify('No se pudo cerrar la instalación.', 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (orderId: string) => {
    try {
      await deleteInstallationOrder(orderId);
      await onReload();
      onNotify('Orden eliminada.');
    } catch {
      onNotify('No se pudo eliminar la orden.', 'err');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header / Role indicator */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            {isTechnicianMode
              ? 'Panel de órdenes técnicas disponibles'
              : 'Gestión de nuevas instalaciones'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isTechnicianMode
              ? 'Toma las órdenes asignables, consulta ubicación/plan y reporta la potencia óptica al finalizar.'
              : 'Cada orden publicada aquí aparece automáticamente en el panel separado de tus técnicos.'}
          </p>
        </div>

        {!isTechnicianMode && (
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Nueva instalación
          </button>
        )}
      </div>

      {/* Filter Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
        {(isTechnicianMode
          ? (['disponible', 'en_progreso', 'completada', 'todas'] as const)
          : (['todas', 'disponible', 'en_progreso', 'completada'] as const)
        ).map((tab) => {
          const active = filter === tab;
          const cnt = tab === 'todas' ? orders.length : counts[tab as 'disponible' | 'en_progreso' | 'completada'];
          return (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab === 'todas'
                ? 'Todas'
                : tab === 'en_progreso' && isTechnicianMode
                ? 'Mis órdenes'
                : ORDER_STATUS_LABELS[tab]}{' '}
              <span className="font-mono tabular-nums text-slate-400 ml-0.5">{cnt}</span>
            </button>
          );
        })}
      </div>

      {/* Orders Grid (clean hairline-bordered cards, no pills) */}
      {visibleOrders.length > 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {visibleOrders.map((order) => {
            const isMine = order.assignedTechId === user.uid;
            return (
              <div
                key={order.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-[15px] font-semibold text-slate-900">
                        {order.clientName}
                      </h3>
                      <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                        {order.cedula} · Prog. {formatDateShort(order.scheduledDate)}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-semibold whitespace-nowrap ${
                        order.status === 'disponible'
                          ? 'text-[#0B4F9C]'
                          : order.status === 'en_progreso'
                          ? 'text-amber-700'
                          : order.status === 'completada'
                          ? 'text-emerald-700'
                          : 'text-slate-500'
                      }`}
                    >
                      {ORDER_STATUS_LABELS[order.status]}
                    </span>
                  </div>

                  <div className="space-y-1.5 text-xs text-slate-600 border-t border-slate-100 pt-3">
                    <p className="flex items-start gap-2">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                      <span>
                        {order.address}
                        {order.zone ? ` (${order.zone})` : ''}
                      </span>
                    </p>
                    <p className="flex items-center gap-2 font-mono tabular-nums">
                      <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>{order.phone}</span>
                    </p>
                    <p className="flex items-center gap-2">
                      <Wrench className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="font-medium text-slate-800">{order.planName}</span>
                    </p>
                  </div>

                  {order.notes && (
                    <p className="text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-lg p-2.5 leading-relaxed">
                      {order.notes}
                    </p>
                  )}

                  {order.status === 'completada' && (order.ontSerial || order.powerDbm || order.completionNotes) && (
                    <div className="text-xs text-emerald-800 bg-emerald-50/60 border border-emerald-200/70 rounded-lg p-2.5 space-y-0.5">
                      <p className="font-medium font-mono">
                        ONT: {order.ontSerial || '—'} · Potencia: {order.powerDbm || '—'}
                      </p>
                      {order.completionNotes && <p className="text-emerald-700">{order.completionNotes}</p>}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                  <span className="text-xs text-slate-500">
                    {order.assignedTechName
                      ? `Técnico: ${order.assignedTechName}`
                      : 'Sin técnico asignado'}
                  </span>

                  <div className="flex items-center gap-2">
                    {order.status === 'disponible' && (
                      <button
                        type="button"
                        onClick={() => handleClaim(order)}
                        className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                      >
                        Tomar orden
                      </button>
                    )}

                    {order.status === 'en_progreso' && (isMine || !isTechnicianMode) && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleRelease(order)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                          Liberar
                        </button>
                        <button
                          type="button"
                          onClick={() => setCompletingOrder(order)}
                          className="inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Finalizar
                        </button>
                      </>
                    )}

                    {!isTechnicianMode && (
                      <button
                        type="button"
                        onClick={() => handleDelete(order.id)}
                        className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                        aria-label="Eliminar orden"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-2">
          <p className="text-sm font-medium text-slate-800">
            No hay órdenes en esta categoría.
          </p>
          <p className="text-xs text-slate-500">
            {isTechnicianMode
              ? 'Cuando administración publique nuevas instalaciones, aparecerán aquí automáticamente.'
              : 'Crea una nueva orden de instalación para asignarla a tus técnicos en calle.'}
          </p>
        </div>
      )}

      {/* Create Order Modal (Admin only) */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[92vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Nueva orden de instalación</h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateOrder} className="p-6 space-y-4">
              <label className="block space-y-1 text-xs font-medium text-slate-700">
                Nombre completo del cliente *
                <input
                  required
                  value={form.clientName}
                  onChange={(e) => setForm({ ...form, clientName: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1 text-xs font-medium text-slate-700">
                  Cédula / RIF *
                  <input
                    required
                    placeholder="V-25901234"
                    value={form.cedula}
                    onChange={(e) => setForm({ ...form, cedula: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium text-slate-700">
                  Teléfono de contacto *
                  <input
                    required
                    placeholder="0414-0000000"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                  />
                </label>
              </div>

              <label className="block space-y-1 text-xs font-medium text-slate-700">
                Dirección exacta *
                <input
                  required
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1 text-xs font-medium text-slate-700">
                  Zona / Sector
                  <input
                    value={form.zone}
                    onChange={(e) => setForm({ ...form, zone: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium text-slate-700">
                  Fecha programada *
                  <input
                    type="date"
                    required
                    value={form.scheduledDate}
                    onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                  />
                </label>
              </div>

              <label className="block space-y-1 text-xs font-medium text-slate-700">
                Plan a instalar *
                <select
                  value={form.planName}
                  onChange={(e) => {
                    const p = plans.find((x) => x.name === e.target.value);
                    setForm({
                      ...form,
                      planName: e.target.value,
                      planSpeedMbps: p?.speedMbps || 0,
                    });
                  }}
                  className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B4F9C]"
                >
                  {plans.length === 0 && (
                    <option value="Fibra Familia 200 Mbps">Fibra Familia 200 Mbps</option>
                  )}
                  {plans.map((p) => (
                    <option key={p.id} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1 text-xs font-medium text-slate-700">
                Notas técnicas (NAP, metraje drop, horario)
                <textarea
                  rows={3}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                />
              </label>

              <div className="pt-3 border-t border-slate-100 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  {submitting ? 'Publicando...' : 'Publicar orden'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Complete Order Modal (Technician / Admin) */}
      {completingOrder && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Finalizar instalación</h3>
              <button
                type="button"
                onClick={() => setCompletingOrder(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCompleteSubmit} className="p-6 space-y-4">
              <p className="text-xs text-slate-600">
                Cliente: <span className="font-semibold text-slate-900">{completingOrder.clientName}</span>
              </p>
              <label className="block space-y-1 text-xs font-medium text-slate-700">
                Serial equipo ONT
                <input
                  placeholder="Ej. HWTC9482A11F"
                  value={completion.ontSerial}
                  onChange={(e) => setCompletion({ ...completion, ontSerial: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                />
              </label>
              <label className="block space-y-1 text-xs font-medium text-slate-700">
                Potencia óptica (dBm)
                <input
                  placeholder="-18.5 dBm"
                  value={completion.powerDbm}
                  onChange={(e) => setCompletion({ ...completion, powerDbm: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                />
              </label>
              <label className="block space-y-1 text-xs font-medium text-slate-700">
                Observaciones de cierre
                <textarea
                  rows={2}
                  value={completion.completionNotes}
                  onChange={(e) => setCompletion({ ...completion, completionNotes: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B4F9C]"
                />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCompletingOrder(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  {submitting ? 'Guardando...' : 'Confirmar cierre'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
