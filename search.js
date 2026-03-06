'use strict';

const { StreetEasyClient } = require('streeteasy-api');
const { Areas, Amenities } = require('streeteasy-api/dist/constants');

const BASE_URL = 'https://streeteasy.com';

function parseArgs() {
  const raw = process.argv[2];
  if (!raw) {
    console.error('Usage: node search.js \'{"areas": ["MANHATTAN"], "maxPrice": 3500}\'');
    process.exit(1);
  }
  try {
    return JSON.parse(raw);
  } catch {
    console.error('Error: argument must be valid JSON');
    process.exit(1);
  }
}

function resolveAreas(areaNames) {
  if (!areaNames || areaNames.length === 0) return undefined;
  return areaNames.map(name => {
    const code = Areas[name];
    if (code === undefined) {
      console.error(`Warning: unknown area "${name}" — skipping`);
      return null;
    }
    return code;
  }).filter(x => x !== null);
}

function resolveAmenities(amenityNames) {
  if (!amenityNames || amenityNames.length === 0) return undefined;
  return amenityNames.map(name => {
    const val = Amenities[name];
    if (!val) {
      console.error(`Warning: unknown amenity "${name}" — skipping`);
      return null;
    }
    return val;
  }).filter(x => x !== null);
}

function formatListing(listing) {
  const unit = listing.unit ? ` #${listing.unit}` : '';
  return {
    id: listing.id,
    address: `${listing.street}${unit}`,
    neighborhood: listing.areaName,
    price: listing.price,
    bedrooms: listing.bedroomCount,
    bathrooms: listing.fullBathroomCount + (listing.halfBathroomCount > 0 ? `.5` : ''),
    sqft: listing.livingAreaSize || null,
    noFee: listing.noFee,
    availableAt: listing.availableAt ?? 'Available now',
    monthsFree: listing.monthsFree ?? null,
    url: `${BASE_URL}${listing.urlPath}`,
  };
}

async function main() {
  const args = parseArgs();

  const {
    areas,
    maxPrice,
    minPrice,
    minBedrooms,
    maxBedrooms,
    minBathrooms,
    amenities,
    noFee,
    petsAllowed,
    perPage = 25,
    page = 1,
  } = args;

  const filters = {
    rentalStatus: 'ACTIVE',
  };

  const resolvedAreas = resolveAreas(areas);
  if (resolvedAreas && resolvedAreas.length > 0) {
    filters.areas = resolvedAreas;
  }

  if (maxPrice != null || minPrice != null) {
    filters.price = {
      lowerBound: minPrice ?? null,
      upperBound: maxPrice ?? null,
    };
  }

  if (minBedrooms != null || maxBedrooms != null) {
    filters.bedrooms = {
      lowerBound: minBedrooms ?? null,
      upperBound: maxBedrooms ?? null,
    };
  }

  if (minBathrooms != null) {
    filters.bathrooms = {
      lowerBound: minBathrooms,
      upperBound: null,
    };
  }

  const resolvedAmenities = resolveAmenities(amenities);
  if (resolvedAmenities && resolvedAmenities.length > 0) {
    filters.amenities = resolvedAmenities;
  }

  if (petsAllowed != null) {
    filters.petsAllowed = petsAllowed;
  }

  const client = new StreetEasyClient();

  try {
    const response = await client.searchRentals({
      sorting: { attribute: 'RECOMMENDED', direction: 'DESCENDING' },
      filters,
      perPage,
      page,
    });

    let listings = response.searchRentals.edges.map(edge => edge.node);

    // noFee filter is not available in the API — apply client-side
    if (noFee === true) {
      listings = listings.filter(l => l.noFee === true);
    }

    const formatted = listings.map(formatListing);

    const output = {
      totalCount: response.searchRentals.totalCount,
      returnedCount: formatted.length,
      page,
      perPage,
      listings: formatted,
    };

    console.log(JSON.stringify(output, null, 2));
  } catch (err) {
    console.error('Search failed:', err.message);
    process.exit(1);
  }
}

main();
