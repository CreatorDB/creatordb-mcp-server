import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { callApi } from '../util/api-client.js';
import { formatToolResult } from '../util/response.js';

// A brandId is CreatorDB's identifier for a brand: its primary domain, not a
// brand name. Agents that pass a name ("Nike") instead of an id ("nike.com")
// were the top driver of sponsor-tool NOT_FOUND errors, so the description
// steers them to resolve names via search_sponsors first.
const brandIdSchema = z
  .string()
  .describe(
    'A CreatorDB brandId — the brand\'s primary domain, e.g. "nike.com". A brand name is not ' +
      'accepted, because names are ambiguous. Obtain it from search_sponsors or list_sponsors. If you only have a brand name ' +
      '(e.g. "Nike"), call search_sponsors first to resolve it to a brandId, then pass that here.',
  );

const filterSchema = z.object({
  filterName: z
    .string()
    .describe(
      'Brand field to filter on. Common: name, industry, country, sponsoringRegion, ' +
        'sponsoringPlatforms ("youtube"|"instagram"), sponsoredYoutubeCreatorId, ' +
        'sponsoredInstagramCreatorId, totalSponsoredContent, hasActiveCampaign. ' +
        'YouTube-only spend filters: estimatedTotalSpend7d / 30d / 90d.',
    ),
  op: z
    .enum(['>', '=', '<', 'in'])
    .describe('Number: >, =, <. String: = or in. Boolean: =. `in` takes an array (≤100 values).'),
  value: z
    .union([z.string(), z.number(), z.boolean(), z.array(z.string()).max(100)])
    .describe(
      'Typed to match the field: numeric ops take a number (a numeric string is rejected). ' +
        'Sponsored-creator filters take a YT channelId (UC…) or IG uniqueId.',
    ),
  isFuzzySearch: z.boolean().default(false).describe('Fuzzy matching for string fields like name.'),
});

const platformParam = z
  .enum(['youtube', 'instagram'])
  .describe('Platform scope. NOTE: TikTok sponsor data is not available — only YouTube and Instagram.');

/**
 * `fields` for the four sponsor endpoints that price by value group. Each takes a short list of
 * named groups; the endpoint's core group is always returned and charged. Omitting `fields`
 * returns everything at the full price, so existing calls behave as before.
 */
function groupFields<T extends [string, ...string[]]>(groups: T, text: string) {
  return z.array(z.enum(groups)).max(groups.length).optional().describe(text);
}

/** Body for a sponsor POST: only sends `fields` when the caller picked groups. */
function withFields<B extends object>(body: B, fields?: string[]): B & { fields?: string[] } {
  return fields && fields.length ? { ...body, fields } : body;
}

