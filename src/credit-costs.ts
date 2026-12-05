/**
 * CreatorDB V3 credit costs — the source table behind the
 * `creatordb://credits/costs` MCP resource.
 *
 * PROVENANCE — every value here was confirmed against the LIVE V3 API on the
 * date in CREDIT_COSTS_VERIFIED_ON (contact, audience, content-search,
 * and the fractional 0.1/field + 0.1/item + 0.2-block rates were hit directly;
 * the rest come from tool descriptions that were themselves corrected against
 * live in v1.4.2, commit 875b0d5). The scrapers-repo `endpointCreditCost.ts` is
 * STALE on several rows (contact, tiktok performance, content-detail) and must
 * NOT be treated as the source — live wins.
 *
 * RE-VERIFIED 2026-08-17 — the submit rows only. API-308 made creator submission
 * free and API-309 raised the daily cap 1,000 -> 10,000 (both released
 * 2026-08-13, after this table was first written). Confirmed live: submitting an
 * already-indexed channel returned `status: "done"` with `creditsUsed: 0`. The
 * `accepted` outcome is 0 by construction — `perAcceptedCreator` is the only
 * multiplier and is now 0 — but was NOT observed, since observing it requires
 * injecting a real unindexed creator into the scrape queue. Every other row still
 * carries its 2026-08-10 verification.
 *
 * RE-VERIFIED 2026-11-02 — the content-search rows. Content search on all three
 * platforms uses a fixed price grid (window length x description filter x followers
 * floor x content type); the ranges and examples here are cells of that grid.
 *
 * The exact charge for any call is ALWAYS returned as `creditsUsed` in the
 * response envelope; this table is the up-front estimate so an agent can budget
 * before spending. Keep it in sync with the "Costs N credits" sentence in each
 * tool description — they must not drift.
 */

export const CREDIT_COSTS_VERIFIED_ON = '2026-08-10';

/** The submit rows were re-verified separately after API-308 / API-309 shipped. */
export const SUBMIT_REVERIFIED_ON = '2026-08-17';

/** The content-search rows were re-verified for grid pricing. */
export const CONTENT_SEARCH_REVERIFIED_ON = '2026-11-02';

export interface CreditCostRow {
  /** Section heading the row is grouped under. */
  group: string;
  /** Tool name(s). `{a,b}` brace form denotes per-platform variants. */
  tool: string;
  /** Human-readable cost in display credits. */
  cost: string;
  /** Caveats: fractional rules, per-page/per-day limits, platform gaps. */
  notes?: string;
}

