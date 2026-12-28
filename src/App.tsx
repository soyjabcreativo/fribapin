import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import {
  BarChart3,
  CheckCircle2,
  LayoutDashboard,
  LogOut,
  Menu,
  RefreshCw,
  Settings,
  ShieldCheck,
  Users,
  WalletCards,
  Wrench,
  X,
  AlertCircle,
} from 'lucide-react';
import type {
  AdminTab,
  ClientRecord,
  CompanySettings,
  ExpenseEntry,
  IncomeEntry,
  InstallationOrder,
  InternetPlan,
  LiveRates,
  PaymentRecord,
  UserProfile,
} from './types';
import { BOOTSTRAP_ADMIN_EMAIL, auth, googleProvider } from './lib/firebase';
import { isSupabaseAuthConfigured, supabase } from './lib/supabase';
import {
  DEFAULT_SETTINGS,
  ensureUserProfile,
  fetchAllUsersAdmin,
  fetchClients,
  fetchExpenses,
  fetchIncomes,
  fetchInstallationsAdmin,
  fetchInstallationsForTechnician,
  fetchPayments,
  fetchPlans,
  fetchSettings,
  isDemoMode,
  seedDemoDataset,
  setDemoMode,
} from './lib/dataService';
import { saveDemoSession } from './lib/demoStore';
import {
  loginWithSqlite,
  logoutSqliteSession,
  restoreSqliteSession,
} from './lib/sqliteClient';
import { LoginScreen } from './components/LoginScreen';
import { OverviewView } from './components/OverviewView';
import { ClientsView } from './components/ClientsView';
import { PaymentsBdvView } from './components/PaymentsBdvView';
import { InstallationsView } from './components/InstallationsView';
import { FinanceView } from './components/FinanceView';
import { SettingsView } from './components/SettingsView';
import { RatesBar } from './components/RatesBar';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { fetchLiveRates } from './lib/publicApis';

const NAV_ITEMS: { id: AdminTab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'resumen', label: 'Resumen', icon: LayoutDashboard },
  { id: 'clientes', label: 'Clientes', icon: Users },
  { id: 'pagos', label: 'Pagos y BDV', icon: WalletCards },
  { id: 'instalaciones', label: 'Instalaciones', icon: Wrench },
  { id: 'finanzas', label: 'Finanzas', icon: BarChart3 },
  { id: 'configuracion', label: 'Configuración', icon: Settings },
];

const TAB_TITLES: Record<AdminTab, { title: string; subtitle: string }> = {
  resumen: { title: 'Resumen operativo', subtitle: 'Fibrapin · Panel administrativo' },
  clientes: { title: 'Padrón de clientes', subtitle: 'Fibrapin · Clientes y cortes' },
  pagos: { title: 'Pagos y conciliación BDV', subtitle: 'Fibrapin · Demo API Banco de Venezuela' },
  instalaciones: { title: 'Órdenes de instalación', subtitle: 'Fibrapin · Despacho a cuadrillas' },
  finanzas: { title: 'Ingresos y egresos', subtitle: 'Fibrapin · Gráficos y reportes PDF / XLS' },
  configuracion: { title: 'Configuración', subtitle: 'Fibrapin · Tasa BCV, planes y roles' },
};

