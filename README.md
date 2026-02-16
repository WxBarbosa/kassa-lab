# Image-Based Furniture Search

Full-stack demo that lets you upload a furniture image and (optionally) add a short natural-language query to retrieve and rank matches from a read-only MongoDB product catalog.

The focus is on retrieval and ranking quality rather than UI polish.

## Stack

- **Backend**: Node.js + TypeScript, Express, MongoDB Node driver
- **Frontend**: React + TypeScript (Vite)
- **AI provider**: OpenAI (GPT-4.1-mini for vision + intent, text-embedding-3-large for ranking)
- **Database**: Read-only MongoDB Atlas cluster (products collection)

> Note: You must supply your own OpenAI API key at runtime. The key is kept in memory only and never written to disk.

## Running Locally

### Prerequisites

- Node.js 20+ and npm

### Install dependencies

From the project root:

```bash
npm install
cd client
npm install
cd ..
```

### Start in development mode

From the project root:

```bash
npm run dev
```

This runs:

- Backend on http://localhost:4000
- Frontend (Vite dev server) on http://localhost:5173

Then open the frontend in your browser.

On first use:

1. Go to the **Search** tab.
2. Paste your **OpenAI API key**.
3. Upload an image containing a single furniture item.
4. Optionally add a short text query to refine intent (e.g. "modern light wood dining chair").
5. Click **Search**.

### Production build and run

From the project root:

```bash
npm run build     # builds server and client
npm start         # runs compiled server on port 4000
```

In production you would typically serve the client build separately (e.g. via static hosting) while keeping the Node server deployed behind an API URL.

## API Keys and Security

- The OpenAI API key is entered in the client and only stored in React component state (memory).
- On each search request, the key is sent in the `x-openai-api-key` header to the backend.
- The backend does not persist the key (no logs, files, or database writes beyond normal local stdout logging).
- The MongoDB catalog connection uses a **read-only** connection string and never performs writes.

## Retrieval and Ranking Design

The core ranking pipeline is implemented on the server in `server/search.ts`.

High-level steps:

1. **Visual+text intent extraction (vision model)**
   - The client uploads a base64-encoded image plus an optional natural-language query.
   - The backend calls OpenAI `gpt-4.1-mini` with the image and query.
   - The model is prompted to output a structured JSON `SearchIntent` with:
     - `searchQuery` (primary textual query used downstream)
     - style, colors, materials, category, type, notes

2. **Catalog candidate retrieval (MongoDB)**
   - A `searchText` string is built from the intent (searchQuery, style, category, type, colors/materials) and optional user query.
   - The backend attempts to use MongoDB full text search:
     - `db.products.find({ $text: { $search: searchText } })`
     - Projects a `textScore` via `{ score: { $meta: 'textScore' } }` and sorts by it.
   - If no text index exists or an error occurs, the server falls back to a simpler strategy:
     - Sample a fixed number of products with `find({}).limit(maxCandidates * 2)`.
   - The number of candidates pulled is controlled by the **admin config** (`maxCandidates`).

3. **Representation building for ranking**
   - For each candidate product, a compact textual representation is built:
     - `title`, `description`, `category`, `type`, `dimensions`, `price`.
   - A query text is chosen as `searchText` (or the raw `searchQuery` from intent if `searchText` is empty).

4. **Embedding-based similarity (OpenAI embeddings)**
   - If embeddings are enabled in the config:
     - The backend calls the OpenAI embeddings API with model `text-embedding-3-large`.
     - Inputs: `[queryText, ...candidateTexts]`.
     - The first embedding is treated as the query vector, the rest as product vectors.
   - Cosine similarity is computed between the query vector and each product vector.

5. **Final scoring and ranking**
   - For each candidate, the backend computes:

     $$score = w_\text{emb} \cdot s_\text{emb} + w_\text{text} \cdot s_\text{text}$$

     where:

     - $s_\text{emb}$ = embedding cosine similarity (0 if embeddings disabled)
     - $s_\text{text}$ = normalized MongoDB `textScore` (0 if not available)
     - $w_\text{emb}$, $w_\text{text}$ are weights from the admin configuration

   - Candidates are sorted by `score` (descending) and truncated to `resultsLimit`.
   - The response includes:
     - Ranked product list (with `rank`, `score`, `embeddingScore`, `textScore`)
     - The parsed `intent`
     - Whether `$text` search was used and how many candidates were considered

### Design considerations and tradeoffs

- **Separation of concerns**
  - `server/index.ts` handles HTTP, wiring, and config endpoints.
  - `server/search.ts` encapsulates AI calls, MongoDB retrieval, and ranking logic.
- **Latency vs. quality**
  - Embedding all candidates per query gives good semantic ranking but costs an extra OpenAI call and more latency.
  - To keep this reasonable, retrieval is capped by `maxCandidates` and results by `resultsLimit`.
- **Index-awareness**
  - The code tries to use MongoDB text search if a suitable index exists, but gracefully falls back without requiring schema changes.
- **Provider choice**
  - The implementation targets OpenAI as a concrete frontier provider, but the abstraction is thin enough that a different provider could be slotted in by replacing the vision and embedding HTTP calls.

## Admin Interface

The frontend includes an **Admin** tab which acts as the internal configuration surface for retrieval and ranking. It is backed by in-memory config on the server.

Fields exposed:

- `maxCandidates`: how many MongoDB products to pull before re-ranking.
- `resultsLimit`: how many top-ranked products to return.
- `useEmbeddings`: whether to call the embedding model and use semantic similarity.
- `embeddingModel`: name of the embedding model (default `text-embedding-3-large`).
- `textScoreWeight`: weight of MongoDB `textScore` in the final score.
- `embeddingScoreWeight`: weight of embedding similarity in the final score.

The admin UI talks to:

- `GET /api/config` – read current in-memory config.
- `POST /api/config` – update config (in-memory only).

Changes take effect on subsequent searches without restarting the server.

## Lightweight Evaluation Mechanism

The **Search** tab includes a simple, interactive evaluation surface:

- Each returned product has two buttons:
  - **Good match**
  - **Not relevant**
- The selections are stored only in client memory and reset when a new search is run.
- A small panel computes and displays:

  - Precision@K, where K is the number of returned results
  - The count of results marked as good

Formally:

$$\text{Precision@K} = \frac{\text{# results marked good in top K}}{K}$$

This makes it easy to:

- Rapidly compare different admin configurations (e.g. weights, candidate counts).
- Manually assess whether the visual+semantic retrieval is working as intended.

### How we would extend evaluation further

Given more time and data, we could:

- Create a small held-out set of **image + preferred product IDs** as ground truth.
- Log (locally, without keys) each query and ranking, then compute offline metrics such as:
  - Precision@K
  - Recall@K
  - NDCG@K
- Run A/B comparisons across different prompting strategies, models, and weights.

## Future Enhancements

Some potential next steps:

- **Persistent evaluation data**: store anonymous relevance judgements (without user data) to analyze performance over time.
- **Better image prompting**: tune the system prompt and response schema to capture style, color, and dimensions more explicitly.
- **Catalog-side embeddings**: precompute and store embeddings for product descriptions to avoid per-request embedding of all candidates.
- **Facet filters**: expose additional filters (price range, category, dimensions) on the search UI, driven by the catalog metadata.
- **Result explanations**: ask the model for a short explanation of why top results were selected, using the extracted intent and candidate attributes.
- **Multi-provider support**: abstract the AI calls to allow switching between OpenAI, Anthropic, or Google models via configuration.

## Notes

- The MongoDB database connection string is used as provided and only for read operations.
- No migrations or index changes are performed; the system relies on existing catalog structure.
