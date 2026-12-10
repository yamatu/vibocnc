'use client';

import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { geoNaturalEarth1, geoPath, type GeoPermissibleObjects } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import { countryFlag } from './AnalyticsUtils';

const GEO_URL = 'https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json';

const numericToAlpha2: Record<string, string> = {
  '004':'AF','008':'AL','012':'DZ','020':'AD','024':'AO','028':'AG','032':'AR','051':'AM',
  '036':'AU','040':'AT','031':'AZ','044':'BS','048':'BH','050':'BD','052':'BB','112':'BY',
  '056':'BE','084':'BZ','204':'BJ','064':'BT','068':'BO','070':'BA','072':'BW','076':'BR',
  '096':'BN','100':'BG','854':'BF','108':'BI','116':'KH','120':'CM','124':'CA','132':'CV',
  '140':'CF','148':'TD','152':'CL','156':'CN','170':'CO','174':'KM','178':'CG','180':'CD',
  '188':'CR','384':'CI','191':'HR','192':'CU','196':'CY','203':'CZ','208':'DK','262':'DJ',
  '212':'DM','214':'DO','218':'EC','818':'EG','222':'SV','226':'GQ','232':'ER','233':'EE',
  '231':'ET','242':'FJ','246':'FI','250':'FR','266':'GA','270':'GM','268':'GE','276':'DE',
  '288':'GH','300':'GR','308':'GD','320':'GT','324':'GN','624':'GW','328':'GY','332':'HT',
  '340':'HN','348':'HU','352':'IS','356':'IN','360':'ID','364':'IR','368':'IQ','372':'IE',
  '376':'IL','380':'IT','388':'JM','392':'JP','400':'JO','398':'KZ','404':'KE','296':'KI',
  '408':'KP','410':'KR','414':'KW','417':'KG','418':'LA','428':'LV','422':'LB','426':'LS',
  '430':'LR','434':'LY','438':'LI','440':'LT','442':'LU','807':'MK','450':'MG','454':'MW',
  '458':'MY','462':'MV','466':'ML','470':'MT','584':'MH','478':'MR','480':'MU','484':'MX',
  '583':'FM','498':'MD','492':'MC','496':'MN','499':'ME','504':'MA','508':'MZ','104':'MM',
  '516':'NA','520':'NR','524':'NP','528':'NL','554':'NZ','558':'NI','562':'NE','566':'NG',
  '578':'NO','512':'OM','586':'PK','585':'PW','591':'PA','598':'PG','600':'PY','604':'PE',
  '608':'PH','616':'PL','620':'PT','634':'QA','642':'RO','643':'RU','646':'RW','659':'KN',
  '662':'LC','670':'VC','882':'WS','674':'SM','678':'ST','682':'SA','686':'SN','688':'RS',
  '690':'SC','694':'SL','702':'SG','703':'SK','705':'SI','090':'SB','706':'SO','710':'ZA',
  '728':'SS','724':'ES','144':'LK','729':'SD','740':'SR','748':'SZ','752':'SE','756':'CH',
  '760':'SY','158':'TW','762':'TJ','834':'TZ','764':'TH','626':'TL','768':'TG','776':'TO',
  '780':'TT','788':'TN','792':'TR','795':'TM','798':'TV','800':'UG','804':'UA','784':'AE',
  '826':'GB','840':'US','858':'UY','860':'UZ','548':'VU','862':'VE','704':'VN','887':'YE',
  '894':'ZM','716':'ZW','275':'PS','-99':'XK',
};

interface GeoFeature {
  type: string;
  id: string;
  properties: { name: string };
  geometry: GeoPermissibleObjects;
}

export interface WorldMapCountryEntry {
  count: number;
  name: string;
  visits?: number;
  pageviews?: number;
}

