/**
 * Lookup over a platform's hashtag catalog (`/{platform}/hashtags`): the 40,000 most-used
 * hashtags with the number of creators using each. The endpoint takes no parameters and returns
 * the whole catalog, which is far too large to hand to a model, so the server keeps it for a few
 * hours and answers with the best matches for the caller's terms.
 *
 * Matching is by substring on the tag with `#`, spaces and case removed, because hashtags are
 * written as one word ("brandname"); the whole-word matcher used for niches would miss them.
 */
export interface HashtagItem {
  id?: string;
  name?: string;
  channelCount?: number;
}

export interface HashtagMatch {
  hashtag: string;
  creators: number;
}

export const normalizeHashtagTerm = (s: string): string => s.toLowerCase().replace(/[#\s]/g, '');

/**
 * For each term, the catalog hashtags that contain it, most-used first. An exact match is always
 * listed first. Terms that normalise to nothing are skipped.
 */
export function findHashtags(
  catalog: HashtagItem[],
  terms: string[],
  limit: number,
): Record<string, HashtagMatch[]> {
  const out: Record<string, HashtagMatch[]> = {};
  for (const raw of terms) {
    const term = normalizeHashtagTerm(raw);
    if (!term) continue;
    const hits: (HashtagMatch & { exact: boolean })[] = [];
    for (const item of catalog) {
      const tag = normalizeHashtagTerm(item.name ?? item.id ?? '');
      if (!tag.includes(term)) continue;
      hits.push({ hashtag: tag, creators: item.channelCount ?? 0, exact: tag === term });
    }
    hits.sort((a, b) => Number(b.exact) - Number(a.exact) || b.creators - a.creators);
    out[raw] = hits.slice(0, limit).map(({ hashtag, creators }) => ({ hashtag, creators }));
  }
  return out;
}
