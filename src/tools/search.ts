import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { callApi, callSseApi } from '../util/api-client.js';
import { formatToolResult } from '../util/response.js';
import { compactSearchEnrichment } from '../util/compact.js';
import { apiTaxonomyLoader, resolveTaxonomyFilters, taxonomyIdError } from '../util/taxonomy-ids.js';

const filterSchema = z.object({
  filterName: z
    .string()
    .describe(
      'Field to filter on. Common across all platforms: displayName, uniqueId, country (ISO 3166-1 ' +
        'alpha-3, e.g. "USA"), mainLanguage (ISO 639-3, e.g. "eng"), hashtags, niches, ' +
        'mainAudienceLocation, mainAudienceAge (e.g. "18-24"), mainAudienceGender, audienceMaleRatio / ' +
        'audienceFemaleRatio, hasSponsors. Filtering is free: a search costs 1 credit whatever it filters on. ' +
        'Platform-specific count fields: YT uses totalSubscribers; IG/TT use totalFollowers. ' +
        'YT-only: isPodcast. `topics` exists on all three. Engagement fields exist on all three. `niches` and `topics` take ' +
        'taxonomy IDs (e.g. "id_canva_Education") from the `id` field of list_*_niches / ' +
        'list_*_topics. A display name ("Canva") is converted to every ID with that exact ' +
        'name (first lookup per taxonomy costs 1 credit, then cached); a name with no exact match ' +
        'returns the closest IDs instead of searching.',
    ),
  op: z
    .enum(['>', '=', '<', 'in'])
    .describe(
      'Comparison operator. Number fields: >, =, <. String fields: = or in (in takes an array of ' +
        'up to 100 values). Boolean fields: =.',
    ),
  value: z
    .union([z.string(), z.number(), z.boolean(), z.array(z.string()).max(100)])
    .describe(
      'Filter value, typed to match the field. For numeric ops (>, <, = on count/rate fields) ' +
        'send a number; a numeric string is rejected ("1000000" → VALIDATION_ERROR; 1000000 → ok). ' +
        'For string ops (= / in on country, language, displayName, hashtags, niches) send a ' +
        'string or string array. Boolean ops take true/false. Hashtag values match with or ' +
        'without a leading # and are case-insensitive. Ratio and percentile fields ' +
        '(audienceMaleRatio, audienceFemaleRatio, platformScore, and YouTube\'s *Percentile fields) ' +
        'take a decimal from 0 to 1, not 0-100: 0.6 = 60%, 0.9 = top 10%. platformScore is the ' +
        'creator\'s percentile among all creators on the platform (0.99 = top 1%), combining ' +
        'audience size, reach, engagement and growth.',
    ),
  isFuzzySearch: z
    .boolean()
    .default(false)
    .describe('Enable fuzzy matching for string fields (e.g. displayName).'),
});

/**
 * Day range for performance-history enrichment. The search API takes a JSON number from 1 to 400,
 * so a numeric string ("90") is accepted and converted.
 */
export const pastDayRangeSchema = z
  .union([z.number(), z.string().regex(/^\d+$/)])
  .transform((v) => Number(v))
  .pipe(z.number().int().min(1).max(400));

