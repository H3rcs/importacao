// ============================================================================
// 16_assets_scales_and_wcs.ts — Balança Industrial TCP + Telegramas WCS
// Compatível com Toledo Prix / Filizola / Urano via conversor Serial-Ethernet
// ============================================================================
import net from 'net';

export interface StableWeightEvent {
  weightGrams: number;
  rawFrame: string;
  capturedAt: string;
}

export function connectIndustrialScale(
  host: string,
  port: number,
  onStableWeight: (evt: StableWeightEvent) => void,
  options = { stableSamplesRequired: 3, toleranceGrams: 5, minWeightGrams: 50 }
) {
  const socket = new net.Socket();
  let buffer = '';
  const windowSamples: number[] = [];
  let lastEmittedGrams: number | null = null;

  const parseFrameToGrams = (frame: string): number | null => {
    const clean = frame.replace(/[^\d.]/g, '');
    if (!clean) return null;
    if (clean.includes('.')) {
      return Math.round(parseFloat(clean) * 1000);
    }
    return parseInt(clean, 10);
  };

  socket.connect(port, host);

  socket.on('data', (chunk) => {
    buffer += chunk.toString('ascii');
    const frames = buffer.split(/[\r\n\x03]+/);
    buffer = frames.pop() ?? '';

    for (const raw of frames) {
      const grams = parseFrameToGrams(raw);
      if (grams === null) continue;

      if (grams < options.minWeightGrams) {
        windowSamples.length = 0;
        lastEmittedGrams = null;
        continue;
      }

      windowSamples.push(grams);
      if (windowSamples.length > options.stableSamplesRequired) {
        windowSamples.shift();
      }

      if (windowSamples.length === options.stableSamplesRequired) {
        const min = Math.min(...windowSamples);
        const max = Math.max(...windowSamples);
        if (max - min <= options.toleranceGrams) {
          const avg = Math.round(windowSamples.reduce((a, b) => a + b, 0) / windowSamples.length);
          if (lastEmittedGrams === null || Math.abs(avg - lastEmittedGrams) > options.toleranceGrams) {
            lastEmittedGrams = avg;
            onStableWeight({
              weightGrams: avg,
              rawFrame: raw,
              capturedAt: new Date().toISOString(),
            });
          }
        }
      }
    }
  });

  return () => socket.destroy();
}

// Contrato desacoplado WMS <-> WCS (Esteiras / Sorters / CLPs)
export interface WcsDivertRequest {
  type: 'DIVERT_REQUEST';
  lpnCode: string;
  scannerId: string;
  measuredWeightGrams?: number;
  timestamp: string;
}

export interface WcsDivertInstruction {
  type: 'DIVERT_INSTRUCTION';
  lpnCode: string;
  targetLaneId: string;
  rejectReason?: string;
}
