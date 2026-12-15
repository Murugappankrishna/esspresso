const ATTENDEE_ID_KEY = 'esspresso_attendee_id';
const BARISTA_ID_KEY = 'esspresso_barista_id';

function generateShortUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().slice(0, 8);
  }
  return Math.random().toString(36).slice(2, 10);
}

export function getOrCreateAttendeeId(): string {
  try {
    const existing = localStorage.getItem(ATTENDEE_ID_KEY);
    if (existing && existing.trim().length > 0) {
      return existing;
    }
    const created = `attendee-${generateShortUuid()}`;
    localStorage.setItem(ATTENDEE_ID_KEY, created);
    return created;
  } catch {
    return `attendee-${generateShortUuid()}`;
  }
}

export function getOrCreateBaristaId(): string {
  try {
    const existing = localStorage.getItem(BARISTA_ID_KEY);
    if (existing && existing.trim().length > 0) {
      return existing;
    }
    const created = `barista-${generateShortUuid()}`;
    localStorage.setItem(BARISTA_ID_KEY, created);
    return created;
  } catch {
    return `barista-${generateShortUuid()}`;
  }
}
