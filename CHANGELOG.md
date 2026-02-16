# Changelog

All notable changes to this project are documented here.

## 0.1.0 – Initial image-based search implementation

### Context

This version was implemented primarily with the help of an AI coding agent (GitHub Copilot Chat using the GPT-5.1 model), guided by a series of prompts describing an image-based furniture search task, a read-only MongoDB catalog, and requirements for an admin interface and evaluation tooling.

### Added – Project scaffolding

- Created a simple Node.js + TypeScript backend using Express.
- Scaffolded a React + TypeScript frontend with Vite under `client/`.
- Added root scripts to run server and client together:
  - `npm run dev` – runs both backend and frontend via `concurrently`.
  - `npm run build` – builds server and client.
  - `npm start` – runs the compiled server.

Motivation: Provide a minimal but ergonomic full-stack setup focused on API behavior and ranking quality rather than infrastructure.

### Added – MongoDB catalog integration

- Connected the backend to the provided read-only MongoDB Atlas cluster using the official Node.js driver.
- Targeted the `products` collection in the `catalog` database.
- Ensured that only read operations (`find`, optional `$text` queries) are performed.

Motivation: Use the existing catalog and indexes as-is, without any schema or index modifications.

### Added – AI-powered search pipeline

Implemented in `server/search.ts` and wired from `server/index.ts`.

- **Vision + intent extraction**
  - Added a call to OpenAI `gpt-4.1-mini` with both the uploaded image and optional user prompt.
  - Prompted the model to output a structured `SearchIntent` JSON with fields such as `searchQuery`, style, colors, materials, category, and type.
  - Rationale: decouple raw image understanding from retrieval, and ensure the catalog is queried with a clean, text-based representation of the user’s intent.

- **MongoDB candidate retrieval**
  - Constructed a combined `searchText` string from the intent and user query.
  - Attempted `$text` search with `$meta: 'textScore'` projection and sort when possible.
  - Fell back to a simple `find({}).limit(N)` candidate sample when a text index isn’t available.
  - Rationale: leverage any existing text index while still working against unknown catalog index configuration.

- **Embedding-based ranking**
  - Called the OpenAI embeddings API (`text-embedding-3-large`) on the query text and candidate descriptions.
  - Computed cosine similarity between the query vector and each product vector.
  - Combined embedding similarity with MongoDB `textScore` into a single scalar score using configurable weights.
  - Rationale: use semantic similarity to capture style/material/shape nuances that simple text search may miss.

- **Ranking output**
  - Returned ranked products with:
    - `rank`, `score`, `embeddingScore`, `textScore`
    - Product attributes: title, description, category, type, price, dimensions
  - Included metadata:
    - Parsed `intent`
    - Whether text search was used
    - Number of candidates considered

### Added – In-memory admin configuration

- Introduced a `SearchConfig` struct and default configuration in `server/search.ts`.
- Added in-memory config state in `server/index.ts` with endpoints:
  - `GET /api/config` – read current config.
  - `POST /api/config` – update config (max candidates, results limit, weights, embedding toggle/model).
- No persistence layer is used for config; changes live only for the lifetime of the Node process.

Motivation: Provide an internal back-office surface to tune retrieval and ranking behavior without redeploying.

### Added – React admin UI and search UI

Implemented mainly in `client/src/App.tsx`.

- **Search tab**
  - API key input (stored only in component state; sent via `x-openai-api-key` header per request).
  - Image upload and preview for a furniture photo.
  - Optional natural-language query field.
  - Integration with the `/api/search` endpoint and display of ranked results.

- **Admin tab**
  - Fetches and edits server-side `SearchConfig` via `/api/config`.
  - Fields for:
    - `maxCandidates`, `resultsLimit`
    - `useEmbeddings`, `embeddingModel`
    - `textScoreWeight`, `embeddingScoreWeight`

Motivation: Cleanly separate consumer-facing search from internal configuration, while keeping configuration simple and in-memory.

### Added – Lightweight evaluation surface

- On the search results view, added per-result controls:
  - **Good match**
  - **Not relevant**
- Stored labels only in client memory.
- Computed and displayed a simple precision@K metric:

  - `K` = number of returned results
  - `good` = count of results marked as good
  - `precision = good / K`

Motivation: Provide a fast feedback loop to subjectively evaluate ranking quality and compare configurations without building a full offline evaluation pipeline.

### Prompts and agent instructions (high level)

Key instructions provided to the coding agent included:

- Use React + TypeScript on the frontend and Node.js + TypeScript on the backend.
- Connect to the given MongoDB catalog in read-only mode.
- Use a frontier model provider (OpenAI) and accept the user’s API key at runtime without persisting it.
- Implement an admin interface for tuning retrieval and ranking meta-parameters.
- Include a lightweight evaluation mechanism and document evaluation strategy in the README.

These requirements directly influenced the design of the `search.ts` pipeline, the in-memory config endpoints, and the React Admin tab.