export const CREDIT_COST_ROWS: CreditCostRow[] = [
  // ── Creator search ─────────────────────────────────────────────────────────
  {
    group: 'Creator search',
    tool: 'search_{youtube,instagram,tiktok}',
    cost: '1 per 10 filters',
    notes: 'ceil(filters / 10). Max 10 filters, max 100 results/page. Optional `fields` enrichment adds that endpoint\'s fractional price per result returned.',
  },
  {
    group: 'Creator search',
    tool: 'search_creators_nls',
    cost: 'dynamic (~1–10)',
    notes: 'Natural-language search; token-based, so cost scales with the query.',
  },
  {
    group: 'Creator search',
    tool: 'search_creators',
    cost: '1 / page',
    notes: 'Cross-platform. 3 / page when a `keywords` filter is used. Max 10 filters.',
  },
  {
    group: 'Creator search',
    tool: 'find_hashtags',
    cost: '1',
    notes: 'Charged the first time a platform is looked up; 0 while the server keeps that catalog (a few hours).',
  },
  {
    group: 'Creator search',
    tool: 'vet_creators',
    cost: '~13–17 per creator found',
    notes: 'One enriched search per platform (profile, performance, audience, 3 recent posts, and sponsors on YouTube/Instagram), billed per creator returned: about 13 on Instagram and TikTok, 17 on YouTube. Creators that are not found are not charged.',
  },

  // ── Content search (individual posts, not creators) ────────────────────────
  {
    group: 'Content search (individual posts)',
    tool: 'search_youtube_content',
    cost: '1–97 (grid)',
    notes: 'Fixed price per call, not per result. Any content type, all creators: last 7 days 1 (7 with a `description` filter), last 30 days 3 (17), up to 90 days 5 (32). A `followers > 100000` filter or `postType` shorts-only / video-only costs less. No window = last 30 days. Empty results are charged.',
  },
  {
    group: 'Content search (individual posts)',
    tool: 'search_instagram_content',
    cost: '1–92 (grid)',
    notes: 'Fixed price per call, not per result. Any content type, all creators: last 7 days 1 (6 with a `description` filter), last 30 days 4 (17), up to 90 days 8 (33). A `followers > 100000` filter or `postType` reel-only / posts-only costs less. No window = last 30 days. Empty results are charged.',
  },
  {
    group: 'Content search (individual posts)',
    tool: 'search_tiktok_content',
    cost: '1–28 (grid)',
    notes: 'Fixed price per call, not per result. All creators: last 7 days 1 (1 with a `description` filter), last 30 days 2 (4), up to 90 days 5 (9). A `followers > 100000` filter costs less. No window = last 30 days. Empty results are charged.',
  },

  // ── Creator profile & analytics (mostly POST + fractional `fields`; ─────────
  //    performance_history is GET and range-priced, not fractional) ────────────
  {
    group: 'Creator profile & analytics',
    tool: 'get_{youtube,instagram,tiktok}_profile',
    cost: '2',
    notes: 'Fractional: 0.1 / field (languages & subscriberGrowth 0.2), capped at 2.',
  },
  {
    group: 'Creator profile & analytics',
    tool: 'get_youtube_performance / get_instagram_performance / get_tiktok_performance',
    cost: '3 / 2 / 1.5 (YT / IG / TT)',
    notes: 'Fractional by block; the full bundle is capped at the numbers shown.',
  },
  {
    group: 'Creator profile & analytics',
    tool: 'get_{youtube,instagram,tiktok}_performance_history',
    cost: '3–5',
    notes: 'GET. Scales with day range: 3 for ≤7 days, rising to 5 at the full 365-day range.',
  },
  {
    group: 'Creator profile & analytics',
    tool: 'get_{youtube,instagram,tiktok}_audience',
    cost: '10',
    notes: 'Fractional blocks (audienceLocations 4, audienceGender 4, audienceAvgAge 2, audienceAgeBreakdown 4), capped at 10.',
  },
  {
    group: 'Creator profile & analytics',
    tool: 'get_{youtube,instagram,tiktok}_content_detail',
    cost: '3',
    notes: 'Fractional: 0.1 / item, capped at 3 (~30 items).',
  },
  {
    group: 'Creator profile & analytics',
    tool: 'get_{youtube,instagram,tiktok}_contact',
    cost: '15',
    notes: 'The priciest per-creator call. One billable field (emails) = full price, so fractional selection saves nothing.',
  },
  {
    group: 'Creator profile & analytics',
    tool: 'get_{youtube,instagram}_sponsorship',
    cost: '5',
    notes: 'YouTube + Instagram only (no TikTok sponsorship endpoint). Fractional: 0.5 / brand, capped at 5. YouTube `fields: { detectedBrandNamesByVideo: N }` returns sponsor names only at 0.1 / video. Empty response is free.',
  },

  // ── Taxonomies ─────────────────────────────────────────────────────────────
  {
    group: 'Taxonomies',
    tool: 'list_{youtube,instagram,tiktok}_niches',
    cost: '1, then 0 while cached',
    notes: 'Charged the first time a list is loaded; repeat lookups are free while the server keeps the list (a few hours).',
  },
  {
    group: 'Taxonomies',
    tool: 'list_{youtube,instagram,tiktok}_topics',
    cost: '1, then 0 while cached',
    notes: 'Charged the first time a list is loaded; repeat lookups are free while the server keeps the list (a few hours). Same taxonomy on every platform, with platform-specific IDs; use each platform\'s own list.',
  },

  // ── YouTube subtitles ──────────────────────────────────────────────────────
  { group: 'YouTube subtitles', tool: 'get_youtube_subtitles_meta', cost: '1' },
  { group: 'YouTube subtitles', tool: 'get_youtube_subtitles_download', cost: '3' },

  // ── Sponsor / brand intelligence ───────────────────────────────────────────
  { group: 'Sponsor / brand intel', tool: 'search_sponsors', cost: '2 / page' },
  { group: 'Sponsor / brand intel', tool: 'list_sponsors', cost: '1 / page' },
  { group: 'Sponsor / brand intel', tool: 'get_sponsor_information', cost: '2' },
  {
    group: 'Sponsor / brand intel',
    tool: 'get_sponsor_creators',
    cost: '6–15 / page',
    notes: 'By `fields` group: roster 6 (always included), profile 3, sponsoredContent 3, engagement 3. No `fields` = 15.',
  },
  {
    group: 'Sponsor / brand intel',
    tool: 'get_sponsor_performance',
    cost: '5–15 / page',
    notes: 'By `fields` group: thisBrandStats 5 (always included), content 4, contextStats 3, pricing 3. No `fields` = 15.',
  },
  {
    group: 'Sponsor / brand intel',
    tool: 'get_sponsor_audience',
    cost: '4–15',
    notes: 'By `fields` group: locations 5, gender 4, age 6. No `fields` = 15.',
  },
  {
    group: 'Sponsor / brand intel',
    tool: 'get_sponsor_summary',
    cost: '6–15',
    notes: 'By `fields` group: overview 6 (always included), youtubePerformance 4.5, instagramPerformance 4.5. No `fields` = 15.',
  },
  {
    group: 'Sponsor / brand intel',
    tool: 'get_sponsor_history',
    cost: '3–5',
    notes: 'By days returned: 1–7 = 3, 8–30 = 3.5, 31–90 = 4, 91–180 = 4.5, 181–400 = 5. A brand with no history is free.',
  },
  {
    group: 'Sponsor / brand intel',
    tool: 'submit_sponsor',
    cost: '1 on acceptance',
    notes: '0 on duplicate ("done") or rejection. Rate-limited to 100 submissions/day per API key (separate from the credit pool).',
  },

  // ── Submit creators for indexing ───────────────────────────────────────────
  {
    group: 'Submit for indexing',
    tool: 'submit_{youtube,instagram,tiktok}_creators',
    cost: '0 (free)',
    notes: 'Free for every outcome — accepted, already-indexed ("done"), and invalid ("rejected"). Limits still apply: 1–100 ids/call; 10,000 ids/day per API key (one shared counter across all platforms, per UTC day; over-limit returns 429 RATE_LIMIT_EXCEEDED).',
  },

  // ── Account ────────────────────────────────────────────────────────────────
  {
    group: 'Account',
    tool: 'get_api_usage',
    cost: '0 (free)',
    notes: 'Returns usage history + your remaining credit balance.',
  },
];

