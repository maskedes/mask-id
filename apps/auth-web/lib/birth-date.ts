/** Calendar-date helpers shared by onboarding and profile screens. */

export function utcDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The most recent date allowed for a birth date: one day ago in UTC. */
export function latestBirthDate(): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - 1);
  return utcDateString(date);
}

/** Valid ISO calendar date from year 0001 onward, including leap years. */
export function isRealCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  if (Number(value.slice(0, 4)) < 1) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && utcDateString(parsed) === value;
}

export function birthDateProblem(value: string): string | null {
  if (!value) return 'Enter your date of birth.';
  if (!isRealCalendarDate(value)) {
    return 'That is not a real calendar date. Check the day, month and year, then try again.';
  }
  if (value > latestBirthDate()) {
    return 'Your date of birth must be at least one day in the past.';
  }
  return null;
}
