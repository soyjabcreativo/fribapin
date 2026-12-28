import { useState } from 'react';
import { Plus, Save } from 'lucide-react';
import type { CompanySettings, InternetPlan, UserProfile } from '../types';
import { formatUsd } from '../lib/format';
import {
  savePlan,
  saveSettings,
  updateUserRoleAdmin,
} from '../lib/dataService';

interface SettingsViewProps {
  settings: CompanySettings;
  plans: InternetPlan[];
  users: UserProfile[];
  currentUser: UserProfile;
  onReload: () => Promise<void>;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function SettingsView({
  settings,
  plans,
  users,
  currentUser,
  onReload,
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

  return (
    <div className="space-y-6 max-w-4xl">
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
    </div>
  );
}
