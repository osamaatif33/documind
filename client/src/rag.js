// Retrieval-augmented question answering, built from scratch.
// 1. Split each page into overlapping passages of a few sentences.
// 2. Embed every passage into a 384-number vector (semantic meaning).
// 3. For a question: score passages by meaning (cosine) + keywords (BM25), blend, take the top ones.
// 4. Answer from the best passages and cite the page of each.

const STOP = new Set('a an the of to in on for and or is are was were be been it its this that with as at by from how what when where which who whom why do does did can could should would i you we they he she not no yes if then than so such into about over under per any all each'.split(' '));
export const tokenize = s => (s.toLowerCase().match(/[a-z0-9\u0600-\u06FF']+/g) || []).filter(w => !STOP.has(w) && w.length > 1).map(stem);
function stem(w) { return w.replace(/(ing|edly|ed|es|s)$/, m => (w.length - m.length >= 3 ? '' : m)); }

export function splitSentences(text) {
  const clean = text.replace(/\s+/g, ' ').trim();
  const parts = clean.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g) || [clean];
  return parts.map(s => s.trim()).filter(s => s.length > 3);
}

export function buildPassages(pages, win = 3, step = 2) {
  const out = [];
  for (const p of pages) {
    const sents = splitSentences(p.text);
    if (!sents.length) continue;
    for (let i = 0; i < sents.length; i += step) {
      const slice = sents.slice(i, i + win);
      out.push({ id: out.length, page: p.n, text: slice.join(' '), sentences: slice });
      if (i + win >= sents.length) break;
    }
  }
  return out;
}

export function buildBM25(passages) {
  const docs = passages.map(p => tokenize(p.text));
  const N = docs.length;
  const avg = docs.reduce((a, d) => a + d.length, 0) / Math.max(N, 1);
  const df = new Map();
  docs.forEach(d => new Set(d).forEach(t => df.set(t, (df.get(t) || 0) + 1)));
  const tfs = docs.map(d => { const m = new Map(); d.forEach(t => m.set(t, (m.get(t) || 0) + 1)); return m; });
  return query => {
    const q = tokenize(query);
    return docs.map((d, i) => {
      let s = 0;
      for (const t of q) {
        const f = tfs[i].get(t) || 0; if (!f) continue;
        const idf = Math.log(1 + (N - df.get(t) + 0.5) / (df.get(t) + 0.5));
        s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.length / avg));
      }
      return s;
    });
  };
}

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

export function search(query, qvec, passages, vectors, bm25, k = 4) {
  const kw = bm25(query);
  const maxKw = Math.max(...kw, 1e-9);
  const scored = passages.map((p, i) => {
    const sem = qvec ? dot(qvec, vectors[i]) : 0;
    const key = kw[i] / maxKw;
    return { ...p, sem, key, score: qvec ? 0.7 * sem + 0.3 * key : key };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, k);
}

// Extractive answer: rank every sentence of the top passages by meaning (cosine with the question)
// plus keyword overlap, then keep the best one or two. svecs maps sentence text -> embedding vector.
export function extractAnswer(query, qvec, hits, svecs) {
  const q = new Set(tokenize(query));
  const cands = [];
  hits.forEach((h, hi) => h.sentences.forEach(s => {
    if (cands.some(c => c.s === s)) return;
    const toks = tokenize(s);
    const overlap = toks.filter(t => q.has(t)).length / Math.sqrt(q.size + 1);
    const sem = svecs && svecs.get(s) ? dot(qvec, svecs.get(s)) : 0;
    const wantsNumber = /\b(how (many|much|long|fast|often|old)|when|what percent)\b/i.test(query);
    const numBonus = wantsNumber && /\d/.test(s) ? 0.12 : 0;
    cands.push({ s, hi, score: sem + 0.25 * overlap + 0.1 * h.score + numBonus });
  }));
  cands.sort((a, b) => b.score - a.score);
  const best = cands[0].score;
  return cands.filter((c, i) => i < 2 || false).filter(c => c.score >= best * 0.8 || c === cands[0]).map(c => ({ text: c.s, cite: c.hi + 1 }));
}
