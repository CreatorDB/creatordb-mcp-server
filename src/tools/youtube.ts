import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { BASE_URL, callApi } from '../util/api-client.js';
import { clientHeaders } from '../util/client-info.js';
import { formatToolResult } from '../util/response.js';
import { taxonomyParams, runTaxonomyTool } from '../util/taxonomy-tool.js';
import { CONTENT_SEARCH_RULES, contentSearchParams, contentSearchBody } from './content-search.js';
import { completeContentTopicFilters } from '../util/taxonomy-ids.js';

const channelLookupParam = {
  channelId: z
    .string()
    .optional()
    .describe(
      'YouTube channel ID (the immutable UC… form, e.g. "UCX6OQ3DkcsbYNE6H8uQQuVA"). ' +
        'Provide exactly one of channelId or uniqueId. "/c/vanity" and "/user/legacy" URLs ' +
        'are not accepted because they do not map to one channel; pass the @handle as uniqueId instead.',
    ),
  uniqueId: z
    .string()
    .optional()
    .describe(
      'YouTube channel handle, e.g. "@mrbeast" (the "@" prefix is optional). Provide exactly ' +
        'one of channelId or uniqueId. Resolves against creators already indexed by CreatorDB — ' +
        'an unindexed handle returns 404; submit it via submit_youtube_creators (free) first.',
    ),
};

/**
 * V3 requires exactly one identifier; fail here rather than sending a 400 to the API.
 * Returns Record<string, string> so it can spread into both a JSON body and GET params.
 */
function ytLookup(channelId?: string, uniqueId?: string): Record<string, string> {
  if (channelId && !uniqueId) return { channelId };
  if (uniqueId && !channelId) return { uniqueId };
  throw new Error('Provide exactly one of channelId or uniqueId.');
}

const profileFields = {
  fields: z.array(z.string())
    .optional()
    .describe("Fractional Calls — request only the profile fields you need to pay less than the full 2 credits. Each field is 0.1 credit (languages and subscriberGrowth are 0.2), capped at 2. Field names are the response keys (e.g. displayName, country, mainLanguage, totalSubscribers/totalFollowers, bio, isVerified, hasSponsors, hashtags, niches, hasEmail, isPodcast). Example: ['country'] = 0.1; ['displayName','totalSubscribers'] = 0.2. Omit for the full profile (2)."),
};

const performanceFields = {
  fields: z.array(z.string())
    .optional()
    .describe("Fractional Calls — request only these performance blocks (capped at 3): contentCountByDays (0.2), ranking (0.4), rankingByTopic (0.4), videosPerformanceRecent (0.5), shortsPerformanceRecent (0.5), contentsPerformanceRecent (0.5), videosPerformanceAll (0.5), shortsPerformanceAll (0.5), videosPerformance30d/90d & shortsPerformance30d/90d (0.1 each), recentVideosGrowth (0.2), recentShortsGrowth (0.2), videoPrice (0.5), shortsPrice (0.5). Example: ['videoPrice','shortsPrice'] = 1. Omit for the full set (3)."),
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
  fields: z.object({ recentVideos: z.number().int().positive().optional(), recentShorts: z.number().int().positive().optional() })
    .optional()
    .describe("Fractional Calls — an OBJECT mapping content type to the number of items to return, billed 0.1 per item, capped at 3 (~30 items). Keys: recentVideos, recentShorts. Example: { recentVideos: 5 } = 0.5. Omit for the full recent set (3)."),
};

const sponsorshipFields = {
  fields: z
    .object({
      sponsorList: z.number().int().positive().optional(),
      detectedBrandNamesByVideo: z.number().int().positive().optional(),
    })
    .optional()
    .describe(
      "Fractional Calls: return only the listed blocks. { sponsorList: N } caps the sponsoring brands returned, billed 0.5 per brand, capped at 5 (~10 brands); example { sponsorList: 5 } = 2.5. { detectedBrandNamesByVideo: N } returns only the sponsor names detected on the N most recent sponsored videos, billed 0.1 per video, which is the cheap way to see who sponsors a channel. Omit for everything (5).",
    ),
};

