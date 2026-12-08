// ============================================================================
// 12_rf_hid_scanner_and_offline.ts
// 1) Detector global de leitor HID (USB/Bluetooth) sem depender de foco
// 2) Feedback sonoro/tátil offline (Web Audio API)
// 3) Fila idempotente em IndexedDB para áreas sem Wi-Fi
// ============================================================================

export function attachGlobalHidScanner(
  onScan: (barcode: string) => void,
  options = { maxKeystrokeGapMs: 45, minLength: 4 }
): () => void {
  let buffer = '';
  let lastKeyTime = 0;

  const handler = (e: KeyboardEvent) => {
    const now = performance.now();
    const tag = (e.target as HTMLElement | null)?.tagName;
    const isManualInput =
      (tag === 'INPUT' || tag === 'TEXTAREA') &&
      (e.target as HTMLElement).dataset.manualInput === 'true';
    if (isManualInput) return;

    if (now - lastKeyTime > options.maxKeystrokeGapMs) {
      buffer = '';
    }
    lastKeyTime = now;

    if (e.key === 'Enter' || e.key === 'Tab') {
      if (buffer.length >= options.minLength) {
        e.preventDefault();
        const code = buffer;
        buffer = '';
        onScan(code);
      } else {
        buffer = '';
      }
      return;
    }

    if (e.key.length === 1) {
      buffer += e.key;
    }
  };

  window.addEventListener('keydown', handler, true);
  return () => window.removeEventListener('keydown', handler, true);
}

class RfAudioFeedback {
  private ctx: AudioContext | null = null;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }

  private tone(freq: number, durationMs: number, delayMs = 0, type: OscillatorType = 'square') {
    const ctx = this.ensureContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.value = 0.25;
    osc.connect(gain);
    gain.connect(ctx.destination);

    const start = ctx.currentTime + delayMs / 1000;
    osc.start(start);
    osc.stop(start + durationMs / 1000);
  }

  success() {
    this.tone(1100, 80, 0, 'sine');
    navigator.vibrate?.(40);
  }

  warning() {
    this.tone(600, 140, 0, 'triangle');
    navigator.vibrate?.([80, 50, 80]);
  }

  blockingError() {
    this.tone(190, 220, 0, 'sawtooth');
    this.tone(160, 320, 260, 'sawtooth');
    navigator.vibrate?.([250, 80, 350]);
  }
}

export const rfFeedback = new RfAudioFeedback();

export interface QueuedRfEvent {
  idempotencyKey: string;
  endpoint: string;
  method: 'POST' | 'PUT';
  body: Record<string, unknown>;
  createdAt: string;
  attempts: number;
}

const DB_NAME = 'wms_rf_offline_db';
const STORE_NAME = 'sync_queue';

function openQueueDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'idempotencyKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function enqueueRfAction(endpoint: string, body: Record<string, unknown>): Promise<QueuedRfEvent> {
  const event: QueuedRfEvent = {
    idempotencyKey: crypto.randomUUID(),
    endpoint,
    method: 'POST',
    body,
    createdAt: new Date().toISOString(),
    attempts: 0,
  };
  const db = await openQueueDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(event);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return event;
}

export async function drainOfflineQueue(apiBaseUrl: string, bearerToken: string): Promise<number> {
  if (!navigator.onLine) return 0;
  const db = await openQueueDb();

  const items: QueuedRfEvent[] = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () =>
      resolve((req.result as QueuedRfEvent[]).sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
    req.onerror = () => reject(req.error);
  });

  let synced = 0;
  for (const item of items) {
    try {
      const res = await fetch(`${apiBaseUrl}${item.endpoint}`, {
        method: item.method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bearerToken}`,
          'Idempotency-Key': item.idempotencyKey,
        },
        body: JSON.stringify(item.body),
      });

      if (res.ok || res.status === 409) {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).delete(item.idempotencyKey);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        synced++;
      } else if (res.status >= 500) {
        break;
      }
    } catch {
      break;
    }
  }
  return synced;
}
