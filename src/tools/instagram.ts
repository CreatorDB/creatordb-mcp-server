import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { callApi } from '../util/api-client.js';
import { formatToolResult } from '../util/response.js';
import { normalizeHandle } from '../util/handle.js';
import { taxonomyParams, runTaxonomyTool } from '../util/taxonomy-tool.js';
import { CONTENT_SEARCH_RULES, contentSearchParams, contentSearchBody } from './content-search.js';
import { completeContentTopicFilters } from '../util/taxonomy-ids.js';

const uniqueIdParam = {
  uniqueId: z
    .string()
    .describe('Instagram handle (e.g. "natgeo"). A leading "@", different casing, or a full profile URL are accepted and normalised.')
    .transform(normalizeHandle),
};

const profileFields = {
  fields: z.array(z.string())
    .optional()
    .describe("Fractional Calls — request only the profile fields you need to pay less than the full 2 credits. Each field is 0.1 credit (languages and subscriberGrowth are 0.2), capped at 2. Field names are the response keys (e.g. displayName, country, mainLanguage, totalSubscribers/totalFollowers, bio, isVerified, hasSponsors, hashtags, niches, hasEmail). Example: ['country'] = 0.1; ['displayName','totalFollowers'] = 0.2. Omit for the full profile (2)."),
};

const performanceFields = {
  fields: z.array(z.string())
    .optional()
    .describe("Fractional Calls — request only these performance blocks (capped at 2): contentCountByDays (0.2), ranking (0.4), recentImagesGrowth (0.2), recentReelsGrowth (0.2), imagesPerformanceRecent (1), reelsPerformanceRecent (1). Example: ['imagesPerformanceRecent'] = 1. Omit for the full set (2)."),
};

const audienceFields = {
  fields: z.array(z.string())
    .optional()
    .describe("Fractional Calls — request only the audience blocks you need (capped at 10): audienceLocations (4), audienceGender (4), audienceAvgAge (2), audienceAgeBreakdown (4). Example: ['audienceGender'] = 4 for gender only (vs 10 for the full bundle). Omit for all four (10)."),
};

const contactFields = {
  fields: z.array(z.string())
    .optional()
    .describe("This endpoint has one billable field, emails (15) = the full price, so fractional selection yields no savings. Just omit fields."),
};

const contentDetailFields = {
  fields: z.object({ recentImages: z.number().int().positive().optional(), recentReels: z.number().int().positive().optional() })
    .optional()
    .describe("Fractional Calls — an OBJECT mapping content type to the number of items to return, billed 0.1 per item, capped at 3 (~30 items). Keys: recentImages, recentReels. Example: { recentReels: 5 } = 0.5. Omit for the full recent set (3)."),
};

const sponsorshipFields = {
  fields: z.object({ sponsorList: z.number().int().positive() })
    .optional()
    .describe("Fractional Calls — pass { sponsorList: N } to cap the sponsoring brands returned, billed 0.5 per brand, capped at 5 (~10 brands). Example: { sponsorList: 5 } = 2.5. Omit for the full list (5)."),
};

