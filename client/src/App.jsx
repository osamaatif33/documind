import React, { useEffect, useRef, useState } from 'react';
import { loadPdf, renderPage } from './pdf.js';
import { buildPassages, buildBM25, search, extractAnswer } from './rag.js';

const SAMPLE_QS = ['How many vacation days do I get?', 'Can I work from another country?', 'What happens to my stock options if I quit?', 'How fast must I report a phishing email?'];

function useEmbedder() {
  const ref = useRef(null);
  const pending = useRef(new Map());
  const [model, setModel] = useState({ state: 'idle', pct: 0 });
  const get = () => {
    if (!ref.current) {
      const w = new Worker(new URL('./embed.worker.js', import.meta.url), { type: 'module' });
      w.onmessage = e => {
        const m = e.data;
        if (m.type === 'progress') setModel({ state: 'loading', pct: Math.round(m.progress) });
        else if (m.type === 'batch') { const p = pending.current.get(m.id); p && p.onProgress && p.onProgress(m.done, m.total); setModel({ state: 'ready', pct: 100 }); }
        else if (m.type === 'result') { pending.current.get(m.id).resolve(m.vectors); pending.current.delete(m.id); }
        else if (m.type === 'error') { pending.current.get(m.id).reject(new Error(m.error)); pending.current.delete(m.id); }
      };
      ref.current = w;
    }
    return ref.current;
  };
  const embed = (texts, onProgress) => new Promise((resolve, reject) => {
    const id = Math.random().toString(36).slice(2);
    pending.current.set(id, { resolve, reject, onProgress });
    get().postMessage({ id, texts });
  });
  return { embed, model };
}

