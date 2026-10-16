// lib/seoOwn/rankShape.js — two pieces of the SEO rank answers shared by the
// old SE Ranking reads (routes/arion.js) and the reads on our own tables
// (routes/arion/seoRank.js), moved here from routes/arion.js so both build the
// same shape from the same code.

/** A mover row for the Overview's jumped / dropped lists. */
export function toMoverRow(k) {
  return {
    keywordId: k.keywordId,
    keyword: k.keyword,
    currentPosition: k.currentPosition,
    previousPosition: k.previousPosition,
    positionChange: k.positionChange,
    searchVolume: k.searchVolume,
  };
}

/**
 * The "Distribution of top positions" series: for each day with a reading in
 * the range, how many keyword readings sat in each position bucket, across
 * the engine blocks given (pos 0 = not in the results).
 */
export function buildDistributionSeries(engineBlocks, startDate, endDate) {
  const byDate = {};
  for (const engine of engineBlocks || []) {
    for (const kw of engine.keywords || []) {
      for (const p of kw.positions || []) {
        if (!p?.date) continue;
        if (startDate && p.date < startDate) continue;
        if (endDate && p.date > endDate) continue;
        if (!byDate[p.date]) byDate[p.date] = { date: p.date, top1: 0, top2_3: 0, top4_5: 0, top6_10: 0, top11_30: 0, top31_100: 0, notRanking: 0 };
        const pos = Number(p.pos || 0);
        if (pos === 0) byDate[p.date].notRanking++;
        else if (pos === 1) byDate[p.date].top1++;
        else if (pos <= 3) byDate[p.date].top2_3++;
        else if (pos <= 5) byDate[p.date].top4_5++;
        else if (pos <= 10) byDate[p.date].top6_10++;
        else if (pos <= 30) byDate[p.date].top11_30++;
        else byDate[p.date].top31_100++;
      }
    }
  }
  return Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));
}