export default function WorldMap({
  countryData,
  onCountryClick,
  selectedCountry,
  zh = false,
}: {
  countryData: Record<string, WorldMapCountryEntry>;
  onCountryClick: (code: string, name: string) => void;
  selectedCountry: string | null;
  zh?: boolean;
}) {
  const [features, setFeatures] = useState<GeoFeature[]>([]);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<{ title: string; sub?: string } | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(GEO_URL)
      .then((r) => r.json())
      .then((topo: Topology) => {
        if (cancelled) return;
        const geojson = feature(topo, topo.objects.countries as GeometryCollection);
        setFeatures(geojson.features as unknown as GeoFeature[]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const maxCount = useMemo(() => {
    const vals = Object.values(countryData).map((v) => v.count);
    return vals.length > 0 ? Math.max(...vals, 1) : 1;
  }, [countryData]);

  const projection = useMemo(
    () => geoNaturalEarth1().scale(152).translate([480, 248]).rotate([-10, 0, 0]),
    []
  );
  const pathGen = useMemo(() => geoPath().projection(projection), [projection]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = Math.min(rect.width - 180, Math.max(8, e.clientX - rect.left + 12));
    const y = Math.max(8, e.clientY - rect.top - 52);
    setTooltipPos({ x, y });
  }, []);

  if (features.length === 0) {
    return (
      <div className="h-60 flex items-center justify-center rounded-xl bg-slate-50 text-xs text-slate-400">
        {zh ? '加载世界地图中…' : 'Loading world map…'}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative select-none" onMouseMove={handleMouseMove}>
      {tooltip && tooltipPos && (
        <div
          className="absolute z-40 rounded-lg bg-slate-900/95 px-2.5 py-1.5 text-xs text-white shadow-lg pointer-events-none backdrop-blur-sm border border-slate-700/60"
          style={{ left: tooltipPos.x, top: tooltipPos.y }}
        >
          <div className="font-semibold whitespace-nowrap">{tooltip.title}</div>
          {tooltip.sub && <div className="text-[11px] text-slate-300 whitespace-nowrap mt-0.5">{tooltip.sub}</div>}
        </div>
      )}
      <svg viewBox="0 0 960 470" className="w-full h-auto">
        {features.map((f) => {
          const id = f.id;
          const alpha2 = numericToAlpha2[id];
          const entry = alpha2 ? countryData[alpha2] : undefined;
          const intensity = entry ? Math.pow(Math.min(entry.count / maxCount, 1), 0.65) : 0;
          const isHovered = hoveredId === id;
          const isSelected = Boolean(alpha2 && alpha2 === selectedCountry);
          let fill: string;
          if (isSelected) fill = '#4338CA';
          else if (isHovered && entry) fill = '#4F46E5';
          else if (isHovered) fill = '#CBD5E1';
          else if (intensity > 0) fill = `rgba(79, 70, 229, ${0.18 + intensity * 0.78})`;
          else fill = '#F1F5F9';

          const d = pathGen(f.geometry as GeoPermissibleObjects);
          if (!d) return null;
          return (
            <path
              key={id}
              d={d}
              fill={fill}
              stroke={isSelected ? '#312E81' : isHovered ? '#4338CA' : '#CBD5E1'}
              strokeWidth={isSelected ? 1.4 : isHovered ? 0.9 : 0.45}
              className="transition-colors duration-150"
              onMouseEnter={() => {
                setHoveredId(id);
                const label = entry?.name || f.properties?.name || alpha2 || '';
                if (entry && alpha2) {
                  const visitsPart =
                    entry.visits !== undefined
                      ? zh
                        ? ` · ${entry.visits.toLocaleString()} 次访问`
                        : ` · ${entry.visits.toLocaleString()} visits`
                      : '';
                  setTooltip({
                    title: `${countryFlag(alpha2)} ${label} (${alpha2})`,
                    sub: zh
                      ? `${entry.count.toLocaleString()} 访客${visitsPart} · 点击筛选`
                      : `${entry.count.toLocaleString()} visitors${visitsPart} · click to filter`,
                  });
                } else {
                  setTooltip({ title: label });
                }
              }}
              onMouseLeave={() => {
                setHoveredId(null);
                setTooltip(null);
                setTooltipPos(null);
              }}
              onClick={() => {
                if (alpha2 && entry) onCountryClick(alpha2, entry.name || alpha2);
              }}
              style={{ cursor: entry ? 'pointer' : 'default' }}
            />
          );
        })}
      </svg>
      <div className="mt-1 flex items-center justify-end gap-2 text-[11px] text-slate-400">
        <span>{zh ? '低' : 'Low'}</span>
        <div className="h-2 w-24 rounded-full bg-gradient-to-r from-indigo-100 via-indigo-400 to-indigo-700" />
        <span>{zh ? '高' : 'High'}</span>
      </div>
    </div>
  );
}