function BrandMark() {
  return (
    <div className="flex items-center gap-2.5 shrink-0">
      <svg width="24" height="24" viewBox="0 0 28 28" fill="none" aria-hidden="true">
        <rect width="28" height="28" rx="6" fill="#0B4F9C" />
        <path
          d="M8 19L14 9L20 19"
          stroke="white"
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M11 19L14 14L17 19"
          stroke="#93C5FD"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
        Fibrapin
      </span>
    </div>
  );
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);

  const [activeTab, setActiveTab] = useState<AdminTab>('resumen');
  const [previewTechMode, setPreviewTechMode] = useState(false);
  const [showAdminAccessModal, setShowAdminAccessModal] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const intendedTargetRef = useRef<'admin' | 'tecnico'>('admin');

  const [loadingData, setLoadingData] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [liveRates, setLiveRates] = useState<LiveRates | null>(null);
  const [loadingRates, setLoadingRates] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'err' } | null>(null);

  // Domain state
  const [settings, setSettings] = useState<CompanySettings>(DEFAULT_SETTINGS);
  const [plans, setPlans] = useState<InternetPlan[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [orders, setOrders] = useState<InstallationOrder[]>([]);
  const [incomes, setIncomes] = useState<IncomeEntry[]>([]);
  const [expenses, setExpenses] = useState<ExpenseEntry[]>([]);
  const [usersList, setUsersList] = useState<UserProfile[]>([]);

  const notify = useCallback((msg: string, tone: 'ok' | 'err' = 'ok') => {
    setToast({ msg, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 4200);
  }, []);

  const loadLiveRates = useCallback(async (forceRefresh = false) => {
    setLoadingRates(true);
    try {
      const next = await fetchLiveRates(forceRefresh);
      setLiveRates(next);
    } catch {
      // Keep last known rates
    } finally {
      setLoadingRates(false);
    }
  }, []);

  useEffect(() => {
    void loadLiveRates(false);
  }, [loadLiveRates]);

  useEffect(() => {
    let active = true;
    let unsub: (() => void) | undefined;

    const initAuth = async () => {
      const sqliteUser = await restoreSqliteSession();
      if (!active) return;
      if (sqliteUser) {
        setDemoMode(true);
        setUserProfile(sqliteUser);
        setAuthReady(true);
        return;
      }

      if (isSupabaseAuthConfigured && supabase) {
        const handleSupabaseUser = async (
          sbUser: {
            id: string;
            email?: string;
            email_confirmed_at?: string | null;
            user_metadata?: { full_name?: string; name?: string };
          } | null
        ) => {
          if (!active || isDemoMode()) return;
          if (!sbUser || !sbUser.email) {
            setDemoMode(false);
            setUserProfile(null);
            setAuthReady(true);
            return;
          }
          try {
            setDemoMode(false);
            const displayName =
              sbUser.user_metadata?.full_name ||
              sbUser.user_metadata?.name ||
              sbUser.email.split('@')[0];
            const profile = await ensureUserProfile(
              sbUser.id,
              sbUser.email,
              displayName,
              Boolean(sbUser.email_confirmed_at)
            );
            setUserProfile(profile);
            if (profile.role === 'admin' && intendedTargetRef.current === 'tecnico') {
              setPreviewTechMode(true);
            } else if (profile.role === 'admin') {
              setPreviewTechMode(false);
            } else if (intendedTargetRef.current === 'admin') {
              setShowAdminAccessModal(true);
            }
          } catch (err) {
            console.error(err);
            setUserProfile(null);
          } finally {
            setAuthReady(true);
          }
        };

        const {
          data: { subscription },
        } = supabase.auth.onAuthStateChange((_event, session) => {
          void handleSupabaseUser(session?.user ?? null);
        });
        unsub = () => subscription.unsubscribe();

        const {
          data: { session },
        } = await supabase.auth.getSession();
        await handleSupabaseUser(session?.user ?? null);
        return;
      }

      unsub = onAuthStateChanged(auth, async (fbUser) => {
        if (!active) return;
        if (isDemoMode()) return;
        if (!fbUser || !fbUser.email) {
          setDemoMode(false);
          setUserProfile(null);
          setAuthReady(true);
          return;
        }
        try {
          setDemoMode(false);
          const profile = await ensureUserProfile(
            fbUser.uid,
            fbUser.email,
            fbUser.displayName || fbUser.email.split('@')[0],
            fbUser.emailVerified
          );
          setUserProfile(profile);
          if (profile.role === 'admin' && intendedTargetRef.current === 'tecnico') {
            setPreviewTechMode(true);
          } else if (profile.role === 'admin') {
            setPreviewTechMode(false);
          } else if (intendedTargetRef.current === 'admin') {
            setShowAdminAccessModal(true);
          }
        } catch (err) {
          console.error(err);
          setUserProfile(null);
        } finally {
          setAuthReady(true);
        }
      });
    };

    void initAuth();
    return () => {
      active = false;
      unsub?.();
    };
  }, []);

  const loadWorkspaceData = useCallback(async (profile: UserProfile) => {
    setLoadingData(true);
    try {
      if (profile.role === 'admin') {
        const [s, p, c, pay, ord, inc, exp, usr] = await Promise.all([
          fetchSettings(),
          fetchPlans(false),
          fetchClients(3000),
          fetchPayments(2000),
          fetchInstallationsAdmin(500),
          fetchIncomes(2000),
          fetchExpenses(1000),
          fetchAllUsersAdmin(),
        ]);
        setSettings(s);
        setPlans(p);
        setClients(c);
        setPayments(pay);
        setOrders(ord);
        setIncomes(inc);
        setExpenses(exp);
        setUsersList(usr);
      } else {
        // Strict technician isolation: never query financial or client collections
        const [p, ord] = await Promise.all([
          fetchPlans(true),
          fetchInstallationsForTechnician(profile.uid),
        ]);
        setPlans(p);
        setOrders(ord);
        setClients([]);
        setPayments([]);
        setIncomes([]);
        setExpenses([]);
      }
    } catch (err) {
      console.error(err);
      notify(
        isDemoMode()
          ? 'Error cargando los datos desde SQLite.'
          : 'Error cargando los datos desde la nube.',
        'err'
      );
    } finally {
      setLoadingData(false);
    }
  }, [notify]);

  useEffect(() => {
    if (authReady && userProfile) {
      void loadWorkspaceData(userProfile);
    }
  }, [authReady, userProfile, loadWorkspaceData]);

  const handleReload = useCallback(async () => {
    if (userProfile) {
      await loadWorkspaceData(userProfile);
    }
  }, [userProfile, loadWorkspaceData]);

  const handleSeedDemo = async () => {
    if (!userProfile || userProfile.role !== 'admin') return;
    setSeeding(true);
    try {
      await seedDemoDataset(userProfile.uid, settings.bcvRate);
      await handleReload();
      notify('Datos de prueba cargados correctamente.');
    } catch {
      notify('No se pudieron cargar los datos de prueba.', 'err');
    } finally {
      setSeeding(false);
    }
  };

  const handleDemoLogin = (profile: UserProfile) => {
    setDemoMode(true);
    saveDemoSession(null);
    setPreviewTechMode(false);
    setShowAdminAccessModal(false);
    setActiveTab('resumen');
    setUserProfile(profile);
    notify(
      profile.role === 'admin'
        ? 'Sesión iniciada como demoadmin (SQLite activo).'
        : 'Sesión iniciada como demotec (Portal técnico).'
    );
  };

  const handleSignOut = async () => {
    if (isDemoMode()) {
      await logoutSqliteSession();
      saveDemoSession(null);
      setDemoMode(false);
    } else if (isSupabaseAuthConfigured && supabase) {
      await supabase.auth.signOut();
    } else {
      await signOut(auth);
    }
    setUserProfile(null);
    setPreviewTechMode(false);
    setShowAdminAccessModal(false);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F4F6F9] flex items-center justify-center">
        <p className="text-sm text-slate-500">Cargando Fibrapin...</p>
      </div>
    );
  }

  if (!userProfile) {
    return (
      <LoginScreen
        onSelectTarget={(target) => {
          intendedTargetRef.current = target;
        }}
        onDemoLogin={handleDemoLogin}
      />
    );
  }

  const isEffectiveTechView = userProfile.role === 'tecnico' || previewTechMode;
  const effectiveSettings: CompanySettings =
    liveRates && liveRates.bcv.value > 0
      ? { ...settings, bcvRate: liveRates.bcv.value }
      : settings;

  const fmtRateShort = (v?: number) =>
    v && Number.isFinite(v)
      ? new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)
      : '—';

  const MobileRatesStrip = (
    <div className="md:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center justify-between gap-2 text-[11px]">
      <div className="flex items-center gap-3 overflow-x-auto no-scrollbar">
        <span className="whitespace-nowrap">
          <span className="text-slate-500">BCV </span>
          <span className="font-mono font-semibold tabular-nums text-slate-900">
            {fmtRateShort(liveRates?.bcv.value)}
          </span>
        </span>
        <span className="text-slate-300">|</span>
        <span className="whitespace-nowrap">
          <span className="text-slate-500">Euro </span>
          <span className="font-mono font-semibold tabular-nums text-slate-900">
            {fmtRateShort(liveRates?.euro.value)}
          </span>
        </span>
        <span className="text-slate-300">|</span>
        <span className="whitespace-nowrap">
          <span className="text-[#0B4F9C]">Binance </span>
          <span className="font-mono font-semibold tabular-nums text-[#0B4F9C]">
            {fmtRateShort(liveRates?.binance.value)}
          </span>
        </span>
      </div>
      <button
        type="button"
        onClick={() => void loadLiveRates(true)}
        disabled={loadingRates}
        aria-label="Actualizar tasas en vivo"
        className="p-1 text-slate-400 hover:text-[#0B4F9C] shrink-0 cursor-pointer"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${loadingRates ? 'animate-spin' : ''}`} />
      </button>
    </div>
  );

  // ------------------------------------------------------------------
  // Dedicated, Non-Administrative Technician Portal Shell
  // ------------------------------------------------------------------
  if (isEffectiveTechView) {
    return (
      <div className="min-h-screen bg-[#F4F6F9] flex flex-col">
        <OfflineIndicator />
        <header className="bg-white border-b border-slate-200 px-6 h-16 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-4 min-w-0">
            <BrandMark />
            <span className="text-slate-300 hidden sm:inline">|</span>
            <span className="text-xs font-medium text-slate-600 hidden sm:inline whitespace-nowrap">
              Portal Técnico de Instalaciones
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden xl:flex">
              <RatesBar
                rates={liveRates}
                loading={loadingRates}
                onRefresh={() => void loadLiveRates(true)}
              />
            </div>
            <PWAInstallButton variant="header" onNotify={notify} />
            <button
              type="button"
              onClick={() => {
                if (userProfile.role === 'admin') {
                  setPreviewTechMode(false);
                } else {
                  setShowAdminAccessModal(true);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Panel administrativo</span>
            </button>
            <button
              type="button"
              onClick={handleReload}
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
              aria-label="Actualizar órdenes"
            >
              <RefreshCw className={`w-4 h-4 ${loadingData ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Salir
            </button>
          </div>
        </header>

        <div className="xl:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-3 overflow-x-auto">
            <span className="whitespace-nowrap">
              <span className="text-slate-500">BCV </span>
              <span className="font-mono font-semibold tabular-nums text-slate-900">
                {fmtRateShort(liveRates?.bcv.value)}
              </span>
            </span>
            <span className="text-slate-300">|</span>
            <span className="whitespace-nowrap">
              <span className="text-slate-500">Euro </span>
              <span className="font-mono font-semibold tabular-nums text-slate-900">
                {fmtRateShort(liveRates?.euro.value)}
              </span>
            </span>
            <span className="text-slate-300">|</span>
            <span className="whitespace-nowrap">
              <span className="text-[#0B4F9C]">Binance </span>
              <span className="font-mono font-semibold tabular-nums text-[#0B4F9C]">
                {fmtRateShort(liveRates?.binance.value)}
              </span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => void loadLiveRates(true)}
            disabled={loadingRates}
            aria-label="Actualizar tasas en vivo"
            className="p-1 text-slate-400 hover:text-[#0B4F9C] shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingRates ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <main className="flex-1 max-w-5xl w-full mx-auto px-5 py-8">
          <InstallationsView
            orders={orders}
            plans={plans}
            user={userProfile}
            isTechnicianMode
            onReload={handleReload}
            onNotify={notify}
          />
        </main>

        {showAdminAccessModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="w-5 h-5 text-[#0B4F9C] shrink-0" />
                  <h3 className="text-base font-semibold text-slate-900">
                    Acceso al panel administrativo
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAdminAccessModal(false)}
                  className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Cerrar"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                Sesión actual: <span className="font-mono text-slate-900">{userProfile.email}</span>{' '}
                (rol <strong>Técnico</strong>). Esta cuenta no tiene permisos administrativos ni
                acceso a clientes o finanzas.
              </p>
              <p className="text-xs text-slate-500 leading-relaxed">
                {isDemoMode() ? (
                  <>
                    Sesión iniciada con base de datos SQLite en servidor. Cambia a la cuenta{' '}
                    <span className="font-mono">demoadmin</span> para acceder a clientes, pagos BDV
                    y finanzas.
                  </>
                ) : (
                  <>
                    Para ingresar al panel administrativo, inicia sesión con la cuenta administradora (
                    <span className="font-mono">{BOOTSTRAP_ADMIN_EMAIL}</span>) o solicita que un
                    administrador cambie tu rol en Configuración.
                  </>
                )}
              </p>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowAdminAccessModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Permanecer aquí
                </button>
                {isDemoMode() ? (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const { user } = await loginWithSqlite('demoadmin', 'demoadmin');
                        handleDemoLogin(user);
                      } catch {
                        notify('No se pudo cambiar a la cuenta administradora.', 'err');
                      }
                    }}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    Entrar como demoadmin
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      intendedTargetRef.current = 'admin';
                      setShowAdminAccessModal(false);
                      try {
                        if (isSupabaseAuthConfigured && supabase) {
                          await supabase.auth.signOut();
                          setUserProfile(null);
                        } else {
                          await signInWithPopup(auth, googleProvider);
                        }
                      } catch {
                        notify('No se pudo cambiar de cuenta.', 'err');
                      }
                    }}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    Cambiar a cuenta admin
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {toast && (
          <div
            role="status"
            className={`fixed bottom-5 right-5 z-50 flex items-center gap-2 px-4 py-3 rounded-lg border text-xs font-medium shadow-md ${
              toast.tone === 'ok'
                ? 'bg-white border-emerald-200 text-emerald-800'
                : 'bg-white border-red-200 text-red-800'
            }`}
          >
            {toast.tone === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            )}
            <span>{toast.msg}</span>
          </div>
        )}
      </div>
    );
  }

  // ------------------------------------------------------------------
  // Full Administrative Workspace Shell
  // ------------------------------------------------------------------
  const headerInfo = TAB_TITLES[activeTab];

  return (
    <div className="min-h-screen bg-[#F4F6F9] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 bg-white border-r border-slate-200 shrink-0 sticky top-0 h-screen">
        <div className="h-16 px-6 flex items-center border-b border-slate-100">
          <BrandMark />
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#0B4F9C]/10 text-[#0B4F9C]'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-100 space-y-2">
          <PWAInstallButton variant="sidebar" onNotify={notify} />
          <button
            type="button"
            onClick={() => setPreviewTechMode(true)}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-[#0B4F9C] hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Wrench className="w-3.5 h-3.5 shrink-0" />
            <span>Ver panel técnico</span>
          </button>

          <div className="px-3 py-2 space-y-0.5">
            <p className="text-xs font-semibold text-slate-900 truncate">{userProfile.displayName}</p>
            <p className="text-[11px] text-slate-500 truncate">{userProfile.email}</p>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50/70 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span>Cerrar sesión</span>
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] bg-white h-full flex flex-col border-r border-slate-200 z-10">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-100">
              <BrandMark />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="Cerrar menú"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg ${
                      active ? 'bg-[#0B4F9C]/10 text-[#0B4F9C]' : 'text-slate-600'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-slate-100 space-y-1">
              <PWAInstallButton variant="sidebar" onNotify={notify} />
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setPreviewTechMode(true);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 rounded-lg"
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>Ver panel técnico</span>
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 rounded-lg"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Cerrar sesión</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        <OfflineIndicator />
        <header className="bg-white border-b border-slate-200 px-5 lg:px-8 h-16 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
              aria-label="Abrir menú"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base font-semibold text-slate-900 truncate">
                {headerInfo.title}
              </h1>
              <p className="text-[11px] text-slate-500 hidden sm:block truncate">
                {headerInfo.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            <RatesBar
              rates={liveRates}
              loading={loadingRates}
              onRefresh={() => void loadLiveRates(true)}
            />
            <PWAInstallButton variant="header" onNotify={notify} />
            <button
              type="button"
              onClick={() => {
                void handleReload();
                void loadLiveRates(true);
              }}
              disabled={loadingData}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Actualizar</span>
            </button>
          </div>
        </header>

        {MobileRatesStrip}

        <main className="flex-1 px-5 lg:px-8 py-6 max-w-[1440px] w-full mx-auto">
          {loadingData && clients.length === 0 && incomes.length === 0 && orders.length === 0 ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
                ))}
              </div>
              <div className="h-72 bg-white border border-slate-200 rounded-xl animate-pulse" />
            </div>
          ) : activeTab === 'resumen' ? (
            <OverviewView
              clients={clients}
              payments={payments}
              orders={orders}
              incomes={incomes}
              expenses={expenses}
              settings={effectiveSettings}
              onNavigate={setActiveTab}
              onOpenImport={() => {
                setActiveTab('clientes');
                setShowImportModal(true);
              }}
              onSeedDemo={handleSeedDemo}
              seeding={seeding}
            />
          ) : activeTab === 'clientes' ? (
            <ClientsView
              clients={clients}
              payments={payments}
              plans={plans}
              bcvRate={effectiveSettings.bcvRate}
              userUid={userProfile.uid}
              onReload={handleReload}
              showImportModal={showImportModal}
              setShowImportModal={setShowImportModal}
              onNotify={notify}
            />
          ) : activeTab === 'pagos' ? (
            <PaymentsBdvView
              clients={clients}
              payments={payments}
              settings={effectiveSettings}
              userUid={userProfile.uid}
              onReload={handleReload}
              onOpenImport={() => {
                setActiveTab('clientes');
                setShowImportModal(true);
              }}
              onNotify={notify}
            />
          ) : activeTab === 'instalaciones' ? (
            <InstallationsView
              orders={orders}
              plans={plans}
              user={userProfile}
              isTechnicianMode={false}
              onReload={handleReload}
              onNotify={notify}
            />
          ) : activeTab === 'finanzas' ? (
            <FinanceView
              incomes={incomes}
              expenses={expenses}
              settings={effectiveSettings}
              userUid={userProfile.uid}
              onReload={handleReload}
              onNotify={notify}
            />
          ) : (
            <SettingsView
              settings={effectiveSettings}
              plans={plans}
              users={usersList}
              clients={clients}
              payments={payments}
              orders={orders}
              incomes={incomes}
              expenses={expenses}
              currentUser={userProfile}
              onReload={handleReload}
              onOpenImport={() => {
                setActiveTab('clientes');
                setShowImportModal(true);
              }}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-2 px-4 py-3 rounded-lg border text-xs font-medium shadow-md ${
            toast.tone === 'ok'
              ? 'bg-white border-emerald-200 text-emerald-800'
              : 'bg-white border-red-200 text-red-800'
          }`}
        >
          {toast.tone === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}
