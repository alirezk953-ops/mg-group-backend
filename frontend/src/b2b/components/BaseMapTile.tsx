import { TileLayer } from "react-leaflet";

/**
 * Default basemap: OpenStreetMap tiles (no API key required).
 * Kept as a single component so map provider can be changed safely in one place.
 */
export function BaseMapTile() {
  return (
    <TileLayer
      attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      maxZoom={19}
    />
  );
}
