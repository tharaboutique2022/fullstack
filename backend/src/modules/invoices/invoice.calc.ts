/** Pure invoice maths. All money is whole paise so totals always add up exactly. */

export const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh',
  'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha',
  'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Jammu and Kashmir',
  'Ladakh', 'Lakshadweep', 'Puducherry',
] as const;

const ALIASES: Record<string, string> = {
  orissa: 'Odisha',
  pondicherry: 'Puducherry',
  'new delhi': 'Delhi',
  'nct of delhi': 'Delhi',
  uttaranchal: 'Uttarakhand',
  'andaman & nicobar islands': 'Andaman and Nicobar Islands',
  'jammu & kashmir': 'Jammu and Kashmir',
};

const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

/** Finds an Indian state or union territory named in free text (an address). Longest match wins. Returns null when none. */
export function detectIndianState(text: string | null | undefined): string | null {
  if (!text) return null;
  const hay = ` ${normalize(text).replace(/[,.;]/g, ' ').replace(/\s+/g, ' ')} `;
  let best: string | null = null;
  const candidates: Array<[string, string]> = [
    ...INDIAN_STATES.map((s) => [normalize(s), s] as [string, string]),
    ...Object.entries(ALIASES).map(([k, v]) => [k, v] as [string, string]),
  ];
  for (const [needle, state] of candidates) {
    if (hay.includes(` ${needle} `) && (!best || needle.length > normalize(best).length)) best = state;
  }
  return best;
}

export function sameState(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = detectIndianState(a) ?? (a ? normalize(a) : '');
  const right = detectIndianState(b) ?? (b ? normalize(b) : '');
  return !!left && !!right && normalize(left) === normalize(right);
}

/** Financial year label for an instant, in IST: April 2026 to March 2027 is "2026-27". */
export function financialYearOf(date: Date): string {
  const ist = new Date(date.getTime() + 330 * 60_000);
  const year = ist.getUTCFullYear();
  const startYear = ist.getUTCMonth() >= 3 ? year : year - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

export interface TaxLineInput {
  description: string;
  quantity: number;
  /** Gross amount for the line in paise, GST included, after any discount share. */
  grossPaise: number;
}

export interface TaxLine extends TaxLineInput {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
}

/** Splits GST-inclusive gross amounts into taxable value and tax. With rate 0 or no GST everything is taxable value. */
export function splitTax(lines: TaxLineInput[], ratePercent: number, intraState: boolean, withTax: boolean): TaxLine[] {
  return lines.map((line) => {
    if (!withTax || ratePercent <= 0) {
      return { ...line, taxablePaise: line.grossPaise, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
    }
    const rawTax = line.grossPaise - Math.round((line.grossPaise * 100) / (100 + ratePercent));
    if (intraState) {
      // CGST and SGST are always equal; the taxable value absorbs any odd paisa.
      const half = Math.round(rawTax / 2);
      return { ...line, taxablePaise: line.grossPaise - 2 * half, cgstPaise: half, sgstPaise: half, igstPaise: 0 };
    }
    return { ...line, taxablePaise: line.grossPaise - rawTax, cgstPaise: 0, sgstPaise: 0, igstPaise: rawTax };
  });
}

/** Shares `discountPaise` across lines in proportion to their value; the last line absorbs the rounding so the sum is exact. */
export function allocateDiscount(grossPaise: number[], discountPaise: number): number[] {
  const total = grossPaise.reduce((a, b) => a + b, 0);
  if (discountPaise <= 0 || total <= 0) return grossPaise.slice();
  const shares = grossPaise.map((g) => Math.floor((g * discountPaise) / total));
  const remainder = discountPaise - shares.reduce((a, b) => a + b, 0);
  const lastIndex = grossPaise.length - 1;
  shares[lastIndex] += remainder;
  return grossPaise.map((g, i) => g - shares[i]);
}

export const toPaiseInt = (value: { toString(): string } | number): number => Math.round(Number(value.toString()) * 100);
export const rupees = (paise: number): string => (paise / 100).toFixed(2);