const searchBodySchema = {
  filters: z
    .array(filterSchema)
    .min(1)
    .max(10)
    .describe('Search filters (max 10). Billed at 1 credit per 10 filters.'),
  pageSize: z.number().min(1).max(100).default(20).describe('Results per page (max 100).'),
  offset: z.number().min(0).default(0).describe('Number of records to skip for pagination.'),
  sortBy: z
    .string()
    .optional()
    .describe(
      'Field to sort by. OPTIONAL — when omitted this defaults to the platform follower count ' +
        '(YouTube: totalSubscribers, Instagram/TikTok: totalFollowers) so the most prominent ' +
        'match ranks first. Without a sort the API returns matches in an arbitrary order, which ' +
        'buries well-known creators behind small look-alike channels — e.g. a fuzzy displayName ' +
        'search for "MrBeast" put the 42K-subscriber "MrBeast - Topic" channel first and the real ' +
        '513M-subscriber channel 21st. Pass an explicit value to override, and use `desc: false` ' +
        'for ascending. Valid values are PLATFORM-SPECIFIC — common ones: YouTube ' +
        '`totalSubscribers`, `totalViews`, `subscriberGrowthIn30d`, `avgRecentVideosEngagementRate`, ' +
        '`platformScore`; Instagram `totalFollowers`, `followerGrowthIn30d`, ' +
        '`avgRecentReelsEngagementRate`, `platformScore`; TikTok `totalFollowers`, ' +
        '`followerGrowthIn30d`, `avgRecentVideosEngagementRate`, `platformScore`. Note there is no ' +
        'bare `avgEngagementRate` field on any platform. An invalid value returns VALIDATION_ERROR ' +
        'whose message enumerates every accepted field for that platform.',
    ),
  desc: z.boolean().default(true).describe('Sort descending (true) or ascending (false).'),
  fields: z
    .object({
      profile: z.array(z.string()).optional(),
      performance: z.array(z.string()).optional(),
      audience: z.array(z.string()).optional(),
      contact: z.array(z.string()).optional(),
      'content-detail': z.record(z.string(), z.number().int().min(0)).optional(),
      'performance-history': z.object({ pastDayRange: pastDayRangeSchema }).optional(),
      sponsorship: z.record(z.string(), z.number().int().min(0)).optional(),
    })
    .optional()
    .describe(
      'Optional detail added to each result, charged per creator returned (so cost = page size x the fields ' +
        'you pick). Prices per creator: profile fields 0.1 each (bio, niches, country, mainLanguage, hashtags); ' +
        'content-detail 0.1 per post (YouTube recentVideos/recentShorts, Instagram recentImages/recentReels, ' +
        'TikTok recentVideos); performance about 0.5 per block; audience 2-4 per block; sponsorship ' +
        '{ sponsorList: n } 0.5 per brand (YouTube, Instagram); performance-history { pastDayRange: 90 } 3; ' +
        'contact 15. An empty array or object requests the whole block at its full price. Filters are free, ' +
        'so put a requirement in `filters` when a filter exists for it (audience age, country and gender, ' +
        'engagement, growth, sponsors) and keep `fields` to what you need to read. A good scan is ' +
        '{ "profile": ["bio", "niches", "country"], "content-detail": { "recentVideos": 3 } } at 0.6 per ' +
        'creator; ask for performance, audience, sponsorship or contact only on a small page or through ' +
        'vet_creators for the creators you keep. Long text is shortened in search results.',
    ),
};

/**
 * Apply the platform's default sort field unless the caller chose one.
 *
 * V3 has no relevance ranking on filter matches, so an unsorted search returns
 * results in an arbitrary order. Defaulting to follower count makes the obvious
 * match lead; an explicit `sortBy` from the caller always wins, so this only
 * fills a gap and never overrides intent.
 */
function withDefaultSort<T extends { sortBy?: string }>(params: T, defaultSortBy: string): T {
  return params.sortBy ? params : { ...params, sortBy: defaultSortBy };
}

/** Append notes after the result, e.g. which IDs niche/topic names became. */
/**
 * A search with no matches gets a note on how to widen it, so the agent loosens the query
 * instead of reporting that no such creators exist.
 */
function emptyResultNote(result: { content: Array<{ type: 'text'; text: string }>; isError?: boolean }, filterCount: number): string[] {
  if (result.isError) return [];
  try {
    const data = JSON.parse(result.content[0]?.text ?? '{}') as { totalResults?: number };
    if (data.totalResults !== 0) return [];
  } catch {
    return [];
  }
  return [
    `No creators match all ${filterCount} filters. Filters are exact and combined with AND, so one narrow ` +
      'filter empties the result. Remove or loosen one at a time (hashtags, niches, engagement and ' +
      'count thresholds are the usual causes). Hashtags match exact tags only. Location is ' +
      'country-level; there is no state or city filter.',
  ];
}

function withNotes<T extends { content: Array<{ type: 'text'; text: string }> }>(result: T, notes: string[]): T {
  if (!notes.length) return result;
  return { ...result, content: [...result.content, ...notes.map((text) => ({ type: 'text' as const, text }))] };
}

