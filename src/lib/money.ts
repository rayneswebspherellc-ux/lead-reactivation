import { toAsciiDigits } from "./text";

/**
 * Budgets a lead wrote in their own words ("AED 2.5M", "1.2 million dirhams",
 * "BHD 180k", "$850,000", "₦150m"). Used for the "money on the table" total.
 * Only amounts with a currency next to them count, and only from 10,000 up,
 * so prices of small things ("$50") and bare numbers never inflate the total.
 */

export interface Amount {
  /** ISO 4217 code, e.g. AED */
  currency: string;
  amount: number;
}

const CURRENCIES: [RegExp, string][] = [
  [/^(aed|dhs|dirhams?|درهم)$/i, "AED"],
  [/^(bhd|dinars?|دينار)$/i, "BHD"],
  [/^(us\$|usd|\$|dollars?|دولار)$/i, "USD"],
  [/^(c\$|ca\$|cad)$/i, "CAD"],
  [/^(ngn|₦|naira)$/i, "NGN"],
  [/^(gbp|£|pounds?)$/i, "GBP"],
  [/^(eur|€|euros?)$/i, "EUR"],
  [/^(sar|riyals?|ريال)$/i, "SAR"],
];

const CUR = String.raw`(us\$|c\$|ca\$|aed|dhs|dirhams?|bhd|dinars?|usd|cad|ngn|naira|gbp|pounds?|eur|euros?|sar|riyals?|dollars?|\$|₦|£|€|درهم|دينار|دولار|ريال)`;
const NUM = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?`;
const MULT = String.raw`(?:\s*(k|m|mn|mil|million|millions|bn|billion|thousand|ألف|الف|مليون))?`;
const END = String.raw`(?![a-z\d])`;

// "AED 2.5M", "$850k", "BHD 180,000"
const BEFORE = new RegExp(String.raw`(?<![a-z])${CUR}\s?${NUM}${MULT}${END}`, "gi");
// "2.5 million dirhams", "180k BHD", "٢ مليون درهم"
const AFTER = new RegExp(String.raw`(?<![\d.,])${NUM}${MULT}\s?${CUR}${END}`, "gi");

const MULTIPLIER: Record<string, number> = {
  k: 1e3,
  thousand: 1e3,
  "ألف": 1e3,
  "الف": 1e3,
  m: 1e6,
  mn: 1e6,
  mil: 1e6,
  million: 1e6,
  millions: 1e6,
  "مليون": 1e6,
  bn: 1e9,
  billion: 1e9,
};

export const MIN_AMOUNT = 10_000;
const MAX_AMOUNT = 1e10;

function currencyOf(token: string): string | null {
  for (const [re, code] of CURRENCIES) if (re.test(token)) return code;
  return null;
}

function value(int: string, frac: string | undefined, mult: string | undefined): number {
  const n = Number(int.replace(/,/g, "") + (frac ? "." + frac : ""));
  return n * (mult ? (MULTIPLIER[mult.toLowerCase()] ?? 1) : 1);
}

/** Every budget-sized amount in one message. */
export function findAmounts(text: string): Amount[] {
  if (!/[\d٠-٩۰-۹]/.test(text)) return [];
  const s = toAsciiDigits(text);
  const out: Amount[] = [];
  const keep = (currency: string | null, amount: number) => {
    if (currency && amount >= MIN_AMOUNT && amount <= MAX_AMOUNT) out.push({ currency, amount });
  };
  for (const m of s.matchAll(BEFORE)) keep(currencyOf(m[1]!), value(m[2]!, m[3], m[4]));
  for (const m of s.matchAll(AFTER)) keep(currencyOf(m[4]!), value(m[1]!, m[2], m[3]));
  return out;
}

/** Highest amount per currency (a lead who says "1.5 to 2M AED" counts once, at the top). */
export function mergeAmounts(into: Map<string, number>, amounts: Iterable<Amount>): void {
  for (const a of amounts) if ((into.get(a.currency) ?? 0) < a.amount) into.set(a.currency, a.amount);
}

export function toAmounts(m: Map<string, number>): Amount[] {
  return [...m].map(([currency, amount]) => ({ currency, amount }));
}

/** "AED 2.5M", "$850K", "BHD 180K". */
export function formatAmount(a: Amount): string {
  const symbol: Record<string, string> = { USD: "$", CAD: "C$", NGN: "₦", GBP: "£", EUR: "€" };
  const n = a.amount;
  const short =
    n >= 1e9
      ? `${trim(n / 1e9)}B`
      : n >= 1e6
        ? `${trim(n / 1e6)}M`
        : n >= 1e3
          ? `${trim(n / 1e3)}K`
          : String(Math.round(n));
  return symbol[a.currency] ? `${symbol[a.currency]}${short}` : `${a.currency} ${short}`;
}

function trim(n: number): string {
  if (n >= 100) return String(Math.round(n));
  if (n >= 10) return String(Math.round(n * 10) / 10);
  return String(Math.round(n * 100) / 100);
}
