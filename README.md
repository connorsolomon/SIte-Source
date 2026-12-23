# Site Source

A free prospecting map for Florida commercial real estate. Live at https://connorsolomon.github.io/SIte-Source/

It pulls public data straight from government servers and from its own index of the state tax roll. No database, no logins, nothing to pay for.

![Site Source screenshot](docs/screenshot.png)

## Pages

1. `index.html` is the landing page with a search box and example searches.
2. `map.html` is the app. `map.html?q=...` runs a search on load. `map.html?county=Polk` opens a county.

## What the map does

1. **Satellite first.** Esri imagery with roads and labels. Clean imagery, streets and dark maps are one click away.
2. **Search bar.** An address jumps to the parcel. A request like `industrial 10k to 40k SF within 5 miles of Lakeland`, `20 to 100 acres land in Polk County`, `warehouse owned 20 years out of state near MCO` or `industrial comps within 5 miles of Doral` sets the filters and runs.
3. **Search area.** Map view, a radius around a pin, or a whole county. Right click to drop the pin.
4. **Filters that update as you type.** Property type with live counts, building SF, acres, year built, building coverage (find excess land), just value, last sale year, arm's length sales only, hold time, owner type (company, individual, trust or estate, government), out of state, absentee, owner portfolio size, owner name, ZIP codes and prospect score.
5. **Results dashboard.** Count, SF, acres, median value per SF, recent sale price per SF, type mix and a size histogram you can click to filter. Sort by score, size, acres, value, hold time, latest sale or sale price per SF. Export CSV.
6. **Prospect score, 0 to 100.** Long hold, no recorded sale, out of state or absentee owner, trust or estate, individual owner, older building, excess land and big gains since purchase. Large portfolio owners score lower. Each card shows the reasons.
7. **Parcel card.**
   1. Values, sales with price per SF and per acre, coverage and land value per acre
   2. Owner, mailing address, signals and every other Florida parcel under the same owner name with total SF and value
   3. Location: nearest interchange and exit, truck counts on the nearest road, rail distance and owner, transmission line distance and voltage, FDOT freight intensive areas, Opportunity Zones and funded FDOT road projects within a mile
   4. Site checks: wetland acres and buildable acres, SWFWMD permits, DEP cleanup sites, brownfields, storage tanks, Hillsborough zoning, future land use and competitive sites
   5. Links to Google Maps, Street View, Sunbiz, the county appraiser and the Clerk
   6. Find similar nearby, which runs a 3 mile search for the same type and size
8. **Layers.** Parcel lines, zoning, future land use, competitive sites, redevelopment areas, ERP permits, variances, wetlands, flood zones, mitigation banks, cleanup sites, brownfields, tanks, traffic counts, truck counts, rail, interchanges, freight areas, intermodal logistics centers, seaports, freight terminals, truck parking, planned road projects, Opportunity Zones and transmission lines.
9. **Saved prospects** with status and notes in your browser, exported to CSV.

## The Florida index

`tools/build_fl_dor.py` downloads each county's final tax roll (NAL) and parcel map (PIN) from the Florida Department of Revenue data portal, keeps every non residential parcel (DOR use codes 10 to 99), adds its center point and writes one file per county to `data/fl/<county number>.json`. All 67 counties build in about 12 minutes. `tools/make_counties.py` writes `data/fl/counties.json` with each county's count and bounds. The map loads a county file once, then filters it in the browser in milliseconds.

```bash
pip install pyshp pyproj
python3 tools/build_fl_dor.py
python3 tools/make_counties.py
```

Counties without a file fall back to live searches. Hillsborough and the 15 SWFWMD counties stay fast that way. Others take 10 to 40 seconds.

## Data sources

| Data | Source |
|---|---|
| Parcels, owners, values, sales | Florida DOR 2026 tax roll, Hillsborough County Property Appraiser, 15 county appraisers via SWFWMD |
| Wetlands | US Fish and Wildlife National Wetlands Inventory |
| Wetland and stormwater permits | Southwest Florida Water Management District |
| Cleanup sites, brownfields, tanks, mitigation banks | Florida DEP |
| Interchanges, traffic and truck counts, freight areas, intermodal centers, seaports, freight terminals, truck parking, work program | FDOT |
| Rail lines | FRA North American Rail Network |
| Transmission lines | HIFLD |
| Opportunity Zones | HUD |
| Flood zones | FEMA NFHL, map layer only |
| Zoning and future land use | Hillsborough, Tampa, Plant City, Pinellas, St. Petersburg, Manatee, Sarasota County, Sarasota, Venice, North Port. Appraiser zoning codes for the other SWFWMD counties |
| Competitive sites, variances | Hillsborough County |
| Flood zones and base flood elevation | FEMA NFHL, checked on every card |
| Sewer or septic | DEP Florida Water Management Inventory, checked on every card |
| Businesses inside each building | FMCSA carriers and EPA facilities matched by address, tools/build_occupants.py |
| Deeds, mortgages, liens, lis pendens, judgments, construction notices | Hillsborough Clerk daily index, updated daily by .github/workflows/clerk.yml |
| State road driveway and drainage permits | FDOT One Stop Permitting, statewide, tools/build_permits.py |
| New commercial building permits, about 1995 to 2021 | Hillsborough PermitsPlus, tools/build_permits.py |
| Address search | Esri World Geocoder |

All endpoints live in `js/config.js`.

## Run it on your computer

Plain HTML, CSS and JavaScript with no build step.

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Roadmap

1. Sunbiz bulk data: the people behind LLC owners
2. Current building permits for Tampa, Orlando, Jacksonville and Miami
3. Clerk records for more counties
4. Other water districts (SJRWMD, SFWMD) and FEMA flood checks through a free relay
5. Zoning for more counties
6. Other states, starting where statewide parcels are free

## Notes

1. Public data has errors and lags. The statewide roll updates once a year. Verify anything that matters with the source.
2. NWI wetlands are a planning guide, not a jurisdictional line.
3. The prospect score is a sorting aid built from public signals, not a prediction.
4. Lease rates and terms are not public. Bring those from your own comps.
