import type { Db } from 'mongodb';

export type Product = {
  _id: unknown;
  title: string;
  description: string;
  category: string;
  type: string;
  price: number;
  width: number;
  height: number;
  depth: number;
};

export type SearchConfig = {
  maxCandidates: number;
  resultsLimit: number;
  useEmbeddings: boolean;
  embeddingModel: string;
  textScoreWeight: number;
  embeddingScoreWeight: number;
};

export type SearchIntent = {
  searchQuery: string;
  style?: string;
  colors?: string[];
  materials?: string[];
  category?: string;
  type?: string;
  notes?: string;
};

export type RankedProduct = Product & {
  rank: number;
  score: number;
  embeddingScore: number;
  textScore: number;
};

export type SearchResult = {
  results: RankedProduct[];
  intent: SearchIntent;
  usedTextSearch: boolean;
  totalCandidates: number;
};

const DEFAULT_MODEL_VISION = 'gpt-4.1-mini';
const DEFAULT_MODEL_EMBEDDING = 'text-embedding-3-large';

export const defaultSearchConfig: SearchConfig = {
  maxCandidates: 40,
  resultsLimit: 12,
  useEmbeddings: true,
  embeddingModel: DEFAULT_MODEL_EMBEDDING,
  textScoreWeight: 0.3,
  embeddingScoreWeight: 0.7,
};

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function fetchWithRetries(
  url: string,
  init: RequestInit,
  label: string,
  maxRetries = 2,
): Promise<Response> {
  let lastText = '';
  let lastStatus = 0;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const res = await fetch(url, init);
    if (res.ok) {
      return res;
    }

    lastStatus = res.status;
    lastText = await res.text().catch(() => '');

    // Retry on transient 5xx errors only
    if (res.status >= 500 && res.status < 600 && attempt < maxRetries) {
      const delay = 500 * (attempt + 1);
      // eslint-disable-next-line no-await-in-loop
      await sleep(delay);
      // Next attempt
      // eslint-disable-next-line no-continue
      continue;
    }

    throw new Error(`${label} error: ${res.status} ${lastText}`);
  }

  throw new Error(`${label} error after retries: ${lastStatus} ${lastText}`);
}

function buildDataUrlFromBase64(imageBase64: string): string {
  // Heuristic: assume JPEG if not prefixed; frontend will normally send bare base64.
  const hasPrefix = imageBase64.startsWith('data:');
  return hasPrefix ? imageBase64 : `data:image/jpeg;base64,${imageBase64}`;
}

async function describeImageToSearchIntent(args: {
  apiKey: string;
  imageBase64: string;
  userQuery: string | undefined;
}): Promise<SearchIntent> {
  const { apiKey, imageBase64, userQuery } = args;

  const body = {
    model: DEFAULT_MODEL_VISION,
    messages: [
      {
        role: 'system',
        content:
          'You are a visual furniture search assistant. Given a furniture image and an optional user query, you output a single JSON object describing structured search intent. The JSON MUST have keys: searchQuery (string), style (string), colors (string[]), materials (string[]), category (string), type (string), notes (string). Do not include any explanation outside JSON.',
      },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text:
              `Analyze this furniture photo and derive a concise search query that would retrieve visually and semantically similar products from a furniture catalog. Optional user query (may be empty): "${userQuery ?? ''}". Return ONLY JSON.`,
          },
          {
            type: 'image_url',
            image_url: {
              url: buildDataUrlFromBase64(imageBase64),
            },
          },
        ],
      },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'search_intent',
        schema: {
          type: 'object',
          required: ['searchQuery', 'style', 'colors', 'materials', 'category', 'type', 'notes'],
          properties: {
            searchQuery: { type: 'string' },
            style: { type: 'string' },
            colors: { type: 'array', items: { type: 'string' } },
            materials: { type: 'array', items: { type: 'string' } },
            category: { type: 'string' },
            type: { type: 'string' },
            notes: { type: 'string' },
          },
          additionalProperties: false,
        },
        strict: true,
      },
    },
  } as const;

  const res = await fetchWithRetries(
    'https://api.openai.com/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    },
    'Vision model',
  );

  const json = (await res.json()) as any;
  const content = json?.choices?.[0]?.message?.content;

  if (typeof content !== 'string') {
    throw new Error('Unexpected vision model response format');
  }

  try {
    const parsed = JSON.parse(content) as SearchIntent;
    if (!parsed.searchQuery || typeof parsed.searchQuery !== 'string') {
      throw new Error('searchQuery missing');
    }
    return parsed;
  } catch (err) {
    throw new Error('Failed to parse search intent JSON from model');
  }
}

