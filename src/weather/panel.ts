/** The controls for season, weather, time and wind. */
import { DAYS, SEASONS, type Settings, WEATHERS, seasonOf } from './conditions.ts';
import { dutchClock, dutchTime, sunPosition } from './sun.ts';

export const clockText = (hour: number) => {
  const minutes = Math.round((hour % 24) * 60) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};

/** First and last hour with the sun above the horizon. */
export function dayLength(season: Settings['season'], place: { lat: number; lon: number }): [number, number] {
  const [month, day] = DAYS[season];
  const up = (h: number) => sunPosition(dutchTime(2025, month, day, h), place.lat, place.lon).elevation > -0.83;
  const steps = Array.from({ length: 24 * 12 }, (_, i) => i / 12).filter(up);
  return [steps[0], steps[steps.length - 1]];
}

export function createPanel(root: HTMLElement, settings: Settings, place: { lat: number; lon: number }, changed: () => void): void {
  const title = (s: string) => s[0].toUpperCase() + s.slice(1);
  const group = <K extends 'season' | 'weather'>(key: K, label: string, values: readonly Settings[K][]) => {
    const set = document.createElement('fieldset');
    set.innerHTML = `<legend>${label}</legend>`;
    for (const v of values) {
      const l = document.createElement('label');
      l.className = 'choice';
      const input = Object.assign(document.createElement('input'), { type: 'radio', name: key, value: v });
      input.addEventListener('change', () => { settings[key] = v; refresh(); changed(); });
      l.append(input, Object.assign(document.createElement('span'), { textContent: title(v) }));
      set.append(l);
    }
    root.append(set);
  };
  const slider = (key: 'hour' | 'wind', label: string, max: number, step: number) => {
    const l = document.createElement('label');
    l.className = 'slider';
    const out = document.createElement('output');
    const input = Object.assign(document.createElement('input'), { type: 'range', min: '0', max: String(max), step: String(step) });
    input.addEventListener('input', () => { settings[key] = Number(input.value); refresh(); changed(); });
    const head = document.createElement('span');
    head.append(label, ' ', out);
    l.append(head, input);
    root.append(l);
    return { input, out };
  };
  group('season', 'Season', SEASONS);
  group('weather', 'Weather', WEATHERS);
  const hour = slider('hour', 'Time', 24, 0.25);
  const sun = Object.assign(document.createElement('p'), { className: 'note' });
  root.append(sun);
  const wind = slider('wind', 'Wind', 1, 0.05);
  const now = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Season and time of now' });
  now.addEventListener('click', () => {
    const c = dutchClock(new Date());
    settings.season = seasonOf(c.month);
    settings.hour = c.hour;
    refresh();
    changed();
  });
  root.append(now);

  function refresh(): void {
    for (const i of root.querySelectorAll<HTMLInputElement>('input[type=radio]')) i.checked = settings[i.name as 'season' | 'weather'] === i.value;
    hour.input.value = String(settings.hour);
    hour.out.textContent = clockText(settings.hour);
    hour.input.setAttribute('aria-valuetext', clockText(settings.hour));
    wind.input.value = String(settings.wind);
    wind.out.textContent = settings.wind < 0.15 ? 'calm' : settings.wind < 0.45 ? 'breeze' : settings.wind < 0.75 ? 'strong' : 'storm';
    const [rise, set] = dayLength(settings.season, place);
    const [month, day] = DAYS[settings.season];
    sun.textContent = `Sun up from ${clockText(rise)} to ${clockText(set)} on ${new Date(Date.UTC(2025, month - 1, day)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })}.`;
  }
  root.addEventListener('refresh', refresh);
  refresh();
}
