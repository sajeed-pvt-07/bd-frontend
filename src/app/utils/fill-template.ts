/**
 * Replaces {placeholders} in a config text, e.g. fillTemplate('Hi {name}', { name: 'A' }) → 'Hi A'.
 * Unknown placeholders are left as they are, so a typo in admin is visible instead of silent.
 */
export function fillTemplate(template: string | undefined | null, values: Record<string, string | number>): string {
  return (template ?? '').replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match,
  );
}

/** Parses a 'YYYY-MM-DD' date as a local calendar date (no timezone shift). */
export function parseLocalDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, (month || 1) - 1, day || 1);
}

/** Profile names are stored lowercase ("black mamba"); show them as "Black Mamba" inside sentences. */
export function displayName(name: string | undefined | null): string {
  return (name ?? '').replace(/(^|\s)(\S)/g, (_, space: string, letter: string) => space + letter.toUpperCase());
}
