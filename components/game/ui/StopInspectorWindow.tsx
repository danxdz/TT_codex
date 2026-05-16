"use client";

import { ArrowLeftRight, BadgeDollarSign, Route, Sparkles, Trash2, UsersRound, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useGameStore } from "@/lib/game/store";

function sparklinePath(values: number[], width: number, height: number) {
  if (values.length === 0) {
    return "";
  }

  const max = Math.max(12, ...values);
  const step = values.length > 1 ? width / (values.length - 1) : width;

  return values
    .map((value, index) => {
      const x = index * step;
      const y = height - (value / max) * (height - 4) - 2;
      return `${index === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
}

export function StopInspectorWindow() {
  const selectedTile = useGameStore((state) => state.selectedTile);
  const tiles = useGameStore((state) => state.tiles);
  const stops = useGameStore((state) => state.stops);
  const routes = useGameStore((state) => state.routes);
  const buses = useGameStore((state) => state.buses);
  const selectTile = useGameStore((state) => state.selectTile);
  const setStopFarePercent = useGameStore((state) => state.setStopFarePercent);
  const setStopAppeal = useGameStore((state) => state.setStopAppeal);
  const flipStopSide = useGameStore((state) => state.flipStopSide);
  const removeStop = useGameStore((state) => state.removeStop);

  const selectedMapTile = selectedTile ? tiles[selectedTile.y]?.[selectedTile.x] : null;
  const stop = selectedMapTile?.stopId
    ? stops.find((candidate) => candidate.id === selectedMapTile.stopId)
    : selectedTile
      ? stops.find((candidate) => candidate.x === selectedTile.x && candidate.y === selectedTile.y)
      : null;

  if (!stop) {
    return null;
  }

  const linkedRoutes = routes.filter((route) => route.stopIds.includes(stop.id));
  const linkedBuses = buses.filter((bus) => bus.routeId && linkedRoutes.some((route) => route.id === bus.routeId));
  const history = stop.waitHistory?.length ? stop.waitHistory : [stop.passengers];
  const peak = Math.max(...history, stop.passengers);
  const farePercent = stop.farePercent ?? 100;
  const appeal = stop.appeal ?? 100;
  const demandPercent = Math.round((appeal / 100) * Math.max(0.25, 1.35 - farePercent / 100) * 100);
  const path = sparklinePath(history, 156, 42);

  return (
    <aside className="pointer-events-auto fixed inset-x-2 bottom-24 z-[24] rounded-md border border-black/10 bg-white/94 p-2 text-xs text-[#172018] shadow-2xl backdrop-blur sm:inset-x-auto sm:left-4 sm:w-64">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate font-semibold">{stop.name}</div>
          <div className="mt-0.5 flex items-center gap-1 text-[11px] text-[#4c584b]">
            <UsersRound className="h-3 w-3" />
            {stop.passengers} waiting
          </div>
        </div>
        <Button type="button" title="Close stop panel" size="icon" variant="ghost" className="h-6 w-6" onClick={() => selectTile(null)}>
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="mt-2 grid grid-cols-3 gap-1 text-[10px]">
        <div className="rounded border border-black/10 bg-white/70 px-1.5 py-1">
          <div className="text-[#4c584b]">Peak</div>
          <div className="font-semibold">{peak}</div>
        </div>
        <div className="rounded border border-black/10 bg-white/70 px-1.5 py-1">
          <div className="text-[#4c584b]">Fare</div>
          <div className="font-semibold">{farePercent}%</div>
        </div>
        <div className="rounded border border-black/10 bg-white/70 px-1.5 py-1">
          <div className="text-[#4c584b]">Demand</div>
          <div className="font-semibold">{demandPercent}%</div>
        </div>
      </div>

      <div className="mt-2 grid gap-2 rounded border border-black/10 bg-white/70 p-2">
        <label className="grid gap-1">
          <span className="flex items-center justify-between gap-2 text-[11px] text-[#4c584b]">
            <span className="inline-flex items-center gap-1">
              <BadgeDollarSign className="h-3 w-3" />
              Fare
            </span>
            <span className="font-semibold text-[#172018]">{farePercent}%</span>
          </span>
          <input
            type="range"
            min={60}
            max={160}
            step={5}
            value={farePercent}
            className="h-4 w-full accent-[#1f6f46]"
            onChange={(event) => setStopFarePercent(stop.id, Number(event.target.value))}
          />
        </label>
        <label className="grid gap-1">
          <span className="flex items-center justify-between gap-2 text-[11px] text-[#4c584b]">
            <span className="inline-flex items-center gap-1">
              <Sparkles className="h-3 w-3" />
              Appeal
            </span>
            <span className="font-semibold text-[#172018]">{appeal}%</span>
          </span>
          <input
            type="range"
            min={50}
            max={150}
            step={5}
            value={appeal}
            className="h-4 w-full accent-[#1f6f46]"
            onChange={(event) => setStopAppeal(stop.id, Number(event.target.value))}
          />
        </label>
      </div>

      <div className="mt-2 rounded border border-black/10 bg-[#f7f4ea]/70 p-1">
        <svg viewBox="0 0 156 42" className="h-12 w-full overflow-visible" aria-label="Waiting passenger history">
          <path d="M 0 40 L 156 40" stroke="rgba(23,32,24,0.16)" strokeWidth="1" />
          <path d={path} fill="none" stroke="#1f6f46" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>

      <div className="mt-2 flex items-center gap-1 text-[11px] text-[#4c584b]">
        <Route className="h-3 w-3 shrink-0" />
        <span className="truncate">
          {linkedRoutes.map((route) => route.name).join(", ") || "No route"}
          {linkedBuses.length ? ` - ${linkedBuses.length} bus${linkedBuses.length === 1 ? "" : "es"}` : ""}
        </span>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-1">
        <Button type="button" title="Move stop to the opposite side of the road" size="icon" variant="secondary" className="h-7 w-full" onClick={() => flipStopSide(stop.id)}>
          <ArrowLeftRight className="h-3.5 w-3.5" />
        </Button>
        <Button type="button" title="Remove stop" size="icon" variant="destructive" className="h-7 w-full" onClick={() => removeStop(stop.id)}>
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
    </aside>
  );
}
