'use strict';

const { Client } = require('@notionhq/client');

const DATABASE_ID = '26ea7ac86a8e43fc851135c660aeb15e';

function getNotionClient() {
  const token = process.env.NOTION_TOKEN;
  if (!token) {
    console.error(
      'Error: NOTION_TOKEN environment variable is not set.\n' +
      'Create an integration at https://www.notion.so/my-integrations,\n' +
      'then set it: export NOTION_TOKEN=secret_xxx'
    );
    process.exit(1);
  }
  return new Client({ auth: token });
}

function parseArgs() {
  const raw = process.argv[2];
  if (!raw) {
    console.error('Usage: node save.js \'<listing-json>\' [notes]');
    console.error('  listing-json: single listing object or array of listing objects from search.js');
    process.exit(1);
  }
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    console.error('Error: argument must be valid JSON (listing object or array)');
    process.exit(1);
  }
}

function buildPage(listing, notes) {
  const beds = listing.bedrooms === 0 ? 0 : listing.bedrooms;
  return {
    parent: { database_id: DATABASE_ID },
    properties: {
      Address: {
        title: [{ text: { content: listing.address || 'Unknown' } }],
      },
      Neighborhood: {
        rich_text: [{ text: { content: listing.neighborhood || '' } }],
      },
      Price: {
        number: listing.price ?? null,
      },
      Bedrooms: {
        number: beds,
      },
      Bathrooms: {
        rich_text: [{ text: { content: String(listing.bathrooms ?? '') } }],
      },
      Sqft: {
        number: listing.sqft ?? null,
      },
      'No Fee': {
        checkbox: listing.noFee === true,
      },
      Available: {
        rich_text: [{ text: { content: listing.availableAt || 'Now' } }],
      },
      Status: {
        select: { name: 'Interested' },
      },
      'Listing ID': {
        rich_text: [{ text: { content: String(listing.id || '') } }],
      },
      URL: {
        url: listing.url || null,
      },
      ...(notes ? {
        Notes: {
          rich_text: [{ text: { content: notes } }],
        },
      } : {}),
    },
  };
}

async function main() {
  const listings = parseArgs();
  const notes = process.argv[3] || '';
  const notion = getNotionClient();

  console.error(`Saving ${listings.length} listing(s) to Notion...`);

  const results = await Promise.all(
    listings.map(async (listing) => {
      try {
        const page = await notion.pages.create(buildPage(listing, notes));
        return { ok: true, address: listing.address, pageUrl: page.url };
      } catch (err) {
        return { ok: false, address: listing.address, error: err.message };
      }
    })
  );

  const saved = results.filter(r => r.ok);
  const failed = results.filter(r => !r.ok);

  saved.forEach(r => console.log(`✓ Saved: ${r.address}`));
  failed.forEach(r => console.error(`✗ Failed: ${r.address} — ${r.error}`));

  if (saved.length > 0) {
    console.log(`\nView your tracker: https://www.notion.so/26ea7ac86a8e43fc851135c660aeb15e`);
  }

  if (failed.length > 0) process.exit(1);
}

main();
