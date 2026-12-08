/** Formatação do painel. Valores chegam em centavos inteiros; aqui só viram texto. */
const brlFull = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const brlWhole = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const brlCompact = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", notation: "compact", maximumFractionDigits: 1 });
const integer = new Intl.NumberFormat("pt-BR");
const percent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 0 });
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export const money = (cents: number) => brlFull.format(cents / 100);
export const moneyWhole = (cents: number) => brlWhole.format(Math.round(cents / 100));
export const moneyCompact = (cents: number) => brlCompact.format(cents / 100);
export const count = (value: number) => integer.format(value);
export const share = (part: number, whole: number) => whole > 0 ? percent.format(part / whole) : "—";
export const plural = (value: number, one: string, many: string) => `${count(value)} ${value === 1 ? one : many}`;
/** "2026-03" → "mar/26". */
export const monthShort = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]}/${month.slice(2, 4)}`;
/** "2026-03" → "março de 2026". */
export const monthLong = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
/** "2026-12-08" → "08/12/2026". */
export const dateBr = (iso: string) => iso ? iso.slice(0, 10).split("-").reverse().join("/") : "—";
