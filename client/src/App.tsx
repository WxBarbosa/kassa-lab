import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import './App.css';

type RankedProduct = {
  rank: number;
  score: number;
  embeddingScore?: number;
  textScore?: number;
  title: string;
  description: string;
  category: string;
  type: string;
  price: number;
  width: number;
  height: number;
  depth: number;
};

type SearchMeta = {
  intent: {
    searchQuery: string;
    style?: string;
    category?: string;
    type?: string;
  };
  usedTextSearch: boolean;
  totalCandidates: number;
  config: {
    maxCandidates: number;
    resultsLimit: number;
    useEmbeddings: boolean;
    embeddingModel: string;
    textScoreWeight: number;
    embeddingScoreWeight: number;
  };
};

type SearchResponse = {
  results: RankedProduct[];
  meta: SearchMeta;
};

type SearchConfig = SearchMeta['config'];

type Tab = 'search' | 'admin';

type RelevanceLabel = 'good' | 'bad';

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string') {
        const commaIndex = result.indexOf(',');
        resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
      } else {
        reject(new Error('Failed to read file as base64'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file as base64'));
    reader.readAsDataURL(file);
  });
}

const API_BASE = 'http://localhost:4000';

function App() {
  const [activeTab, setActiveTab] = useState<Tab>('search');

  const [apiKey, setApiKey] = useState('');
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResponse, setSearchResponse] = useState<SearchResponse | null>(null);

  const [config, setConfig] = useState<SearchConfig | null>(null);
  const [configSaving, setConfigSaving] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);

  const [relevance, setRelevance] = useState<Record<number, RelevanceLabel>>({});

  useEffect(() => {
    async function loadConfig() {
      try {
        const res = await fetch(`${API_BASE}/api/config`);
        if (!res.ok) {
          throw new Error(`Config load failed: ${res.status}`);
        }
        const json = (await res.json()) as SearchConfig;
        setConfig(json);
      } catch (err) {
        console.error(err);
        setConfigError('Failed to load search configuration from server.');
      }
    }

    loadConfig();
  }, []);

  useEffect(() => {
    return () => {
      if (imagePreviewUrl) {
        URL.revokeObjectURL(imagePreviewUrl);
      }
    };
  }, [imagePreviewUrl]);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      setImageBase64(null);
      setImagePreviewUrl(null);
      return;
    }
    setSearchResponse(null);
    setRelevance({});

    const previewUrl = URL.createObjectURL(file);
    setImagePreviewUrl(previewUrl);

    try {
      const base64 = await fileToBase64(file);
      setImageBase64(base64);
    } catch (err) {
      console.error(err);
      setSearchError('Failed to read image file. Please try another image.');
    }
  };

  const handleSearch = async () => {
    setSearchError(null);
    setRelevance({});

    if (!apiKey) {
      setSearchError('Please provide your OpenAI API key. It is kept in memory only.');
      return;
    }

    if (!imageBase64) {
      setSearchError('Please upload an image of a furniture item.');
      return;
    }

    setIsSearching(true);
    try {
      const res = await fetch(`${API_BASE}/api/search`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-openai-api-key': apiKey,
        },
        body: JSON.stringify({ imageBase64, query: query || undefined }),
      });

      if (!res.ok) {
        let serverMessage = '';
        try {
          const data = (await res.json()) as { error?: string; message?: string };
          serverMessage = data.message || data.error || '';
        } catch {
          // ignore JSON parse errors
        }
        throw new Error(
          serverMessage || `Search failed with status ${res.status}`,
        );
      }

      const json = (await res.json()) as SearchResponse;
      setSearchResponse(json);
    } catch (err) {
      console.error(err);
      setSearchResponse(null);
      const message = err instanceof Error ? err.message : 'Search failed.';
      setSearchError(message);
    } finally {
      setIsSearching(false);
    }
  };

  const handleLabel = (rank: number, label: RelevanceLabel) => {
    setRelevance((prev) => ({
      ...prev,
      [rank]: prev[rank] === label ? (undefined as unknown as RelevanceLabel) : label,
    }));
  };

  const evaluation = useMemo(() => {
    if (!searchResponse || searchResponse.results.length === 0) {
      return null;
    }

    const k = searchResponse.results.length;
    let good = 0;
    for (const r of searchResponse.results) {
      if (relevance[r.rank] === 'good') {
        good += 1;
      }
    }
    const precision = k > 0 ? good / k : 0;
    return { k, good, precision };
  }, [searchResponse, relevance]);

  const handleConfigChange = <K extends keyof SearchConfig>(key: K, value: SearchConfig[K]) => {
    setConfig((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const handleSaveConfig = async () => {
    if (!config) return;
    setConfigError(null);
    setConfigSaving(true);
    try {
      const res = await fetch(`${API_BASE}/api/config`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(config),
      });
      if (!res.ok) {
        throw new Error(`Config save failed: ${res.status}`);
      }
      const json = (await res.json()) as SearchConfig;
      setConfig(json);
    } catch (err) {
      console.error(err);
      setConfigError('Failed to save configuration to server.');
    } finally {
      setConfigSaving(false);
    }
  };

  return (
    <div className="app-root">
      <header className="app-header">
        <h1>Image-based Furniture Search</h1>
        <p className="subtitle">Upload a furniture image and optionally refine with a text query.</p>
      </header>

      <nav className="tabs">
        <button
          type="button"
          className={activeTab === 'search' ? 'tab active' : 'tab'}
          onClick={() => setActiveTab('search')}
        >
          Search
        </button>
        <button
          type="button"
          className={activeTab === 'admin' ? 'tab active' : 'tab'}
          onClick={() => setActiveTab('admin')}
        >
          Admin
        </button>
      </nav>

      <main className="app-main">
        {activeTab === 'search' && (
          <section className="panel">
            <h2>Search Catalog</h2>
            <div className="field">
              <label htmlFor="api-key">OpenAI API key</label>
              <input
                id="api-key"
                type="password"
                placeholder="sk-..."
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
              <p className="hint">Key is used in-memory only and never persisted.</p>
            </div>

            <div className="field">
              <label htmlFor="image">Furniture image</label>
              <input
                id="image"
                type="file"
                accept="image/*"
                onChange={handleFileChange}
              />
              {imagePreviewUrl && (
                <div className="preview">
                  <img src={imagePreviewUrl} alt="Selected furniture" />
                </div>
              )}
            </div>

            <div className="field">
              <label htmlFor="query">Optional text prompt</label>
              <input
                id="query"
                type="text"
                placeholder="e.g. modern light-wood dining chair"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            <div className="actions">
              <button
                type="button"
                onClick={handleSearch}
                disabled={isSearching}
              >
                {isSearching ? 'Searching…' : 'Search'}
              </button>
            </div>

            {searchError && <p className="error">{searchError}</p>}

            {searchResponse && (
              <section className="results">
                <div className="results-meta">
                  <h3>Results</h3>
                  <p>
                    Intent query: <strong>{searchResponse.meta.intent.searchQuery}</strong>
                  </p>
                  <p className="meta-inline">
                    {searchResponse.meta.usedTextSearch ? 'Used MongoDB text search' : 'Used fallback candidate sampling'}
                    {' · '}Total candidates: {searchResponse.meta.totalCandidates}
                  </p>
                </div>

                {searchResponse.results.length === 0 && (
                  <p>No good matches found for this image.</p>
                )}

                {searchResponse.results.length > 0 && (
                  <div className="results-grid">
                    {searchResponse.results.map((r) => {
                      const label = relevance[r.rank];
                      return (
                        <article key={r.rank} className="result-card">
                          <header className="result-header">
                            <span className="badge">#{r.rank}</span>
                            <h4>{r.title}</h4>
                            <p className="price">${r.price.toFixed(2)}</p>
                          </header>
                          <p className="description">{r.description}</p>
                          <p className="meta-inline">
                            {r.category} · {r.type}
                          </p>
                          <p className="meta-inline">
                            {r.width}w × {r.height}h × {r.depth}d cm
                          </p>
                          <p className="meta-inline small">
                            Score: {r.score.toFixed(3)}
                            {typeof r.embeddingScore === 'number' &&
                              ` · embedding ${r.embeddingScore.toFixed(3)}`}
                          </p>
                          <div className="relevance-controls">
                            <button
                              type="button"
                              className={label === 'good' ? 'label-btn good active' : 'label-btn good'}
                              onClick={() => handleLabel(r.rank, 'good')}
                            >
                              Good match
                            </button>
                            <button
                              type="button"
                              className={label === 'bad' ? 'label-btn bad active' : 'label-btn bad'}
                              onClick={() => handleLabel(r.rank, 'bad')}
                            >
                              Not relevant
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}

                {evaluation && (
                  <div className="evaluation">
                    <h3>Lightweight Evaluation</h3>
                    <p>
                      Precision@K (K = {evaluation.k}):{' '}
                      <strong>{evaluation.precision.toFixed(2)}</strong>{' '}
                      ({evaluation.good} marked good)
                    </p>
                    <p className="hint">
                      Mark each result as a good match or not relevant to quickly assess retrieval quality.
                    </p>
                  </div>
                )}
              </section>
            )}
          </section>
        )}

        {activeTab === 'admin' && (
          <section className="panel">
            <h2>Admin · Retrieval Configuration</h2>
            <p className="hint">
              This internal view tunes how candidates are retrieved from MongoDB and ranked with the model.
            </p>

            {configError && <p className="error">{configError}</p>}

            {!config && !configError && <p>Loading configuration…</p>}

            {config && (
              <div className="config-grid">
                <div className="field">
                  <label htmlFor="maxCandidates">Max MongoDB candidates</label>
                  <input
                    id="maxCandidates"
                    type="number"
                    value={config.maxCandidates}
                    min={1}
                    max={200}
                    onChange={(e) => handleConfigChange('maxCandidates', Number(e.target.value) || 0)}
                  />
                  <p className="hint">Controls how many products are pulled from the catalog before re-ranking.</p>
                </div>

                <div className="field">
                  <label htmlFor="resultsLimit">Results limit</label>
                  <input
                    id="resultsLimit"
                    type="number"
                    value={config.resultsLimit}
                    min={1}
                    max={50}
                    onChange={(e) => handleConfigChange('resultsLimit', Number(e.target.value) || 0)}
                  />
                  <p className="hint">How many top-ranked products are returned to the client.</p>
                </div>

                <div className="field inline">
                  <label htmlFor="useEmbeddings">Use embeddings</label>
                  <input
                    id="useEmbeddings"
                    type="checkbox"
                    checked={config.useEmbeddings}
                    onChange={(e) => handleConfigChange('useEmbeddings', e.target.checked)}
                  />
                  <p className="hint">Disable to rely solely on MongoDB text scores.</p>
                </div>

                <div className="field">
                  <label htmlFor="embeddingModel">Embedding model</label>
                  <input
                    id="embeddingModel"
                    type="text"
                    value={config.embeddingModel}
                    onChange={(e) => handleConfigChange('embeddingModel', e.target.value)}
                  />
                  <p className="hint">Name of the OpenAI embedding model (e.g. text-embedding-3-large).</p>
                </div>

                <div className="field">
                  <label htmlFor="textScoreWeight">Text score weight</label>
                  <input
                    id="textScoreWeight"
                    type="number"
                    step="0.1"
                    value={config.textScoreWeight}
                    onChange={(e) => handleConfigChange('textScoreWeight', Number(e.target.value))}
                  />
                  <p className="hint">Relative contribution of MongoDB text score to final ranking.</p>
                </div>

                <div className="field">
                  <label htmlFor="embeddingScoreWeight">Embedding score weight</label>
                  <input
                    id="embeddingScoreWeight"
                    type="number"
                    step="0.1"
                    value={config.embeddingScoreWeight}
                    onChange={(e) => handleConfigChange('embeddingScoreWeight', Number(e.target.value))}
                  />
                  <p className="hint">Relative contribution of embedding similarity to final ranking.</p>
                </div>
              </div>
            )}

            <div className="actions">
              <button
                type="button"
                onClick={handleSaveConfig}
                disabled={!config || configSaving}
              >
                {configSaving ? 'Saving…' : 'Save config'}
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

export default App;