export function registerYoutubeTools(server: McpServer, apiKey: string) {
  server.tool(
    'get_youtube_profile',
    'Get a YouTube creator\'s profile: display name, subscriber count, lifetime channel views ' +
      '(`totalViews`), description, isVerified, `isAgencyRepresented`, `joinedDate` (channel ' +
      'creation, Unix ms), country (ISO 3166-1 alpha-3), main language, linked socials, ' +
      'channel-level hashtags, YouTube native channel categories, AI-classified `topics` (coarse) ' +
      'and `niches` (granular), `subscriberGrowth.g7/g30/g90` trend deltas, and `relatedCreators` ' +
      '(UC IDs of channels YouTube recommends alongside this channel\'s videos, most frequent first). `hasEmail` says whether get_youtube_contact would return an ' +
      'email: request it via fields (0.1 credit) before paying 15 for contact. Sponsored-video CPM ' +
      'and rate bands (`videoPrice`, `shortsPrice`) are not on profile; use get_youtube_performance. ' +
      '`isPodcast` (true / false / null) is an AI-classifier label for podcast channels (long-form ' +
      'conversational, interview or episodic shows); null means the channel has not been classified. ' +
      'Request it alone via fields for 0.1 credit. ' +
      'Use list_youtube_topics / list_youtube_niches to resolve topic/niche IDs to human names. ' +
      'Costs 2 credits.',
    { ...channelLookupParam, ...profileFields },
    async ({ channelId, uniqueId, fields }) => {
      const result = await callApi(apiKey, '/youtube/profile', {
        method: 'POST',
        body: { ...ytLookup(channelId, uniqueId), ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_youtube_contact',
    'Get a YouTube creator\'s contact email addresses (channel "for business" + public). ' +
      'Costs 15 credits.',
    { ...channelLookupParam, ...contactFields },
    async ({ channelId, uniqueId, fields }) => {
      const result = await callApi(apiKey, '/youtube/contact', {
        method: 'POST',
        body: { ...ytLookup(channelId, uniqueId), ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_youtube_performance',
    'Get a YouTube creator\'s engagement metrics. Returns four sibling objects: ' +
      'videosPerformanceRecent + shortsPerformanceRecent (R20: last 20 of each) and ' +
      'videosPerformanceAll + shortsPerformanceAll (up to 800). Each has avg/median/min/max/' +
      'percentile25/percentile75/iqr for likes/comments/views, plus an engagement block with ' +
      '(likes + comments) / views and consistencyScore (0–100; bands: high 81–100, moderate 51–80, ' +
      'low 0–50; requires ≥6 content pieces). `ranking` block carries global/country/language ' +
      'percentiles. `recentVideosGrowth.g7/g30/g90` shows engagement-rate trend. ' +
      '`contentCountByDays.7d/30d/90d` shows posting cadence. `videosPerformance30d/90d` + ' +
      '`shortsPerformance30d/90d` carry per-window view stats. Costs 3 credits.',
    { ...channelLookupParam, ...performanceFields },
    async ({ channelId, uniqueId, fields }) => {
      const result = await callApi(apiKey, '/youtube/performance', {
        method: 'POST',
        body: { ...ytLookup(channelId, uniqueId), ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_youtube_performance_history',
    'Get daily metric snapshots (subscribers, total content count, all-time performance) for a ' +
      'YouTube creator. Returns the `histories` array of timestamped snapshots over the past N ' +
      'days. Costs 3–5 credits depending on the requested day range (3 for up to 7 days, rising to 5 for a full 365-day range).',
    {
      ...channelLookupParam,
      pastDayRange: z
        .string()
        .describe('How many past days of daily snapshots to return. String integer, 1–365.'),
    },
    async ({ channelId, uniqueId, pastDayRange }) => {
      const result = await callApi(apiKey, '/youtube/performance-history', {
        method: 'GET',
        params: { ...ytLookup(channelId, uniqueId), pastDayRange },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_youtube_audience',
    'Get a YouTube creator\'s audience demographics: `audienceLocations` (top 6 countries with ' +
      'shares), `audienceGender` (maleRatio + femaleRatio, binary only), `audienceAvgAge` (integer), ' +
      '`audienceAgeBreakdown` (fixed 7 buckets: 13-17/18-24/25-34/35-44/45-54/55-64/65+). Each block ' +
      'is null when that creator has no data for it (some accounts have audience countries only); ' +
      'a null is missing data, not zero. Costs 10 credits.',
    { ...channelLookupParam, ...audienceFields },
    async ({ channelId, uniqueId, fields }) => {
      const result = await callApi(apiKey, '/youtube/audience', {
        method: 'POST',
        body: { ...ytLookup(channelId, uniqueId), ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_youtube_content_detail',
    'Get a YouTube creator\'s recent content (videos + shorts) with per-item engagement: views, ' +
      'likes, comments, length (seconds), isMemberOnly flag (filter for member-only content), ' +
      'hashtags (with "#"), publishTime (Unix-ms), engagementRate. Content from the last 4 days ' +
      'is excluded from metric calculations. Costs 3 credits.',
    { ...channelLookupParam, ...contentDetailFields },
    async ({ channelId, uniqueId, fields }) => {
      const result = await callApi(apiKey, '/youtube/content-detail', {
        method: 'POST',
        body: { ...ytLookup(channelId, uniqueId), ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_youtube_sponsorship',
    'Get a YouTube creator\'s sponsored content grouped by brand. Returns `sponsorList: [{ ' +
      'brandName, brandId, brandIgIds, sponsoredVideos, sponsoredVideosPerformance }]` and ' +
      '`detectedBrandNamesByVideo: [{ contentId, detectedBrandNames[] }]`. ' +
      '`brandIgIds` are the brand\'s Instagram handles — useful to pivot from a sponsored creator ' +
      'back to the brand\'s own IG profile. `sponsoredVideos` carries per-item engagement (same ' +
      'shape as content-detail). Depth: returns up to 60 of the creator\'s most recent ' +
      'brand-matched sponsored videos (verified live: a high-cadence creator hit exactly 60, ' +
      'spanning ~108 days). Counting: a video with multiple sponsors is repeated under each ' +
      'brand, so de-duplicate on contentId — summing sponsoredVideos lengths overcounts (105 ' +
      'entries for 60 unique videos on that creator). Unindexed sponsors: `sponsorList` only ' +
      'holds brands already indexed in CreatorDB; `detectedBrandNamesByVideo` lists every sponsor ' +
      'name detected on recent sponsored videos, indexed or not, newest first, so check it before ' +
      'concluding a creator has not worked with a brand. It is a recent sample, not the full ' +
      'history, and Shorts are not included. An empty response is free. Costs 5 credits, or less ' +
      'with `fields`.',
    { ...channelLookupParam, ...sponsorshipFields },
    async ({ channelId, uniqueId, fields }) => {
      const result = await callApi(apiKey, '/youtube/sponsorship', {
        method: 'POST',
        body: { ...ytLookup(channelId, uniqueId), ...(fields ? { fields } : {}) },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'list_youtube_topics',
    'Browse or search the YouTube TOPIC taxonomy used by CreatorDB (~490 entries) with ' +
      'channelCount per topic. TOPICS are a coarse, evolving classification (e.g. "Academic", ' +
      '"Finance", "Health Education") spread across 16 categories. Instagram and TikTok use the same ' +
      'taxonomy with their own IDs and counts (list_instagram_topics, list_tiktok_topics); the IDs ' +
      'are platform-specific, so they are not interchangeable across platforms. To see which topics a specific creator is classified ' +
      'under, use get_youtube_profile and read the `topics` field. Returns one page at a time, ' +
      'largest topics first — pass `search` to resolve a phrase to topic IDs (use `id` as the search filter value, not `name`), or raise `offset` ' +
      'to page. Costs 1 credit the first time a list is loaded, then nothing while the server keeps it (a few hours).',
    taxonomyParams(
      'Restrict to one of the 16 YouTube categories (e.g. "Gaming", "Music", "Education"). ' +
        'Matched ignoring case, spaces and punctuation.',
    ),
    async (args) => runTaxonomyTool(apiKey, '/youtube/topics', args),
  );

  server.tool(
    'list_youtube_niches',
    'Browse or search the YouTube NICHE taxonomy used by CreatorDB (~16,000 entries) with ' +
      'channelCount per niche. NICHES are granular subcategories (e.g. "Vlog/People Blogs", ' +
      '"ASMR/People Blogs"), covering the top 1,000 niches in each of 16 categories. To see which ' +
      'niches a specific creator is classified under, use get_youtube_profile and read the ' +
      '`niches` field. Per-platform: YT/IG/TT each have their own niche taxonomy — they are not ' +
      'interchangeable. Returns one page at a time, largest niches first; pass `search` to resolve ' +
      'a phrase to niche IDs (use `id` as the search filter value, not `name`) rather than paging. Around 65% of entries have fewer than 100 ' +
      'creators, so `minChannelCount` is often worth setting. Costs 1 credit the first time a list is loaded, then nothing while the server ' +
      'keeps it (a few hours).',
    taxonomyParams(
      'Restrict to one of the 16 YouTube categories (e.g. "Gaming", "Science Technology"). ' +
        'Matched case-insensitively.',
    ),
    async (args) => runTaxonomyTool(apiKey, '/youtube/niches', args),
  );

  server.tool(
    'get_youtube_subtitles_meta',
    'List available subtitle tracks for a SINGLE YouTube video. Returns ' +
      '`availableSubtitles: [{ vssId, lang, langCode }]` — e.g. `vssId: "a.en"` for ' +
      'auto-generated English, `vssId: ".en-US"` for human-uploaded English (US). The `vssId` ' +
      'is what get_youtube_subtitles_download requires — call this tool first to discover the ' +
      'vssId of the track you want, then pass that vssId to download. Per-video, not per-channel. ' +
      'Costs 1 credit.',
    {
      videoId: z.string().describe('YouTube video ID (the v= value in a watch URL)'),
    },
    async ({ videoId }) => {
      const result = await callApi(apiKey, '/youtube/subtitles/meta', {
        method: 'GET',
        params: { videoId },
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'search_youtube_content',
    'Search individual YouTube content (videos, shorts, streams) across CreatorDB\'s index. Different ' +
      'from search_youtube (which searches CREATORS): this returns individual posts. Response: ' +
      '`contentList[]` with contentId, contentType (video | shorts | stream), title, description, ' +
      'thumbnail, url, publishTime (Unix ms), lengthSec, isSponsored, partneredBrands[], views, likes, ' +
      'comments, engagementRate, hashtags, language, category and a nested creator block; plus ' +
      'totalResults, hasNextPage, nextOffset and timeRange. Content filters: postType (video | shorts | ' +
      'stream), title, description (the video description, not the title), hashtag, publishTime (days ' +
      'ago), views, likes, comments, engagement, lengthSec, isSponsored, partneredBrands, language, ' +
      'category, performanceViews, performanceEngagement. Creator filters: channelId (one channel\'s ' +
      'content), creatorDisplayName, creatorBio, country, creatorLanguage, creatorCategory, contentTopics, ' +
      'contentNiches, followers, avgEngagement, isVerified, audienceLocation, audienceAvgAge, ' +
      'audienceMaleRatio, audienceFemaleRatio. Free-text (fuzzy) filters: title, description, hashtag, ' +
      'creatorDisplayName, creatorBio. partneredBrands and creatorCategory ignore case. Engagement = ' +
      '(likes + comments) / views. Typical prices, any content type (all creators / with followers > ' +
      '100000): last 7 days 1 / 1, or 7 / 3 with a description filter; last 30 days 3 / 1, or 17 / 6 ' +
      'with description; up to 90 days 5 / 2, or 32 / 11 with description. `postType` shorts only or ' +
      'video/stream only costs less (e.g. 30-day description search on shorts: 5).' +
      CONTENT_SEARCH_RULES,
    {
      ...contentSearchParams,
      sortBy: z
        .enum([
          'publishTime',
          'views',
          'likes',
          'comments',
          'engagement',
          'lengthSec',
          'performanceViews',
          'performanceEngagement',
          'followers',
        ])
        .default('publishTime')
        .describe('Sort field.'),
    },
    async (params) => {
      const result = await callApi(apiKey, '/youtube/content-search', {
        method: 'POST',
        body: contentSearchBody({ ...params, filters: completeContentTopicFilters('youtube', params.filters) }),
      });
      return formatToolResult(result);
    },
  );

  server.tool(
    'get_youtube_subtitles_download',
    'Download a specific subtitle track for a YouTube video. Returns an array of ' +
      '`{ text, start, dur }` entries (seconds). Per-video — pass videoId + vssId. The vssId ' +
      'identifies which track to download (e.g. "a.en" = auto-generated English; ".en-US" = ' +
      'human-uploaded English-US). Get valid vssIds from get_youtube_subtitles_meta — call that ' +
      'first to enumerate tracks for the video. Costs 3 credits per download.',
    {
      videoId: z.string().describe('YouTube video ID (the v= value in a watch URL)'),
      vssId: z
        .string()
        .describe(
          'Subtitle track identifier returned by get_youtube_subtitles_meta. Auto-generated ' +
            'tracks are prefixed with "a." (e.g. "a.en"); human-uploaded tracks start with "." ' +
            '(e.g. ".en-US").',
        ),
    },
    async ({ videoId, vssId }) => {
      // This endpoint returns a bare JSON array on success (subtitle entries) and the standard
      // {errorCode, details, ...} envelope on failure — different from every other tool — so we
      // bypass callApi/formatToolResult and handle both shapes here.
      const url = new URL('/youtube/subtitles/download', BASE_URL);
      url.searchParams.set('videoId', videoId);
      url.searchParams.set('vssId', vssId);
      const res = await fetch(url, {
        method: 'GET',
        headers: { ...clientHeaders(), 'api-key': apiKey, 'Content-Type': 'application/json' },
      });
      const body: unknown = await res.json();

      if (Array.isArray(body)) {
        // Successful download. V3 doesn't include creditsUsed in this response — documented
        // cost is 3 credits per call; verify via get_api_usage if needed.
        return {
          content: [
            { type: 'text' as const, text: JSON.stringify(body, null, 2) },
            {
              type: 'text' as const,
              text: `Subtitle track downloaded (${body.length} entries). Cost: 3 credits (per V3 docs).`,
            },
          ],
        };
      }

      // Error envelope path — same shape as the rest of V3, hand to formatToolResult so the
      // 401 / 400 / 404 / VALIDATION_ERROR / SUBTITLE_VSSID_NOT_FOUND messages look familiar.
      return formatToolResult(body as Parameters<typeof formatToolResult>[0]);
    },
  );

  server.tool(
    'submit_youtube_creators',
    'Submit YouTube channels for indexing so they become available in CreatorDB. Returns `results[]`, one entry per submitted id (request order) with `status`: "accepted" (newly queued for scraping), "done" (already indexed, with `existingChannelId`), or "rejected" (invalid id). FREE — 0 credits for every outcome (accepted, done and rejected alike). Submitted creators enter a processing queue and are not available to the other tools until scraping finishes (usually minutes). Limits: 1–100 ids per call; 10,000 ids/day per API key, counted per UTC day and shared across all platforms (429 RATE_LIMIT_EXCEEDED beyond that). Accepts the immutable UC channelId only (/^UC[A-Za-z0-9_-]{22}$/) — @handles and vanity/legacy URLs are rejected. Unlike Instagram and TikTok submit, which do accept handles.',
    {
      channelIds: z
        .array(z.string())
        .min(1)
        .max(100)
        .describe('YouTube channel IDs in the UC… form (1–100 per call).'),
    },
    async ({ channelIds }) => {
      const result = await callApi(apiKey, '/youtube/submitCreators', {
        method: 'POST',
        body: { channelIds },
      });
      return formatToolResult(result);
    },
  );
}
