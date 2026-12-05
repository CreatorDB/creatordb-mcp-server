import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { callApi, type ApiResponse } from '../util/api-client.js';
import { formatToolResult } from '../util/response.js';
import { findHashtags, type HashtagItem } from '../util/hashtags.js';

const creatorFilterSchema = z.object({
  filterName: z
    .enum([
      'country', 'mainLanguage', 'mainPlatform', 'activePlatforms', 'hasYoutube', 'hasInstagram', 'hasTiktok',
      'mainPlatformFollowers', 'followerGrowth', 'creatorDBScore', 'lastActive', 'addedDate',
      'keywords', 'searchName', 'partneredBrands', 'hasEmail', 'hasAgencyRep',
      'creatorId', 'youtubeId', 'youtubeChannelId', 'instagramId', 'instagramNumericId', 'tiktokId', 'tiktokNumericId',
    ])
    .describe(
      'Attribute filters: country (ISO alpha-3), mainLanguage (ISO 639-3), mainPlatform and ' +
        'activePlatforms ("youtube"|"instagram"|"tiktok"; activePlatforms `in` = on any of them), ' +
        'hasYoutube / hasInstagram / hasTiktok (boolean; combine for "on both", `= false` to ' +
        'exclude), mainPlatformFollowers, followerGrowth (30-day ratio), creatorDBScore (0-100), ' +
        'lastActive and addedDate (Unix ms), hasEmail, hasAgencyRep (true = an agency contact was ' +
        'detected in the creator\'s emails). Text: keywords (hashtags, niches and categories; pass ' +
        'a bare word with isFuzzySearch true) and searchName (name or handle; isFuzzySearch ' +
        'allowed). partneredBrands takes brand domains ("nike.com") and combines with every other ' +
        'filter. Resolve filters return every creator carrying the id, with their linked accounts ' +
        'on the other platforms: youtubeId, instagramId, tiktokId (handles), youtubeChannelId ' +
        '(UC…), instagramNumericId, tiktokNumericId, creatorId.',
    ),
  op: z.enum(['>', '=', '<', 'in']).describe('Number: > or <. String: = or in (array, up to 100). Boolean: =.'),
  value: z
    .union([z.string(), z.number(), z.boolean(), z.array(z.string()).max(100)])
    .describe('Type must match the field: numbers for numeric fields, true/false for booleans.'),
  isFuzzySearch: z
    .boolean()
    .optional()
    .describe('Substring matching. Allowed only on keywords and searchName; any other filter rejects it.'),
});

// The hashtag catalog changes slowly; keep it for a few hours so repeat lookups cost nothing.
const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;
const catalogs = new Map<string, { at: number; items: HashtagItem[] }>();

export function registerCreatorTools(server: McpServer, apiKey: string) {
  server.tool(
    'search_creators',
    'Search creators across YouTube, Instagram and TikTok in one call. Each result is one ' +
      'creator with every linked account: creatorId, displayName, country, mainLanguage, ' +
      'creatorDBScore (0-100), mainPlatform, mainPlatformFollowers, aggregateFollowers, ' +
      '`platforms` {youtube[{channelId, uniqueId, url}], instagram[{id, uniqueId, url}], ' +
      'tiktok[{id, uniqueId, url}]}, hasEmail, hasAgencyRep, lastPublishTime. Useful for: (1) ' +
      'creators who worked with a brand, narrowed by country, language, size or platform, via ' +
      '`partneredBrands` (the brand\'s domain; get it from search_sponsors); (2) finding a ' +
      'creator\'s accounts on the other platforms from one handle or channel ID; (3) a first ' +
      'pass over all platforms when the request names no platform. It has no bio, recent posts, ' +
      'engagement rate, niches filter or audience data: for topic searches and for checking fit, ' +
      'use search_youtube / search_instagram / search_tiktok with `fields`, or pass the returned ' +
      'handles to vet_creators. At most 10 filters. Costs 1 credit per page, 3 when a `keywords` ' +
      'filter is used. Results are sorted by creatorDBScore (descending) unless you pass `sortBy`.',
    {
      filters: z.array(creatorFilterSchema).min(1).max(10).describe('Filters, combined with AND (max 10).'),
      pageSize: z.number().int().min(1).max(100).default(30).describe('Results per page (max 100).'),
      offset: z.number().int().min(0).default(0).describe('Results to skip, for paging.'),
      sortBy: z
        .enum(['creatorDBScore', 'mainPlatformFollowers', 'followerGrowth', 'addedDate', 'lastActive'])
        .default('creatorDBScore')
        .describe('Sort field.'),
      desc: z.boolean().default(true).describe('Sort descending (true) or ascending (false).'),
    },
    async (params) => {
      const result = await callApi(apiKey, '/creator/search', { method: 'POST', body: params });
      return formatToolResult(result);
    },
  );

  server.tool(
    'find_hashtags',
    'Look up real hashtags before using them in a `hashtags` search filter. For each term it ' +
      'returns the most-used hashtags on that platform that contain the term, with the number of ' +
      'creators using each, so you can pick tags that exist and see how common they are. The ' +
      'catalog holds the 40,000 most-used hashtags per platform, so a rarer tag (a small brand\'s ' +
      'campaign tag, for example) can be missing here and still match a few creators in a ' +
      'search. The returned `hashtag` values can ' +
      'be passed straight to the `hashtags` filter of search_youtube / search_instagram / ' +
      'search_tiktok. Costs 1 credit the first time a platform is looked up, then 0 while the ' +
      'catalog is kept.',
    {
      platform: z.enum(['youtube', 'instagram', 'tiktok']).describe('Platform whose hashtags to look up.'),
      terms: z
        .array(z.string().min(2).max(60))
        .min(1)
        .max(10)
        .describe('Words to look for, e.g. ["brandname", "home workout"]. # and spaces are ignored.'),
      limit: z.number().int().min(1).max(30).default(10).describe('Hashtags to return per term (max 30).'),
    },
    async ({ platform, terms, limit }) => {
      const cacheKey = `${apiKey}:${platform}`;
      const hit = catalogs.get(cacheKey);
      let items: HashtagItem[];
      let base: ApiResponse;
      if (hit && Date.now() - hit.at < CATALOG_TTL_MS) {
        items = hit.items;
        base = { data: null, creditsUsed: 0, creditsAvailable: -1, traceId: '', timestamp: Date.now(), errorCode: '', errorDescription: '', success: true };
      } else {
        base = await callApi(apiKey, `/${platform}/hashtags`, { method: 'GET' });
        if (!base.success) return formatToolResult(base);
        items = Array.isArray(base.data) ? (base.data as HashtagItem[]) : [];
        catalogs.set(cacheKey, { at: Date.now(), items });
      }
      return formatToolResult({ ...base, data: { platform, matches: findHashtags(items, terms, limit) } });
    },
  );
}
