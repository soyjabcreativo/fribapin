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
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0B4F9C] bg-[#0B4F9C]/5 border border-[#0B4F9C]/35 hover:bg-[#0B4F9C]/10 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>Instalar app</span>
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
                  Cómo instalar Fibrapin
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
              <div className="space-y-2.5">
                <p className="text-xs font-semibold text-slate-900">En iPhone o iPad (Safari):</p>
                <ol className="text-sm text-slate-600 space-y-2 list-decimal list-inside leading-relaxed">
                  <li>
                    Toca el botón{' '}
                    <span className="inline-flex items-center gap-1 font-medium text-slate-900">
                      Compartir <Share className="w-3.5 h-3.5" />
                    </span>{' '}
                    en la barra inferior.
                  </li>
                  <li>
                    Selecciona <strong className="text-slate-900">Agregar a pantalla de inicio</strong>.
                  </li>
                  <li>
                    Pulsa <strong className="text-slate-900">Agregar</strong> en la esquina superior
                    derecha.
                  </li>
                </ol>
              </div>
            ) : (
              <div className="space-y-4 text-sm text-slate-600 leading-relaxed">
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-slate-900">En Android (Chrome):</p>
                  <ol className="space-y-1 list-decimal list-inside text-xs">
                    <li>
                      Toca los tres puntos (<strong className="text-slate-900">⋮</strong>) arriba a
                      la derecha.
                    </li>
                    <li>
                      Pulsa <strong className="text-slate-900">Instalar aplicación</strong> o{' '}
                      <strong className="text-slate-900">Agregar a pantalla principal</strong>.
                    </li>
                  </ol>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-slate-100">
                  <p className="text-xs font-semibold text-slate-900">En computadora (Chrome / Edge):</p>
                  <ol className="space-y-1 list-decimal list-inside text-xs">
                    <li>
                      Haz clic en el ícono de <strong className="text-slate-900">Instalar</strong> en
                      la barra de direcciones (arriba a la derecha).
                    </li>
                    <li>
                      Confirma pulsando <strong className="text-slate-900">Instalar</strong>.
                    </li>
                  </ol>
                </div>
              </div>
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
