# Site Source

A free prospecting map for commercial real estate. It pulls live public data straight from government servers, so it costs nothing to run and has no database to maintain.

![Site Source screenshot](docs/screenshot.png)

## What it does today

1. **Search bar.** Type an address to jump to the parcel. Type a request like `industrial 5,000 to 25,000 SF within 3 miles of 5606 N 50th St Tampa` or `5 acres within 2 miles of Plant City` and it sets the filters and runs the search.
2. **Filters.** Property type, building SF, land acres, year built, owner type (company, individual, out of state), hold time and owner name. Search what's on screen or a 1, 3, 5 or 10 mile ring around a pin. Right click the map to drop a pin.
3. **Parcel card.** Click any parcel in Florida for the owner, mailing address, use, building SF, acres, year built, values, last sale and owner signals. It links to Google Maps, Street View, Sunbiz, HCPA and the Clerk.
4. **Site checks** run on every parcel:
   1. Wetland acres on the parcel and estimated buildable acres (National Wetlands Inventory)
   2. SWFWMD wetland and stormwater permits (ERP), including pending ones
   3. DEP contamination cleanup sites within a quarter mile
   4. Brownfield areas
   5. Registered storage tanks within 500 feet
   6. Hillsborough zoning, future land use and competitive sites
5. **Layers.** Parcel lines, zoning, future land use, competitive sites, redevelopment areas, ERP permits, county variances and special uses, wetlands, FEMA flood zones, mitigation banks, cleanup sites, brownfields, storage tanks, FDOT traffic counts and rail lines with owners. Click the map to read any layer at that spot.
6. **Saved prospects** with status and notes, kept in your browser, exported to CSV.
7. **CSV export** of any search.

## Data sources

| Data | Source | Coverage | Speed |
|---|---|---|---|
| Parcels, owners, values, sales | Hillsborough County property appraiser | Hillsborough | About 1 second |
| Parcels, owners, values, appraiser links | County appraisers via SWFWMD | Pinellas, Pasco, Polk, Manatee, Sarasota, Citrus, Hernando, Charlotte, DeSoto, Hardee, Highlands, Lake, Levy, Marion, Sumter | About 1 to 2 seconds. Sales fill in from the statewide roll |
| Parcels, owners, values, sales | Florida DOR 2025 tax roll (DEP copy) | All of Florida | Click 3 to 4 s, search 10 to 40 s |
| Wetlands | US Fish and Wildlife NWI | US | Fast |
| ERP permits | Southwest Florida Water Management District | 16 counties | Fast, 6 AM to 10 PM |
| Cleanup sites, brownfields, tanks, mitigation banks | Florida DEP | Florida | Fast |
| Zoning, future land use, competitive sites, permits | Hillsborough County | Hillsborough | Fast |
| Flood zones | FEMA NFHL | US | Map layer only |
| Traffic counts | FDOT | Florida | Fast |
| Rail lines | FRA North American Rail Network | US | Fast |
| Address search | Esri World Geocoder | US | Fast |

All endpoints live in `js/config.js`. Adding a county or a layer means adding an entry there.

## Run it on your computer

It's plain HTML, CSS and JavaScript with no build step. Serve the folder with any static server:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Put it online for free

This repo is private. GitHub Pages only works on private repos with a paid GitHub plan, so use one of these:

1. **Cloudflare Pages** (free, works with private repos). Sign in at dash.cloudflare.com, open Workers and Pages, create a Pages project, connect this repo, leave the build command empty and set the output folder to `/`. Every push to `main` redeploys.
2. **GitHub Pages.** Make the repo public, then turn on Pages under Settings with the `main` branch.

## Roadmap

1. Fast parcel search for Pinellas, Pasco, Polk and Manatee from their own property appraiser servers
2. Our own statewide parcel index so the rest of Florida searches in about a second
3. Hillsborough Clerk daily filings: lis pendens, mortgages and deeds matched to parcels
4. Sunbiz bulk data: the people behind LLC owners
5. FMCSA motor carriers mapped by address, for IOS and truck terminal tenants
6. Building permits for Tampa and Hillsborough
7. Other water districts (SJRWMD, SFWMD) and FEMA flood checks through a free relay
8. Motivation score on every parcel (hold time, out of state, entity, loan and lawsuit signals)
9. Other states, starting where statewide parcels are free

## Notes

1. Public data has errors and lags. The statewide roll updates once a year. Verify anything that matters with the source.
2. NWI wetlands are a planning guide, not a jurisdictional line.
3. Lease rates and terms are not public. Bring those from your own comps.
