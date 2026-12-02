const TIME_ZONE = 'America/Sao_Paulo';
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const BUSINESS_DAYS = [
  { day: 1, label: 'Segunda-feira' }, { day: 2, label: 'Terça-feira' },
  { day: 3, label: 'Quarta-feira' }, { day: 4, label: 'Quinta-feira' },
  { day: 5, label: 'Sexta-feira' }, { day: 6, label: 'Sábado' },
  { day: 0, label: 'Domingo' },
];

export type DayHours = { open: string; close: string };
export type WeeklyHours = Partial<Record<number, DayHours>>;

type CompanyHours = {
  status?: string | null;
  isOpen?: boolean | null;
  is_open?: boolean | null;
  openingTime?: string | null;
  opening_time?: string | null;
  closingTime?: string | null;
  closing_time?: string | null;
  daysOpen?: unknown;
  days_open?: unknown;
  weeklyHours?: WeeklyHours | null;
  weekly_hours?: WeeklyHours | null;
};

const clock = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, weekday: 'short', year: 'numeric', month: '2-digit',
  day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const offsetClock = new Intl.DateTimeFormat('en-US', {timeZone: TIME_ZONE,timeZoneName:'longOffset'});

function localTime(now: Date) {
  const parts = Object.fromEntries(clock.formatToParts(now).map(part => [part.type, part.value]));
  return {
    day: WEEKDAYS.indexOf(parts.weekday),
    minute: Number(parts.hour) * 60 + Number(parts.minute),
    date: Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)),
  };
}

function minutes(time?: string | null): number | null {
  const match = time?.match(/^([01]?[0-9]|2[0-3]):([0-5][0-9])(?::[0-5][0-9](?:\.\d+)?)?$/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function legacyDays(value: unknown): number[] {
  const days = Array.isArray(value) ? value : typeof value === 'string'
    ? value.replace(/[{}[\]"]/g, '').split(',').filter(part => part.trim()) : [];
  return days.map(Number).filter(day => Number.isInteger(day) && day >= 0 && day <= 6);
}

export function businessHoursForWeek(company: CompanyHours): WeeklyHours | null {
  const weekly = company.weeklyHours ?? company.weekly_hours;
  if (weekly != null) return weekly;
  const open = company.openingTime ?? company.opening_time;
  const close = company.closingTime ?? company.closing_time;
  if (minutes(open) === null || minutes(close) === null || !open || !close) return null;
  const days = legacyDays(company.daysOpen ?? company.days_open);
  return Object.fromEntries((days.length ? days : BUSINESS_DAYS.map(({ day }) => day)).map(day => [
    day, { open, close },
  ]));
}

export function validWeeklyHours(week: WeeklyHours) {
  return Object.values(week).every(hours =>
    hours && minutes(hours.open) !== null && minutes(hours.close) !== null,
  );
}

export function isCompanyCurrentlyOpen(company: CompanyHours | null | undefined, now = new Date()): boolean {
  if (!company || (company.status && company.status !== 'aprovado')) return false;
  const enabled = company.isOpen ?? company.is_open;
  if (enabled === false) return false;
  const hours = businessHoursForWeek(company);
  if (!hours) return enabled === true;
  const { day, minute } = localTime(now);
  const today = hours[day];
  const previous = hours[(day + 6) % 7];
  const open = minutes(today?.open), close = minutes(today?.close);
  const previousOpen = minutes(previous?.open), previousClose = minutes(previous?.close);
  return (open !== null && close !== null && minute >= open && (close <= open || minute < close))
    || (previousOpen !== null && previousClose !== null && previousClose <= previousOpen && minute < previousClose);
}

export function nextCompanyOpeningAt(company: CompanyHours | null | undefined, now = new Date()): string | null {
  if (!company || company.status !== 'aprovado') return null;
  const hours = businessHoursForWeek(company);
  if (!hours) return null;
  const local = localTime(now);
  for (let delta = 0; delta <= 7; delta++) {
    const open = minutes(hours[(local.day + delta) % 7]?.open);
    if (open === null || (delta === 0 && open <= local.minute)) continue;
    const wallTime = local.date + delta * 86400000 + open * 60000;
    const offset = offsetClock.formatToParts(wallTime).find(part => part.type === 'timeZoneName')?.value;
    const match = offset?.match(/GMT([+-])(\d{2}):(\d{2})/);
    if (!match) continue;
    const offsetMinutes = (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
    const instant = new Date(wallTime - offsetMinutes * 60000);
    if (instant > now) return instant.toISOString();
  }
  return null;
}
