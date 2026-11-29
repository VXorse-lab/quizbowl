// Approximate quizbowl answer checking.
//
// Dump convention: bold/required text is wrapped in {curly braces}; directives live in
// [brackets] or (parentheses), e.g.  "{Bronze Horseman} [accept Falconet's statue; prompt on statue]".
// This is a pragmatic checker, not a replica of Protobowl's own matcher.

const norm = (s) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(the|a|an) /, '');

function levenshtein(a, b) {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

function close(given, target) {
  if (!given || !target) return false;
  if (given === target) return true;
  if (target.length < 5) return false; // short answers must match exactly
  const allowed = Math.floor(target.length / 5); // 1 typo per 5 chars
  return levenshtein(given, target) <= allowed;
}

/** Split a raw answer line into accepted / prompt / rejected candidate strings (normalised). */
export function parseAnswer(raw) {
  const accept = new Set();
  const prompt = new Set();
  const reject = new Set();

  // Required (bold) text: {like this}
  const required = [...raw.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]).join(' ');
  const noBold = raw.replace(/[{}]/g, '');

  // Directive groups: [ ... ] and ( ... )
  const groups = [...noBold.matchAll(/[[(]([^\])]*)[\])]/g)].map((m) => m[1]);
  const main = noBold.replace(/[[(][^\])]*[\])]/g, ' ');

  const addList = (set, text) => {
    for (const part of text.split(/\s+or\s+|,|;/i)) {
      const n = norm(part);
      if (n) set.add(n);
    }
  };

  const mainNorm = norm(main);
  if (mainNorm) accept.add(mainNorm);
  const reqNorm = norm(required);
  if (reqNorm) accept.add(reqNorm);

  for (const g of groups) {
    for (const seg of g.split(';')) {
      const s = seg.trim();
      let m;
      if ((m = s.match(/^(?:do not accept|do not allow|reject)\s+(.*)$/i))) addList(reject, m[1]);
      else if ((m = s.match(/^(?:prompt on|prompt|anti-prompt on)\s+(.*)$/i))) addList(prompt, m[1]);
      else if ((m = s.match(/^(?:accept|or|also accept|until .* accept)\s+(.*)$/i))) addList(accept, m[1]);
    }
  }
  return { accept: [...accept], prompt: [...prompt], reject: [...reject] };
}

/** @returns {'correct'|'prompt'|'wrong'} */
export function checkAnswer(given, rawAnswer) {
  const g = norm(String(given || ''));
  if (!g) return 'wrong';
  const { accept, prompt, reject } = parseAnswer(rawAnswer);
  if (reject.some((r) => close(g, r))) return 'wrong';
  if (accept.some((a) => close(g, a))) return 'correct';
  if (prompt.some((p) => close(g, p))) return 'prompt';
  return 'wrong';
}

/** Human-readable answer for the reveal screen: braces removed, text otherwise untouched. */
export function displayAnswer(raw) {
  return raw.replace(/[{}]/g, '');
}
