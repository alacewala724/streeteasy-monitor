'use strict';

const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const { StreetEasyClient } = require('streeteasy-api');
const { Areas, Amenities } = require('streeteasy-api/dist/constants');
const { scoreListings } = require('./scorer');

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------
const DATA_DIR    = path.join(__dirname, 'data');
const SEARCHES_F  = path.join(DATA_DIR, 'searches.json');
const SEEN_F      = path.join(DATA_DIR, 'seen.json');
const RESULTS_F   = path.join(DATA_DIR, 'results.json');

// ---------------------------------------------------------------------------
// File helpers
// ---------------------------------------------------------------------------
function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return fallback; }
}

function writeJSON(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(SEARCHES_F)) writeJSON(SEARCHES_F, []);
  if (!fs.existsSync(SEEN_F))     writeJSON(SEEN_F, {});
  if (!fs.existsSync(RESULTS_F))  writeJSON(RESULTS_F, []);
}

// ---------------------------------------------------------------------------
// Search logic (mirrors search.js, no shell-out)
// ---------------------------------------------------------------------------
const BASE_URL = 'https://streeteasy.com';

function resolveAreas(names) {
  if (!names || names.length === 0) return undefined;
  return names.map(n => Areas[n]).filter(Boolean);
}

function resolveAmenities(names) {
  if (!names || names.length === 0) return undefined;
  return names.map(n => Amenities[n]).filter(Boolean);
}

function formatListing(listing) {
  const unit = listing.unit ? ` #${listing.unit}` : '';
  return {
    id:           listing.id,
    address:      `${listing.street}${unit}`,
    neighborhood: listing.areaName,
    price:        listing.price,
    bedrooms:     listing.bedroomCount,
    bathrooms:    listing.fullBathroomCount + (listing.halfBathroomCount > 0 ? '.5' : ''),
    sqft:         listing.livingAreaSize || null,
    noFee:        listing.noFee,
    availableAt:  listing.availableAt ?? null,
    monthsFree:   listing.monthsFree ?? null,
    url:          `${BASE_URL}${listing.urlPath}`,
  };
}

async function runSearch(filters, perPage = 50, maxListings = 200) {
  const apiFilters = { rentalStatus: 'ACTIVE' };

  const areas = resolveAreas(filters.areas);
  if (areas && areas.length) apiFilters.areas = areas;

  if (filters.maxPrice != null || filters.minPrice != null) {
    apiFilters.price = { lowerBound: filters.minPrice ?? null, upperBound: filters.maxPrice ?? null };
  }
  if (filters.minBedrooms != null || filters.maxBedrooms != null) {
    apiFilters.bedrooms = { lowerBound: filters.minBedrooms ?? null, upperBound: filters.maxBedrooms ?? null };
  }
  if (filters.minBathrooms != null) {
    apiFilters.bathrooms = { lowerBound: filters.minBathrooms, upperBound: null };
  }

  const amenities = resolveAmenities(filters.amenities);
  if (amenities && amenities.length) apiFilters.amenities = amenities;

  if (filters.petsAllowed != null) apiFilters.petsAllowed = filters.petsAllowed;

  const client = new StreetEasyClient();
  const allNodes = [];
  let totalCount = 0;
  let page = 1;

  while (allNodes.length < maxListings) {
    const response = await client.searchRentals({
      sorting: { attribute: 'RECOMMENDED', direction: 'DESCENDING' },
      filters: apiFilters,
      perPage,
      page,
    });

    const { edges, totalCount: tc } = response.searchRentals;
    totalCount = tc;
    if (!edges.length) break;
    allNodes.push(...edges.map(e => e.node));
    if (allNodes.length >= totalCount) break;
    page++;
  }

  let listings = allNodes.slice(0, maxListings);
  if (filters.noFee === true) listings = listings.filter(l => l.noFee);

  // Client-side availability date filtering
  if (filters.availableAfter) {
    listings = listings.filter(l => l.availableAt && l.availableAt >= filters.availableAfter);
  }
  if (filters.availableBefore) {
    listings = listings.filter(l => l.availableAt && l.availableAt <= filters.availableBefore);
  }

  return {
    totalCount,
    listings: listings.map(formatListing),
  };
}

