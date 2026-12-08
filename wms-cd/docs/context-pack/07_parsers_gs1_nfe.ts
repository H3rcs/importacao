// ============================================================================
// 07_parsers_gs1_nfe.ts — Parser GS1-128 / EAN / DUN-14 / Balança
// + Guia de Mapeamento XML NF-e 4.00 (SEFAZ)
// ============================================================================

export interface ParsedScan {
  raw: string;
  format: 'GS1_128' | 'GTIN' | 'WEIGHT_EAN13' | 'LOCATION_OR_INTERNAL';
  sscc?: string;
  gtin?: string;
  lot?: string;
  mfgDate?: string;
  bestBefore?: string;
  expDate?: string;
  serial?: string;
  quantity?: number;
  netWeightKg?: number;
  embeddedSku?: string;
  isValidCheckDigit: boolean;
}

const FNC1 = '\x1d';

const FIXED_AIS: Record<string, number> = {
  '00': 18,
  '01': 14,
  '02': 14,
  '11': 6,
  '13': 6,
  '15': 6,
  '17': 6,
};

const VARIABLE_AIS = new Set(['10', '21', '30', '37']);

export function validateMod10(code: string): boolean {
  if (!/^\d+$/.test(code) || code.length < 8) return false;
  const digits = code.split('').map(Number);
  const checkDigit = digits.pop()!;
  let sum = 0;
  for (let i = digits.length - 1, pos = 0; i >= 0; i--, pos++) {
    sum += digits[i] * (pos % 2 === 0 ? 3 : 1);
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === checkDigit;
}

function parseYYMMDD(val: string): string {
  const yy = parseInt(val.slice(0, 2), 10);
  const mm = val.slice(2, 4);
  const dd = val.slice(4, 6);
  const year = yy >= 70 ? 1900 + yy : 2000 + yy;
  if (dd === '00') {
    const lastDay = new Date(year, parseInt(mm, 10), 0).getDate();
    return `${year}-${mm}-${String(lastDay).padStart(2, '0')}`;
  }
  return `${year}-${mm}-${dd}`;
}

export function parseWarehouseScan(rawInput: string): ParsedScan {
  const cleaned = rawInput.trim().replace(/^\][A-Za-z][0-9]/, '');

  if (/^2\d{12}$/.test(cleaned) && validateMod10(cleaned)) {
    return {
      raw: rawInput,
      format: 'WEIGHT_EAN13',
      gtin: cleaned,
      embeddedSku: cleaned.slice(1, 7),
      netWeightKg: parseInt(cleaned.slice(7, 12), 10) / 1000,
      isValidCheckDigit: true,
    };
  }

  if (/^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(cleaned)) {
    return {
      raw: rawInput,
      format: 'GTIN',
      gtin: cleaned,
      isValidCheckDigit: validateMod10(cleaned),
    };
  }

  const normalized = cleaned.replace(/[()]/g, '');
  const looksLikeGS1 =
    cleaned.includes(FNC1) ||
    cleaned.startsWith('(') ||
    (/^(00\d{18}|01\d{14})/.test(normalized) && normalized.length > 14);

  if (looksLikeGS1) {
    const result: ParsedScan = {
      raw: rawInput,
      format: 'GS1_128',
      isValidCheckDigit: true,
    };

    let idx = 0;
    while (idx < normalized.length) {
      if (normalized[idx] === FNC1) {
        idx++;
        continue;
      }

      const ai2 = normalized.slice(idx, idx + 2);
      const ai4 = normalized.slice(idx, idx + 4);

      if (FIXED_AIS[ai2]) {
        const len = FIXED_AIS[ai2];
        const value = normalized.slice(idx + 2, idx + 2 + len);
        idx += 2 + len;

        if (ai2 === '00') {
          result.sscc = value;
          result.isValidCheckDigit = result.isValidCheckDigit && validateMod10(value);
        } else if (ai2 === '01' || ai2 === '02') {
          result.gtin = value;
          result.isValidCheckDigit = result.isValidCheckDigit && validateMod10(value);
        } else if (ai2 === '11') result.mfgDate = parseYYMMDD(value);
        else if (ai2 === '15') result.bestBefore = parseYYMMDD(value);
        else if (ai2 === '17') result.expDate = parseYYMMDD(value);
      } else if (/^310[0-5]$/.test(ai4)) {
        const decimals = parseInt(ai4[3], 10);
        const rawWeight = parseInt(normalized.slice(idx + 4, idx + 10), 10);
        result.netWeightKg = rawWeight / Math.pow(10, decimals);
        idx += 10;
      } else if (VARIABLE_AIS.has(ai2)) {
        idx += 2;
        const nextSep = normalized.indexOf(FNC1, idx);
        const value = nextSep === -1 ? normalized.slice(idx) : normalized.slice(idx, nextSep);
        idx = nextSep === -1 ? normalized.length : nextSep + 1;

        if (ai2 === '10') result.lot = value;
        else if (ai2 === '21') result.serial = value;
        else if (ai2 === '30' || ai2 === '37') result.quantity = parseInt(value, 10);
      } else {
        break;
      }
    }
    return result;
  }

  return {
    raw: rawInput,
    format: 'LOCATION_OR_INTERNAL',
    isValidCheckDigit: true,
  };
}

/* ============================================================================
 * REGRAS CRÍTICAS DE IMPORTAÇÃO XML NF-e 4.00 (SEFAZ)
 * ----------------------------------------------------------------------------
 * 1. nfe_access_key : nfeProc.protNFe.infProt.chNFe (fallback: infNFe.@_Id sem 'NFe')
 * 2. supplier_cnpj  : infNFe.emit.CNPJ (sempre string 14 dígitos preservando zeros)
 * 3. supplier_cprod : infNFe.det[].prod.cProd -> resolver em supplier_sku_crossref
 * 4. barcode        : cEAN / cEANTrib -> IGNORAR string literal "SEM GTIN"!
 * 5. uCom vs uTrib  : Validar fator de conversão (ex: qCom=10 CX vs qTrib=120 UN)
 * 6. rastro[]       : Um único <det> pode conter múltiplos lotes -> explodir linhas
 * 7. transp.vol[]   : Extrair qVol, pesoL, pesoB para conferência de doca
 * ============================================================================ */