export default function App() {
  const { embed, model } = useEmbedder();
  const [doc, setDoc] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [chat, setChat] = useState([]);
  const [q, setQ] = useState('');
  const [asking, setAsking] = useState(false);
  const [llm, setLlm] = useState(null);
  const [view, setView] = useState({ page: 1, passage: '' });
  const canvas = useRef(null), overlay = useRef(null), stage = useRef(null), chatEnd = useRef(null);

  useEffect(() => { fetch('/api/status').then(r => r.json()).then(setLlm).catch(() => setLlm({ llm: false })); }, []);
  useEffect(() => { chatEnd.current && chatEnd.current.scrollIntoView({ block: 'end', behavior: 'smooth' }); }, [chat, asking]);
  useEffect(() => {
    if (!doc || !canvas.current) return;
    const w = Math.min(stage.current.clientWidth - 24, 760);
    renderPage(doc.pdf, view.page, canvas.current, overlay.current, view.passage, w).catch(() => {});
  }, [doc, view]);

  async function ingest(buf, name) {
    setErr(''); setChat([]);
    try {
      setBusy('Reading the PDF...');
      const { pdf, pages } = await loadPdf(buf);
      const passages = buildPassages(pages);
      if (!passages.length) throw new Error('No text found in this PDF (scanned images are not supported).');
      setBusy('Loading the AI model (first time only, about 23 MB)...');
      const vectors = await embed(passages.map(p => p.text), (d, t) => setBusy(`Understanding the document: ${d}/${t} passages`));
      setDoc({ name, pdf, pages, passages, vectors, bm25: buildBM25(passages) });
      setView({ page: 1, passage: '' });
    } catch (e) { setErr(String(e.message || e)); setDoc(null); }
    setBusy('');
  }
  const onFile = async f => { if (f) ingest(await f.arrayBuffer(), f.name); };
  const loadSample = async () => { const r = await fetch('/sample-handbook.pdf'); ingest(await r.arrayBuffer(), 'Northwind Labs Employee Handbook (sample).pdf'); };

  async function ask(question) {
    question = question.trim();
    if (!question || !doc || asking) return;
    setQ(''); setAsking(true);
    setChat(c => [...c, { role: 'user', text: question }]);
    try {
      const [qv] = await embed([question]);
      const hits = search(question, qv, doc.passages, doc.vectors, doc.bm25, 4);
      const found = hits[0].sem > 0.28 || hits[0].key > 0.5;
      let answer = null, mode = 'local';
      if (found && llm && llm.llm) {
        try {
          const r = await fetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, passages: hits.map((h, i) => ({ n: i + 1, page: h.page, text: h.text })) }) });
          if (r.ok) { const j = await r.json(); answer = j.answer; mode = 'llm'; }
        } catch {}
      }
      if (found && !answer) {
        const sents = [...new Set(hits.flatMap(h => h.sentences))];
        const vecs = await embed(sents);
        answer = extractAnswer(question, qv, hits, new Map(sents.map((s, i) => [s, vecs[i]])));
      }
      setChat(c => [...c, { role: 'ai', question, found, hits, answer, mode }]);
      if (found) setView({ page: hits[0].page, passage: hits[0].text });
    } catch (e) { setChat(c => [...c, { role: 'ai', error: String(e.message || e), hits: [] }]); }
    setAsking(false);
  }
  const cite = h => setView({ page: h.page, passage: h.text });

  function renderAnswer(m) {
    if (m.error) return <p className="err">Error: {m.error}</p>;
    if (!m.found) return <p>I could not find an answer to that in this document. Try rephrasing, or check the closest passages below.</p>;
    if (m.mode === 'llm') {
      const parts = m.answer.split(/(\[\d+\])/g);
      return <p>{parts.map((s, i) => { const mm = s.match(/^\[(\d+)\]$/); const h = mm && m.hits[+mm[1] - 1]; return h ? <button key={i} className="cite" onClick={() => cite(h)}>p.{h.page}</button> : <span key={i}>{s}</span>; })}</p>;
    }
    return <ul className="ans">{m.answer.map((a, i) => <li key={i}>{a.text} <button className="cite" onClick={() => cite(m.hits[a.cite - 1])}>p.{m.hits[a.cite - 1].page}</button></li>)}</ul>;
  }

  return (
    <div className="app">
      <header>
        <div className="brand"><span className="gem">◆</span> DocuMind</div>
        <span className="tag">Ask your PDF. Get answers with page citations.</span>
        <div className="grow" />
        {doc && <><span className="file" title={doc.name}>{doc.name}</span><label className="btn">Change PDF<input hidden type="file" accept="application/pdf" onChange={e => onFile(e.target.files[0])} /></label></>}
        <span className={'badge ' + (llm && llm.llm ? 'on' : '')} title="Answer engine">{llm && llm.llm ? 'AI answers: ' + llm.model : 'Local mode (no API key)'}</span>
      </header>

      {!doc ? (
        <div className="landing">
          <div className="hero">
            <h1>Chat with any PDF.<br /><span>See exactly where the answer came from.</span></h1>
            <p>Drop a document. DocuMind reads it in your browser, finds the passages that mean the same thing as your question, and answers with the page number. Click a citation to jump to that page with the text highlighted.</p>
            <label className={'drop' + (busy ? ' busy' : '')}
              onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); onFile(e.dataTransfer.files[0]); }}>
              <input hidden type="file" accept="application/pdf" onChange={e => onFile(e.target.files[0])} disabled={!!busy} />
              {busy ? <><div className="spin" /><b>{busy}</b>{model.state === 'loading' && <div className="bar"><i style={{ width: model.pct + '%' }} /></div>}</> : <><b>Drop a PDF here</b><span>or click to choose a file</span></>}
            </label>
            {!busy && <button className="link" onClick={loadSample}>or try the sample employee handbook</button>}
            {err && <p className="err">{err}</p>}
            <ul className="pills"><li>In-browser embeddings (MiniLM)</li><li>Hybrid semantic + BM25 search</li><li>Page citations + highlights</li><li>Your file never leaves your device</li></ul>
          </div>
        </div>
      ) : (
        <main>
          <section className="viewer">
            <div className="vbar">
              <button disabled={view.page <= 1} onClick={() => setView(v => ({ page: v.page - 1, passage: '' }))}>◀</button>
              <span>Page {view.page} / {doc.pdf.numPages}</span>
              <button disabled={view.page >= doc.pdf.numPages} onClick={() => setView(v => ({ page: v.page + 1, passage: '' }))}>▶</button>
            </div>
            <div className="stage" ref={stage}><div className="paper"><canvas ref={canvas} /><canvas ref={overlay} className="ov" /></div></div>
          </section>
          <section className="chat">
            <div className="msgs">
              {chat.length === 0 && (
                <div className="welcome">
                  <p>Ready. {doc.pdf.numPages} pages, {doc.passages.length} passages indexed. Ask anything about this document:</p>
                  {(doc.name.includes('sample') ? SAMPLE_QS : []).map(s => <button key={s} className="sugg" onClick={() => ask(s)}>{s}</button>)}
                </div>
              )}
              {chat.map((m, i) => m.role === 'user'
                ? <div key={i} className="u">{m.text}</div>
                : <div key={i} className="a">
                    {renderAnswer(m)}
                    {m.hits.length > 0 && <details open={!m.found}><summary>Sources ({m.hits.length})</summary>
                      {m.hits.map((h, j) => <button key={j} className="src" onClick={() => cite(h)}><b>[{j + 1}] page {h.page}</b><i>match {Math.round(Math.max(0, h.score) * 100)}%</i><span>{h.text.length > 170 ? h.text.slice(0, 170) + '...' : h.text}</span></button>)}
                    </details>}
                  </div>)}
              {asking && <div className="a typing"><span /><span /><span /></div>}
              <div ref={chatEnd} />
            </div>
            <form onSubmit={e => { e.preventDefault(); ask(q); }}>
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Ask a question about the document..." disabled={asking} />
              <button className="send" disabled={asking || !q.trim()}>Ask</button>
            </form>
          </section>
        </main>
      )}
    </div>
  );
}