// ---------------------------------------------------------------------------
// Deduplication
// ---------------------------------------------------------------------------
const PRUNE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function getNewListings(listings, seen) {
  return listings.filter(l => !seen[l.id]);
}

function updateSeen(seen, listings) {
  const now = new Date().toISOString();
  const cutoff = Date.now() - PRUNE_MS;

  // Prune old entries
  for (const [id, ts] of Object.entries(seen)) {
    if (new Date(ts).getTime() < cutoff) delete seen[id];
  }

  // Add current
  for (const l of listings) {
    seen[l.id] = now;
  }
  return seen;
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------
async function sendEmail(newListings) {
  const to     = process.env.NOTIFY_EMAIL;
  const apiKey = process.env.RESEND_API_KEY;

  if (!to || !apiKey) {
    console.log('  Email not configured — skipping notification');
    return;
  }

  function fmtListing(l, i) {
    const fee   = l.noFee ? '✓ No fee' : 'Fee';
    const beds  = l.bedrooms === 0 ? 'Studio' : `${l.bedrooms}BR`;
    const baths = `${l.bathrooms}BA`;
    const sqft  = l.sqft ? ` · ${l.sqft} sqft` : '';
    const avail = l.availableAt ? ` · Available ${l.availableAt}` : '';
    const reason = l.aiReason ? `\n   → ${l.aiReason}` : '';
    return `${i + 1}. ${l.address} — ${l.neighborhood}\n   $${l.price.toLocaleString()} · ${beds}/${baths}${sqft} · ${fee}${avail}${reason}\n   ${l.url}`;
  }

  const mustSee   = newListings.filter(l => l.aiFlag === 'must-see');
  const important = newListings.filter(l => l.aiFlag === 'important');
  const rest      = newListings.filter(l => !l.aiFlag);

  const sections = [];
  if (mustSee.length)   sections.push(`⭐ MUST-SEE (${mustSee.length})\n\n${mustSee.map(fmtListing).join('\n\n')}`);
  if (important.length) sections.push(`✅ IMPORTANT (${important.length})\n\n${important.map((l, i) => fmtListing(l, mustSee.length + i)).join('\n\n')}`);
  if (rest.length)      sections.push(`${mustSee.length || important.length ? '─────────────────\n' : ''}${rest.map((l, i) => fmtListing(l, mustSee.length + important.length + i)).join('\n\n')}`);

  const flagSuffix = mustSee.length ? ` — ${mustSee.length} must-see` : important.length ? ` — ${important.length} important` : '';
  const subject = `🏠 ${newListings.length} new apartment${newListings.length === 1 ? '' : 's'}${flagSuffix}`;
  const text = `${subject}\n\n${sections.join('\n\n')}`;

  const https = require('https');
  const body  = JSON.stringify({ from: 'StreetEasy Monitor <onboarding@resend.dev>', to, subject, text });

  await new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'api.resend.com', path: '/emails', method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) resolve();
        else reject(new Error(`Resend error ${res.statusCode}: ${d}`));
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });

  console.log(`  Email sent to ${to}`);
}

function sendDesktopNotification(count, searchCount) {
  try {
    const notifier = require('node-notifier');
    notifier.notify({
      title: '🏠 StreetEasy Monitor',
      message: `${count} new listing${count === 1 ? '' : 's'} across ${searchCount} search${searchCount === 1 ? '' : 'es'}`,
      sound: true,
    });
  } catch {
    // node-notifier optional — ignore errors
  }
}

