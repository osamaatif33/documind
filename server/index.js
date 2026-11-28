// DocuMind server. Serves the app. If GROQ_API_KEY is set, it also exposes /api/ask, which sends
// ONLY the few retrieved passages (not the whole document) to an LLM to write a natural answer.
// Without a key the app still works fully in the browser ("local mode").
const path = require('path');
const fs = require('fs');
const express = require('express');

const MODEL = process.env.GROQ_MODEL || 'llama-3.1-8b-instant';
const KEY = process.env.GROQ_API_KEY || '';
const app = express();
app.use(express.json({ limit: '200kb' }));

app.get('/api/status', (_req, res) => res.json({ llm: !!KEY, model: KEY ? MODEL : null }));

const hits = new Map();
app.post('/api/ask', async (req, res) => {
  if (!KEY) return res.status(501).json({ error: 'LLM not configured' });
  const ip = req.headers['x-forwarded-for'] || req.ip;
  const now = Date.now(); const arr = (hits.get(ip) || []).filter(t => now - t < 60000);
  if (arr.length >= 20) return res.status(429).json({ error: 'Slow down a little' });
  arr.push(now); hits.set(ip, arr);
  const { question, passages } = req.body || {};
  if (typeof question !== 'string' || !Array.isArray(passages) || !passages.length) return res.status(400).json({ error: 'bad request' });
  const ctx = passages.slice(0, 6).map(p => `[${+p.n}] (page ${+p.page}) ${String(p.text).slice(0, 1500)}`).join('\n\n');
  try {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY },
      body: JSON.stringify({
        model: MODEL, temperature: 0.1, max_tokens: 400,
        messages: [
          { role: 'system', content: 'You answer questions using ONLY the numbered passages from a document. Be concise. After each claim add the passage number in square brackets, like [1]. If the passages do not contain the answer, say you could not find it in the document. Never use outside knowledge.' },
          { role: 'user', content: `Passages:\n${ctx}\n\nQuestion: ${question.slice(0, 500)}` },
        ],
      }),
    });
    const j = await r.json();
    const answer = j.choices && j.choices[0] && j.choices[0].message.content;
    if (!answer) return res.status(502).json({ error: 'no answer' });
    res.json({ answer });
  } catch (e) { res.status(502).json({ error: 'llm failed' }); }
});

const dist = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}
app.listen(process.env.PORT || 3002, () => console.log('DocuMind up'));
