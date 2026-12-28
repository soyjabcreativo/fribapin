import { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'header' | 'card';
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

export function PWAInstallButton({ variant = 'sidebar', onNotify }: PWAInstallButtonProps) {
  const { canInstall, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled && variant !== 'card') {
    return null;
  }

  const handleClick = async () => {
    if (canInstall) {
      const outcome = await promptInstall();
      if (outcome === 'accepted') {
        onNotify?.('Fibrapin instalada correctamente en tu dispositivo.');
      }
      return;
    }
    setShowGuide(true);
  };

  const buttonNode =
    variant === 'header' ? (
      <button
        type="button"
        onClick={() => void handleClick()}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0B4F9C] bg-white border border-[#0B4F9C]/30 hover:bg-[#0B4F9C]/5 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden sm:inline">Instalar app</span>
      </button>
    ) : variant === 'card' ? (
      isInstalled ? (
        <span className="text-xs font-medium text-emerald-700 whitespace-nowrap">
          Aplicación ya instalada
        </span>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Instalar Fibrapin</span>
        </button>
      )
    ) : (
      <button
        type="button"
        onClick={() => void handleClick()}
        className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-[#0B4F9C] hover:bg-[#0B4F9C]/10 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>Instalar aplicación</span>
      </button>
    );

  return (
    <>
      {buttonNode}

      {showGuide && (
        <div className="fixed inset-0 z-[60] bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Smartphone className="w-5 h-5 text-[#0B4F9C] shrink-0" />
                <h3 className="text-base font-semibold text-slate-900">
                  Instalar Fibrapin en tu equipo
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="text-sm text-slate-600 space-y-2.5 list-decimal list-inside leading-relaxed">
                <li>
                  Toca el botón{' '}
                  <span className="inline-flex items-center gap-1 font-medium text-slate-900">
                    Compartir <Share className="w-3.5 h-3.5" />
                  </span>{' '}
                  en la barra de Safari.
                </li>
                <li>
                  Desliza hacia abajo y selecciona{' '}
                  <strong className="text-slate-900">Agregar a pantalla de inicio</strong>.
                </li>
                <li>
                  Pulsa <strong className="text-slate-900">Agregar</strong> para abrir Fibrapin como
                  aplicación independiente.
                </li>
              </ol>
            ) : (
              <ol className="text-sm text-slate-600 space-y-2.5 list-decimal list-inside leading-relaxed">
                <li>
                  Abre el menú de tu navegador (Chrome, Edge o Brave) o busca el ícono de instalación
                  en la barra de direcciones.
                </li>
                <li>
                  Selecciona <strong className="text-slate-900">Instalar Fibrapin</strong> o{' '}
                  <strong className="text-slate-900">Agregar a la pantalla principal</strong>.
                </li>
                <li>
                  Si abriste la app dentro de una vista integrada, ábrela primero en una pestaña
                  directa del navegador para activar la instalación automática.
                </li>
              </ol>
            )}

            <div className="pt-2 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F9C] hover:bg-[#083C77] rounded-lg cursor-pointer"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
