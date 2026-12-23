// Data sources, layers and code tables. Every endpoint here is a free public government service.
(function () {
  const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  const HC = 'https://maps.hillsboroughcounty.org/arcgis/rest/services/';
  const DEP = 'https://ca.dep.state.fl.us/arcgis/rest/services/OpenData/';
  // Zoning and future land use, one entry per government that publishes it. Cities sit before their county so the city answer wins.
  // b: [west, south, east, north]. zon and flu: [layer id, code field, description field].
  const PIN = 'https://egis.pinellas.gov/gis/rest/services/Accela/AccelaReference/MapServer';
  const MAN = 'https://www.mymanatee.org/gisits/rest/services/opendata/Planning/MapServer';
  const SPT = 'https://egis.stpete.org/arcgis/rest/services/ServicesDOTS/Zoning/MapServer';
  const SRQ = 'https://ags3.scgov.net/server/rest/services/Hosted/';
  const SRQB = [-82.6361, 26.9465, -82.0594, 27.3885];
  const ZSRC = [
    { name: 'City of Tampa', url: 'https://arcgis.tampagov.net/arcgis/rest/services/OpenData/Planning/MapServer', b: [-82.66, 27.83, -82.39, 28.17], zon: [28, 'ZONECLASS', 'ZONEDESC'] },
    { name: 'Plant City', url: 'https://gis.tpcmaps.org/arcgis/rest/services/Rezoning/Zoning/MapServer', b: [-82.19, 27.96, -82.05, 28.07], zon: [2, 'PCZONING'] },
    { name: 'City of Sarasota', url: SRQ + 'CitySarasotaZoning/FeatureServer', b: [-82.59, 27.27, -82.47, 27.40], zon: [0, 'zoningcode', 'zoningdescription'], fs: 1 },
    { name: 'Venice', url: SRQ + 'CityVeniceZoning/FeatureServer', b: [-82.48, 27.03, -82.36, 27.16], zon: [0, 'zoningcode', 'zoningdescription'], fs: 1 },
    { name: 'North Port', url: SRQ + 'CityNorthPortZoning/FeatureServer', b: [-82.33, 26.97, -82.04, 27.14], zon: [0, 'zoningcode', 'zoningdescription'], fs: 1 },
    { name: 'Sarasota County', url: SRQ + 'CountyZoning/FeatureServer', b: SRQB, zon: [0, 'zoningcode', 'zoningdesignation'], fs: 1 },
    { name: 'Sarasota County and cities', url: SRQ + 'FutureLandUse/FeatureServer', b: SRQB, flu: [0, 'flucode', 'fludesignation'], fs: 1 },
    { name: 'St. Petersburg', url: SPT, b: [-82.76, 27.69, -82.58, 27.92], zon: [0, 'ZONECLASS', 'ZONEDESC'], flu: [2, 'LANDUSECODE'] },
    { name: 'Hillsborough County', url: HC + 'DSD_Viewer_Services/DSD_Viewer_Zoning_Regulatory/MapServer', b: [-82.6477, 27.6468, -82.0566, 28.1709], zon: [0, 'NZONE', 'NZONE_DESC'], show: 'show:1' },
    { name: 'Hillsborough County', url: HC + 'DSD_Viewer_Services/DSD_Viewer_Planning/MapServer', b: [-82.6477, 27.6468, -82.0566, 28.1709], flu: [1, 'FLUE', 'FLU_DESC'] },
    { name: 'Pinellas County', url: PIN, b: [-82.8507, 27.665, -82.5943, 28.1728], zon: [2, 'ZONEDESC'], flu: [1, 'LANDUSECODE'] },
    { name: 'Manatee County', url: MAN, b: [-82.7393, 27.2153, -82.0584, 27.6458], zon: [0, 'ZONELABEL', 'NAME'], flu: [1, 'FLULABEL', 'FLUTYPE'] }
  ];
  const multi = k => ZSRC.filter(s => s[k]).map(s => ({ name: s.name, url: s.url, b: s.b, fs: s.fs, field: s[k][1], layers: k === 'zon' && s.show ? s.show : 'show:' + s[k][0], identify: s[k][0] }));
  const FDOT = 'https://gis.fdot.gov/arcgis/rest/services/';
  const SWF = 'https://www25.swfwmd.state.fl.us/arcgis11/rest/services/prjFLPermitPortal/EPermitERP/MapServer';
  const NWI = 'https://fwspublicservices.wim.usgs.gov/wetlandsmapservice/rest/services/Wetlands/MapServer';

  window.CFG = {
    start: { center: [27.96, -82.42], zoom: 11 },
    geocode: 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer',

    basemaps: {
      satellite: { name: 'Satellite', url: ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', labels: ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', roads: ESRI + 'Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}' },
      imagery: { name: 'Clean imagery', url: ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}' },
      streets: { name: 'Streets', url: ESRI + 'World_Street_Map/MapServer/tile/{z}/{y}/{x}' },
      dark: { name: 'Dark', url: ESRI + 'Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', labels: ESRI + 'Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}' }
    },

    // Our own index of every non residential Florida parcel, built from the DOR roll by tools/build_fl_index.py.
    index: 'data/fl/',
    recCounties: [39],
    liveCounties: ['Hillsborough', 'Charlotte', 'Citrus', 'DeSoto', 'Hardee', 'Hernando', 'Highlands', 'Lake', 'Levy', 'Manatee', 'Marion', 'Pasco', 'Pinellas', 'Polk', 'Sarasota', 'Sumter'],

    // Parcel sources. Hillsborough answers in under a second. The statewide roll covers every county but is slower.
    parcels: {
      hc: {
        name: 'Hillsborough County Property Appraiser',
        url: HC + 'InfoLayers/HC_ParcelsPublic/FeatureServer/0',
        map: HC + 'InfoLayers/HC_ParcelsPublic/MapServer',
        bbox: [-82.66, 27.56, -82.05, 28.18],
        max: 1000
      },
      // One water district service holds each county property appraiser's parcels, refreshed yearly.
      swf: {
        name: 'County property appraiser data via SWFWMD',
        url: 'https://www25.swfwmd.state.fl.us/arcgis12/rest/services/BaseVector/parcel_search/MapServer',
        layers: { 'Charlotte': 1, 'Citrus': 2, 'DeSoto': 3, 'Hardee': 4, 'Hernando': 5, 'Highlands': 6, 'Lake': 8, 'Levy': 9, 'Manatee': 10, 'Marion': 11, 'Pasco': 12, 'Pinellas': 13, 'Polk': 14, 'Sarasota': 15, 'Sumter': 16 },
        withSales: ['Pasco'],
        max: 1000
      },
      fl: {
        name: 'Florida DOR statewide tax roll (2025)',
        url: 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0',
        max: 2000
      }
    },

    // Map overlays. type "img" draws the server's own map image. type "vec" draws lines we style ourselves.
    overlays: [
      { id: 'flparcels', group: 'Parcels', name: 'Parcel lines (all Florida)', type: 'vec', geom: 'poly', fill: 0, url: 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0', minZoom: 16, fields: 'PARCEL_ID', color: '#ffffff', weight: 1, opacity: .75, interactive: false, on: true, label: () => '' },
      { id: 'parcels', group: 'Parcels', name: 'Parcel lines (Hillsborough)', type: 'img', url: HC + 'InfoLayers/HC_ParcelsPublic/MapServer', layers: 'show:0', minZoom: 15, dynamic: [{ id: 0, source: { type: 'mapLayer', mapLayerId: 0 }, drawingInfo: { renderer: { type: 'simple', symbol: { type: 'esriSFS', style: 'esriSFSNull', outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [255, 255, 255, 190], width: 0.8 } } } } }] },
      { id: 'swfparcels', group: 'Parcels', name: 'Parcel lines (Pinellas, Pasco, Polk and 13 more counties)', type: 'img', url: 'https://www25.swfwmd.state.fl.us/arcgis12/rest/services/BaseVector/parcel_search/MapServer', layers: 'show:1,2,3,4,5,6,8,9,10,11,12,13,14,15,16', minZoom: 15, dynamic: [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16].map(i => ({ id: i, source: { type: 'mapLayer', mapLayerId: i }, drawingInfo: { renderer: { type: 'simple', symbol: { type: 'esriSFS', style: 'esriSFSNull', outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [255, 255, 255, 190], width: 0.8 } } } } })) },
      { id: 'compsites', group: 'Planning', name: 'Competitive sites (Hillsborough)', type: 'img', url: HC + 'DSD_Viewer_Services/DSD_Viewer_Zoning_Regulatory/MapServer', layers: 'show:24', minZoom: 9, opacity: 0.75, identify: 24 },
      { id: 'zoning', group: 'Planning', name: 'Zoning (Tampa Bay counties and cities)', type: 'multi', parts: multi('zon'), minZoom: 13, opacity: 0.55 },
      { id: 'flu', group: 'Planning', name: 'Future land use (Tampa Bay counties and cities)', type: 'multi', parts: multi('flu'), minZoom: 12, opacity: 0.5 },
      { id: 'redev', group: 'Planning', name: 'Redevelopment areas (Hillsborough)', type: 'img', url: HC + 'DSD_Viewer_Services/DSD_Viewer_Zoning_Regulatory/MapServer', layers: 'show:25', minZoom: 9, opacity: 0.6, identify: 25 },
      { id: 'erp', group: 'Permits', name: 'Wetland and stormwater permits (SWFWMD ERP)', type: 'img', url: SWF, layers: 'show:1,2', minZoom: 12, opacity: 0.8, identify: [1, 2] },
      { id: 'cntyperm', group: 'Permits', name: 'Variances, special and conditional uses (Hillsborough)', type: 'img', url: HC + 'DSD_Viewer_Services/DSD_Viewer_Zoning_Regulatory/MapServer', layers: 'show:12,14,16,22,23', minZoom: 12, identify: [23, 22, 16, 14, 12] },
      { id: 'wetlands', group: 'Environment', name: 'Wetlands (National Wetlands Inventory)', type: 'img', url: NWI, layers: 'show:0', minZoom: 12, opacity: 0.65, identify: 0 },
      { id: 'flood', group: 'Environment', name: 'FEMA flood zones', type: 'img', url: 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer', layers: 'show:28', minZoom: 13, opacity: 0.55 },
      { id: 'mitbank', group: 'Environment', name: 'Mitigation banks (DEP)', type: 'img', url: DEP + 'MITIGATION_BANKS/MapServer', layers: 'show:0', minZoom: 7, opacity: 0.7, identify: 0 },
      { id: 'cleanup', group: 'Environment', name: 'Contamination cleanup sites (DEP)', type: 'img', url: DEP + 'CLEANUP_SP/MapServer', layers: 'show:0', minZoom: 11, identify: 0 },
      { id: 'brown', group: 'Environment', name: 'Brownfields (DEP)', type: 'img', url: DEP + 'BROWNFIELD_AREAS/MapServer', layers: 'show:0,1', minZoom: 9, opacity: 0.7, identify: [1, 0] },
      { id: 'tanks', group: 'Environment', name: 'Storage tank facilities (DEP)', type: 'img', url: DEP + 'DWM_STCM/MapServer', layers: 'show:1', minZoom: 13, identify: 1 },
      { id: 'sink', group: 'Environment', name: 'Sinkhole reports (Florida Geological Survey)', type: 'img', url: DEP + 'FGS_SUBSIDENCE/MapServer', layers: 'show:0', minZoom: 10, identify: 0 },
      { id: 'cons', group: 'Environment', name: 'Conservation and state owned land (DEP)', type: 'img', url: DEP + 'STATE_OWNED_LANDS/MapServer', layers: 'show:0,1,2', minZoom: 9, opacity: 0.5, identify: [2, 1, 0] },
      { id: 'lulc', group: 'Planning', name: 'Existing land use and cover, statewide (DEP, 2004 to 2013)', type: 'img', url: DEP + 'STATEWIDE_LU_2004_2013/MapServer', layers: 'show:3', minZoom: 12, opacity: 0.5, identify: 3 },
      { id: 'surplus', group: 'Growth', name: 'FDOT surplus land for sale', type: 'img', url: FDOT + 'RWMS_SURPLUS/MapServer', layers: 'show:1', minZoom: 7, identify: 1 },
      { id: 'constr', group: 'Growth', name: 'Active road construction (FDOT)', type: 'img', url: FDOT + 'Active_Construction_Projects/MapServer', layers: 'show:1', minZoom: 9, identify: 1 },
      { id: 'sewer', group: 'Utilities', name: 'Sewer or septic by parcel (DEP)', type: 'img', url: DEP + 'SEPTIC_SYSTEMS/MapServer', layers: 'show:0', minZoom: 15, identify: 0 },
      { id: 'aadt', group: 'Logistics', name: 'Traffic counts (FDOT AADT)', type: 'vec', url: 'https://services1.arcgis.com/O1JpcwDW8sjYuddV/ArcGIS/rest/services/Annual_Average_Daily_Traffic_TDA/FeatureServer/0', minZoom: 12, fields: 'AADT,ROADWAY,DESC_FRM,DESC_TO,YEAR_', color: '#e8833a', label: p => p.AADT ? Number(p.AADT).toLocaleString() + ' cars/day' : '' },
      { id: 'rail', group: 'Logistics', name: 'Rail lines (FRA)', type: 'vec', url: 'https://services.arcgis.com/xOi1kZaI0eWDREZv/ArcGIS/rest/services/NTAD_North_American_Rail_Network_Lines/FeatureServer/0', minZoom: 10, fields: 'RROWNER1,TRKRGHTS1,TRKRGHTS2,YARDNAME,SUBDIV,TRACKS,NET', color: '#5b3a29', dash: '6 4', label: p => [p.RROWNER1, p.YARDNAME].filter(Boolean).join(' · ') },
      { id: 'interchg', group: 'Logistics', name: 'Interstate and highway interchanges (FDOT)', type: 'vec', geom: 'point', url: 'https://services1.arcgis.com/O1JpcwDW8sjYuddV/ArcGIS/rest/services/FDOT_Interchanges/FeatureServer/0', minZoom: 8, fields: 'ROADWAY,EXIT_NO,INTERCHG_T', color: '#ffd23f', label: p => 'Interchange' + (p.EXIT_NO ? ' · Exit ' + p.EXIT_NO : '') + (p.ROADWAY ? ' · Roadway ' + p.ROADWAY : '') },
      { id: 'truck', group: 'Logistics', name: 'Truck traffic counts (FDOT)', type: 'vec', url: 'https://services1.arcgis.com/O1JpcwDW8sjYuddV/ArcGIS/rest/services/Truck_Volume_TDA/FeatureServer/0', minZoom: 11, fields: 'TruckAADT,AADT,TFCTR,DESC_FRM,DESC_TO,YEAR_', color: '#ff5d8f', label: p => p.TruckAADT ? Number(p.TruckAADT).toLocaleString() + ' trucks/day' + (p.AADT ? ' of ' + Number(p.AADT).toLocaleString() : '') : '' },
      { id: 'freight', group: 'Logistics', name: 'Freight intensive areas (FDOT)', type: 'vec', geom: 'poly', url: 'https://services1.arcgis.com/O1JpcwDW8sjYuddV/ArcGIS/rest/services/Freight_Activity_Areas/FeatureServer/0', minZoom: 7, fields: 'DESCRIPT,Employment,Wages,TLA', color: '#ff9f1c', label: p => [p.DESCRIPT, p.Employment ? Number(p.Employment).toLocaleString() + ' freight jobs' : ''].filter(Boolean).join(' · ') },
      { id: 'ilc', group: 'Logistics', name: 'Intermodal logistics centers (FDOT)', type: 'vec', geom: 'point', url: 'https://services1.arcgis.com/O1JpcwDW8sjYuddV/ArcGIS/rest/services/IntermodalLogisticsCenter/FeatureServer/0', minZoom: 6, fields: '*', color: '#00d1ff', label: p => [p.NAME, p.STATUS].filter(Boolean).join(' · ') || 'Intermodal logistics center' },
      { id: 'seaport', group: 'Logistics', name: 'Seaports (FDOT)', type: 'vec', geom: 'point', url: 'https://services1.arcgis.com/O1JpcwDW8sjYuddV/ArcGIS/rest/services/Seaport/FeatureServer/0', minZoom: 6, fields: '*', color: '#4cc9f0', label: p => p.SIS_NAME || 'Seaport' },
      { id: 'fterm', group: 'Logistics', name: 'Freight and truck terminals (FDOT)', type: 'vec', geom: 'point', url: 'https://services1.arcgis.com/O1JpcwDW8sjYuddV/ArcGIS/rest/services/FreightTerminal/FeatureServer/0', minZoom: 9, fields: '*', color: '#b5179e', label: p => p.SIS_NAME || 'Freight terminal' },
      { id: 'tpark', group: 'Logistics', name: 'Truck parking (FDOT)', type: 'vec', geom: 'point', url: 'https://services1.arcgis.com/O1JpcwDW8sjYuddV/ArcGIS/rest/services/Truck_Parking_Locations/FeatureServer/1', minZoom: 9, fields: '*', color: '#f72585', label: p => [String(p.Location_Name || '').replace(/\s+/g, ' ').trim(), p.Type, p.Truck__Spaces_2024 ? p.Truck__Spaces_2024 + ' truck spaces' : ''].filter(Boolean).join(' · ') || 'Truck parking' },
      { id: 'wp', group: 'Growth', name: 'Planned road projects 2027 to 2031 (FDOT work program)', type: 'vec', url: 'https://services1.arcgis.com/O1JpcwDW8sjYuddV/ArcGIS/rest/services/WorkProgram_2027_2031_AD_G1/FeatureServer/0', minZoom: 10, fields: 'DESCRIPTION,PROJECT_TYPE,PHASE_NAME,FISCAL_YEAR,AMOUNT,WPITEM', color: '#ffbe0b', dash: '2 6', weight: 5, label: p => [p.DESCRIPTION, p.PROJECT_TYPE, p.PHASE_NAME, p.FISCAL_YEAR ? 'FY ' + p.FISCAL_YEAR : '', p.AMOUNT ? '$' + Number(p.AMOUNT).toLocaleString() : ''].filter(Boolean).join(' · ') },
      { id: 'oz', group: 'Growth', name: 'Opportunity Zones (HUD)', type: 'vec', geom: 'poly', url: 'https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services/Opportunity_Zones/FeatureServer/13', where: "STUSAB='FL'", minZoom: 8, fields: 'GEOID10,COUNTY', color: '#9b5de5', label: p => 'Opportunity Zone · Tract ' + p.GEOID10 },
      { id: 'power', group: 'Utilities', name: 'Power transmission lines (HIFLD)', type: 'vec', url: 'https://services1.arcgis.com/Hp6G80Pky0om7QvQ/arcgis/rest/services/Electric_Power_Transmission_Lines/FeatureServer/0', minZoom: 10, fields: 'OWNER,VOLTAGE,VOLT_CLASS,SUB_1,SUB_2', color: '#ff006e', weight: 2, label: p => [p.VOLTAGE > 0 ? p.VOLTAGE + ' kV' : p.VOLT_CLASS, p.OWNER].filter(Boolean).join(' · ') }
    ],

    // Site checks run on every parcel you open.
    zoneSources: ZSRC,
    checks: {
      wetlands: NWI + '/0',
      sewer: DEP + 'SEPTIC_SYSTEMS/MapServer/0',
      flood: 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28',
      erp: [SWF + '/2', SWF + '/1'],
      cleanup: DEP + 'CLEANUP_SP/MapServer/0',
      brownfield: DEP + 'BROWNFIELD_AREAS/MapServer/0',
      tanks: DEP + 'DWM_STCM/MapServer/1',
      interchg: 'https://services1.arcgis.com/O1JpcwDW8sjYuddV/ArcGIS/rest/services/FDOT_Interchanges/FeatureServer/0',
      power: 'https://services1.arcgis.com/Hp6G80Pky0om7QvQ/arcgis/rest/services/Electric_Power_Transmission_Lines/FeatureServer/0',
      oz: 'https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services/Opportunity_Zones/FeatureServer/13',
      freight: 'https://services1.arcgis.com/O1JpcwDW8sjYuddV/ArcGIS/rest/services/Freight_Activity_Areas/FeatureServer/0',
      wp: 'https://services1.arcgis.com/O1JpcwDW8sjYuddV/ArcGIS/rest/services/WorkProgram_2027_2031_AD_G1/FeatureServer/0',
      truck: 'https://services1.arcgis.com/O1JpcwDW8sjYuddV/ArcGIS/rest/services/Truck_Volume_TDA/FeatureServer/0',
      aadt: 'https://services1.arcgis.com/O1JpcwDW8sjYuddV/ArcGIS/rest/services/Annual_Average_Daily_Traffic_TDA/FeatureServer/0',
      rail: 'https://services.arcgis.com/xOi1kZaI0eWDREZv/ArcGIS/rest/services/NTAD_North_American_Rail_Network_Lines/FeatureServer/0',
      zoning: HC + 'DSD_Viewer_Services/DSD_Viewer_Zoning_Regulatory/MapServer/0',
      flu: HC + 'DSD_Viewer_Services/DSD_Viewer_Planning/MapServer/1',
      compsite: HC + 'DSD_Viewer_Services/DSD_Viewer_Zoning_Regulatory/MapServer/24'
    },

    // Florida DOR use codes, first two digits.
    use: { '00': 'Vacant residential', '01': 'Single family', '02': 'Mobile home', '03': 'Multifamily, 10+ units', '04': 'Condominium', '05': 'Co-op', '06': 'Retirement home', '07': 'Misc residential', '08': 'Multifamily, under 10 units', '09': 'Residential common area', '10': 'Vacant commercial', '11': 'Store, one story', '12': 'Mixed store and office', '13': 'Department store', '14': 'Supermarket', '15': 'Regional shopping center', '16': 'Community shopping center', '17': 'Office, one story', '18': 'Office, multi story', '19': 'Professional or medical office', '20': 'Airport, terminal or marina', '21': 'Restaurant', '22': 'Drive in restaurant', '23': 'Bank', '24': 'Insurance office', '25': 'Repair service shop', '26': 'Service station', '27': 'Auto sales or repair', '28': 'Parking lot or mobile home park', '29': 'Wholesale outlet', '30': 'Florist or greenhouse', '31': 'Stadium', '32': 'Theater or auditorium', '33': 'Nightclub or bar', '34': 'Bowling, skating or arena', '35': 'Tourist attraction', '36': 'Camp', '37': 'Race track', '38': 'Golf course', '39': 'Hotel or motel', '40': 'Vacant industrial', '41': 'Light manufacturing', '42': 'Heavy industrial', '43': 'Lumber yard', '44': 'Packing plant', '45': 'Cannery or brewery', '46': 'Food processing', '47': 'Mineral processing', '48': 'Warehouse, distribution or terminal', '49': 'Open storage (IOS)', '50': 'Improved agricultural', '51': 'Cropland', '52': 'Cropland', '53': 'Cropland', '54': 'Timberland', '55': 'Timberland', '56': 'Timberland', '57': 'Timberland', '58': 'Timberland', '59': 'Timberland', '60': 'Grazing land', '61': 'Grazing land', '62': 'Grazing land', '63': 'Grazing land', '64': 'Grazing land', '65': 'Grazing land', '66': 'Orchard or grove', '67': 'Poultry, bees or fish', '68': 'Dairy or feed lot', '69': 'Ornamentals', '70': 'Vacant institutional', '71': 'Church', '72': 'Private school', '73': 'Private hospital', '74': 'Home for the aged', '75': 'Nonprofit service', '76': 'Mortuary or cemetery', '77': 'Club or lodge', '78': 'Convalescent home', '79': 'Cultural organization', '80': 'Vacant government', '81': 'Military', '82': 'Park or recreation', '83': 'Public school', '84': 'College', '85': 'Hospital', '86': 'County owned', '87': 'State owned', '88': 'Federal owned', '89': 'City owned', '90': 'Leasehold interest', '91': 'Utility', '92': 'Mining or petroleum', '93': 'Subsurface rights', '94': 'Right of way', '95': 'Submerged land', '96': 'Waste land or marsh', '97': 'Recreation land', '98': 'Centrally assessed', '99': 'Acreage, not agricultural' },

    classes: [
      { id: 'ind', name: 'Industrial', color: '#2f6fde', codes: ['41', '42', '43', '44', '45', '46', '47', '48'] },
      { id: 'ios', name: 'Outdoor storage', color: '#0f9fb5', codes: ['49'] },
      { id: 'off', name: 'Office', color: '#8a4fd8', codes: ['17', '18', '19', '24'] },
      { id: 'ret', name: 'Retail and service', color: '#e4572e', codes: ['11', '12', '13', '14', '15', '16', '21', '22', '23', '25', '26', '27', '29', '30'] },
      { id: 'mf', name: 'Multifamily', color: '#d99a00', codes: ['03', '08'] },
      { id: 'hot', name: 'Hotel', color: '#c2185b', codes: ['39'] },
      { id: 'land', name: 'Vacant land', color: '#00a862', codes: ['00', '10', '40', '70', '80', '99'] },
      { id: 'ag', name: 'Agricultural', color: '#7a8b2a', codes: ['50', '51', '52', '53', '54', '55', '56', '57', '58', '59', '60', '61', '62', '63', '64', '65', '66', '67', '68', '69'] },
      { id: 'inst', name: 'Institutional and government', color: '#6b7280', codes: ['71', '72', '73', '74', '75', '76', '77', '78', '79', '81', '82', '83', '84', '85', '86', '87', '88', '89'] },
      { id: 'res', name: 'Residential', color: '#a3a3a3', codes: ['01', '02', '04', '05', '06', '07', '09'] }
    ],

    // Florida DOR county numbers.
    counties: { 'Alachua': 11, 'Baker': 12, 'Bay': 13, 'Bradford': 14, 'Brevard': 15, 'Broward': 16, 'Calhoun': 17, 'Charlotte': 18, 'Citrus': 19, 'Clay': 20, 'Collier': 21, 'Columbia': 22, 'Miami-Dade': 23, 'DeSoto': 24, 'Dixie': 25, 'Duval': 26, 'Escambia': 27, 'Flagler': 28, 'Franklin': 29, 'Gadsden': 30, 'Gilchrist': 31, 'Glades': 32, 'Gulf': 33, 'Hamilton': 34, 'Hardee': 35, 'Hendry': 36, 'Hernando': 37, 'Highlands': 38, 'Hillsborough': 39, 'Holmes': 40, 'Indian River': 41, 'Jackson': 42, 'Jefferson': 43, 'Lafayette': 44, 'Lake': 45, 'Lee': 46, 'Leon': 47, 'Levy': 48, 'Liberty': 49, 'Madison': 50, 'Manatee': 51, 'Marion': 52, 'Martin': 53, 'Monroe': 54, 'Nassau': 55, 'Okaloosa': 56, 'Okeechobee': 57, 'Orange': 58, 'Osceola': 59, 'Palm Beach': 60, 'Pasco': 61, 'Pinellas': 62, 'Polk': 63, 'Putnam': 64, 'St. Johns': 65, 'St. Lucie': 66, 'Santa Rosa': 67, 'Sarasota': 68, 'Seminole': 69, 'Sumter': 70, 'Suwannee': 71, 'Taylor': 72, 'Union': 73, 'Volusia': 74, 'Wakulla': 75, 'Walton': 76, 'Washington': 77 },

    statuses: ['Target', 'Contacted', 'Talking', 'Listing', 'Comp', 'Pass']
  };
})();
