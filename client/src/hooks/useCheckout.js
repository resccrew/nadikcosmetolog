import { useEffect } from 'react';
import { getLang } from '../lib/lang.js';
import { startCheckout, getGuideAccess } from '../lib/api.js';

// Gumroad: окно оплаты поверх сайта. gumroad.js — загрузчик, он подтягивает бандл,
// а бандл через MutationObserver привязывает ссылки на товары (асинхронно)
const waitLoad = (el) => new Promise((resolve) => {
  if (!el || el.dataset.loaded) return resolve();
  el.addEventListener('load', () => { el.dataset.loaded = '1'; resolve(); }, { once: true });
  el.addEventListener('error', resolve, { once: true });
});
const nextFrame = () => new Promise((r) => setTimeout(r, 60));

let gumroadScript;
function loadGumroad() {
  gumroadScript ??= new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'https://gumroad.com/js/gumroad.js';
    s.onload = async () => {
      const bundle = waitLoad(document.querySelector('script[src*="gumroad-bundle"]'));
      await Promise.race([bundle, new Promise((r) => setTimeout(r, 4000))]);
      resolve();
    };
    s.onerror = resolve; // без скрипта ссылка просто откроет Gumroad в этой вкладке
    document.head.appendChild(s);
  });
  return gumroadScript;
}

// Пока открыто окно Gumroad, ждём подтверждения оплаты (Ping) и ведём на страницу гайда
// Новое нажатие «Купить» останавливает прошлый опрос — в каждый момент опрашиваем только последнюю покупку
let pollTimer;
function waitForGumroad(ref) {
  clearTimeout(pollTimer);
  const until = Date.now() + 20 * 60 * 1000;
  const tick = async () => {
    const res = await getGuideAccess({ ref });
    if (res.ok) return window.location.assign(`/guide/access?ref=${encodeURIComponent(ref)}`);
    if (Date.now() < until) pollTimer = setTimeout(tick, 3000);
  };
  pollTimer = setTimeout(tick, 5000);
}

async function openGumroad(url, ref) {
  await loadGumroad();
  const a = document.createElement('a');
  a.href = url;
  a.className = 'gumroad-button';
  a.style.display = 'none';
  document.body.appendChild(a);
  await nextFrame(); // даём бандлу привязать ссылку к окну оплаты
  a.click();
  setTimeout(() => a.remove(), 1000);
  waitForGumroad(ref);
}

// Кнопки [data-checkout] внутри ref → создаём оплату (Gumroad поверх сайта или страница Stripe)
export function useCheckout(ref) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let busy = false;
    const handler = async (e) => {
      const btn = e.target.closest('[data-checkout]');
      if (!btn) return;
      e.preventDefault();
      if (busy) return;
      busy = true;
      const errEl = root.querySelector('[data-checkout-error]');
      const buttons = root.querySelectorAll('button[data-checkout]');
      if (errEl) errEl.hidden = true;
      buttons.forEach((b) => (b.disabled = true));
      const res = await startCheckout(getLang(), btn.dataset.checkout === 'web' ? 'web' : 'pdf');
      if (res.ok && res.provider === 'gumroad') {
        await openGumroad(res.url, res.ref);
        busy = false;
        buttons.forEach((b) => (b.disabled = false));
        return;
      }
      if (res.ok && res.url) {
        window.location.href = res.url;
        return;
      }
      busy = false;
      buttons.forEach((b) => (b.disabled = false));
      // Оплата на сайте не настроена — отправляем на Gumroad, чтобы покупка не терялась
      const fallback = root.querySelector('[data-fallback]');
      if (res.status === 503 && fallback) {
        window.location.href = fallback.dataset.fallback;
        return;
      }
      if (errEl) errEl.hidden = false;
    };
    root.addEventListener('click', handler);
    return () => root.removeEventListener('click', handler);
  }, [ref]);
}
