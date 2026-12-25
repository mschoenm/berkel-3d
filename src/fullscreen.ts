/**
 * The full screen button. iPhones only allow full screen for videos, so there
 * the button is left to open a panel about the Home Screen (see main.ts).
 */
export function setUpFullscreen(button: HTMLElement): void {
  // Started from the Home Screen there are no browser bars to hide.
  if (matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches && !document.fullscreenElement) {
    button.hidden = true;
    return;
  }
  if (!document.fullscreenEnabled) return;
  button.addEventListener('click', (e) => {
    const done = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    done.catch((error: unknown) => console.warn('Full screen was refused', error));
    if (e.detail) button.blur();
  });
  document.addEventListener('fullscreenchange', () => {
    const label = document.fullscreenElement ? 'Leave full screen' : 'Full screen';
    button.setAttribute('aria-label', label);
    button.title = label;
  });
}
