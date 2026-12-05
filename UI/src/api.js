//----- The Python side: window.pywebview.api, which pywebview adds after the page loads -----//
const bridge = new Promise((resolve, reject) => {
  if (window.pywebview?.api) return resolve(window.pywebview.api);
  addEventListener('pywebviewready', () => resolve(window.pywebview.api), { once: true });
  setTimeout(() => reject(new Error('This page needs the desktop app. Start it with: python UI/launcher.py')), 8000);
});

//----- A reply of { ok: false, error } rejects, so no caller mistakes an error for data; the error keeps the reply's flags -----//
export async function call(name, ...args) {
  const api = window.pywebview?.api ?? await bridge;   // the API may arrive after the timeout
  const r = await api[name](...args);
  if (r?.ok === false) throw Object.assign(new Error(r.error), r);
  return r;
}
