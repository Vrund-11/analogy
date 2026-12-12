import { invoke } from "@tauri-apps/api/core";
import { isNative } from "./native";
import type { Rates } from "../features/convert/fx";

const eur: Record<string, number> = { EUR: 1, USD: 1.17, GBP: 0.86, CHF: 0.93, JPY: 176, CAD: 1.6, AUD: 1.78, SEK: 11, NOK: 11.6, DKK: 7.46, PLN: 4.25, CZK: 24.4 };
export function fetchCurrencyRates(base: string): Promise<Rates> {
  if (isNative) return invoke<Rates>("currency_rates", { base });
  const b = eur[base] ?? 1;
  return Promise.resolve({
    base, crypto: {}, fx: Object.fromEntries(Object.entries(eur).map(([k,v]) => [k,v/b])),
    dates: Object.fromEntries(Object.keys(eur).map(k => [k,"2026-10-30"])), failed: [],
  });
}
