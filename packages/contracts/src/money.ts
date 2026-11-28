/** ISO-4217 minor-unit exponents for currencies we support. */
export const CURRENCY_EXPONENT: Record<string, number> = {
  KWD: 3, BHD: 3, OMR: 3, JOD: 3, TND: 3, IQD: 3, LYD: 3,
  TRY: 2, EUR: 2, GBP: 2, USD: 2, SAR: 2, AED: 2, QAR: 2,
  JPY: 0, KRW: 0,
};
export const exponentFor = (currency: string): number => CURRENCY_EXPONENT[currency.toUpperCase()] ?? 2;
export const minorToMajor = (minor: number | bigint, currency: string): number =>
  Number(minor) / 10 ** exponentFor(currency);
export const majorToMinor = (major: number, currency: string): number => Math.round(major * 10 ** exponentFor(currency));
export function formatMoney(minor: number | bigint, currency: string, locale = "en"): string {
  const e = exponentFor(currency);
  return new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: e, maximumFractionDigits: e }).format(
    minorToMajor(minor, currency),
  );
}
