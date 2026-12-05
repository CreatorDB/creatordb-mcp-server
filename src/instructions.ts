/**
 * Server instructions, sent to every client at initialize. They explain how the data works and
 * the search method that returns the most relevant creators: gather candidates broadly with
 * several searches, then keep only those whose own content shows they fit. Shared by the stdio
 * entry and the hosted connector so both say the same thing.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * The package version, read from this package's own package.json (one directory up from dist/),
 * so the instructions always name the version that is actually running.
 */
export const SERVER_VERSION: string = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8'),
).version;

/**
 * Claude Code passes at most 4,096 characters of server instructions to the model and cuts the rest
 * (https://code.claude.com/docs/en/env-vars). Keep this text under that limit, with the most important
 * lines first; tool-specific detail belongs in that tool's description, which has its own limit.
 * instructions.test.ts fails the build when the text is too long.
 */
export const MAX_INSTRUCTIONS_LENGTH = 4096;

export const SERVER_INSTRUCTIONS = [
  `CreatorDB MCP server ${SERVER_VERSION} (give this version if asked). It indexes YouTube, Instagram and TikTok creators. How the data and tools fit together:`,
  'Finding creators',
  '- search_youtube, search_instagram and search_tiktok take structured filters, combined with AND. Text filters match exactly unless isFuzzySearch is true. Results are sorted by follower count unless you set sortBy, so one search mostly shows the largest accounts in range; sorting by engagement or growth surfaces others.',
  '- `fields` adds profile and recent posts to each result, e.g. {"profile":["bio","niches","country"],"content-detail":{"recentVideos":3}} (Instagram: recentReels). That is what shows whether a creator fits; it is billed per result.',
  '- search_creators_nls turns one sentence into filters in a single pass; it is for users who ask for natural-language search by name. For every other request, choose the filters yourself.',
  '- search_creators covers all three platforms in one call with linked accounts, but has no bio, posts or engagement, so it finds people rather than checks fit.',
  '- vet_creators returns engagement, posting frequency, audience and sponsors for up to 150 creators in one call; the get_* tools return the same one creator at a time.',
  '- Content search (search_*_content) finds posts, not creators: use it for what creators said or showed in a time window. `groupBy: "creator"` returns one post per creator with how many of their posts matched, which ranks creators by how often they cover a topic or brand.',
  'Where each signal lives',
  '- Topic: `niches` and `topics` are AI labels (IDs from list_*_niches / list_*_topics; names are converted). `hashtags` are tags the creator used, including older posts; find_hashtags shows which exist. Bios, captions and titles carry wording the labels miss (content search `creatorBio`, `description`, `title`, fuzzy). Each signal reaches different creators, so a broad topic usually needs several searches to cover it.',
  '- Location: filters are country-level (ISO alpha-3, e.g. "USA"). City or state usually appears in the bio: content search `creatorBio` (fuzzy, e.g. "Miami", "Tampa, FL") finds creators who posted in the window, and `profile.bio` in `fields` shows it on any result. Location hashtags and display names are noisy.',
  '- Audience: main audience country and age group, and gender share (audienceMaleRatio / audienceFemaleRatio, 0-1). No audience city.',
  '- Brand work: brand hashtags (#brand, #brandpartner) in creator search cover stored history. For an indexed brand (brandId = its domain, from search_sponsors), search_creators `partneredBrands` combines with other filters and get_sponsor_* take `fields` to fetch only what you need. Content search `partneredBrands` and caption `description` find sponsored posts. On YouTube, get_youtube_sponsorship `detectedBrandNamesByVideo` includes brands not indexed.',
  '- Creator gender, ethnicity and age have no field; bio wording is the only clue.',
  'Cost and time',
  '- A creator search costs 1 credit whatever it filters on, so filtering is free: audience age, country and gender, engagement, growth and sponsors are all filters. `fields` are charged per creator returned: bio and recent posts about 0.1 each; performance about 0.5 per block; audience 2-4 per block; sponsorship 0.5 per brand; contact 15. So a 100-creator page with audience data is hundreds of credits, while filtering on the audience and reading bios costs a few.',
  '- Content search is priced by window length (default 30 days) and costs more with a `description` filter. Each tool states its credit cost.',
  '- A search across several signals usually takes 1-2 minutes and 50-150 credits.',
  'Keeping the user informed',
  '- Before searching, tell the user your plan in one line. As soon as your first one or two searches with `fields` are back, share a preview of up to 5 clear fits, labelled as a preview, and say you are still checking more.',
].join('\n');
