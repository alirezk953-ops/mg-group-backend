// Distance helper for calculating distance between rep coordinates and merchant coordinates
export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371e3; // Earth radius in meters
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.round(R * c);
}

export function formatDistance(meters: number): string {
  // لا نعرض مسافة محسوبة من إحداثيات وهمية/غائبة.
  if (!Number.isFinite(meters) || meters >= Number.MAX_SAFE_INTEGER / 2) return "—";
  if (meters < 1000) {
    return `${meters} متر`;
  }
  return `${(meters / 1000).toFixed(1)} كم`;
}

/**
 * بعض الزيارات القديمة في localStorage كان تاريخها نصاً عرضياً مثل
 * "اليوم، ٣:٤٥ م" وليس ISO. نرجع null بدل رمي RangeError.
 */
export function safeDateKey(value: unknown): string | null {
  if (!value || typeof value !== "string" && typeof value !== "number" && !(value instanceof Date)) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}
