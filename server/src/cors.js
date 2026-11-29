export function parseOrigins(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

function matcher(entry) {
  if (!entry.includes('*')) return (o) => o === entry;
  const re = new RegExp('^' + entry.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*') + '$');
  return (o) => re.test(o);
}

export function isAllowed(origin, list) {
  if (!list.length) return true;
  return list.some((e) => matcher(e)(origin));
}

export function corsMiddleware(list) {
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isAllowed(origin, list)) {
      res.setHeader('Access-Control-Allow-Origin', list.length ? origin : '*');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  };
}