export function registerSponsorTools(server: McpServer, apiKey: string) {
  server.tool(
    'search_sponsors',
    'Search the CreatorDB brand index using structured filters. Returns lean brand records ' +
      '(brandId, name, logo, industries, country). Costs 2 credits per page. Sponsor data covers ' +
      'YouTube and Instagram only — TikTok is not indexed for brands.',
    {
      filters: z
        .array(filterSchema)
        .max(10)
        .default([])
        .describe('Brand filters (max 10). Pass empty array to list unfiltered.'),
      pageSize: z.number().min(1).max(100).default(20).describe('Results per page (max 100).'),
      offset: z.number().min(0).default(0).describe('Number of records to skip for pagination.'),
      sortBy: z
        .string()
        .optional()
        .describe(
          'Sort field. One of: name, totalSponsoredContent, estimatedTotalSpend7d / 30d / 90d.',
        ),
      desc: z.boolean().default(true).describe('Sort descending (true) or ascending (false).'),
    },
    async (params) => {
      const result = await callApi(apiKey, '/sponsor/search', { method: 'POST', body: params });
      return formatToolResult(result);
    },
  );

  server.tool(
    'list_sponsors',
    'Paginated directory of every brand indexed in CreatorDB (10K+ brands). Returns brandId, ' +
      'name, logo, industries, country, sponsoringPlatforms (TitleCase strings: "YouTube", ' +
      '"Instagram"), totalSponsoredContent. Use search_sponsors when you need filtering; this is ' +
      'for browsing the full catalog. Costs 1 credit per page.',
    {
      pageSize: z.number().min(1).max(100).default(50).describe('Results per page (max 100).'),
      offset: z.number().min(0).default(0).describe('Number of records to skip for pagination.'),
      sortBy: z.enum(['name', 'totalSponsoredContent']).default('name').describe('Sort field.'),
      desc: z.boolean().default(false).describe('Sort descending (true) or ascending (false).'),
    },
    async (params) => {
      const url = new URLSearchParams();
      url.set('pageSize', String(params.pageSize));
      url.set('offset', String(params.offset));
      if (params.sortBy) url.set('sortBy', params.sortBy);
      url.set('desc', String(params.desc));
      const result = await callApi(apiKey, '/sponsor/list', {
        method: 'GET',
        params: Object.fromEntries(url),
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_sponsor_information',
    'Get a single brand\'s full profile: name, alias[], logo, description, companySize, ' +
      'keyPeople[], industries[], country, location, website, socialMedia[] (with platform-tagged ' +
      'URLs), competitors[], totalSponsoredContent, sponsoringPlatforms. Costs 2 credits.',
    {
      brandId: brandIdSchema,
    },
    async ({ brandId }) => {
      const result = await callApi(apiKey, '/sponsor/information', {
        method: 'GET',
        params: { brandId },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_sponsor_creators',
    'List creators a brand has sponsored (inverse of get_*_sponsorship). Returns each creator ' +
      'with displayName, country, followers, sponsoredContent[] (URLs), topics, niches, ' +
      'sponsoredCount, lastSponsoredDate, avgRecentSponsoredEngagementRate (the creator\'s average ' +
      'engagement rate on their sponsored content for this brand). Price per page: pass `fields` to ' +
      'pay only for what you need: `roster` alone is 6 credits and returns creatorId, platform, ' +
      'displayName, sponsoredCount and lastSponsoredDate, which is enough to list or count who a ' +
      'brand works with. Without `fields` the page costs 15 and includes every post URL, which ' +
      'makes large pages very long.',
    {
      brandId: brandIdSchema,
      platform: platformParam,
      fields: groupFields(
        ['roster', 'profile', 'sponsoredContent', 'engagement'],
        'Groups to return. roster (6, always included): creatorId, platform, displayName, ' +
          'sponsoredCount, lastSponsoredDate. profile (3): avatar, country, followers, topics, niches. ' +
          'sponsoredContent (3): URLs of the creator\'s posts for the brand. engagement (3): ' +
          'avgRecentSponsoredEngagementRate. Omit for everything (15). Sorting works on any field ' +
          'whether or not its group is returned.',
      ),
      pageSize: z.number().min(1).max(100).default(50).describe('Results per page (max 100).'),
      offset: z.number().min(0).default(0).describe('Number of records to skip for pagination.'),
      sortBy: z
        .enum(['lastSponsoredDate', 'followers', 'avgRecentSponsoredEngagementRate', 'sponsoredCount'])
        .default('lastSponsoredDate')
        .describe('Sort field.'),
      desc: z.boolean().default(true).describe('Sort descending (true) or ascending (false).'),
    },
    async ({ brandId, platform, pageSize, offset, sortBy, desc, fields }) => {
      const result = await callApi(apiKey, '/sponsor/creators', {
        method: 'POST',
        body: withFields({ brandId, platform, pageSize, offset, sortBy, desc }, fields),
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_sponsor_performance',
    'Detailed per-content sponsorship performance for a brand. Returns sponsoredCreators[] each ' +
      'with three stats scopes (creatorTotalStats = all content, creatorAllSponsoredStats = all ' +
      'sponsored content lifetime, creatorSpecificSponsoredStats = for this brand only) plus ' +
      'estimatedCost / estimatedCreatorCPM (YouTube-only — null for Instagram) and a content[] ' +
      'array with per-item views7d/30d/90d/Lifetime, likes, comments, engagementRate. ' +
      'Price per page: pass `fields` to pay only for what you need: `thisBrandStats` alone is 5 ' +
      'credits. Without `fields` the page costs 15.',
    {
      brandId: brandIdSchema,
      platform: platformParam,
      fields: groupFields(
        ['thisBrandStats', 'content', 'contextStats', 'pricing'],
        'Groups to return. thisBrandStats (5, always included): creatorId, displayName, platform, ' +
          'creatorSpecificSponsoredStats. content (4): content[] per-post detail. contextStats (3): ' +
          'creatorTotalStats, creatorAllSponsoredStats. pricing (3): estimatedCost, ' +
          'estimatedCreatorCPM (null on Instagram). Omit for everything (15).',
      ),
      pageSize: z.number().min(1).max(100).default(50).describe('Results per page (max 100).'),
      offset: z.number().min(0).default(0).describe('Number of records to skip for pagination.'),
      sortBy: z
        .enum(['publishTime', 'views', 'likes', 'engagementRate'])
        .default('publishTime')
        .describe('Sort field. Numeric sorts use per-creator averages; `views` uses viewsLifetime.'),
      desc: z.boolean().default(true).describe('Sort descending (true) or ascending (false).'),
    },
    async ({ brandId, platform, pageSize, offset, sortBy, desc, fields }) => {
      const result = await callApi(apiKey, '/sponsor/performance', {
        method: 'POST',
        body: withFields({ brandId, platform, pageSize, offset, sortBy, desc }, fields),
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_sponsor_audience',
    'Aggregated audience demographics across all creators a brand has sponsored. Returns ' +
      'data.youtube and/or data.instagram (each may be null) with audienceLocations (top 5 ' +
      'countries), audienceGender (maleRatio + femaleRatio), audienceAvgAge, audienceAgeBreakdown ' +
      '(fixed 7 buckets: 13-17/18-24/25-34/35-44/45-54/55-64/65+). IG block is reserved but ' +
      'always null today — backend only aggregates YT audience. Omit `platform` to request both. ' +
      'Price: pass `fields` to pay only for what you need (gender alone is 4 credits). Without ' +
      '`fields` it costs 15.',
    {
      brandId: brandIdSchema,
      platform: platformParam.optional(),
      fields: groupFields(
        ['locations', 'gender', 'age'],
        'Groups to return. locations (5): audienceLocations. gender (4): audienceGender. ' +
          'age (6): audienceAvgAge, audienceAgeBreakdown. Omit for everything (15).',
      ),
    },
    async ({ brandId, platform, fields }) => {
      const result = await callApi(apiKey, '/sponsor/audience', {
        method: 'POST',
        body: withFields({ brandId, ...(platform ? { platform } : {}) }, fields),
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_sponsor_summary',
    'Cross-platform sponsorship rollup for a brand. Returns data.summary with totalSponsoredCreators, ' +
      'totalSponsoredContent, and per-platform youtube + instagram sub-objects each carrying a ' +
      'creators block (sponsoredCreators, sponsoredContent30d, top-5 creatorLocationBreakdown, ' +
      'top-5 creatorLanguageBreakdown) and a performance block (estimatedTotalSpend 7d/30d/90d, ' +
      'estimatedCPM30d, estimatedCPE30d, views/likes/comments aggregates, growth30d deltas). ' +
      'Instagram spend/CPM/CPE always null today. Price: pass `fields` to pay only for what you ' +
      'need: `overview` alone is 6 credits and answers how many creators a brand sponsors, on ' +
      'which platform, and from which countries and languages. Without `fields` it costs 15.',
    {
      brandId: brandIdSchema,
      fields: groupFields(
        ['overview', 'youtubePerformance', 'instagramPerformance'],
        'Groups to return. overview (6, always included): creator and content totals plus each ' +
          'platform\'s creators block. youtubePerformance (4.5) and instagramPerformance (4.5): that ' +
          'platform\'s performance block. Omit for everything (15).',
      ),
    },
    async ({ brandId, fields }) => {
      const result = await callApi(apiKey, '/sponsor/summary', {
        method: 'POST',
        body: withFields({ brandId }, fields),
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_sponsor_history',
    'Day-by-day history of a brand\'s sponsorship activity, to see whether its creator programme ' +
      'is growing, steady or winding down. Returns `coverage` {from, to, daysReturned, ' +
      'daysRequested}, `youtubeActivity[]` (per day: sponsoredContentToday, newViewsToday, ' +
      'sponsoringCreators, totalSponsoredContent, totalViews, 30-day and 1-year counts, average ' +
      'views/likes/comments and engagement rate) and `instagramActivity[]` (per day: sponsoring ' +
      'creators, sponsored posts, and averages across those creators). Both series describe the ' +
      'creators who posted for the brand, not an account the brand owns. A missing day means no ' +
      'snapshot was taken, not a quiet day; the first day after a gap can show an inflated daily ' +
      'change. Instagram avgPlays is 0 today. Price by days returned: 1-7 days 3 credits, 8-30 ' +
      '3.5, 31-90 4, 91-180 4.5, 181-400 5; a brand with no history costs 0.',
    {
      brandId: brandIdSchema,
      pastDayRange: z
        .number()
        .int()
        .min(1)
        .max(400)
        .default(90)
        .describe('Days of history to return, counting back from today (1-400).'),
    },
    async ({ brandId, pastDayRange }) => {
      const result = await callApi(apiKey, '/sponsor/history', {
        method: 'GET',
        params: { brandId, pastDayRange: String(pastDayRange) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'submit_sponsor',
    'Submit a brand for indexing. Returns submissionId + status ("accepted" / "processing" / ' +
      '"done" / "rejected") and existingBrandId if the brand was already indexed. Costs 1 credit ' +
      'on acceptance, 0 on duplicate (status=done) or rejection. Rate-limited to 100 submissions/' +
      'day per API key (separate from the credit pool).',
    {
      brandName: z.string().min(1).max(100).describe('Brand name (1–100 chars).'),
      brandUrl: z.string().describe('Brand website URL — must include http:// or https://.'),
      competitors: z
        .array(z.string())
        .max(10)
        .optional()
        .describe('Optional competitor brand names or URLs (max 10).'),
      notes: z.string().max(500).optional().describe('Optional free-form notes (≤500 chars).'),
    },
    async (params) => {
      const result = await callApi(apiKey, '/sponsor/submit', { method: 'POST', body: params });
      return formatToolResult(result);
    },
  );
}
