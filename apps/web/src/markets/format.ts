import { getLocale } from "../paraglide/runtime.js";

const regionalLocale = () => (getLocale() === "es" ? "es-PE" : "en-US");

export function dollarPrice(price: bigint, decimals = 14) {
  return new Intl.NumberFormat(regionalLocale(), {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
  }).format(Number(price) / 10 ** decimals);
}

export function hours(start: bigint, end: bigint) {
  return new Intl.DateTimeFormat(regionalLocale(), {
    hour: "numeric",
    minute: "2-digit",
  }).formatRange(Number(start) * 1000, Number(end) * 1000);
}

export function moment(time: bigint) {
  return timestamp(Number(time) * 1000);
}

export function timestamp(milliseconds: number) {
  return new Intl.DateTimeFormat(regionalLocale(), {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(milliseconds);
}

export function probability(bps: number) {
  return new Intl.NumberFormat(regionalLocale(), {
    style: "percent",
    maximumFractionDigits: 2,
  }).format(bps / 10000);
}
