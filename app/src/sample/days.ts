/** Each person has the sample project for 30 days (D193). Days are dates in UTC+8 (`YYYY-MM-DD`); the first is day 1. */
export const SAMPLE_DAYS = 30;
const DAY_MS = 86_400_000;
const ms = (day: string): number => Date.parse(`${day}T00:00:00Z`);

/** 30 on the first day, 1 on the last, 0 once it is over. */
export const daysLeft = (firstDay: string, today: string): number => Math.max(0, SAMPLE_DAYS - Math.round((ms(today) - ms(firstDay)) / DAY_MS));

export const lastDay = (firstDay: string): string => new Date(ms(firstDay) + (SAMPLE_DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
