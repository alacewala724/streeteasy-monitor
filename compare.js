'use strict';

const { StreetEasyClient } = require('streeteasy-api');

const BASE_URL = 'https://streeteasy.com';

function parseArgs() {
  const raw = process.argv[2];
  if (!raw) {
    console.error('Usage: node compare.js \'["<listing-id-or-url>", ...]\'');
    console.error('  Accepts listing IDs (numbers) or full streeteasy.com URLs or urlPath strings');
    process.exit(1);
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      console.error('Error: argument must be a non-empty JSON array');
      process.exit(1);
    }
    return parsed;
  } catch {
    console.error('Error: argument must be valid JSON array');
    process.exit(1);
  }
}

// Extract numeric listing ID from a URL string or return as-is if already an ID
function extractId(input) {
  const str = String(input).trim();
  // Full URL like https://streeteasy.com/for-rent/listing/12345678
  // or path like /for-rent/listing/12345678
  const match = str.match(/\/(\d+)(?:[?#].*)?$/);
  if (match) return match[1];
  // Maybe it's just a numeric ID already
  if (/^\d+$/.test(str)) return str;
  console.error(`Warning: could not extract listing ID from "${input}"`);
  return null;
}

function pad(str, len) {
  const s = String(str ?? '—');
  return s.length >= len ? s.substring(0, len) : s + ' '.repeat(len - s.length);
}

function formatPrice(price) {
  return price != null ? `$${price.toLocaleString()}` : '—';
}

function formatBeds(count) {
  if (count === 0) return 'Studio';
  return `${count} BR`;
}

function formatBaths(full, half) {
  const total = full + (half > 0 ? 0.5 : 0);
  return `${total} BA`;
}

function formatSqft(size) {
  return size != null ? `${size.toLocaleString()} sqft` : '—';
}

async function main() {
  const inputs = parseArgs();

  const ids = inputs.map(extractId).filter(Boolean);
  if (ids.length === 0) {
    console.error('No valid listing IDs found.');
    process.exit(1);
  }

  const client = new StreetEasyClient();

  console.error(`Fetching details for ${ids.length} listing(s)...`);

  const results = await Promise.all(
    ids.map(async (id) => {
      try {
        return await client.getRentalListingDetails(id);
      } catch (err) {
        console.error(`Failed to fetch listing ${id}: ${err.message}`);
        return null;
      }
    })
  );

  const valid = results.filter(Boolean);
  if (valid.length === 0) {
    console.error('No listings could be fetched.');
    process.exit(1);
  }

  // Build comparison data
  const rows = valid.map((res) => {
    const listing = res.rentalByListingId;
    const building = res.buildingByRentalListingId;
    const details = listing.propertyDetails;
    const pricing = listing.pricing;
    const amenitiesList = [
      ...(details?.amenities?.list ?? []),
      ...(details?.features?.list ?? []),
    ];

    const address = details?.address
      ? `${details.address.street}${details.address.unit ? ' #' + details.address.unit : ''}`
      : '—';

    return {
      id: listing.id,
      address,
      neighborhood: building?.area?.name ?? '—',
      price: pricing?.price,
      netEffective: pricing?.monthsFree
        ? Math.round(pricing.price * (12 - pricing.monthsFree) / 12)
        : null,
      beds: details?.bedroomCount ?? 0,
      fullBaths: details?.fullBathroomCount ?? 0,
      halfBaths: details?.halfBathroomCount ?? 0,
      sqft: details?.livingAreaSize,
      noFee: pricing?.noFee ?? false,
      monthsFree: pricing?.monthsFree,
      availableAt: listing.availableAt ?? 'Now',
      amenities: amenitiesList.slice(0, 5),
      url: `${BASE_URL}/nyc/for-rent/listing/${listing.id}`,
    };
  });

  // --- Markdown Table ---
  const COL = 22;
  const labelCol = 18;

  const header = ['Field', ...rows.map(r => r.address)];
  const sep = ['-'.repeat(labelCol), ...rows.map(() => '-'.repeat(COL))];

  function row(label, ...values) {
    return `| ${pad(label, labelCol)} | ${values.map(v => pad(v, COL)).join(' | ')} |`;
  }

  const lines = [
    row(...header),
    row(...sep),
    row('Neighborhood', ...rows.map(r => r.neighborhood)),
    row('Price', ...rows.map(r => formatPrice(r.price))),
    row('Net Effective', ...rows.map(r => r.netEffective ? formatPrice(r.netEffective) : '—')),
    row('Beds / Baths', ...rows.map(r => `${formatBeds(r.beds)} / ${formatBaths(r.fullBaths, r.halfBaths)}`)),
    row('Sqft', ...rows.map(r => formatSqft(r.sqft))),
    row('No Fee', ...rows.map(r => r.noFee ? '✓ No fee' : '✗ Fee')),
    row('Months Free', ...rows.map(r => r.monthsFree ? `${r.monthsFree} mo free` : '—')),
    row('Available', ...rows.map(r => r.availableAt)),
    row('Top Amenities', ...rows.map(r => r.amenities.length ? r.amenities[0] : '—')),
    ...Array.from({ length: 4 }, (_, i) =>
      row('', ...rows.map(r => r.amenities[i + 1] ?? ''))
    ),
  ];

  console.log('\n## Listing Comparison\n');
  console.log(lines.join('\n'));
  console.log('');

  // Print URLs separately so they aren't truncated
  console.log('### Links\n');
  rows.forEach((r, i) => {
    console.log(`${i + 1}. **${r.address}** — ${r.url}`);
  });
  console.log('');
}

main();
