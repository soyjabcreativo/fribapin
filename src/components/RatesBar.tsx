import { RefreshCw } from 'lucide-react';
import type { LiveRates } from '../types';

interface RatesBarProps {
  rates: LiveRates | null;
  loading: boolean;
  onRefresh: () => void;
}

function fmtRate(v?: number): string {
  if (!v || !Number.isFinite(v)) return '—';
  return new Intl.NumberFormat('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(v);
}

export function RatesBar({ rates, loading, onRefresh }: RatesBarProps) {
  return (
    <div
      aria-label="Tasas de cambio actuales"
      className="hidden md:flex items-center gap-4 text-xs text-slate-600 shrink-0"
    >
      <div className="flex items-center gap-1.5 whitespace-nowrap" title={rates?.bcv.source || 'BCV Oficial'}>
        <span className="font-medium text-slate-500">BCV</span>
        <span className="font-mono font-semibold tabular-nums text-slate-900">
          {fmtRate(rates?.bcv.value)}
        </span>
      </div>

      <span className="text-slate-300" aria-hidden="true">|</span>

      <div className="flex items-center gap-1.5 whitespace-nowrap" title={rates?.euro.source || 'Euro Oficial BCV'}>
        <span className="font-medium text-slate-500">Euro</span>
        <span className="font-mono font-semibold tabular-nums text-slate-900">
          {fmtRate(rates?.euro.value)}
        </span>
      </div>

      <span className="text-slate-300" aria-hidden="true">|</span>

      <div
        className="flex items-center gap-1.5 whitespace-nowrap"
        title={rates?.binance.source || 'Binance P2P USDT/VES'}
      >
        <span className="font-medium text-[#0B4F9C]">Binance</span>
        <span className="font-mono font-semibold tabular-nums text-[#0B4F9C]">
          {fmtRate(rates?.binance.value)}
        </span>
      </div>

      <button
        type="button"
        onClick={onRefresh}
        disabled={loading}
        title="Actualizar tasas en vivo (BCV, Euro y Binance P2P)"
        aria-label="Actualizar tasas en vivo"
        className="p-1 text-slate-400 hover:text-[#0B4F9C] rounded transition-colors cursor-pointer disabled:opacity-50"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
      </button>
    </div>
  );
}
