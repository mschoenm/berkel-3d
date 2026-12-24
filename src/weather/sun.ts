/** Where the sun stands, after the NOAA solar calculator. Good to about 0.1 degree. */

const RAD = Math.PI / 180;

export interface SunPosition {
  /** Degrees above the horizon, and clockwise from north. */
  elevation: number;
  azimuth: number;
}

export function sunPosition(time: Date, lat: number, lon: number): SunPosition {
  const t = (time.getTime() / 86400000 + 2440587.5 - 2451545) / 36525;
  const meanLongitude = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const anomaly = (357.52911 + t * (35999.05029 - 0.0001537 * t)) * RAD;
  const eccentricity = 0.016708634 - t * 0.000042037;
  const centre = Math.sin(anomaly) * (1.914602 - t * 0.004817) + Math.sin(2 * anomaly) * 0.019993 + Math.sin(3 * anomaly) * 0.000289;
  const node = (125.04 - 1934.136 * t) * RAD;
  const longitude = (meanLongitude + centre - 0.00569 - 0.00478 * Math.sin(node)) * RAD;
  const tilt = (23.439291 - t * 0.0130042 + 0.00256 * Math.cos(node)) * RAD;
  const declination = Math.asin(Math.sin(tilt) * Math.sin(longitude));
  const y = Math.tan(tilt / 2) ** 2;
  const l = 2 * meanLongitude * RAD;
  const equation = (4 / RAD) * (y * Math.sin(l) - 2 * eccentricity * Math.sin(anomaly) + 4 * eccentricity * y * Math.sin(anomaly) * Math.cos(l) - 0.5 * y * y * Math.sin(2 * l) - 1.25 * eccentricity ** 2 * Math.sin(2 * anomaly));
  const minutes = time.getUTCHours() * 60 + time.getUTCMinutes() + time.getUTCSeconds() / 60;
  const hour = (((minutes + equation + 4 * lon) / 4 + 360) % 360 - 180) * RAD;
  const phi = lat * RAD;
  const elevation = Math.asin(Math.sin(phi) * Math.sin(declination) + Math.cos(phi) * Math.cos(declination) * Math.cos(hour));
  const azimuth = Math.atan2(Math.sin(hour), Math.cos(hour) * Math.sin(phi) - Math.tan(declination) * Math.cos(phi)) / RAD + 180;
  return { elevation: elevation / RAD, azimuth: (azimuth + 360) % 360 };
}

/** The moment at which clocks in the Netherlands show the given hour. */
export function dutchTime(year: number, month: number, day: number, hour: number): Date {
  const guess = Date.UTC(year, month - 1, day) + hour * 3600000;
  const shown = (at: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      .formatToParts(at).map((q) => [q.type, Number(q.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  };
  return new Date(guess - (shown(Math.floor(guess / 1000) * 1000) - Math.floor(guess / 1000) * 1000));
}

/** Date and hour as shown by clocks in the Netherlands. */
export function dutchClock(now: Date): { month: number; day: number; hour: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hourCycle: 'h23', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
    .formatToParts(now).map((q) => [q.type, Number(q.value)]));
  return { month: p.month, day: p.day, hour: p.hour + p.minute / 60 };
}
