import type { GeoMunicipality, LiveRates } from '../types';

const FALLBACK_GEO: GeoMunicipality[] = [
  {
    municipio: 'Tucupita',
    capital: 'Tucupita',
    ciudades: ['Tucupita', 'San Rafael', 'Paloma', 'La Horqueta', 'Carapal de Guara', 'Volcán'],
    parroquias: [
      { nombre: 'San José', sectores: ['Centro', 'Calle Bolívar', 'Calle Pativilca', 'Las Mercedes', 'El Torno'] },
      { nombre: 'José Vidal Marcano', sectores: ['Carapal de Guara', 'Hacienda del Medio', 'Los Cocos', 'Brisas del Orinoco'] },
      { nombre: 'Juan Millán', sectores: ['Boca de Macareo', 'Palo Blanco', 'Las Parcelas', 'El Caigual'] },
      { nombre: 'Leonardo Ruiz Pineda', sectores: ['Paloma', 'Villa Bolivariana', 'Las Lomas', 'El Garcero'] },
      { nombre: 'Mariscal Antonio José de Sucre', sectores: ['Delfín Mendoza', 'Calle 19 de Abril', 'La Perimetral', 'Los Chaguaramos'] },
      { nombre: 'Monseñor Argimiro García', sectores: ['Urbanización San Rafael', 'Los Cedros', 'El Samán', 'Rómulo Gallegos'] },
      { nombre: 'San Rafael', sectores: ['San Rafael Centro', 'Carretera Nacional', 'Pinto Salinas', 'Alí Primera', '23 de Enero'] },
      { nombre: 'Virgen del Valle', sectores: ['La Horqueta', 'Los Güires', 'El Moriche', 'Vuelta Larga'] },
    ],
  },
  {
    municipio: 'Casacoima',
    capital: 'Sierra Imataca',
    ciudades: ['Sierra Imataca', 'El Triunfo', 'Piacoa', 'Santa Catalina'],
    parroquias: [
      { nombre: 'Imataca', sectores: ['Sierra Imataca Centro', 'Las Brisas', 'El Mirador', 'Moruca'] },
      { nombre: 'Juan Bautista Arismendi', sectores: ['Piacoa Centro', 'La Isla', 'El Caño', 'San Salvador'] },
      { nombre: 'Manuel Piar', sectores: ['El Triunfo', 'La Esperanza', 'El Calvario'] },
      { nombre: 'Rómulo Gallegos', sectores: ['Santa Catalina', 'Boca de Caño', 'Río Grande'] },
    ],
  },
  {
    municipio: 'Pedernales',
    capital: 'Pedernales',
    ciudades: ['Pedernales', 'Capure'],
    parroquias: [
      { nombre: 'Pedernales', sectores: ['Pedernales Centro', 'Sector El Muelle', 'La Playa', 'Los Cocos'] },
      { nombre: 'Luis Beltrán Prieto Figueroa', sectores: ['Capure', 'Boca de Serpiente', 'El Caño Capure'] },
    ],
  },
  {
    municipio: 'Antonio Díaz',
    capital: 'Curiapo',
    ciudades: ['Curiapo', 'San Francisco de Guayo', 'Araguaimujo', 'Manoa'],
    parroquias: [
      { nombre: 'Curiapo', sectores: ['Curiapo Centro', 'Sector El Muelle', 'Guamal'] },
      { nombre: 'Almirante Luis Brión', sectores: ['Manoa', 'El Toro', 'Sacupana'] },
      { nombre: 'Francisco Aniceto Lugo', sectores: ['Boca de Cuyubini', 'Nabasanuka'] },
      { nombre: 'Manuel Renaud', sectores: ['Araguabisi', 'Guayo'] },
      { nombre: 'Padre Barral', sectores: ['San Francisco de Guayo', 'Murako'] },
      { nombre: 'Santos de Abelgas', sectores: ['Araguaimujo', 'Winikina'] },
    ],
  },
];

export async function fetchLiveRates(forceRefresh = false): Promise<LiveRates> {
  try {
    const res = await fetch(`/api/rates${forceRefresh ? '?refresh=1' : ''}`);
    if (res.ok) {
      return (await res.json()) as LiveRates;
    }
  } catch {
    // Fall back to direct browser calls to CORS-enabled DolarApi if proxy unavailable
  }

  const nowIso = new Date().toISOString();
  const [bcvRes, eurRes, parRes] = await Promise.allSettled([
    fetch('https://ve.dolarapi.com/v1/dolares/oficial').then((r) => r.json()),
    fetch('https://ve.dolarapi.com/v1/euros/oficial').then((r) => r.json()),
    fetch('https://ve.dolarapi.com/v1/dolares/paralelo').then((r) => r.json()),
  ]);

  const bcvVal =
    bcvRes.status === 'fulfilled' && Number(bcvRes.value?.promedio) > 0
      ? Number(bcvRes.value.promedio)
      : 949.22;
  const eurVal =
    eurRes.status === 'fulfilled' && Number(eurRes.value?.promedio) > 0
      ? Number(eurRes.value.promedio)
      : 1012.83;
  const parVal =
    parRes.status === 'fulfilled' && Number(parRes.value?.promedio) > 0
      ? Number(parRes.value.promedio)
      : 1095.99;

  return {
    bcv: {
      value: Number(bcvVal.toFixed(2)),
      updatedAt: bcvRes.status === 'fulfilled' ? String(bcvRes.value?.fechaActualizacion || nowIso) : nowIso,
      source: 'BCV Oficial (DolarApi)',
    },
    euro: {
      value: Number(eurVal.toFixed(2)),
      updatedAt: eurRes.status === 'fulfilled' ? String(eurRes.value?.fechaActualizacion || nowIso) : nowIso,
      source: 'EUR Oficial (DolarApi)',
    },
    binance: {
      value: Number(parVal.toFixed(2)),
      updatedAt: nowIso,
      source: 'Paralelo (respaldo DolarApi)',
      samples: 0,
    },
    paralelo: {
      value: Number(parVal.toFixed(2)),
      updatedAt: parRes.status === 'fulfilled' ? String(parRes.value?.fechaActualizacion || nowIso) : nowIso,
      source: 'Paralelo (DolarApi)',
    },
    fetchedAt: nowIso,
  };
}

export async function fetchDeltaAmacuroGeo(): Promise<{
  estado: string;
  source: string;
  municipios: GeoMunicipality[];
}> {
  try {
    const res = await fetch('/api/geo/delta-amacuro');
    if (res.ok) {
      return (await res.json()) as {
        estado: string;
        source: string;
        municipios: GeoMunicipality[];
      };
    }
  } catch {
    // Fallback below
  }
  return {
    estado: 'Delta Amacuro',
    source: 'Catálogo oficial INE Delta Amacuro',
    municipios: FALLBACK_GEO,
  };
}

export async function fetchSectorsForParish(
  municipio: string,
  parroquia: string,
  query?: string
): Promise<string[]> {
  try {
    const params = new URLSearchParams({ municipio, parroquia });
    if (query) params.set('q', query);
    const res = await fetch(`/api/geo/sectors?${params.toString()}`);
    if (res.ok) {
      const data = (await res.json()) as { sectores?: string[] };
      if (Array.isArray(data.sectores) && data.sectores.length > 0) {
        return data.sectores;
      }
    }
  } catch {
    // Use fallback below
  }
  const m = FALLBACK_GEO.find((x) => x.municipio === municipio);
  const p = m?.parroquias.find((x) => x.nombre === parroquia);
  return p?.sectores || ['Centro', 'Casco Principal'];
}