export function registerSearchTools(server: McpServer, apiKey: string) {
  // Natural Language Search
  server.tool(
    'search_creators_nls',
    'Natural-language search: converts one sentence into filters in a single pass and returns up to 20 ' +
      'creators. For users who ask for natural-language search by name. For every other creator request, ' +
      'including when a structured search returns few matches, use search_youtube, search_instagram and ' +
      'search_tiktok: their filters are exact and you choose each one. Response includes `creatorList` and ' +
      'the `platform` chosen. Credit cost is dynamic (token-based, typically 5-10 credits).',
    {
      description: z
        .string()
        .min(1)
        .max(1000)
        .describe(
          'Natural language search query, e.g. "Find US-based YouTube beauty creators with over 1M subscribers".',
        ),
    },
    async ({ description }) => {
      const result = await callSseApi(apiKey, '/nls', {
        method: 'POST',
        body: { description },
      });
      return formatToolResult(result);
    },
  );

  // YouTube Search
  server.tool(
    'search_youtube',
    'Search YouTube creators using structured filters. Costs 1 credit per 10 filters (max 10). ' +
      'YouTube counts subscribers, so size thresholds use totalSubscribers. YT-specific filterable ' +
      'fields: `topics` (coarse ~490-theme taxonomy, IDs from list_youtube_topics), `niches` (granular; ' +
      'also on IG/TT but derived separately), `isPodcast` (boolean, `=` only, not sortable; AI-labelled ' +
      'podcast channels; unclassified channels match neither true nor false). Response: `creatorList`, `totalResults`, ' +
      '`hasNextPage`, `nextOffset` — pass nextOffset as the next request\'s offset to paginate. ' +
      'Results are sorted by totalSubscribers (descending) unless you pass your own `sortBy`.',
    searchBodySchema,
    async (params) => {
      const search = params;
      const resolved = await resolveTaxonomyFilters('youtube', search.filters, apiTaxonomyLoader(apiKey));
      if (!resolved.ok) return taxonomyIdError(resolved.message);
      const result = await callApi(apiKey, '/youtube/search', {
        method: 'POST',
        body: withDefaultSort({ ...search, filters: resolved.filters }, 'totalSubscribers'),
      });
      const shortened = result.success && params.fields ? compactSearchEnrichment(result.data) : null;
      const formatted = formatToolResult(result);
      const conversions = resolved.notes.length ? [`Converted to taxonomy IDs: ${resolved.notes.join('; ')}`] : [];
      return withNotes(formatted, [...conversions, ...(shortened ? [shortened] : []), ...emptyResultNote(formatted, params.filters.length)]);
    },
  );

  // Instagram Search
  server.tool(
    'search_instagram',
    'Search Instagram creators using structured filters. Costs 1 credit per 10 filters (max 10). ' +
      'Size thresholds use totalFollowers. IG has `niches` and `topics` ' +
      '(topic IDs from list_instagram_topics). Hashtag values match with or without a leading # and are ' +
      'case-insensitive. Response: `creatorList`, `totalResults`, `hasNextPage`, `nextOffset`. ' +
      'Results are sorted by totalFollowers (descending) unless you pass your own `sortBy`.',
    searchBodySchema,
    async (params) => {
      const search = params;
      const resolved = await resolveTaxonomyFilters('instagram', search.filters, apiTaxonomyLoader(apiKey));
      if (!resolved.ok) return taxonomyIdError(resolved.message);
      const result = await callApi(apiKey, '/instagram/search', {
        method: 'POST',
        body: withDefaultSort({ ...search, filters: resolved.filters }, 'totalFollowers'),
      });
      const shortened = result.success && params.fields ? compactSearchEnrichment(result.data) : null;
      const formatted = formatToolResult(result);
      const conversions = resolved.notes.length ? [`Converted to taxonomy IDs: ${resolved.notes.join('; ')}`] : [];
      return withNotes(formatted, [...conversions, ...(shortened ? [shortened] : []), ...emptyResultNote(formatted, params.filters.length)]);
    },
  );

  // TikTok Search
  server.tool(
    'search_tiktok',
    'Search TikTok creators using structured filters. Costs 1 credit per 10 filters (max 10). ' +
      'Size thresholds use totalFollowers. TT has `niches` and `topics` ' +
      '(topic IDs from list_tiktok_topics). Hashtag values match with or without a leading # and are ' +
      'case-insensitive. Note: TikTok does not expose ' +
      'a per-brand sponsorship endpoint, so hasSponsors-style filtering is coarser than on YT/IG. ' +
      'Response: `creatorList`, `totalResults`, `hasNextPage`, `nextOffset`. ' +
      'Results are sorted by totalFollowers (descending) unless you pass your own `sortBy`.',
    searchBodySchema,
    async (params) => {
      const search = params;
      const resolved = await resolveTaxonomyFilters('tiktok', search.filters, apiTaxonomyLoader(apiKey));
      if (!resolved.ok) return taxonomyIdError(resolved.message);
      const result = await callApi(apiKey, '/tiktok/search', {
        method: 'POST',
        body: withDefaultSort({ ...search, filters: resolved.filters }, 'totalFollowers'),
      });
      const shortened = result.success && params.fields ? compactSearchEnrichment(result.data) : null;
      const formatted = formatToolResult(result);
      const conversions = resolved.notes.length ? [`Converted to taxonomy IDs: ${resolved.notes.join('; ')}`] : [];
      return withNotes(formatted, [...conversions, ...(shortened ? [shortened] : []), ...emptyResultNote(formatted, params.filters.length)]);
    },
  );
}
