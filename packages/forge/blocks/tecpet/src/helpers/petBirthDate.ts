const BR_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const ISO_DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:T.*)?$/;

export function normalizePetBirthDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;

  const value = raw.trim();
  const br = BR_DATE.exec(value);
  const iso = br ? null : ISO_DATE.exec(value);
  const parts = br
    ? [br[3], br[2], br[1]]
    : iso
      ? [iso[1], iso[2], iso[3]]
      : null;

  if (!parts) return null;

  const [year, month, day] = parts.map(Number);
  const date = new Date(year, month - 1, day);

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  )
    return null;

  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