export function registerInstagramTools(server: McpServer, apiKey: string) {
  server.tool(
    'get_instagram_profile',
    'Get an Instagram creator\'s profile: display name, follower count, biography, ' +
      'isVerified/isBusinessAccount flags, country (ISO 3166-1 alpha-3), main language, ' +
      'linked socials (YouTube/TikTok), hashtags used, account-level categories, the ' +
      'creator\'s AI-classified `niches`, `isAgencyRepresented`, latest image and reel times ' +
      '(`imageLastPublishTime`, `reelsLastPublishTime`, Unix ms), and `relatedCreators` (handles ' +
      'Instagram itself lists as related to the account, passed through unfiltered). `hasEmail` says whether get_instagram_contact would return an email: ' +
      'request it via fields (0.1 credit) before paying 15 for contact. To browse the full IG niche ' +
      'taxonomy use list_instagram_niches. Costs 2 credits.',
    { ...uniqueIdParam, ...profileFields },
    async ({ uniqueId, fields }) => {
      const result = await callApi(apiKey, '/instagram/profile', {
        method: 'POST',
        body: { uniqueId, ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_instagram_contact',
    'Get an Instagram creator\'s contact email addresses (business/public-listed emails). ' +
      'Costs 15 credits.',
    { ...uniqueIdParam, ...contactFields },
    async ({ uniqueId, fields }) => {
      const result = await callApi(apiKey, '/instagram/contact', {
        method: 'POST',
        body: { uniqueId, ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_instagram_performance',
    'Get an Instagram creator\'s engagement metrics on first-page content. Returns ' +
      'imagesPerformanceRecent + reelsPerformanceRecent with avg/median/min/max likes, comments, ' +
      'and (for reels) views, plus an engagement block — (likes + comments) / followers for images, (likes + comments) / plays for reels — and consistencyScore ' +
      '(0–100; bands: high 81–100, moderate 51–80, low 0–50; requires ≥6 posts). `ranking` block ' +
      'carries global/country/language percentiles. `recentReelsGrowth.g7/g30/g90` shows ' +
      'engagement-rate trend. `contentCountByDays.7d/30d/90d` shows posting cadence. IG has no ' +
      'all-time window (YouTube-only). Costs 2 credits.',
    { ...uniqueIdParam, ...performanceFields },
    async ({ uniqueId, fields }) => {
      const result = await callApi(apiKey, '/instagram/performance', {
        method: 'POST',
        body: { uniqueId, ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_instagram_performance_history',
    'Get daily metric snapshots (followers, content count, first-page engagement) for an ' +
      'Instagram creator. Returns the `histories` array of timestamped snapshots over the past N ' +
      'days. Costs 3–5 credits depending on the requested day range (3 for up to 7 days, rising to 5 for a full 365-day range).',
    {
      ...uniqueIdParam,
      pastDayRange: z
        .string()
        .describe('How many past days of daily snapshots to return. String integer, 1–365.'),
    },
    async ({ uniqueId, pastDayRange }) => {
      const result = await callApi(apiKey, '/instagram/performance-history', {
        method: 'GET',
        params: { uniqueId, pastDayRange },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_instagram_audience',
    'Get an Instagram creator\'s audience demographics: `audienceLocations` (top 6 countries with ' +
      'shares), `audienceGender` (maleRatio + femaleRatio, binary only), `audienceAvgAge` (integer), ' +
      '`audienceAgeBreakdown` (fixed 7 buckets: 13-17/18-24/25-34/35-44/45-54/55-64/65+). Each block ' +
      'is null when that creator has no data for it (some accounts have audience countries only); ' +
      'a null is missing data, not zero. Costs 10 credits.',
    { ...uniqueIdParam, ...audienceFields },
    async ({ uniqueId, fields }) => {
      const result = await callApi(apiKey, '/instagram/audience', {
        method: 'POST',
        body: { uniqueId, ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_instagram_content_detail',
    'Get an Instagram creator\'s recent content (images + reels) with per-item engagement: ' +
      'likes, comments, views (reels only — images have no view count), caption, hashtags (with ' +
      '"#"), mentionedCreators (@-mentions), publishTime (Unix-ms), engagementRate. Content from ' +
      'the last 4 days is excluded from metric calculations. Pinned posts >90 days old are ' +
      'excluded if they would be the oldest item. Costs 3 credits.',
    { ...uniqueIdParam, ...contentDetailFields },
    async ({ uniqueId, fields }) => {
      const result = await callApi(apiKey, '/instagram/content-detail', {
        method: 'POST',
        body: { uniqueId, ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_instagram_sponsorship',
    'Get an Instagram creator\'s sponsored content grouped by brand. Returns `sponsorList: [{ ' +
      'brandName, brandId, brandIgIds, sponsoredImages, sponsoredReels, ' +
      'sponsoredImagesPerformance, sponsoredReelsPerformance }]` — note images and reels are ' +
      'separate arrays here, unlike YouTube\'s single sponsoredVideos. Each item carries ' +
      'per-item engagement (same shape as content-detail). Depth: unlike YouTube there is no ' +
      'dedicated sponsored-content store — sponsored items are filtered out of the recent ' +
      'posts/reels window, so depth is shallower and bounded by that window, not by a fixed ' +
      'sponsored-item cap; YouTube\'s 60 does not apply here. An entry may carry an empty brandId/' +
      'brandName with brandIgIds populated: that is a sponsor detected from the tagged IG ' +
      'handle but not present in the brand index. An empty sponsorList does not prove the ' +
      'creator has no sponsors, because only detected, recent sponsored posts are covered. Costs 5 credits.',
    { ...uniqueIdParam, ...sponsorshipFields },
    async ({ uniqueId, fields }) => {
      const result = await callApi(apiKey, '/instagram/sponsorship', {
        method: 'POST',
        body: { uniqueId, ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'search_instagram_content',
    'Search individual Instagram content (reels, image posts, slideshows) across CreatorDB\'s index. ' +
      'Different from search_instagram (which searches CREATORS): this returns individual posts. Response: ' +
      '`contentList[]` with contentId, contentType (reel | slideshow | video), description, thumbnail, url, ' +
      'publishTime (Unix ms), lengthSec (reels and videos only; null when unknown, absent on slideshows), ' +
      'isSponsored, partneredBrands[], likes, comments, engagementRate, hashtags and a nested creator block; ' +
      'plus totalResults, hasNextPage, nextOffset and timeRange. isSponsored is true for a paid partnership or a post our classifier judged sponsored. No views. Content filters: postType (reel | ' +
      'slideshow | video), description (the caption), hashtag (with "#"), publishTime (days ago), likes, ' +
      'comments, engagement, isSponsored, partneredBrands, performanceLikes, performanceEngagement. Creator ' +
      'filters: uniqueId (one creator\'s posts), creatorDisplayName, creatorBio, country, creatorLanguage, ' +
      'creatorCategory, contentTopics, contentNiches, followers, avgEngagement, isVerified, audienceLocation, ' +
      'audienceAvgAge, audienceMaleRatio, audienceFemaleRatio. Free-text (fuzzy) filters: description, ' +
      'hashtag, creatorDisplayName, creatorBio. partneredBrands and creatorCategory ignore case. Typical ' +
      'prices, any content type (all creators / with followers > 100000): last 7 days 1 / 1, or 6 / 2 with ' +
      'a description filter; last 30 days 4 / 1, or 17 / 5 with description; up to 90 days 8 / 2, or ' +
      '33 / 8 with description. `postType` reel only, or slideshow/video only, costs less (e.g. 30-day ' +
      'description search on reels: 9).' +
      CONTENT_SEARCH_RULES,
    {
      ...contentSearchParams,
      sortBy: z
        .enum([
          'publishTime',
          'likes',
          'comments',
          'engagement',
          'performanceLikes',
          'performanceEngagement',
          'followers',
        ])
        .default('publishTime')
        .describe('Sort field.'),
    },
    async (params) => {
      const result = await callApi(apiKey, '/instagram/content-search', {
        method: 'POST',
        body: contentSearchBody({ ...params, filters: completeContentTopicFilters('instagram', params.filters) }),
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'list_instagram_niches',
    'Browse or search the Instagram NICHE taxonomy used by CreatorDB (~40,000 entries) with ' +
      'channelCount per niche. NICHES are granular subcategories (e.g. "love/All", "fashion/All"). ' +
      'To see which niches a specific creator is classified under, use get_instagram_profile and ' +
      'read the `niches` field. Per-platform: IG/YT/TT each have their own niche taxonomy — they ' +
      'are not interchangeable. For the coarser topic taxonomy, use list_instagram_topics. The Instagram taxonomy is one flat list with no category structure, so ' +
      'paging through it is rarely useful — pass `search` to resolve a phrase to niche IDs (use `id` as the search filter value, not `name`). ' +
      'Costs 1 credit the first time a list is loaded, then nothing while the server keeps it (a few hours).',
    taxonomyParams(
      'Inert on Instagram: every entry sits in a single "All" category. Present for consistency ' +
        'with the YouTube taxonomy tools.',
    ),
    async (args) => runTaxonomyTool(apiKey, '/instagram/niches', args),
  );

  server.tool(
    'list_instagram_topics',
    'Browse or search the Instagram TOPIC taxonomy used by CreatorDB (~490 entries) with ' +
      'channelCount per topic. It is the same coarse classification as list_youtube_topics (e.g. ' +
      '"Beauty", "Fashion", "Workout & Exercise") across 16 categories, with Instagram-specific IDs ending in ' +
      '`_instagram` and Instagram creator counts. Use these IDs (not the YouTube ones) for the `topics` filter ' +
      'on search_instagram. To see which topics a specific creator is classified under, use ' +
      'get_instagram_profile and read the `topics` field. Returns one page at a time, largest ' +
      'topics first — pass `search` to resolve a phrase to topic IDs (use `id` as the search filter ' +
      'value, not `name`), or raise `offset` to page. Costs 1 credit the first time a list is loaded, then nothing while the server keeps it (a few hours).',
    taxonomyParams(
      'Restrict to one of the 16 topic categories (e.g. "Howto Style", "Gaming"). ' +
        'Matched ignoring case, spaces and punctuation.',
    ),
    async (args) => runTaxonomyTool(apiKey, '/instagram/topics', args),
  );

  server.tool(
    'submit_instagram_creators',
    'Submit Instagram creators for indexing so they become available in CreatorDB. Returns `results[]`, one entry per submitted id (request order) with `status`: "accepted" (newly queued for scraping), "done" (already indexed, with `existingUniqueId`), or "rejected" (invalid id). FREE — 0 credits for every outcome (accepted, done and rejected alike). Submitted creators enter a processing queue and are not available to the other tools until scraping finishes (usually minutes). Limits: 1–100 ids per call; 10,000 ids/day per API key, counted per UTC day and shared across all platforms (429 RATE_LIMIT_EXCEEDED beyond that). Ids here ARE handles — case-insensitive, and a leading "@" is allowed and stripped.',
    {
      uniqueIds: z
        .array(z.string())
        .min(1)
        .max(100)
        .describe('Instagram handles (no URL; a leading @ is stripped), 1–100 per call.'),
    },
    async ({ uniqueIds }) => {
      const result = await callApi(apiKey, '/instagram/submitCreators', {
        method: 'POST',
        body: { uniqueIds },
      });
      return formatToolResult(result);
    },
  );
}
