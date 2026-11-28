// Runs the embedding model off the main thread. The model (all-MiniLM-L6-v2, quantized, ~23 MB)
// is downloaded once by the browser and cached. Your document never leaves your device.
import { pipeline, env } from '@xenova/transformers';
env.allowLocalModels = false;
let extractor;
async function get() {
  if (!extractor) {
    extractor = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
      quantized: true,
      progress_callback: p => { if (p.status === 'progress') self.postMessage({ type: 'progress', file: p.file, progress: p.progress }); },
    });
  }
  return extractor;
}
self.onmessage = async e => {
  const { id, texts } = e.data;
  try {
    const ex = await get();
    const out = [];
    for (let i = 0; i < texts.length; i += 16) {
      const t = await ex(texts.slice(i, i + 16), { pooling: 'mean', normalize: true });
      const dim = t.dims[1];
      for (let j = 0; j < t.dims[0]; j++) out.push(Array.from(t.data.slice(j * dim, (j + 1) * dim)));
      self.postMessage({ type: 'batch', id, done: Math.min(i + 16, texts.length), total: texts.length });
    }
    self.postMessage({ type: 'result', id, vectors: out });
  } catch (err) {
    self.postMessage({ type: 'error', id, error: String(err && err.message || err) });
  }
};
