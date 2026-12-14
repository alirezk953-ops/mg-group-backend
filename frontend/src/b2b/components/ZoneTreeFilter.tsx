import React, { useState } from "react";
import type { Zone, Merchant } from "../types";
import { MapPin, ChevronDown, ChevronLeft, Check, Layers, X } from "lucide-react";

interface ZoneTreeFilterProps {
  zones: Zone[];
  merchants: Merchant[];
  selectedZone: string | null;
  selectedSubZone: string | null;
  onSelect: (zoneName: string | null, subZoneName: string | null) => void;
}

export const ZoneTreeFilter: React.FC<ZoneTreeFilterProps> = ({
  zones,
  merchants,
  selectedZone,
  selectedSubZone,
  onSelect,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [expandedZones, setExpandedZones] = useState<Record<string, boolean>>({
    "zone-faisal": true,
    "zone-haram": true,
  });

  const toggleExpand = (zoneId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedZones((prev) => ({ ...prev, [zoneId]: !prev[zoneId] }));
  };

  const getZoneCount = (zoneName: string) => {
    return merchants.filter((m) => m.zoneName === zoneName).length;
  };

  const getSubZoneCount = (zoneName: string, subZoneName: string) => {
    return merchants.filter(
      (m) => m.zoneName === zoneName && m.subZoneName === subZoneName
    ).length;
  };

  const getLabel = () => {
    if (!selectedZone) return "كل المناطق والمحافظات";
    if (selectedZone && selectedSubZone) return `${selectedZone} ← ${selectedSubZone}`;
    return `منطقة: ${selectedZone} (الكل)`;
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={`flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-sm font-medium border transition-all ${
          selectedZone
            ? "bg-blue-50 border-blue-300 text-blue-700 shadow-sm"
            : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
        }`}
      >
        <MapPin className="w-4 h-4 text-blue-600 flex-shrink-0" strokeWidth={1.75} />
        <span className="truncate max-w-[190px]">{getLabel()}</span>
        {selectedZone && (
          <span
            onClick={(e) => {
              e.stopPropagation();
              onSelect(null, null);
            }}
            className="p-0.5 hover:bg-blue-200/60 rounded text-blue-600"
            title="إلغاء تحديد المنطقة"
          >
            <X className="w-3.5 h-3.5" />
          </span>
        )}
        <ChevronDown
          className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
            isOpen ? "rotate-180" : ""
          }`}
          strokeWidth={1.75}
        />
      </button>

      {isOpen && (
        <>
          <div
            className="fixed inset-0 z-30"
            onClick={() => setIsOpen(false)}
          />
          <div className="absolute right-0 top-full mt-2 w-72 bg-white rounded-2xl border border-slate-200 shadow-xl z-40 p-2 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="px-3 py-2 border-b border-slate-100 flex items-center justify-between text-xs font-semibold text-slate-500">
              <span className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-blue-600" />
                تصفية شجرية حسب المنطقة
              </span>
              <span className="text-slate-400 font-normal">
                {merchants.length} تاجر
              </span>
            </div>

            <div className="max-h-80 overflow-y-auto py-1 space-y-0.5">
              {/* خيار كل المناطق */}
              <button
                type="button"
                onClick={() => {
                  onSelect(null, null);
                  setIsOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-colors ${
                  !selectedZone
                    ? "bg-blue-600 text-white"
                    : "text-slate-700 hover:bg-slate-50"
                }`}
              >
                <span>جميع المناطق (الكل)</span>
                <span className="text-[11px] opacity-80 b2b-tabular-nums">
                  {merchants.length}
                </span>
              </button>

              {/* المناطق والشوارع الفرعية */}
              {zones.map((zone) => {
                const isExpanded = !!expandedZones[zone.id];
                const isZoneSelected = selectedZone === zone.name && !selectedSubZone;
                const zoneCount = getZoneCount(zone.name);

                return (
                  <div key={zone.id} className="pt-1">
                    <div
                      onClick={() => {
                        onSelect(zone.name, null);
                        setIsOpen(false);
                      }}
                      className={`group flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                        isZoneSelected
                          ? "bg-blue-50 text-blue-700 border border-blue-200"
                          : "text-slate-800 hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => toggleExpand(zone.id, e)}
                          className="p-1 rounded hover:bg-slate-200/60 text-slate-400 group-hover:text-slate-600"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronLeft className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <span>{zone.name}</span>
                        <span className="text-[10px] text-slate-400 font-normal">({zone.city})</span>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-slate-400 font-mono b2b-tabular-nums">
                          {zoneCount}
                        </span>
                        {isZoneSelected && <Check className="w-3.5 h-3.5 text-blue-600" />}
                      </div>
                    </div>

                    {/* المناطق الفرعية الشجرية */}
                    {isExpanded && (
                      <div className="pr-6 pl-2 py-1 space-y-0.5 border-r-2 border-slate-100 mr-3 my-0.5">
                        {zone.subZones.map((sub) => {
                          const isSubSelected =
                            selectedZone === zone.name && selectedSubZone === sub.name;
                          const subCount = getSubZoneCount(zone.name, sub.name);

                          return (
                            <button
                              key={sub.id}
                              type="button"
                              onClick={() => {
                                onSelect(zone.name, sub.name);
                                setIsOpen(false);
                              }}
                              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                                isSubSelected
                                  ? "bg-blue-600 text-white font-semibold shadow-xs"
                                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                              }`}
                            >
                              <span className="truncate">{sub.name}</span>
                              <span
                                className={`text-[10px] font-mono b2b-tabular-nums ${
                                  isSubSelected ? "text-blue-100" : "text-slate-400"
                                }`}
                              >
                                {subCount}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
