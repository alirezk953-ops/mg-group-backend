import React, { useEffect, useMemo } from "react";
import { MapContainer, TileLayer, Marker, Popup, useMap } from "react-leaflet";
import L from "leaflet";
import type { Merchant } from "../types";
import { Eye, Clock, User, Phone } from "lucide-react";
import "../styles/b2b.css";

interface MerchantMapProps {
  merchants: Merchant[];
  hoveredMerchantId: string | null;
  selectedMerchantId: string | null;
  onSelectMerchant: (merchant: Merchant) => void;
  onOpenDetails: (merchant: Merchant) => void;
}

// Controller component to pan/zoom when a merchant is focused
const MapFocusController: React.FC<{
  targetMerchant: Merchant | null;
}> = ({ targetMerchant }) => {
  const map = useMap();

  useEffect(() => {
    if (targetMerchant && targetMerchant.latitude && targetMerchant.longitude) {
      map.flyTo([targetMerchant.latitude, targetMerchant.longitude], Math.max(map.getZoom(), 14), {
        duration: 0.9,
      });
    }
  }, [targetMerchant, map]);

  return null;
};

// Generate custom SVG HTML pins for Leaflet
const createPinIcon = (merchant: Merchant, isHovered: boolean, isSelected: boolean) => {
  let bgColor = "#10B981"; // ACTIVE
  let pulseHtml = "";

  if (merchant.status === "FOLLOW_UP") {
    bgColor = "#F59E0B";
  } else if (merchant.status === "WHATSAPP_LEAD" || merchant.isWhatsAppLead) {
    bgColor = "#2563EB";
    pulseHtml = `
      <span class="absolute -top-1 -right-1 flex h-3 w-3">
        <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
        <span class="relative inline-flex rounded-full h-3 w-3 bg-blue-600"></span>
      </span>
    `;
  } else if (merchant.status === "CLOSED") {
    bgColor = "#64748B";
  }

  const ringStyle = isSelected || isHovered
    ? `ring-4 ring-blue-500/40 scale-110 shadow-xl border-white`
    : `shadow-md border-white/90`;

  const html = `
    <div class="relative b2b-custom-pin ${isSelected ? "is-selected" : ""}" style="direction: rtl;">
      ${pulseHtml}
      <div style="background-color: ${bgColor};" 
           class="w-9 h-9 rounded-2xl border-2 ${ringStyle} flex items-center justify-center text-white transition-transform">
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/>
          <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/>
          <path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/>
          <path d="M2 7h20"/>
          <path d="M22 7v3a2 2 0 0 1-2 2v0a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12v0a2 2 0 0 1-2-2V7"/>
        </svg>
      </div>
      <div style="background-color: ${bgColor};" class="w-1.5 h-1.5 rotate-45 mx-auto -mt-0.5 rounded-xs"></div>
    </div>
  `;

  return L.divIcon({
    html,
    className: "b2b-leaflet-marker",
    iconSize: [36, 42],
    iconAnchor: [18, 40],
    popupAnchor: [0, -38],
  });
};

export const MerchantMap: React.FC<MerchantMapProps> = ({
  merchants,
  hoveredMerchantId,
  selectedMerchantId,
  onSelectMerchant,
  onOpenDetails,
}) => {
  // Center map around Giza/Cairo defaults (Faisal ~ 30.0165, 31.1852)
  const defaultCenter: [number, number] = [30.0165, 31.1852];

  const targetMerchant = useMemo(() => {
    return (
      merchants.find((m) => m.id === selectedMerchantId) ||
      merchants.find((m) => m.id === hoveredMerchantId) ||
      null
    );
  }, [merchants, selectedMerchantId, hoveredMerchantId]);

  return (
    <div className="relative w-full h-full min-h-[480px] bg-slate-100 rounded-2xl overflow-hidden border border-slate-200/80 shadow-sm">
      {/* Map Legend & Status Bar */}
      <div className="absolute top-3 right-3 z-[1000] bg-white/95 backdrop-blur-md px-3.5 py-2 rounded-xl shadow-md border border-slate-200 text-xs flex items-center gap-3">
        <span className="font-bold text-slate-800">حالات التجار:</span>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
          <span className="text-slate-600">نشط</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500"></span>
          <span className="text-slate-600">متابعة</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-blue-600"></span>
          <span className="text-slate-600">وارد واتساب</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-slate-500"></span>
          <span className="text-slate-600">مغلق</span>
        </div>
      </div>

      <MapContainer
        center={defaultCenter}
        zoom={13}
        scrollWheelZoom={true}
        className="b2b-map-container"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>'
          url="https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png"
        />

        <MapFocusController targetMerchant={targetMerchant} />

        {merchants
          .filter((m): m is Merchant & { latitude: number; longitude: number } =>
            m.latitude !== null && m.longitude !== null
          )
          .map((merchant) => {
          const isHovered = hoveredMerchantId === merchant.id;
          const isSelected = selectedMerchantId === merchant.id;
          const icon = createPinIcon(merchant, isHovered, isSelected);

          return (
            <Marker
              key={merchant.id}
              position={[merchant.latitude, merchant.longitude]}
              icon={icon}
              eventHandlers={{
                click: () => onSelectMerchant(merchant),
              }}
            >
              <Popup className="b2b-popup" closeButton={true}>
                <div className="p-4 w-72 text-right">
                  <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2.5 mb-2.5">
                    <div>
                      <span className="inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 mb-1">
                        {merchant.zoneName} • {merchant.subZoneName}
                      </span>
                      <h4 className="font-bold text-slate-900 text-sm leading-snug">
                        {merchant.businessName}
                      </h4>
                    </div>
                  </div>

                  <div className="space-y-1.5 text-xs text-slate-600 mb-3">
                    <div className="flex items-center gap-2">
                      <User className="w-3.5 h-3.5 text-slate-400" />
                      <span>{merchant.ownerName}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      <span className="font-mono b2b-tabular-nums">{merchant.phone}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      <span className="text-slate-500">
                        آخر زيارة: <strong className="text-slate-700">{merchant.lastVisitDate || "لم يزر بعد"}</strong>
                      </span>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenDetails(merchant)}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>فتح التفاصيل وسجل الزيارات</span>
                    </button>
                  </div>
                </div>
              </Popup>
            </Marker>
          );
        })}
      </MapContainer>
    </div>
  );
};