/**
 * Render the cost table as a Markdown document — the body of the
 * `creatordb://credits/costs` resource.
 */
export function renderCreditCostsMarkdown(): string {
  const groups: string[] = [];
  for (const row of CREDIT_COST_ROWS) {
    if (!groups.includes(row.group)) groups.push(row.group);
  }

  const sections = groups
    .map((group) => {
      const rows = CREDIT_COST_ROWS.filter((r) => r.group === group)
        .map((r) => `| \`${r.tool}\` | ${r.cost} | ${r.notes ?? ''} |`)
        .join('\n');
      return `### ${group}\n\n| Tool | Credits | Notes |\n| --- | --- | --- |\n${rows}`;
    })
    .join('\n\n');

  return `# CreatorDB — credit costs per tool

Up-front credit cost for every tool. Read this **before** making paid calls so you
can budget credits and avoid surprises (e.g. \`get_youtube_contact\` costs 15).

- Costs are in **display credits**. The **exact** charge for any call is returned
  as \`creditsUsed\` in that call's response — this table is the estimate.
- Check your **live balance** any time with \`get_api_usage\` (free, 0 credits).
- Several tools support **fractional \`fields\`**: request only the fields/blocks you
  need to pay less than the full price (see per-row notes). For the exact
  per-field / per-block prices, see each tool's \`fields\` parameter.
- \`{a,b,c}\` in a tool name is shorthand for the per-platform variants.

${sections}

---
_Costs verified against the live CreatorDB V3 API on ${CREDIT_COSTS_VERIFIED_ON}; the
creator-submit rows re-verified ${SUBMIT_REVERIFIED_ON} after submission became free
(API-308) and the daily cap rose to 10,000 (API-309); the content-search rows re-verified
${CONTENT_SEARCH_REVERIFIED_ON} for grid pricing. If a call's \`creditsUsed\` ever
disagrees with this table, trust \`creditsUsed\` and report the drift._
`;
}
