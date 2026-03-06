# StreetEasy Apartment Search

## Tools

- `node search.js '<json>'` — Search StreetEasy rentals. Pass a JSON string with filters.
- `node compare.js '<json>'` — Compare specific listings side by side. Pass a JSON array of listing IDs or URLs from search results.
- `node save.js '<json>' ['notes']` — Save one or more listings to the Notion Apartment Search tracker. Pass a single listing object or array of listing objects from search results. Optional second arg is a notes string.

## Notion Tracker

**Database:** https://www.notion.so/26ea7ac86a8e43fc851135c660aeb15e

**Requires:** `NOTION_TOKEN` environment variable set to a Notion integration token.
- Create one at https://www.notion.so/my-integrations
- Give it access to the "Apartment Search" database
- Add to shell: `export NOTION_TOKEN=secret_xxx`

**Columns saved:** Address, Neighborhood, Price, Bedrooms, Bathrooms, Sqft, No Fee, Available, Status (default: Interested), Listing ID, URL, Notes, Saved On (auto)

**Status options:** Interested → Visited → Applied → Passed

## Default Search Preferences

When the user doesn't specify, use these defaults:
- Rental status: ACTIVE (always)
- Areas: MANHATTAN, BROOKLYN (focus on neighborhoods with reasonable commute to Midtown)
- Max price: $4,000
- Min bedrooms: 1
- Preferred amenities: WASHER_DRYER, DISHWASHER
- No-fee preferred but not required

## search.js Filter Reference

All fields are optional. Pass as a JSON object:

```json
{
  "areas": ["MANHATTAN"],        // Array of area names (see Areas below)
  "maxPrice": 4000,              // Max monthly rent
  "minPrice": 1500,              // Min monthly rent
  "minBedrooms": 1,              // 0 = studio
  "maxBedrooms": 2,
  "minBathrooms": 1,
  "amenities": ["WASHER_DRYER"], // Array of amenity names (see Amenities below)
  "noFee": true,                 // Filter client-side for no-fee listings
  "petsAllowed": true,
  "perPage": 25,                 // Results per page (default 25)
  "page": 1
}
```

### Available Areas

**Boroughs:** MANHATTAN, BROOKLYN, QUEENS, BRONX, STATEN_ISLAND

**Manhattan neighborhoods:** WEST_VILLAGE, EAST_VILLAGE, CHELSEA, WEST_CHELSEA, GREENWICH_VILLAGE, SOHO, TRIBECA, LOWER_EAST_SIDE, CHINATOWN, NOHO, NOLITA, FLATIRON, NOMAD, GRAMERCY_PARK, STUYVESANT_TOWN_PCV, KIPS_BAY, MURRAY_HILL, TURTLE_BAY, SUTTON_PLACE, MIDTOWN, MIDTOWN_EAST, MIDTOWN_WEST, HELLS_KITCHEN, HUDSON_YARDS, UPPER_WEST_SIDE, LINCOLN_SQUARE, UPPER_EAST_SIDE, LENOX_HILL, YORKVILLE, CARNEGIE_HILL, CENTRAL_HARLEM, EAST_HARLEM, WASHINGTON_HEIGHTS, INWOOD, FINANCIAL_DISTRICT, BATTERY_PARK_CITY

**Brooklyn neighborhoods:** WILLIAMSBURG, EAST_WILLIAMSBURG, GREENPOINT, PARK_SLOPE, BOERUM_HILL, COBBLE_HILL, CARROLL_GARDENS, RED_HOOK, GOWANUS, DUMBO, BROOKLYN_HEIGHTS, DOWNTOWN_BROOKLYN, FORT_GREENE, CLINTON_HILL, BEDFORD_STUYVESANT, BUSHWICK, CROWN_HEIGHTS, PROSPECT_HEIGHTS, WINDSOR_TERRACE, SUNSET_PARK, BAY_RIDGE

**Queens neighborhoods:** ASTORIA, DITMARS_STEINWAY, LONG_ISLAND_CITY, HUNTERS_POINT, SUNNYSIDE, WOODSIDE, JACKSON_HEIGHTS, FOREST_HILLS, FLUSHING, REGO_PARK

### Available Amenities

WASHER_DRYER, DISHWASHER, CENTRAL_AC, FURNISHED, FIREPLACE, LOFT, DOORMAN, LAUNDRY, ELEVATOR, GYM, PARKING, POOL, SHARED_OUTDOOR_SPACE, PRIVATE_OUTDOOR_SPACE, STORAGE_SPACE, SMOKE_FREE, GUARANTORS_ACCEPTED, CITY_VIEW, PARK_VIEW, WATER_VIEW, SKYLINE_VIEW

## compare.js Usage

Pass a JSON array of listing IDs (from search results) or full StreetEasy URLs:

```bash
node compare.js '["12345678", "87654321"]'
node compare.js '["https://streeteasy.com/for-rent/listing/12345678"]'
```

## How to Respond

- Run the search script, then present results as a clean numbered table with: #, address, neighborhood, price, beds/baths, sqft, no-fee status
- Highlight no-fee listings (e.g., bold or ★)
- When asked to compare, run the compare script with the relevant listing IDs
- When asked to save a listing (e.g. "save #3", "save that one", "save the first two"), run save.js with the listing object(s) from the most recent search. Pass any user notes as the second argument.
- When asked about neighborhoods, give a brief note on vibe/commute
- If a search returns too many results (>50 total), ask the user to narrow down
- If a search returns nothing, suggest relaxing filters (drop amenities first, then raise price)
- Always show `totalCount` so the user knows how many matches exist beyond the current page

## Neighborhoods Worth Knowing

Good commute to Midtown + reasonable rent:

**Manhattan:**
- Hell's Kitchen (HELLS_KITCHEN) — walkable to Midtown, lively, A/C/E trains
- East Village (EAST_VILLAGE) — hip, lots of walkups, L/4/5/6 trains
- Upper East Side east of Lex (YORKVILLE) — quieter, cheaper UES, 4/5/6
- Murray Hill / Kips Bay — young professional, 6 train
- Stuyvesant Town (STUYVESANT_TOWN_PCV) — large complex, good value, L/4/5/6

**Brooklyn:**
- Williamsburg — L train to Manhattan, vibrant nightlife, pricier
- Greenpoint — quieter than Wburg, G train, increasingly popular
- Downtown Brooklyn — multiple trains (2/3/4/5/A/C/F/G/R), very convenient
- Boerum Hill — boutique feel, F/G/R trains
- Long Island City, Queens — E/M/7 trains, very fast to Midtown, newer buildings

**Queens:**
- Astoria — N/W trains, authentic neighborhood feel, great food
- Long Island City (LONG_ISLAND_CITY) — modern high-rises, 5-10 min to Midtown

## Monitor & Dashboard

- `node server.js` — Start dashboard + background monitor at http://localhost:3000
- `node monitor.js` — Run all saved searches once and exit
- `node monitor.js --loop --interval 60` — Loop mode (server.js does this automatically)

### Quick CLI Commands

Trigger a run: `curl -X POST http://localhost:3000/api/monitor/run`
Check status: `curl http://localhost:3000/api/monitor/status`

### Environment Variables (add to ~/.zshrc)

```
export NOTIFY_EMAIL=your@email.com
export SMTP_HOST=smtp.gmail.com
export SMTP_PORT=587
export SMTP_USER=your@gmail.com
export SMTP_PASS=your-app-password
export SLACK_WEBHOOK_URL=https://...   # optional
export PORT=3000
export MONITOR_INTERVAL=60
```
