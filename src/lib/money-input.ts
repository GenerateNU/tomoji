import type { ChangeEvent } from "react";

/** "12323.456" → "12,323.45": digits, one point, two decimals, grouped with commas. */
export function formatMoneyInput(raw: string): string {
  const cleaned = raw.replace(/[^\d.]/g, "");
  const point = cleaned.indexOf(".");
  const whole = (point === -1 ? cleaned : cleaned.slice(0, point)).replace(/^0+(?=\d)/, "");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (point === -1) return grouped;
  return `${grouped}.${cleaned
    .slice(point + 1)
    .replace(/\./g, "")
    .slice(0, 2)}`;
}

/** Formats a dollar field as it's typed, keeping the caret after the same digit. */
export function onMoneyInput(
  event: ChangeEvent<HTMLInputElement>,
  setValue: (value: string) => void,
) {
  const input = event.target;
  const digitsBefore = input.value
    .slice(0, input.selectionStart ?? input.value.length)
    .replace(/[^\d.]/g, "").length;
  const value = formatMoneyInput(input.value);
  setValue(value);
  requestAnimationFrame(() => {
    let caret = 0;
    for (let seen = 0; caret < value.length && seen < digitsBefore; caret++) {
      if (/[\d.]/.test(value[caret])) seen++;
    }
    input.setSelectionRange(caret, caret);
  });
}
