import type { StyleSpecification } from 'maplibre-gl';
import type { BasemapStyle } from '../types/trail';

const AWS_TERRARIUM_URL =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

const ESRI_SATELLITE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

const ESRI_TOPO_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}';

export function createTerrainStyle(
  basemap: BasemapStyle,
  terrainExaggeration: number
): StyleSpecification {
  const sources: StyleSpecification['sources'] = {
    'aws-terrain-dem': {
      type: 'raster-dem',
      tiles: [AWS_TERRARIUM_URL],
      tileSize: 256,
      maxzoom: 13,
      encoding: 'terrarium',
    },
    'aws-hillshade-dem': {
      type: 'raster-dem',
      tiles: [AWS_TERRARIUM_URL],
      tileSize: 256,
      maxzoom: 13,
      encoding: 'terrarium',
    },
    'esri-satellite': {
      type: 'raster',
      tiles: [ESRI_SATELLITE_URL],
      tileSize: 256,
      maxzoom: 17,
      attribution: 'Esri World Imagery',
    },
    'esri-topo': {
      type: 'raster',
      tiles: [ESRI_TOPO_URL],
      tileSize: 256,
      maxzoom: 17,
      attribution: 'Esri World Topo',
    },
  };

  const layers: StyleSpecification['layers'] = [
    {
      id: 'bg-sky-base',
      type: 'background',
      paint: {
        'background-color': '#0d1520',
      },
    },
    {
      id: 'layer-satellite',
      type: 'raster',
      source: 'esri-satellite',
      layout: {
        visibility: basemap === 'topo' ? 'none' : 'visible',
      },
      paint: {
        'raster-opacity': 1,
        'raster-fade-duration': 0,
        'raster-saturation': basemap === 'hybrid' ? -0.1 : 0.05,
        'raster-contrast': 0.08,
      },
    },
    {
      id: 'layer-topo',
      type: 'raster',
      source: 'esri-topo',
      layout: {
        visibility: basemap === 'satellite' ? 'none' : 'visible',
      },
      paint: {
        'raster-opacity': basemap === 'hybrid' ? 0.42 : 1,
        'raster-fade-duration': 0,
        'raster-contrast': basemap === 'topo' ? 0.08 : 0.12,
      },
    },
    {
      id: 'layer-hillshade',
      type: 'hillshade',
      source: 'aws-hillshade-dem',
      paint: {
        'hillshade-exaggeration': basemap === 'topo' ? 0.55 : 0.38,
        'hillshade-shadow-color': '#070c12',
        'hillshade-highlight-color': '#fff8e8',
        'hillshade-accent-color': '#182433',
        'hillshade-illumination-direction': 315,
      },
    },
  ];

  return {
    version: 8,
    sources,
    layers,
    terrain: {
      source: 'aws-terrain-dem',
      exaggeration: terrainExaggeration,
    },
    sky: {
      'sky-color': '#1a3250',
      'sky-horizon-blend': 0.58,
      'horizon-color': '#7896b3',
      'horizon-fog-blend': 0.72,
      'fog-color': '#253545',
      'fog-ground-blend': 0.62,
    },
  };
}
