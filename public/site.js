const $ = selector => document.querySelector(selector);
const homePage = document.body.classList.contains('home-page');
export const launchToken = homePage && new URLSearchParams(location.search).get('launch');
if (launchToken) history.replaceState(null, '', '/');
const splash = $('#splash');
const profile = $('.profile');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let finishSplash;

function playSplash() {
  if (!splash.hidden) return;
  splash.hidden = false;
  const previousFocus = document.activeElement;
  splash.focus({ preventScroll: true });
  return new Promise(resolve => {
    const timeout = setTimeout(() => finishSplash(), reducedMotion.matches ? 2400 : 1650);
    finishSplash = () => {
      clearTimeout(timeout);
      splash.hidden = true;
      finishSplash = null;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
      resolve();
    };
  });
}

function setupArtwork() {
  const artwork = splash.querySelector('img');
  const ready = () => { profile.hidden = false; };
  const failed = () => { profile.hidden = true; finishSplash?.(); };
  if (artwork.complete && !artwork.naturalWidth) return;
  if (artwork.complete) ready();
  else {
    artwork.addEventListener('load', ready, { once: true });
    artwork.addEventListener('error', failed, { once: true });
  }
  profile.onclick = playSplash;
  splash.onclick = () => finishSplash?.();
  if (!homePage || reducedMotion.matches) return;
  try {
    if (sessionStorage.getItem('daily-popup.intro') && !launchToken) return;
    sessionStorage.setItem('daily-popup.intro', '1');
  } catch { /* Storage is optional for reading the feed. */ }
  return playSplash();
}

export const opening = setupArtwork();
document.onkeydown = event => {
  if (!splash.hidden) {
    if (event.key !== 'Enter' && event.key !== ' ') {
      finishSplash?.();
      if (event.key === 'Tab' || event.key === 'Escape') return;
    } else return;
  }
  if (event.key === '/' && !['INPUT','SELECT','TEXTAREA'].includes(document.activeElement.tagName) && !$('dialog[open]')) {
    event.preventDefault();
    $('.site-search input').focus();
  }
};
if (!homePage) {
  const offline = location.protocol === 'file:';
  const root = offline ? 'http://127.0.0.1:4317/' : '/';
  const current = offline ? '/research' : location.pathname;
  const selected = [...document.querySelectorAll('#navigation a')].find(a =>
    a.getAttribute('href') === current || (offline && a.hash === '#research-content'));
  selected?.setAttribute('aria-current', 'page');
  const rail = $('.left');
  const positionMenu = () => {
    if (selected && rail.scrollWidth > rail.clientWidth) {
      const bounds = selected.getBoundingClientRect();
      if (bounds.right > rail.getBoundingClientRect().right) rail.scrollLeft += bounds.right - rail.getBoundingClientRect().right + 12;
    }
  };
  positionMenu();
  window.addEventListener('resize', positionMenu);
  $('#home').onclick = () => location.assign(root);
  for (const [id, view] of [['saved', 'saved'], ['archive-button', 'archive'], ['schedule-button', 'schedule']]) {
    $('#' + id).onclick = () => location.assign(root + '?view=' + view);
  }
  $('#feed-count').textContent = selected?.textContent || 'DailyPopup';
  function updateSavedCount() {
    try {
      const saved = JSON.parse(localStorage.getItem('daily-popup.saved.v1') || '[]');
      $('#saved-count').textContent = Array.isArray(saved) && saved.length ? saved.length : '';
    } catch { /* Reading still works without storage. */ }
  }
  updateSavedCount();
  window.addEventListener('storage', updateSavedCount);
}