async function embedTexts(args: {
  apiKey: string;
  model: string;
  texts: string[];
}): Promise<number[][]> {
  const { apiKey, model, texts } = args;

  const body = {
    model,
    input: texts,
  };
  const res = await fetchWithRetries(
    'https://api.openai.com/v1/embeddings',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    },
    'Embedding model',
  );

  const json = (await res.json()) as any;
  const data = (json.data ?? []) as Array<{ embedding: number[] }>;
  const vectors: number[][] = data.map((d) => d.embedding);
  if (!Array.isArray(vectors) || vectors.length !== texts.length) {
    throw new Error('Unexpected embeddings response size');
  }
  return vectors;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function buildSearchTextFromIntent(intent: SearchIntent, userQuery?: string): string {
  const parts: string[] = [];
  if (intent.searchQuery) parts.push(intent.searchQuery);
  if (userQuery) parts.push(userQuery);
  if (intent.style) parts.push(intent.style);
  if (intent.category) parts.push(intent.category);
  if (intent.type) parts.push(intent.type);
  if (intent.colors && intent.colors.length > 0) parts.push(intent.colors.join(' '));
  if (intent.materials && intent.materials.length > 0) parts.push(intent.materials.join(' '));
  return parts.join(' ').trim();
}

function buildProductText(p: Product): string {
  const dims = `${p.width}cm wide, ${p.height}cm high, ${p.depth}cm deep`;
  return `${p.title}. ${p.description}. Category: ${p.category}. Type: ${p.type}. Dimensions: ${dims}. Price: $${p.price}.`;
}

export async function searchProducts(args: {
  db: Db;
  apiKey: string;
  imageBase64: string;
  userQuery: string | undefined;
  config: SearchConfig;
}): Promise<SearchResult> {
  const { db, apiKey, imageBase64, userQuery, config } = args;

  const intent = await describeImageToSearchIntent({ apiKey, imageBase64, userQuery });

  const searchText = buildSearchTextFromIntent(intent, userQuery);
  const collection = db.collection<Product>('products');

  let candidates: (Product & { textScore: number })[] = [];
  let usedTextSearch = false;

  if (searchText) {
    try {
      const cursor = collection
        .find({ $text: { $search: searchText } } as any)
        .project({
          title: 1,
          description: 1,
          category: 1,
          type: 1,
          price: 1,
          width: 1,
          height: 1,
          depth: 1,
          score: { $meta: 'textScore' },
        } as any)
        .sort({ score: { $meta: 'textScore' } } as any)
        .limit(config.maxCandidates);

      const docs = (await cursor.toArray()) as (Product & { score?: number })[];
      candidates = docs.map((d) => ({
        ...d,
        textScore: typeof d.score === 'number' ? d.score : 0,
      }));
      usedTextSearch = candidates.length > 0;
    } catch {
      // Text index may not exist; fall back to naive candidate sample below.
    }
  }

  if (!usedTextSearch) {
    const fallbackCursor = collection
      .find({})
      .limit(config.maxCandidates * 2);
    const docs = await fallbackCursor.toArray();
    candidates = docs.map((d) => ({ ...d, textScore: 0 }));
  }

  if (candidates.length === 0) {
    return {
      results: [],
      intent,
      usedTextSearch,
      totalCandidates: 0,
    };
  }

  let embeddingScores: number[] | null = null;

  if (config.useEmbeddings) {
    const texts = [searchText || intent.searchQuery, ...candidates.map(buildProductText)];
    const vectors = await embedTexts({
      apiKey,
      model: config.embeddingModel || DEFAULT_MODEL_EMBEDDING,
      texts,
    });
    const queryVec = vectors[0] ?? [];
    const candidateVecs = vectors.slice(1);
    embeddingScores = candidateVecs.map((v) => cosineSimilarity(queryVec, v ?? []));
  }

  const ranked: RankedProduct[] = candidates
    .map((c, idx) => {
      const embeddingScore = embeddingScores ? embeddingScores[idx] ?? 0 : 0;
      const textScore = c.textScore;

      const score =
        config.embeddingScoreWeight * embeddingScore +
        config.textScoreWeight * (textScore || 0);

      return {
        ...(c as Product),
        rank: 0,
        score,
        embeddingScore,
        textScore,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, config.resultsLimit)
    .map((p, index) => ({ ...p, rank: index + 1 }));

  return {
    results: ranked,
    intent,
    usedTextSearch,
    totalCandidates: candidates.length,
  };
}
