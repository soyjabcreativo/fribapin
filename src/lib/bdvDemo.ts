export interface BdvVerificationRequest {
  reference: string;
  originBank: string;
  payerPhone: string;
  payerCedula: string;
  amountBs: number;
  paymentDate: string;
  merchantCode: string;
  method: 'pago_movil_bdv' | 'transferencia_bdv';
}

export interface BdvVerificationResponse {
  ok: boolean;
  code: string;
  message: string;
  conciliationId: string;
  amountBsVerified: number;
  reference: string;
  timestamp: string;
  mode: 'demo';
  rawPayload: Record<string, unknown>;
}

/**
 * Simulador realista de la API de Conciliación de Banco de Venezuela (BDV).
 * Diseñado como capa intercambiable: cuando Fibrapin reciba las credenciales
 * oficiales de producción, este módulo se reemplazará por llamadas al endpoint
 * proxy del servidor (/api/bdv/conciliar).
 */
export async function simulateBdvApiVerification(
  req: BdvVerificationRequest
): Promise<BdvVerificationResponse> {
  // Simulate realistic network handshake latency
  await new Promise((resolve) => setTimeout(resolve, 680));

  const cleanedRef = req.reference.replace(/\D/g, '');
  const now = new Date().toISOString();
  const shortBank = req.originBank.split(' ')[0] || '0102';

  // Deterministic demo rejection trigger for testing error handling: references ending in "0000"
  if (cleanedRef.length < 6) {
    const rawPayload = {
      code: 400,
      status: 'RECHAZADO',
      message: 'Número de referencia inválido (mínimo 6 dígitos numéricos).',
      data: { referencia: req.reference, bancoOrigen: shortBank, fecha: req.paymentDate },
      timestamp: now,
    };
    return {
      ok: false,
      code: 'E12',
      message: 'Referencia inválida. Verifica que tenga al menos 6 dígitos.',
      conciliationId: '',
      amountBsVerified: 0,
      reference: req.reference,
      timestamp: now,
      mode: 'demo',
      rawPayload,
    };
  }

  if (cleanedRef.endsWith('0000')) {
    const rawPayload = {
      code: 404,
      status: 'NO_ENCONTRADO',
      message: 'Movimiento no localizado en cuenta receptora BDV (simulación de rechazo).',
      data: {
        referencia: cleanedRef,
        montoSolicitado: Number(req.amountBs.toFixed(2)),
        bancoOrigen: shortBank,
        fechaPago: req.paymentDate,
      },
      timestamp: now,
    };
    return {
      ok: false,
      code: '14',
      message: 'Pago no localizado en Banco de Venezuela (demo: terminación 0000 simula rechazo).',
      conciliationId: '',
      amountBsVerified: 0,
      reference: cleanedRef,
      timestamp: now,
      mode: 'demo',
      rawPayload,
    };
  }

  const conciliationId = `BDV-DEMO-${req.paymentDate.replace(/-/g, '')}-${cleanedRef.slice(-6)}-${Math.floor(100 + Math.random() * 899)}`;
  const rawPayload = {
    code: 1000,
    codigoRespuesta: '00',
    status: 'CONCILIADO',
    message: 'Transacción verificada y conciliada (MODO DEMO)',
    data: {
      idConciliacion: conciliationId,
      referencia: cleanedRef,
      comercio: req.merchantCode || 'FIBRAPIN-DEMO-001',
      canal: req.method === 'pago_movil_bdv' ? 'PAGO_MOVIL_C2P' : 'TRANSFERENCIA_BDV',
      bancoOrigen: shortBank,
      telefonoPagador: req.payerPhone,
      cedulaPagador: req.payerCedula,
      montoAbonadoBs: Number(req.amountBs.toFixed(2)),
      fechaValor: req.paymentDate,
      moneda: 'VES',
    },
    timestamp: now,
  };

  return {
    ok: true,
    code: '00',
    message: 'Pago verificado y conciliado automáticamente (Demo BDV).',
    conciliationId,
    amountBsVerified: Number(req.amountBs.toFixed(2)),
    reference: cleanedRef,
    timestamp: now,
    mode: 'demo',
    rawPayload,
  };
}

export function generateDemoBdvReference(): string {
  const randomDigits = String(Math.floor(10000000 + Math.random() * 89999999));
  return randomDigits.endsWith('0000') ? `${randomDigits.slice(0, -1)}7` : randomDigits;
}
