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
    .describe('TikTok handle (e.g. "charlidamelio"). A leading "@", different casing, or a full profile URL are accepted and normalised.')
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
    .describe("Fractional Calls — request only these performance blocks (capped at 1.5): contentCountByDays (0.2), ranking (0.6), recentVideosGrowth (0.2), videosPerformanceRecent (1). Example: ['videosPerformanceRecent'] = 1. Omit for the full set (1.5)."),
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
  fields: z.object({ recentVideos: z.number().int().positive().optional() })
    .optional()
    .describe("Fractional Calls — an OBJECT mapping content type to the number of items to return, billed 0.1 per item, capped at 3 (~30 items). Keys: recentVideos. Example: { recentVideos: 5 } = 0.5. Omit for the full recent set (3)."),
};

export function registerTiktokTools(server: McpServer, apiKey: string) {
  server.tool(
    'get_tiktok_profile',
    'Get a TikTok creator\'s profile: display name, follower count, biography, isVerified flag, ' +
      'country (ISO 3166-1 alpha-3), main language, linked socials, hashtags, the creator\'s ' +
      'AI-classified `niches`, `isAgencyRepresented`, `joinedDate` (account creation, Unix ms), and ' +
      '`relatedCreators` (accounts TikTok itself lists as related to the creator, passed through ' +
      'unfiltered; can include the creator\'s own handle). `hasEmail` says whether ' +
      'get_tiktok_contact would return an email: request it via fields (0.1 credit) before paying ' +
      '15 for contact. To browse the full TT niche taxonomy use list_tiktok_niches. Costs 2 credits.',
    { ...uniqueIdParam, ...profileFields },
    async ({ uniqueId, fields }) => {
      const result = await callApi(apiKey, '/tiktok/profile', {
        method: 'POST',
        body: { uniqueId, ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_tiktok_contact',
    'Get a TikTok creator\'s contact email addresses (public-listed). Costs 15 credits.',
    { ...uniqueIdParam, ...contactFields },
    async ({ uniqueId, fields }) => {
      const result = await callApi(apiKey, '/tiktok/contact', {
        method: 'POST',
        body: { uniqueId, ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_tiktok_performance',
    'Get a TikTok creator\'s engagement metrics on recent videos. Returns videosPerformanceRecent ' +
      'with avg/median/min/max views, likes, comments, shares, plus an engagement block using ' +
      '(likes + comments + shares) / plays and consistencyScore (0–100; bands: high 81–100, moderate 51–80, ' +
      'low 0–50; requires ≥6 videos). `ranking` block carries global/country/language percentiles. ' +
      '`recentVideosGrowth.g7/g30/g90` shows engagement-rate trend. `contentCountByDays.7d/30d/90d` ' +
      'shows posting cadence. TikTok has no all-time window (YouTube-only). Costs 1.5 credits.',
    { ...uniqueIdParam, ...performanceFields },
    async ({ uniqueId, fields }) => {
      const result = await callApi(apiKey, '/tiktok/performance', {
        method: 'POST',
        body: { uniqueId, ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_tiktok_performance_history',
    'Get daily metric snapshots (followers, content count, recent engagement) for a TikTok ' +
      'creator. Returns the `histories` array of timestamped snapshots over the past N days. ' +
      'Costs 3–5 credits depending on the requested day range (3 for up to 7 days, rising to 5 for a full 365-day range).',
    {
      ...uniqueIdParam,
      pastDayRange: z
        .string()
        .describe('How many past days of daily snapshots to return. String integer, 1–365.'),
    },
    async ({ uniqueId, pastDayRange }) => {
      const result = await callApi(apiKey, '/tiktok/performance-history', {
        method: 'GET',
        params: { uniqueId, pastDayRange },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_tiktok_audience',
    'Get a TikTok creator\'s audience demographics: `audienceLocations` (top 6 countries with ' +
      'shares), `audienceGender` (maleRatio + femaleRatio, binary only), `audienceAvgAge` (integer), ' +
      '`audienceAgeBreakdown` (fixed 7 buckets: 13-17/18-24/25-34/35-44/45-54/55-64/65+). Each block ' +
      'is null when that creator has no data for it (some accounts have audience countries only); ' +
      'a null is missing data, not zero. Costs 10 credits.',
    { ...uniqueIdParam, ...audienceFields },
    async ({ uniqueId, fields }) => {
      const result = await callApi(apiKey, '/tiktok/audience', {
        method: 'POST',
        body: { uniqueId, ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_tiktok_content_detail',
    'Get a TikTok creator\'s recent videos with per-item engagement: views, likes, comments, ' +
      'shares, engagementRate, length (seconds), isAd, hashtags (with "#"), publishTime (Unix-ms). ' +
      'Each item also carries TT-only audio metadata (audioId, audioTitle, audioAuthor, audioAlbum) ' +
      'and isDuetEnabled — the audio block is the cheapest hook into trending-sound analysis. ' +
      'Content from the last 4 days is excluded from metric calculations. Pinned posts >90 days old ' +
      'are excluded if they would be the oldest item. Costs 3 credits.',
    { ...uniqueIdParam, ...contentDetailFields },
    async ({ uniqueId, fields }) => {
      const result = await callApi(apiKey, '/tiktok/content-detail', {
        method: 'POST',
        body: { uniqueId, ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'search_tiktok_content',
    'Search individual TikTok videos across CreatorDB\'s index. Different from search_tiktok (which ' +
      'searches CREATORS): this returns individual videos. Response: `contentList[]` with contentId, ' +
      'description, thumbnail, url, publishTime (Unix ms), lengthSec, plays, likes, comments, shares, ' +
      'engagementRate, hashtags, audioTitle, audioAuthor and a nested creator block; plus totalResults, ' +
      'hasNextPage, nextOffset and timeRange. No contentType, isSponsored or partneredBrands (TikTok brand ' +
      'attribution is not implemented). Content filters: description, hashtag (with "#"), publishTime ' +
      '(days ago), plays, diggs (= likes), comments, shares, engagement, lengthSec, performanceDiggs, ' +
      'performanceEngagement. Creator filters: uniqueId (one creator\'s videos), creatorDisplayName, ' +
      'creatorBio, country, creatorLanguage, creatorCategory, contentTopics, contentNiches, followers, ' +
      'avgEngagement, isVerified, audienceLocation, audienceAvgAge, audienceMaleRatio, audienceFemaleRatio. ' +
      'Free-text (fuzzy) filters: description, hashtag, creatorDisplayName, creatorBio. Engagement = ' +
      '(likes + comments + shares) / plays. Typical prices (all creators / with followers > 100000): ' +
      'last 7 days 1 / 1; last 30 days 2 / 1, or 4 / 2 with a description filter; up to 90 days 5 / 1, ' +
      'or 9 / 2 with description.' +
      CONTENT_SEARCH_RULES,
    {
      ...contentSearchParams,
      sortBy: z
        .enum([
          'publishTime',
          'plays',
          'diggs',
          'comments',
          'shares',
          'engagement',
          'lengthSec',
          'performanceDiggs',
          'performanceEngagement',
          'followers',
        ])
        .default('publishTime')
        .describe('Sort field. `diggs` sorts by likes.'),
    },
    async (params) => {
      const result = await callApi(apiKey, '/tiktok/content-search', {
        method: 'POST',
        body: contentSearchBody({ ...params, filters: completeContentTopicFilters('tiktok', params.filters) }),
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'list_tiktok_niches',
    'Browse or search the TikTok NICHE taxonomy used by CreatorDB (~40,000 entries) with ' +
      'channelCount per niche. NICHES are granular subcategories (e.g. "Capcut/All", "Dance/All"). ' +
      'To see which niches a specific creator is classified under, use get_tiktok_profile and read ' +
      'the `niches` field. Per-platform: TT/YT/IG each have their own niche taxonomy — they are ' +
      'not interchangeable. For the coarser topic taxonomy, use list_tiktok_topics. TikTok ' +
      'has no per-brand sponsorship data. The TikTok taxonomy is one flat list with ' +
      'no category structure, so paging through it is rarely useful — pass `search` to resolve a ' +
      'phrase to niche IDs (use `id` as the search filter value, not `name`). Roughly 44% of entries have fewer than 100 creators, so ' +
      '`minChannelCount` is often worth setting. Costs 1 credit the first time a list is loaded, then nothing while the server keeps it (a few hours).',
    taxonomyParams(
      'Inert on TikTok: every entry sits in a single "All" category. Present for consistency ' +
        'with the YouTube taxonomy tools.',
    ),
    async (args) => runTaxonomyTool(apiKey, '/tiktok/niches', args),
  );

  server.tool(
    'list_tiktok_topics',
    'Browse or search the TikTok TOPIC taxonomy used by CreatorDB (~490 entries) with ' +
      'channelCount per topic. It is the same coarse classification as list_youtube_topics (e.g. ' +
      '"Beauty", "Fashion", "Workout & Exercise") across 16 categories, with TikTok-specific IDs ending in ' +
      '`_tiktok` and TikTok creator counts. Use these IDs (not the YouTube ones) for the `topics` filter ' +
      'on search_tiktok. To see which topics a specific creator is classified under, use ' +
      'get_tiktok_profile and read the `topics` field. Returns one page at a time, largest ' +
      'topics first — pass `search` to resolve a phrase to topic IDs (use `id` as the search filter ' +
      'value, not `name`), or raise `offset` to page. Costs 1 credit the first time a list is loaded, then nothing while the server keeps it (a few hours).',
    taxonomyParams(
      'Restrict to one of the 16 topic categories (e.g. "Howto Style", "Gaming"). ' +
        'Matched ignoring case, spaces and punctuation.',
    ),
    async (args) => runTaxonomyTool(apiKey, '/tiktok/topics', args),
  );

  server.tool(
    'submit_tiktok_creators',
    'Submit TikTok creators for indexing so they become available in CreatorDB. Returns `results[]`, one entry per submitted id (request order) with `status`: "accepted" (newly queued for scraping), "done" (already indexed, with `existingUniqueId`), or "rejected" (invalid id). FREE — 0 credits for every outcome (accepted, done and rejected alike). Submitted creators enter a processing queue and are not available to the other tools until scraping finishes (usually minutes). Limits: 1–100 ids per call; 10,000 ids/day per API key, counted per UTC day and shared across all platforms (429 RATE_LIMIT_EXCEEDED beyond that). Ids here ARE handles — case-insensitive, and a leading "@" is allowed and stripped.',
    {
      uniqueIds: z
        .array(z.string())
        .min(1)
        .max(100)
        .describe('TikTok handles (no URL; a leading @ is stripped), 1–100 per call.'),
    },
    async ({ uniqueIds }) => {
      const result = await callApi(apiKey, '/tiktok/submitCreators', {
        method: 'POST',
        body: { uniqueIds },
      });
      return formatToolResult(result);
    },
  );
}
