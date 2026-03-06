'use strict';

const Anthropic = require('@anthropic-ai/sdk');

const CRITERIA = `
User criteria:
- 2 bedrooms
- $5,000–$6,000/month
- Target move-in: June 1, 2026 (listings available May 15–June 30 are ideal; earlier is bad)
- Neighborhoods: East Village, West Village, Greenwich Village, NoHo, Nolita, LES, SoHo, Chelsea, West Chelsea, Flatiron, NoMad, Gramercy, Kips Bay, Murray Hill, Hell's Kitchen
- F or 6 train proximity is a priority (Broadway-Lafayette, W 4th St, Delancey/Essex, 23rd St, 14th St for F; Astor Pl, 14th St-Union Sq, 23rd St, 28th St for 6)
- No-fee preferred but not required
- More bathrooms (1.5+) is a plus
- Months free concessions are a plus
`.trim();

async function scoreListings(listings) {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.warn('  ANTHROPIC_API_KEY not set — skipping AI scoring');
    return listings;
  }

  const client = new Anthropic();
  const toScore = listings.filter(l => !l.aiScoredAt);
  if (!toScore.length) return listings;

  const scored = await Promise.all(toScore.map(async l => {
    const desc = [
      `Address: ${l.address}`,
      `Neighborhood: ${l.neighborhood}`,
      `Price: $${l.price}/mo`,
      `Bedrooms: ${l.bedrooms === 0 ? 'Studio' : l.bedrooms + 'BR'}`,
      `Bathrooms: ${l.bathrooms}BA`,
      l.sqft        ? `Sqft: ${l.sqft}` : null,
      `No Fee: ${l.noFee}`,
      l.availableAt ? `Available: ${l.availableAt}` : 'Available: unknown',
      l.monthsFree  ? `Months free: ${l.monthsFree}` : null,
    ].filter(Boolean).join('\n');

    const prompt = `${CRITERIA}\n\nListing:\n${desc}\n\nRespond ONLY with JSON (no markdown):\n{"flag": "must-see" | "important" | null, "reason": "<one concise sentence>"}\n\nmust-see = excellent fit on most criteria\nimportant = good fit with minor trade-offs\nnull = average, doesn't stand out, or wrong availability window`;

    try {
      const msg = await client.messages.create({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 100,
        messages: [{ role: 'user', content: prompt }],
      });

      const raw = msg.content[0].text.trim();
      const parsed = JSON.parse(raw);
      return {
        ...l,
        aiFlag:      parsed.flag   ?? null,
        aiReason:    parsed.reason ?? null,
        aiScoredAt:  new Date().toISOString(),
      };
    } catch {
      return { ...l, aiFlag: null, aiReason: null, aiScoredAt: new Date().toISOString() };
    }
  }));

  // Merge scored back into original array (preserve already-scored ones)
  const scoredMap = new Map(scored.map(l => [l.id, l]));
  return listings.map(l => scoredMap.get(l.id) ?? l);
}

module.exports = { scoreListings };
