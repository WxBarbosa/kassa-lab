import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { MongoClient, Db } from 'mongodb';
import {
  defaultSearchConfig,
  searchProducts,
  type SearchConfig,
} from './search';

dotenv.config();

const app = express();
app.use(cors());
// Allow reasonably large base64-encoded image payloads
app.use(express.json({ limit: '25mb' }));

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb+srv://catalog-readonly:vcRvxWHQSKUEwd7V@catalog.sontifs.mongodb.net/catalog';
const PORT = process.env.PORT || 4000;

let db: Db | null = null;
let currentConfig: SearchConfig = { ...defaultSearchConfig };

async function initMongo() {
  const client = new MongoClient(MONGODB_URI, { });
  await client.connect();
  db = client.db('catalog');
  console.log('Connected to MongoDB catalog');
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// Configuration endpoints (in-memory only, for admin UI)
app.get('/api/config', (_req, res) => {
  res.json(currentConfig);
});

app.post('/api/config', (req, res) => {
  const update = req.body as Partial<SearchConfig> | undefined;
  if (!update || typeof update !== 'object') {
    return res.status(400).json({ error: 'Invalid config payload' });
  }

  currentConfig = {
    ...currentConfig,
    ...update,
  };

  return res.json(currentConfig);
});

// Placeholder search endpoint (to be implemented with AI ranking)
app.post('/api/search', async (req, res) => {
  try {
    if (!db) {
      return res.status(503).json({ error: 'Database not initialized' });
    }

    const { imageBase64, query } = req.body as {
      imageBase64: string;
      query?: string;
    };

    const apiKey = req.header('x-openai-api-key');

    if (!apiKey) {
      return res.status(400).json({ error: 'OpenAI API key is required in x-openai-api-key header' });
    }

    if (!imageBase64) {
      return res.status(400).json({ error: 'Image is required' });
    }

    const searchConfig = currentConfig;

    const result = await searchProducts({
      db,
      apiKey,
      imageBase64,
      userQuery: query,
      config: searchConfig,
    });

    res.json({
      results: result.results,
      meta: {
        intent: result.intent,
        usedTextSearch: result.usedTextSearch,
        totalCandidates: result.totalCandidates,
        config: searchConfig,
      },
    });
  } catch (err) {
    console.error('Search failed', err);
    const message = err instanceof Error ? err.message : 'Unknown error';
    res.status(500).json({
      error: 'Internal server error',
      message: process.env.NODE_ENV === 'production' ? undefined : message,
    });
  }
});

initMongo()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Server listening on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize MongoDB', err);
    process.exit(1);
  });
