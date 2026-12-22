export const WITA_TIMEZONE = "Asia/Makassar";

export function formatWitaDate(date: Date): string {
  return new Intl.DateTimeFormat("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: WITA_TIMEZONE,
  }).format(date);
}

export function formatWitaTime(date: Date): string {
  return new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZone: WITA_TIMEZONE,
  }).format(date);
}

export function formatWitaClock(date: Date): string {
  return `${formatWitaDate(date)} · ${formatWitaTime(date)} WITA`;
}

export function serverClockOffset(serverNow: string): number {
  const serverTimestamp = Date.parse(serverNow);
  if (!Number.isFinite(serverTimestamp)) return 0;
  return serverTimestamp - Date.now();
}

export function syncedNow(serverOffset: number): Date {
  return new Date(Date.now() + serverOffset);
}
