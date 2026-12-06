/** Open-Meteo weather codes (WMO) -> Spanish text. */
export function weatherText(code: number): string {
  if (code === 0) return "Despejado";
  if (code <= 2) return "Poco nuboso";
  if (code === 3) return "Nublado";
  if (code === 45 || code === 48) return "Niebla";
  if (code >= 51 && code <= 57) return "Llovizna";
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return "Lluvia";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "Nieve";
  if (code >= 95) return "Tormenta";
  return "Variable";
}

export interface Weather {
  name: string;
  region?: string;
  current: { temperature_2m: number; weather_code: number; wind_speed_10m: number };
  daily: { time: string[]; temperature_2m_max: number[]; temperature_2m_min: number[]; weather_code: number[]; precipitation_probability_max: number[] };
}

const TTL_MS = 20 * 60 * 1000;
let cache: { city: string; ts: number; data: Weather } | null = null;

/** Forecast of `city`, reusing the last answer for 20 minutes (Home remounts often). */
export async function loadWeather(fetchIt: (city: string) => Promise<unknown>, city: string, now = Date.now()): Promise<Weather> {
  if (cache && cache.city === city && now - cache.ts < TTL_MS) return cache.data;
  const data = (await fetchIt(city)) as Weather;
  cache = { city, ts: now, data };
  return data;
}
