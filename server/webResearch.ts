import {
  parseDuckDuckGoSearchHtml,
  parseYouTubeInitialDataFromHtml,
  type WebSearchResult,
  type YouTubeSearchResult,
} from '../src/lib/agentUtils';

const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export async function searchDuckDuckGoLive(
  query: string,
  maxResults = 6
): Promise<WebSearchResult[]> {
  const clean = query.trim();
  if (!clean) return [];
  try {
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(clean)}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    return parseDuckDuckGoSearchHtml(html, maxResults);
  } catch {
    return [];
  }
}

export async function searchYouTubeLive(
  query: string,
  maxResults = 5
): Promise<YouTubeSearchResult[]> {
  const clean = query.trim();
  if (!clean) return [];
  try {
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(clean)}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    return parseYouTubeInitialDataFromHtml(html, maxResults);
  } catch {
    return [];
  }
}

export interface LiveResearchPack {
  marketResults: WebSearchResult[];
  communityPainResults: WebSearchResult[];
  youtubeResults: YouTubeSearchResult[];
}

export async function gatherLiveMarketAndSentimentResearch(
  problemStatement: string
): Promise<LiveResearchPack> {
  const topicSnippet = problemStatement
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);

  const [marketResults, communityPainResults, youtubeResults] = await Promise.all([
    searchDuckDuckGoLive(`${topicSnippet} market size trends workflow 2025 2026`, 5),
    searchDuckDuckGoLive(`${topicSnippet} reddit OR forum challenges bottlenecks opinions`, 5),
    searchYouTubeLive(`${topicSnippet} 3D workflow tutorial problems`, 4),
  ]);

  return {
    marketResults,
    communityPainResults,
    youtubeResults,
  };
}
