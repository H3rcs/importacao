// ============================================================================
// 08_zpl_print_bridge.ts — Ponte TCP Raw (Porta 9100) + Templates ZPL II
// ============================================================================
import net from 'net';

export interface PrintJob {
  jobId: string;
  printerIp: string;
  printerPort?: number;
  zplPayload: string;
  timeoutMs?: number;
}

export function sendZplToPrinter(job: PrintJob): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    const timeout = job.timeoutMs ?? 4000;
    let settled = false;

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      err ? reject(err) : resolve();
    };

    socket.setTimeout(timeout);
    socket.on('timeout', () => finish(new Error(`Timeout na impressora ${job.printerIp}`)));
    socket.on('error', (err) => finish(err));

    socket.connect(job.printerPort ?? 9100, job.printerIp, () => {
      socket.write(job.zplPayload, 'utf8', (err) => {
        if (err) return finish(err);
        socket.end();
        finish();
      });
    });
  });
}

export const zplSafe = (s: string) => s.replace(/[\^~]/g, ' ').trim();

// TEMPLATE 1: Etiqueta de Endereço de Prateleira (100x50mm, 203dpi)
export function zplLocationLabel(p: {
  barcode: string;
  checkDigit: string;
  zone: string;
  arrow: 'UP' | 'DOWN';
}): string {
  return `
^XA
^CI28
^PW812
^LL406
^FO25,20^A0N,65,65^FD${zplSafe(p.barcode)}^FS
^FO590,15^GB195,95,95^FS
^FO615,30^FR^A0N,70,70^FD${zplSafe(p.checkDigit)}^FS
^FO25,105^A0N,28,28^FDZONA: ${zplSafe(p.zone)}   NIVEL: ${p.arrow === 'UP' ? 'ACIMA' : 'ABAIXO'}^FS
^FO25,155^BY3,2,180^BCN,180,Y,N,N^FD${zplSafe(p.barcode)}^FS
^XZ`.trim();
}

// TEMPLATE 2: Etiqueta de Palete / LPN (100x150mm, 203dpi)
export function zplLpnPalletLabel(p: {
  lpnCode: string;
  sku: string;
  description: string;
  qty: number;
  uom: string;
  lot?: string;
  expDate?: string;
  nfe?: string;
}): string {
  return `
^XA
^CI28
^PW812
^LL1218
^FO25,25^GB762,75,75^FS
^FO45,42^FR^A0N,48,48^FDLPN: ${zplSafe(p.lpnCode)}^FS
^FO25,125^A0N,42,42^FDSKU: ${zplSafe(p.sku)}^FS
^FO25,180^A0N,32,32^FB760,2,0,L,0^FD${zplSafe(p.description)}^FS
^FO25,270^GB762,3,3^FS
^FO25,295^A0N,55,55^FDQTD: ${p.qty} ${zplSafe(p.uom)}^FS
^FO25,375^A0N,32,32^FDLOTE: ${zplSafe(p.lot ?? 'N/A')}    VAL: ${zplSafe(p.expDate ?? 'N/A')}^FS
^FO25,425^A0N,28,28^FDNF-e REF: ${zplSafe(p.nfe ?? 'INTERNO')}^FS
^FO25,480^BY3,2,180^BCN,180,Y,N,N^FD${zplSafe(p.lpnCode)}^FS
^FO520,730^BQN,2,8^FDQA,${zplSafe(p.lpnCode)}^FS
^FO25,750^A0N,26,26^FDSTATUS: ARMAZENAR / CONFERIDO^FS
^XZ`.trim();
}

// TEMPLATE 3: Etiqueta de Volume de Expedição (100x150mm, 203dpi)
export function zplShippingVolumeLabel(p: {
  loadNumber: string;
  routeCode: string;
  dockCode: string;
  customerName: string;
  orderRef: string;
  volSeq: number;
  volTotal: number;
  lpnCode: string;
  weightKg: string;
  printDate: string;
  operatorCode: string;
}): string {
  return `
^XA
^CI28
^PW812
^LL1218
^FO30,30^A0N,45,45^FDEXPEDICAO - CARGA: ${zplSafe(p.loadNumber)}^FS
^FO30,85^GB750,4,4^FS
^FO30,105^A0N,32,32^FDROTA: ${zplSafe(p.routeCode)}   DOCA: ${zplSafe(p.dockCode)}^FS
^FO30,150^A0N,38,38^FB750,2,0,L,0^FDCLIENTE: ${zplSafe(p.customerName)}^FS
^FO30,230^A0N,30,30^FDPEDIDO/NF: ${zplSafe(p.orderRef)}   VOL: ${p.volSeq}/${p.volTotal}^FS
^FO30,275^GB750,4,4^FS
^FO30,300^A0N,34,34^FDLPN / SSCC: ${zplSafe(p.lpnCode)}^FS
^FO60,360^BY3,2,180^BCN,180,Y,N,N^FD${zplSafe(p.lpnCode)}^FS
^FO30,590^A0N,26,26^FDPESO: ${zplSafe(p.weightKg)} KG   DATA: ${zplSafe(p.printDate)}^FS
^FO30,630^A0N,26,26^FDCONFERENTE: ${zplSafe(p.operatorCode)}^FS
^XZ`.trim();
}

// TEMPLATE 4: Etiqueta de Bloqueio / Avaria / Quarentena (100x100mm)
export function zplQuarantineLabel(p: {
  lpnCode: string;
  sku: string;
  reason: string;
  operator: string;
  dateStr: string;
}): string {
  return `
^XA
^CI28
^PW812
^LL812
^FO20,20^GB772,110,110^FS
^FO95,48^FR^A0N,62,62^FDBLOQUEADO - AVARIA^FS
^FO30,160^A0N,38,38^FDSKU: ${zplSafe(p.sku)}^FS
^FO30,220^A0N,34,34^FDLPN: ${zplSafe(p.lpnCode)}^FS
^FO30,285^A0N,32,32^FB750,3,0,L,0^FDMOTIVO: ${zplSafe(p.reason)}^FS
^FO30,440^A0N,28,28^FDOPERADOR: ${zplSafe(p.operator)}  DATA: ${zplSafe(p.dateStr)}^FS
^FO60,510^BY3,2,150^BCN,150,Y,N,N^FD${zplSafe(p.lpnCode)}^FS
^XZ`.trim();
}
