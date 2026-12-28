import { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { ArrowRight, ShieldCheck, Wrench, BarChart3 } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';

const LOGIN_FIBER_IMG = '/src/assets/images/fibrapin_login_fiber_1798469237946.jpg';

interface LoginScreenProps {
  onSelectTarget?: (target: 'admin' | 'tecnico') => void;
}

export function LoginScreen({ onSelectTarget }: LoginScreenProps) {
  const [loadingTarget, setLoadingTarget] = useState<'admin' | 'tecnico' | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [imgFailed, setImgFailed] = useState(false);

  const handleGoogleLogin = async (target: 'admin' | 'tecnico') => {
    setErrorMsg('');
    setLoadingTarget(target);
    onSelectTarget?.(target);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('popup-closed-by-user')) {
        setErrorMsg('Inicio de sesión cancelado.');
      } else if (msg.includes('popup-blocked')) {
        setErrorMsg('El navegador bloqueó la ventana de acceso. Permite ventanas emergentes e intenta de nuevo.');
      } else {
        setErrorMsg('No se pudo iniciar sesión con Google. Intenta nuevamente.');
      }
    } finally {
      setLoadingTarget(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F6F9] flex flex-col lg:flex-row">
      {/* Left Brand & Form Pane */}
      <div className="flex-1 flex flex-col justify-between px-8 py-10 lg:px-16 lg:py-12 max-w-2xl mx-auto lg:mx-0 lg:max-w-[52%]">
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

        <div className="my-12 lg:my-0 max-w-md space-y-8">
          <div className="space-y-4">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-[1.12] [text-wrap:balance]">
              Control operativo para tu red de fibra óptica
            </h1>
            <p className="text-[15px] text-slate-600 leading-relaxed">
              Administra más de 1.000 suscriptores, concilia pagos con el simulador de API del Banco
              de Venezuela, coordina cuadrillas técnicas y controla tus ingresos y egresos desde un
              solo lugar.
            </p>
          </div>

          <div className="space-y-3 border-t border-slate-200 pt-6">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-4 h-4 text-[#0B4F9C] mt-0.5 shrink-0" />
              <p className="text-sm text-slate-700">
                Padrón de clientes con importación masiva desde Excel y verificación automática BDV (demo).
              </p>
            </div>
            <div className="flex items-start gap-3">
              <Wrench className="w-4 h-4 text-[#0B4F9C] mt-0.5 shrink-0" />
              <p className="text-sm text-slate-700">
                Portal independiente para técnicos sin acceso a datos administrativos ni financieros.
              </p>
            </div>
            <div className="flex items-start gap-3">
              <BarChart3 className="w-4 h-4 text-[#0B4F9C] mt-0.5 shrink-0" />
              <p className="text-sm text-slate-700">
                Gráficos de ingresos y egresos con exportación directa en PDF y Excel (.xls / .xlsx).
              </p>
            </div>
          </div>

          <div className="space-y-3 pt-2">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <button
                type="button"
                onClick={() => handleGoogleLogin('admin')}
                disabled={loadingTarget !== null}
                className="inline-flex items-center justify-center gap-2.5 px-5 py-3 text-sm font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  {loadingTarget === 'admin' ? 'Conectando...' : 'Panel administrativo'}
                </span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => handleGoogleLogin('tecnico')}
                disabled={loadingTarget !== null}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Wrench className="w-4 h-4 shrink-0" />
                <span>
                  {loadingTarget === 'tecnico' ? 'Conectando...' : 'Panel de técnicos'}
                </span>
              </button>
            </div>

            {errorMsg && (
              <p className="text-xs text-red-700 font-medium" role="alert">
                {errorMsg}
              </p>
            )}

            <p className="text-xs text-slate-500 leading-relaxed">
              Inicia sesión con Google. Solo las cuentas autorizadas pueden ingresar al panel
              administrativo; los trabajadores ingresan al portal de órdenes.
            </p>
          </div>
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
