// Ship badge, injected into every deployed page (SPEC 9). Plain JS, no build step, no network
// call: the expiry comes from this tag's data-expires. A deterrent, not a control.
(() => {
  const script =
    document.currentScript || document.querySelector('script[data-ship][data-expires]');
  if (!script || !document.body) return;
  const id = script.getAttribute('data-ship') || '';
  const expires = Number(script.getAttribute('data-expires'));
  if (!/^[a-z0-9]{4}$/.test(id) || !Number.isFinite(expires)) return;

  const appOrigin = new URL(script.src).origin;
  const host = document.createElement('ship-badge');
  const root = host.attachShadow({ mode: 'closed' });

  root.innerHTML = `
    <style>
      :host { all: initial; position: fixed; right: 12px; bottom: 12px; z-index: 2147483647; }
      .pill {
        display: flex; align-items: center;
        background: #16161a; color: #f2f0eb;
        border: 1px solid #16161a; border-radius: 999px;
        font: 12px/1 ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
        box-shadow: 0 2px 8px rgb(0 0 0 / 0.25);
      }
      button {
        all: unset; cursor: pointer; display: grid; place-items: center;
        width: 32px; height: 32px; border-radius: 999px;
      }
      .dot { width: 10px; height: 10px; border-radius: 999px; background: #e8480f; }
      a {
        color: inherit; text-decoration: none; white-space: nowrap;
        padding: 10px 14px 10px 0;
      }
      a:hover { text-decoration: underline; text-underline-offset: 3px; }
      button:focus-visible, a:focus-visible { outline: 2px solid #e8480f; outline-offset: 2px; }
      .collapsed a { display: none; }
    </style>
    <div class="pill">
      <button type="button" aria-expanded="true" aria-label="Hide the Ship badge"><span class="dot"></span></button>
      <a target="_blank" rel="noopener"></a>
    </div>`;

  const pill = root.querySelector('.pill');
  const button = root.querySelector('button');
  const link = root.querySelector('a');
  link.href = `${appOrigin}/d/${id}`;

  button.addEventListener('click', () => {
    const open = button.getAttribute('aria-expanded') !== 'true';
    pill.classList.toggle('collapsed', !open);
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', open ? 'Hide the Ship badge' : 'Show the Ship badge');
  });

  const pad = (n) => String(n).padStart(2, '0');
  const tick = () => {
    const left = expires - Date.now();
    if (left <= 0) {
      link.textContent = 'Shipped with Ship · departing';
      return false;
    }
    const minutes = Math.floor(left / 60_000);
    link.textContent = `Shipped with Ship · departs in ${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
    return true;
  };
  if (tick()) {
    const timer = setInterval(() => tick() || clearInterval(timer), 1000);
  }
  document.body.appendChild(host);
})();