async function sendSlack(newListings) {
  const webhookUrl = process.env.SLACK_WEBHOOK_URL;
  if (!webhookUrl) return;

  const blocks = newListings.slice(0, 10).map(l => ({
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*<${l.url}|${l.address}>* — ${l.neighborhood}\n$${l.price.toLocaleString()} · ${l.bedrooms === 0 ? 'Studio' : `${l.bedrooms}BR`}/${l.bathrooms}BA${l.noFee ? ' · ✓ No fee' : ''}`,
    },
  }));

  const payload = {
    text: `🏠 ${newListings.length} new apartment${newListings.length === 1 ? '' : 's'} found`,
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: `🏠 ${newListings.length} new listings` } },
      ...blocks,
    ],
  };

  const https = require('https');
  const body  = JSON.stringify(payload);
  const url   = new URL(webhookUrl);

  await new Promise((resolve, reject) => {
    const req = https.request({ hostname: url.hostname, path: url.pathname + url.search, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } },
      res => { res.resume(); resolve(); }
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });

  console.log('  Slack notification sent');
}

// ---------------------------------------------------------------------------
// Core run
// ---------------------------------------------------------------------------
async function runOnce({ quiet = false } = {}) {
  ensureDataDir();

  const searches  = readJSON(SEARCHES_F, []).filter(s => s.enabled !== false);
  const seen      = readJSON(SEEN_F, {});
  const results   = readJSON(RESULTS_F, []);
  const timestamp = new Date().toISOString();
  const label     = `[${new Date().toLocaleString()}]`;

  if (!quiet) console.log(`${label} Running ${searches.length} search(es)...`);

  const allNew = [];

  for (const search of searches) {
    try {
      const { listings, totalCount } = await runSearch(search.filters);

      const newOnes = getNewListings(listings, seen);

      if (!quiet) {
        console.log(`  "${search.name}": ${totalCount} total, ${listings.length} fetched, ${newOnes.length} new`);
      }

      for (const listing of newOnes) {
        allNew.push({ ...listing, searchId: search.id, searchName: search.name, foundAt: timestamp });
      }

      updateSeen(seen, listings);
    } catch (err) {
      console.error(`  ERROR in "${search.name}": ${err.message}`);
    }
  }

  // Persist seen + results
  writeJSON(SEEN_F, seen);

  if (allNew.length > 0) {
    // Score new listings with AI before saving
    let scoredNew = allNew;
    try {
      scoredNew = await scoreListings(allNew);
      const mustSee  = scoredNew.filter(l => l.aiFlag === 'must-see').length;
      const important = scoredNew.filter(l => l.aiFlag === 'important').length;
      if (!quiet && (mustSee || important)) {
        console.log(`  AI scored: ${mustSee} must-see, ${important} important`);
      }
    } catch (e) {
      console.error('  Scoring error:', e.message);
    }

    const updated = [
      ...scoredNew,
      ...results.filter(r => !scoredNew.find(n => n.id === r.id)), // dedupe
    ].slice(0, 500); // cap file size
    writeJSON(RESULTS_F, updated);
  }

  if (!quiet) {
    console.log(`${label} Done. ${allNew.length} new listing(s) found.`);
  }

  // Notifications
  if (allNew.length > 0) {
    const scored = readJSON(RESULTS_F, []).filter(r => allNew.find(n => n.id === r.id));
    try { await sendEmail(scored.length ? scored : allNew); } catch (e) { console.error('  Email error:', e.message); }
    try { await sendSlack(allNew); } catch (e) { console.error('  Slack error:', e.message); }
    sendDesktopNotification(allNew.length, searches.length);
  }

  return { newCount: allNew.length, searchCount: searches.length, newListings: allNew, timestamp };
}

// ---------------------------------------------------------------------------
// Loop mode
// ---------------------------------------------------------------------------
async function runLoop(intervalMinutes) {
  const ms = intervalMinutes * 60 * 1000;
  console.log(`Monitor started. Running every ${intervalMinutes} minute(s). Press Ctrl+C to stop.`);

  while (true) {
    await runOnce();
    await new Promise(r => setTimeout(r, ms));
  }
}

// ---------------------------------------------------------------------------
// CLI entry point
// ---------------------------------------------------------------------------
if (require.main === module) {
  const args  = process.argv.slice(2);
  const loop  = args.includes('--loop');
  const iIdx  = args.indexOf('--interval');
  const interval = iIdx !== -1 ? parseInt(args[iIdx + 1], 10) : parseInt(process.env.MONITOR_INTERVAL || '60', 10);

  if (loop) {
    runLoop(interval).catch(err => { console.error(err); process.exit(1); });
  } else {
    runOnce().catch(err => { console.error(err); process.exit(1); });
  }
}

module.exports = { runOnce, runSearch, formatListing };
