# DocuMind: ask your PDF, get answers with page citations

Drop a PDF, ask a question in plain words, and get the answer with the page number. Click a citation and the page opens with the exact text highlighted.

![chat](screenshots/chat.png)

## How it works (RAG, built from scratch)
1. **Read**: `pdf.js` extracts the text of every page, in your browser.
2. **Split**: each page is cut into overlapping passages of about three sentences.
3. **Embed**: a small neural network (`all-MiniLM-L6-v2`, quantized, run with Transformers.js and WebAssembly in a Web Worker) turns each passage into 384 numbers that capture its meaning.
4. **Retrieve**: for a question, passages are scored by meaning (cosine similarity) blended with keywords (BM25). "Can I work from abroad?" finds "any country where we can legally employ you" even with no shared words.
5. **Answer**: the best sentences are returned with their page citations. If nothing scores high enough, it says it could not find the answer instead of guessing.
6. **Optional LLM mode**: set `GROQ_API_KEY` on the server and only the few retrieved passages (never the whole file) are sent to Llama 3.1 to write a natural-language answer that must cite `[1]`, `[2]`. No key needed for the default local mode.

Your document never leaves your device in local mode.

## Run locally
```bash
cd client && npm install && npm run build
cd ../server && npm install && node index.js   # http://localhost:3002
```

## Stack
React + Vite, pdf.js, Transformers.js (ONNX Runtime Web), BM25, Node + Express, optional Groq (Llama 3.1).
