import { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { ArrowRight, KeyRound, Mail, ShieldCheck, UserPlus, Wrench } from 'lucide-react';
import type { UserProfile } from '../types';
import { auth, googleProvider } from '../lib/firebase';
import { isSupabaseAuthConfigured, supabase } from '../lib/supabase';
import { loginWithSqlite } from '../lib/sqliteClient';
import { PWAInstallButton } from './PWAInstallButton';

const LOGIN_FIBER_IMG = '/src/assets/images/fibrapin_login_fiber_1798469237946.jpg';

interface LoginScreenProps {
  onSelectTarget?: (target: 'admin' | 'tecnico') => void;
  onDemoLogin: (profile: UserProfile) => void;
}

export function LoginScreen({ onSelectTarget, onDemoLogin }: LoginScreenProps) {
  const [authTab, setAuthTab] = useState<'supabase' | 'demo'>(
    isSupabaseAuthConfigured ? 'supabase' : 'demo'
  );
  const [supabaseMode, setSupabaseMode] = useState<'login' | 'signup' | 'reset'>('login');

  // Supabase Auth state
  const [sbEmail, setSbEmail] = useState('');
  const [sbPassword, setSbPassword] = useState('');
  const [sbFullName, setSbFullName] = useState('');
  const [sbLoading, setSbLoading] = useState(false);
  const [sbInfoMsg, setSbInfoMsg] = useState('');

  // Demo SQLite state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [imgFailed, setImgFailed] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);

  const handleSupabaseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setErrorMsg('');
    setSbInfoMsg('');
    setSbLoading(true);
    onSelectTarget?.('admin');

    try {
      const cleanEmail = sbEmail.trim();
      if (!cleanEmail) {
        setErrorMsg('Ingresa un correo electrónico válido.');
        return;
      }

      if (supabaseMode === 'reset') {
        const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
          redirectTo: window.location.origin,
        });
        if (error) throw error;
        setSbInfoMsg('Te enviamos un enlace de recuperación a tu correo electrónico.');
        return;
      }

      if (sbPassword.length < 6) {
        setErrorMsg('La contraseña debe tener al menos 6 caracteres.');
        return;
      }

      if (supabaseMode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password: sbPassword,
          options: {
            emailRedirectTo: window.location.origin,
            data: {
              full_name: sbFullName.trim() || cleanEmail.split('@')[0],
            },
          },
        });
        if (error) throw error;
        if (!data.session) {
          setSbInfoMsg(
            'Cuenta creada. Revisa tu bandeja de entrada para confirmar el correo e iniciar sesión.'
          );
          setSupabaseMode('login');
        }
        return;
      }

      const { error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password: sbPassword,
      });
      if (error) throw error;
    } catch (err) {
      const raw = err instanceof Error ? err.message : '';
      if (raw.toLowerCase().includes('invalid login credentials')) {
        setErrorMsg('Correo o contraseña incorrectos en Supabase.');
      } else if (raw.toLowerCase().includes('email not confirmed')) {
        setErrorMsg('Debes confirmar tu correo electrónico antes de iniciar sesión.');
      } else if (raw.toLowerCase().includes('user already registered')) {
        setErrorMsg('Este correo ya está registrado. Cambia a "Iniciar sesión".');
      } else {
        setErrorMsg(raw || 'No se pudo autenticar con Supabase.');
      }
    } finally {
      setSbLoading(false);
    }
  };

  const handleSupabaseGoogle = async () => {
    if (!supabase) return;
    setErrorMsg('');
    setSbInfoMsg('');
    setSbLoading(true);
    onSelectTarget?.('admin');
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
        },
      });
      if (error) throw error;
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo iniciar sesión con Google en Supabase.'
      );
      setSbLoading(false);
    }
  };

  const handleDemoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setLoginLoading(true);
    try {
      const { user } = await loginWithSqlite(username, password);
      onDemoLogin(user);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `${err.message} Prueba con demoadmin / demoadmin o demotec / demotec.`
          : 'Usuario o contraseña incorrectos. Prueba con demoadmin / demoadmin o demotec / demotec.'
      );
    } finally {
      setLoginLoading(false);
    }
  };

  const handleQuickDemo = async (userKey: 'demoadmin' | 'demotec') => {
    setErrorMsg('');
    setUsername(userKey);
    setPassword(userKey);
    setLoginLoading(true);
    try {
      const { user } = await loginWithSqlite(userKey, userKey);
      onDemoLogin(user);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo iniciar sesión en el servidor SQLite.'
      );
    } finally {
      setLoginLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMsg('');
    setGoogleLoading(true);
    onSelectTarget?.('admin');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('popup-closed-by-user')) {
        setErrorMsg('Inicio de sesión con Google cancelado.');
      } else if (msg.includes('popup-blocked')) {
        setErrorMsg('El navegador bloqueó la ventana de acceso. Permite ventanas emergentes e intenta de nuevo.');
      } else {
        setErrorMsg('No se pudo iniciar sesión con Google. Intenta nuevamente.');
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F6F9] flex flex-col lg:flex-row">
      {/* Left Brand & Form Pane */}
      <div className="flex-1 flex flex-col justify-between px-8 py-10 lg:px-16 lg:py-12 max-w-2xl mx-auto lg:mx-0 lg:max-w-[52%]">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <svg
              width="28"
              height="28"
              viewBox="0 0 28 28"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
            >
              <rect width="28" height="28" rx="7" fill="#0B4F9C" />
              <path
                d="M8 19L14 9L20 19"
                stroke="white"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M11 19L14 14L17 19"
                stroke="#93C5FD"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className="font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap">
              Fibrapin
            </span>
          </div>
          <PWAInstallButton variant="header" />
        </div>

        <div className="my-10 lg:my-0 max-w-md space-y-6">
          <div className="space-y-3">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-[1.12] [text-wrap:balance]">
              Control operativo para tu red de fibra óptica
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              {isSupabaseAuthConfigured
                ? 'Inicia sesión directamente con tu cuenta de Supabase o explora el sistema en modo demostración.'
                : 'Ingresa con las cuentas de prueba para explorar el panel administrativo o con tu cuenta en la nube.'}
            </p>
          </div>

          {isSupabaseAuthConfigured && (
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-200/70 rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setAuthTab('supabase');
                  setErrorMsg('');
                  setSbInfoMsg('');
                }}
                className={`py-2 px-3 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  authTab === 'supabase'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Cuenta Supabase
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthTab('demo');
                  setErrorMsg('');
                  setSbInfoMsg('');
                }}
                className={`py-2 px-3 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  authTab === 'demo'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Demo SQLite
              </button>
            </div>
          )}

          {isSupabaseAuthConfigured && authTab === 'supabase' ? (
            <form
              onSubmit={handleSupabaseSubmit}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  {supabaseMode === 'signup' ? (
                    <UserPlus className="w-4 h-4 text-[#0B4F9C]" />
                  ) : supabaseMode === 'reset' ? (
                    <KeyRound className="w-4 h-4 text-[#0B4F9C]" />
                  ) : (
                    <Mail className="w-4 h-4 text-[#0B4F9C]" />
                  )}
                  <span>
                    {supabaseMode === 'signup'
                      ? 'Crear cuenta en Supabase'
                      : supabaseMode === 'reset'
                      ? 'Recuperar contraseña'
                      : 'Acceso directo Supabase'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg('');
                    setSbInfoMsg('');
                    setSupabaseMode(supabaseMode === 'login' ? 'signup' : 'login');
                  }}
                  className="text-xs font-medium text-[#0B4F9C] hover:underline cursor-pointer"
                >
                  {supabaseMode === 'login' ? 'Crear cuenta' : 'Ya tengo cuenta'}
                </button>
              </div>

              {supabaseMode === 'signup' && (
                <label className="block space-y-1 text-xs font-medium text-slate-700">
                  Nombre completo
                  <input
                    type="text"
                    value={sbFullName}
                    onChange={(e) => setSbFullName(e.target.value)}
                    placeholder="Ej. Carlos Mendoza"
                    autoComplete="name"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F9C]/20 focus:border-[#0B4F9C]"
                  />
                </label>
              )}

              <label className="block space-y-1 text-xs font-medium text-slate-700">
                Correo electrónico
                <input
                  type="email"
                  required
                  value={sbEmail}
                  onChange={(e) => setSbEmail(e.target.value)}
                  placeholder="usuario@empresa.com"
                  autoComplete="email"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F9C]/20 focus:border-[#0B4F9C]"
                />
              </label>

              {supabaseMode !== 'reset' && (
                <label className="block space-y-1 text-xs font-medium text-slate-700">
                  <div className="flex items-center justify-between">
                    <span>Contraseña</span>
                    {supabaseMode === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setErrorMsg('');
                          setSbInfoMsg('');
                          setSupabaseMode('reset');
                        }}
                        className="text-[11px] font-normal text-slate-500 hover:text-[#0B4F9C] cursor-pointer"
                      >
                        ¿Olvidaste tu contraseña?
                      </button>
                    )}
                  </div>
                  <input
                    type="password"
                    required
                    value={sbPassword}
                    onChange={(e) => setSbPassword(e.target.value)}
                    placeholder="Mínimo 6 caracteres"
                    autoComplete={supabaseMode === 'signup' ? 'new-password' : 'current-password'}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F9C]/20 focus:border-[#0B4F9C]"
                  />
                </label>
              )}

              {errorMsg && (
                <p className="text-xs text-red-700 font-medium" role="alert">
                  {errorMsg}
                </p>
              )}
              {sbInfoMsg && (
                <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 font-medium">
                  {sbInfoMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={sbLoading}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                <span>
                  {sbLoading
                    ? 'Procesando...'
                    : supabaseMode === 'signup'
                    ? 'Registrarme en Supabase'
                    : supabaseMode === 'reset'
                    ? 'Enviar correo de recuperación'
                    : 'Entrar con Supabase'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>

              {supabaseMode === 'login' && (
                <div className="pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={sbLoading}
                    onClick={() => void handleSupabaseGoogle()}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                  >
                    <span>Continuar con Google (Supabase)</span>
                  </button>
                </div>
              )}
            </form>
          ) : (
            <>
              {/* Demo Login Form */}
              <form
                onSubmit={handleDemoSubmit}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    Usuario
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="demoadmin o demotec"
                      autoComplete="username"
                      className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F9C]/20 focus:border-[#0B4F9C]"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    Contraseña
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      autoComplete="current-password"
                      className="w-full px-3 py-2 text-sm font-mono font-normal border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F9C]/20 focus:border-[#0B4F9C]"
                    />
                  </label>
                </div>

                {errorMsg && (
                  <p className="text-xs text-red-700 font-medium" role="alert">
                    {errorMsg}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={loginLoading}
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  <span>{loginLoading ? 'Iniciando sesión...' : 'Iniciar sesión'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <p className="text-[11px] font-medium text-slate-500">
                    Acceso rápido de prueba (usuario y clave idénticos):
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={loginLoading}
                      onClick={() => void handleQuickDemo('demoadmin')}
                      className="inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-[#0B4F9C] bg-[#0B4F9C]/5 hover:bg-[#0B4F9C]/10 border border-[#0B4F9C]/20 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>demoadmin</span>
                    </button>
                    <button
                      type="button"
                      disabled={loginLoading}
                      onClick={() => void handleQuickDemo('demotec')}
                      className="inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Wrench className="w-3.5 h-3.5 shrink-0" />
                      <span>demotec</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed pt-1">
                    Los cambios y clientes importados se guardan de forma permanente en la base de
                    datos SQLite del servidor.
                  </p>
                </div>
              </form>

              {!isSupabaseAuthConfigured && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                  <span className="text-xs text-slate-500">¿Acceso a tu cuenta real en la nube?</span>
                  <button
                    type="button"
                    onClick={handleGoogleLogin}
                    disabled={googleLoading}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>{googleLoading ? 'Conectando...' : 'Ingresar con Google'}</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <p className="text-xs text-slate-500">
          Fibrapin Telecom · Gestión ISP de fibra óptica
        </p>
      </div>

      {/* Right Visual Column */}
      <div className="relative hidden lg:flex lg:w-[48%] bg-[#0B1220] overflow-hidden">
        {!imgFailed ? (
          <img
            src={LOGIN_FIBER_IMG}
            alt="Líneas de fibra óptica de precisión iluminadas en azul cobalto"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover object-center"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-[#0B1220] via-[#0B2D5C] to-[#0F172A]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#080E1A]/90 via-[#080E1A]/30 to-transparent" />
        <div className="absolute bottom-10 left-10 right-10 text-white space-y-2">
          <p className="text-xs tracking-wide text-slate-300">
            Conciliación bancaria · Despacho técnico · Reportería financiera
          </p>
          <p className="font-display text-2xl font-semibold leading-snug max-w-md [text-wrap:balance]">
            Visibilidad total de tu operación diaria sin hojas sueltas.
          </p>
        </div>
      </div>
    </div>
  );
}
