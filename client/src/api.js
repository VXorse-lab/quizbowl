// Single place that knows where the backend lives.
// Set VITE_SERVER_URL in Vercel to your Render URL, e.g. https://quizbowl.onrender.com
const raw = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';
export const SERVER_URL = raw.trim().replace(/\/+$/, ''); // a trailing slash would produce "//api/..."

/**
 * GET JSON from the backend. Times out and retries, because a sleeping Render instance
 * can take up to a minute to answer the first request.
 */
export async function getJSON(path, { timeoutMs = 20000, attempts = 3, validate } = {}) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${SERVER_URL}${path}`, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`Server answered ${res.status}`);
      const data = await res.json();
      if (validate && !validate(data)) throw new Error('Unexpected response from server');
      return data;
    } catch (err) {
      lastErr = err.name === 'AbortError' ? new Error('The server took too long to answer') : err;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}
