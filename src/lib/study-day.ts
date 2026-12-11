// Study days run midnight to midnight in Asia/Ho_Chi_Minh (OQ-09.01). The zone is a fixed
// UTC+07:00 offset with no daylight saving, so date arithmetic stays exact.
const studyOffsetMs = 7 * 60 * 60 * 1000;
const dayMs = 24 * 60 * 60 * 1000;

export const studyTimeZone = "Asia/Ho_Chi_Minh";

/** The study date (`YYYY-MM-DD`) that contains the given instant. */
export function studyDateOf(instant: Date): string {
  return new Date(instant.getTime() + studyOffsetMs).toISOString().slice(0, 10);
}

/** The instant the next study day starts after the given instant. */
export function nextStudyDayStart(instant: Date): Date {
  const localMidnight = Date.parse(`${studyDateOf(instant)}T00:00:00.000Z`);
  return new Date(localMidnight + dayMs - studyOffsetMs);
}

/** A study date as the UTC-midnight `Date` that Prisma uses for `@db.Date` columns. */
export function studyDateValue(studyDate: string): Date {
  return new Date(`${studyDate}T00:00:00.000Z`);
}

/** The `YYYY-MM-DD` text of a Prisma `@db.Date` value. */
export function studyDateText(value: Date): string {
  return value.toISOString().slice(0, 10);
}
