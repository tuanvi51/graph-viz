import { LIMITS } from '../config/limits.js';

const WEIGHT_REGEX = /^([+-])?(\d+)(?:\.(\d{1,3}))?$/;
const INT_REGEX = /^[+-]?\d+$/;

/**
 * Kiểm tra chuỗi có phải số nguyên hợp lệ không (không chấp nhận "3abc", dấu phẩy, số thực, e-notation).
 * @param {string} token
 * @returns {{ ok: boolean, value?: number, reason?: string }}
 */
export function parseStrictInt(token) {
  const s = String(token ?? '').trim();
  if (!INT_REGEX.test(s)) {
    return { ok: false, reason: `"${s}" không phải là số nguyên hợp lệ.` };
  }
  const num = Number(s);
  if (!Number.isSafeInteger(num)) {
    return { ok: false, reason: `Số nguyên "${s}" vượt quá miền an toàn.` };
  }
  return { ok: true, value: num === 0 ? 0 : num };
}

/**
 * Parse chuỗi trọng số thập phân (tối đa 3 chữ số sau dấu chấm) thành số nguyên fixed-point (scale = 1000).
 * Dùng BigInt để kiểm tra miền trước khi chuyển về Number nguyên an toàn, không dùng float * 1000.
 * @param {string} rawToken
 * @returns {{ ok: boolean, weightUnits?: number, canonical?: string, reason?: string, suggestion?: string }}
 */
export function parseWeightUnits(rawToken) {
  const s = String(rawToken ?? '').trim();
  if (!s) {
    return {
      ok: false,
      reason: 'Thiếu giá trị trọng số.',
      suggestion: 'Nhập số thập phân tối đa 3 chữ số sau dấu chấm, ví dụ: 5, -2, 0.125.',
    };
  }

  const match = WEIGHT_REGEX.exec(s);
  if (!match) {
    return {
      ok: false,
      reason: `Trọng số "${s}" không đúng định dạng (chỉ nhận tối đa 3 chữ số sau dấu chấm, không dùng dấu phẩy hoặc dạng mũ).`,
      suggestion: 'Dùng dạng [+-]digits[.digits], ví dụ: 0.1, -3.25, 100.',
    };
  }

  const signStr = match[1] === '-' ? -1n : 1n;
  const intPart = BigInt(match[2]);
  const fracRaw = match[3] ?? '';
  const fracPadded = fracRaw.padEnd(LIMITS.MAX_DECIMAL_PLACES, '0');
  const fracPart = BigInt(fracPadded);
  const scale = BigInt(LIMITS.WEIGHT_SCALE);

  let unitsBig = signStr * (intPart * scale + fracPart);
  if (unitsBig === 0n) {
    unitsBig = 0n; // Chuẩn hóa -0 thành 0
  }

  const maxBig = BigInt(LIMITS.MAX_ABS_WEIGHT_UNITS);
  if (unitsBig > maxBig || unitsBig < -maxBig) {
    return {
      ok: false,
      reason: `Trọng số "${s}" vượt quá giới hạn cho phép (|w| ≤ ${LIMITS.MAX_ABS_WEIGHT.toLocaleString('en-US')}).`,
      suggestion: `Nhập giá trị trong khoảng [-${LIMITS.MAX_ABS_WEIGHT}, ${LIMITS.MAX_ABS_WEIGHT}].`,
    };
  }

  const weightUnits = Number(unitsBig);
  return {
    ok: true,
    weightUnits,
    canonical: formatWeightUnits(weightUnits),
  };
}

/**
 * Định dạng giá trị fixed-point (Number hoặc BigInt) thành chuỗi thập phân chuẩn tắc.
 * @param {number|bigint|null|undefined} units
 * @returns {string}
 */
export function formatWeightUnits(units) {
  if (units === null || units === undefined) return '∞';
  if (typeof units === 'number') {
    if (units === Infinity) return '∞';
    if (units === -Infinity) return '-∞';
    if (!Number.isFinite(units)) return 'NaN';
  }

  const big = typeof units === 'bigint' ? units : BigInt(Math.trunc(units));
  if (big === 0n) return '0';

  const sign = big < 0n ? '-' : '';
  const abs = big < 0n ? -big : big;
  const scale = BigInt(LIMITS.WEIGHT_SCALE);
  const intPart = abs / scale;
  const fracPart = abs % scale;

  if (fracPart === 0n) {
    return `${sign}${intPart.toString()}`;
  }
  const fracStr = fracPart.toString().padStart(LIMITS.MAX_DECIMAL_PLACES, '0').replace(/0+$/, '');
  return `${sign}${intPart.toString()}.${fracStr}`;
}

/**
 * Cộng hai giá trị đơn vị nguyên và kiểm tra tràn Number.isSafeInteger.
 * @param {number} a
 * @param {number} b
 * @returns {{ ok: boolean, value?: number }}
 */
export function safeAddUnits(a, b) {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) {
    return { ok: false };
  }
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) {
    return { ok: false };
  }
  return { ok: true, value: sum === 0 ? 0 : sum };
}

/**
 * Trừ hai giá trị đơn vị nguyên và kiểm tra tràn Number.isSafeInteger.
 * @param {number} a
 * @param {number} b
 * @returns {{ ok: boolean, value?: number }}
 */
export function safeSubUnits(a, b) {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) {
    return { ok: false };
  }
  const diff = a - b;
  if (!Number.isSafeInteger(diff)) {
    return { ok: false };
  }
  return { ok: true, value: diff === 0 ? 0 : diff };
}

/**
 * Kiểm tra giá trị BigInt có nằm trong miền Number.isSafeInteger không.
 * @param {bigint} value
 * @returns {{ ok: boolean, value?: number }}
 */
export function bigIntToSafeNumber(value) {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    return { ok: false };
  }
  const num = Number(value);
  return { ok: true, value: num === 0 ? 0 : num };
}
