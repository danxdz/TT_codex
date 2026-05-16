"use client";

import { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Building2,
  Bug,
  Bus,
  Check,
  ClipboardList,
  Coins,
  Factory,
  Menu,
  MapPinned,
  MousePointer2,
  Plus,
  Route,
  RotateCcw,
  Trash2,
  Warehouse,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { BUS_CAPACITY, WORLD_SIZE_PRESETS } from "@/lib/game/constants";
import { SAVE_STORAGE_KEY, useGameStore } from "@/lib/game/store";
import type { WorldSize } from "@/lib/game/types";

const toolLabels = {
  select: "Select",
  "build-road": "Build road",
  "remove-road": "Remove road",
  "build-stop": "Build bus stop",
  "build-depot": "Build bus depot",
  "buy-bus": "Buy bus",
  "create-route": "Create route",
  terrain: "Terrain",
};

function randomSeed() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID().slice(0, 8);
  }

  return Math.random().toString(36).slice(2, 10);
}

function setSeedUrl(seed: string) {
  if (typeof window === "undefined") {
    return;
  }

  const url = new URL(window.location.href);
  url.searchParams.set("seed", seed);
  window.history.replaceState(null, "", url);
}

export function GameHUD() {
  const money = useGameStore((state) => state.money);
  const selectedTool = useGameStore((state) => state.selectedTool);
  const hoveredTile = useGameStore((state) => state.hoveredTile);
  const selectedTile = useGameStore((state) => state.selectedTile);
  const tiles = useGameStore((state) => state.tiles);
  const stops = useGameStore((state) => state.stops);
  const depots = useGameStore((state) => state.depots);
  const cities = useGameStore((state) => state.cities);
  const industries = useGameStore((state) => state.industries);
  const routes = useGameStore((state) => state.routes);
  const buses = useGameStore((state) => state.buses);
  const logs = useGameStore((state) => state.logs);
  const debugEvents = useGameStore((state) => state.debugEvents);
  const worldSeed = useGameStore((state) => state.worldSeed);
  const worldSize = useGameStore((state) => state.worldSize);
  const worldBounds = useGameStore((state) => state.worldBounds);
  const roadDraftPoints = useGameStore((state) => state.roadDraftPoints);
  const selectedRoadAlignmentId = useGameStore((state) => state.selectedRoadAlignmentId);
  const selectedBusId = useGameStore((state) => state.selectedBusId);
  const selectedRouteId = useGameStore((state) => state.selectedRouteId);
  const showGrid = useGameStore((state) => state.showGrid);
  const showShadows = useGameStore((state) => state.showShadows);
  const setTool = useGameStore((state) => state.setTool);
  const commitRoadDraft = useGameStore((state) => state.commitRoadDraft);
  const undoRoadDraftPoint = useGameStore((state) => state.undoRoadDraftPoint);
  const cancelRoadDraft = useGameStore((state) => state.cancelRoadDraft);
  const removeStop = useGameStore((state) => state.removeStop);
  const removeDepot = useGameStore((state) => state.removeDepot);
  const removeBus = useGameStore((state) => state.removeBus);
  const removeRoute = useGameStore((state) => state.removeRoute);
  const assignBusRoute = useGameStore((state) => state.assignBusRoute);
  const startBusService = useGameStore((state) => state.startBusService);
  const sendBusToDepot = useGameStore((state) => state.sendBusToDepot);
  const startRouteBuses = useGameStore((state) => state.startRouteBuses);
  const sendRouteBusesToDepot = useGameStore((state) => state.sendRouteBusesToDepot);
  const selectRoute = useGameStore((state) => state.selectRoute);
  const removeRouteWaypoint = useGameStore((state) => state.removeRouteWaypoint);
  const moveRouteWaypoint = useGameStore((state) => state.moveRouteWaypoint);
  const regenerateWorld = useGameStore((state) => state.regenerateWorld);
  const selectBus = useGameStore((state) => state.selectBus);
  const setShowGrid = useGameStore((state) => state.setShowGrid);
  const setShowShadows = useGameStore((state) => state.setShowShadows);
  const clearDebugEvents = useGameStore((state) => state.clearDebugEvents);
  const [seedDraft, setSeedDraft] = useState(worldSeed);
  const [worldSizeDraft, setWorldSizeDraft] = useState<WorldSize>(worldSize);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [desktopMenuOpen, setDesktopMenuOpen] = useState(true);
  const [mobilePanel, setMobilePanel] = useState<"overview" | "fleet" | "routes" | "world">("overview");
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied">("idle");

  useEffect(() => {
    setSeedDraft(worldSeed);
  }, [worldSeed]);

  useEffect(() => {
    setWorldSizeDraft(worldSize);
  }, [worldSize]);

  const applySeed = (seed: string, size: WorldSize = worldSizeDraft) => {
    const nextSeed = seed.trim() || worldSeed;
    setSeedDraft(nextSeed);
    setWorldSizeDraft(size);
    setSeedUrl(nextSeed);
    regenerateWorld(nextSeed, size);
  };

  const copyDiagnostics = async () => {
    const state = useGameStore.getState();
    const savedText = typeof window !== "undefined" ? window.localStorage.getItem(SAVE_STORAGE_KEY) : null;
    const payload = {
      at: new Date().toISOString(),
      seed: state.worldSeed,
      worldSize: state.worldSize,
      worldBounds: state.worldBounds,
      save: {
        hydrated: useGameStore.persist.hasHydrated(),
        present: Boolean(savedText),
        bytes: savedText?.length ?? 0,
      },
      tool: state.selectedTool,
      hoveredTile: state.hoveredTile,
      selectedTile: state.selectedTile,
      selectedRoadAlignmentId: state.selectedRoadAlignmentId,
      routeDraftStopIds: state.routeDraftStopIds,
      roadDraftPoints: state.roadDraftPoints,
      selectedBusId: state.selectedBusId,
      stops: state.stops.map((stop) => ({
        id: stop.id,
        name: stop.name,
        x: stop.x,
        y: stop.y,
        roadAlignmentId: stop.roadAlignmentId ?? null,
        roadPathFraction: stop.roadPathFraction ?? null,
        side: stop.side,
        passengers: stop.passengers,
      })),
      routes: state.routes.map((route) => ({
        id: route.id,
        name: route.name,
        stopIds: route.stopIds,
        pathLength: route.path.length,
      })),
      roadAlignments: state.roadAlignments.map((alignment) => ({
        id: alignment.id,
        controls: alignment.controlPoints,
        nodeIds: alignment.nodeIds,
        pathLength: alignment.path.length,
      })),
      buses: state.buses.map((bus) => ({
        id: bus.id,
        routeId: bus.routeId,
        status: bus.status,
        paused: Boolean(bus.paused),
        x: Number(bus.x.toFixed(2)),
        y: Number(bus.y.toFixed(2)),
        direction: bus.direction,
        pathIndex: bus.pathIndex,
        progress: Number(bus.progress.toFixed(3)),
        legPathLength: bus.legPath?.length ?? 0,
        turnaroundPathLength: bus.turnaroundPath?.length ?? 0,
        pendingDirection: bus.pendingDirection ?? null,
      })),
      debugEvents: state.debugEvents,
    };
    const text = JSON.stringify(payload, null, 2);
    console.log("Transport diagnostics", payload);

    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        setCopyStatus("copied");
        window.setTimeout(() => setCopyStatus("idle"), 1400);
      }
    } catch {
      setCopyStatus("idle");
    }
  };

  const seedForm = (className: string) => (
    <form
      className={className}
      onSubmit={(event) => {
        event.preventDefault();
        applySeed(seedDraft);
      }}
    >
	      <div className="flex items-center justify-between gap-2">
	        <span className="font-semibold text-[#172018]">Seed</span>
	        <span className="truncate font-mono text-[11px] text-[#4c584b]" title={worldSeed}>
	          {worldSeed} - {worldBounds.width}x{worldBounds.height}
	        </span>
	      </div>
	      <div className="flex flex-wrap gap-1.5">
	        <input
	          className="min-w-[9rem] flex-1 rounded border border-black/15 bg-white px-2 py-1 text-xs"
	          value={seedDraft}
	          onChange={(event) => setSeedDraft(event.target.value)}
	          title="World seed"
	        />
	        <select
	          className="rounded border border-black/15 bg-white px-2 py-1 text-xs"
	          value={worldSizeDraft}
	          title="World size"
	          onChange={(event) => setWorldSizeDraft(event.target.value as WorldSize)}
	        >
	          {Object.entries(WORLD_SIZE_PRESETS).map(([size, preset]) => (
	            <option key={size} value={size}>
	              {preset.label}
	            </option>
	          ))}
	        </select>
	        <Button type="submit" title="Regenerate this seed" size="sm" variant="secondary">
	          Load
	        </Button>
        <Button
          type="button"
	          title="Generate random seed"
	          size="sm"
	          variant="secondary"
	          onClick={() => applySeed(randomSeed(), worldSizeDraft)}
	        >
          Random
        </Button>
      </div>
    </form>
  );

  const diagnosticsPanel = (className: string) => (
    <div className={className}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 font-semibold text-[#172018]">
          <Bug className="h-3.5 w-3.5 text-[#8b4a2b]" />
          Diagnostics
        </div>
        <div className="flex gap-1.5">
          <Button type="button" title="Copy diagnostics snapshot" size="sm" variant="secondary" onClick={copyDiagnostics}>
            <ClipboardList className="h-3.5 w-3.5" />
            {copyStatus === "copied" ? "Copied" : "Copy"}
          </Button>
          <Button
            type="button"
            title="Clear diagnostics"
            size="sm"
            variant="secondary"
            disabled={debugEvents.length === 0}
            onClick={clearDebugEvents}
          >
            Clear
          </Button>
        </div>
      </div>
      <div className="max-h-36 space-y-1 overflow-y-auto rounded border border-black/10 bg-[#f7f4ea]/70 p-2 font-mono text-[10px] leading-4 text-[#334033]">
        {debugEvents.length > 0 ? (
          debugEvents.slice(0, 12).map((event) => (
            <p key={event.id}>
              <span className="font-semibold text-[#7a4d23]">[{event.tag}]</span> {event.message}
            </p>
          ))
        ) : (
          <p>No diagnostics yet.</p>
        )}
      </div>
    </div>
  );

  const waitingPassengers = stops.reduce((total, stop) => total + stop.passengers, 0);
  const onboardPassengers = buses.reduce((total, bus) => total + bus.passengers, 0);
  const selectedMapTile = selectedTile ? tiles[selectedTile.y]?.[selectedTile.x] : null;
  const selectedStop = selectedMapTile?.stopId
    ? stops.find((stop) => stop.id === selectedMapTile.stopId)
    : selectedTile
      ? stops.find((stop) => stop.x === selectedTile.x && stop.y === selectedTile.y)
      : null;
  const selectedDepot = selectedMapTile?.depotId
    ? depots.find((depot) => depot.id === selectedMapTile.depotId)
    : selectedTile
      ? depots.find((depot) => selectedTile.x >= depot.x && selectedTile.x <= depot.x + 1 && selectedTile.y >= depot.y && selectedTile.y <= depot.y + 1)
      : null;
  const selectedRoad = useGameStore((state) =>
    state.roadAlignments.find((alignment) => alignment.id === state.selectedRoadAlignmentId),
  );
  const selectedBus = buses.find((bus) => bus.id === selectedBusId);
  const selectedBusRoute = selectedBus?.routeId ? routes.find((route) => route.id === selectedBus.routeId) : null;
  const linkedStopRoutes = selectedStop
    ? routes.filter((route) => route.stopIds.includes(selectedStop.id))
    : [];
	  const linkedRoadRoutes = selectedRoad
	    ? routes.filter((route) =>
	        route.path.some((point) => selectedRoad.path.some((roadPoint) => roadPoint.x === point.x && roadPoint.y === point.y)),
	      )
	    : [];
  const routeStopName = (stopId: string) => stops.find((stop) => stop.id === stopId)?.name ?? stopId;
  const extendRoute = (routeId: string) => {
    selectRoute(routeId);
    setTool("create-route");
    setMobilePanel("routes");
  };
  const routeCard = (route: (typeof routes)[number]) => {
    const routeBuses = buses.filter((bus) => bus.routeId === route.id);
    const isSelectedRoute = selectedRouteId === route.id;

    return (
      <div
        key={route.id}
        className={`rounded border p-2 ${isSelectedRoute ? "border-[#1e4fbf]/45 bg-[#e7f0ff]" : "border-black/10 bg-white/70"}`}
      >
        <div className="flex items-start justify-between gap-2">
          <button type="button" className="min-w-0 text-left font-medium text-[#172018] hover:underline" onClick={() => selectRoute(route.id)}>
            {route.name}
          </button>
          <span className="shrink-0 text-[11px] text-[#4c584b]">{routeBuses.length} bus(es)</span>
        </div>
        <div className="mt-1 text-[11px] text-[#4c584b]">
          {route.path.length > 0 ? `${route.path.length} path points` : "disconnected"}
          {isSelectedRoute && selectedTool === "create-route" ? " - click stops to add" : ""}
        </div>
        <div className="mt-2 space-y-1">
          {route.stopIds.map((stopId, index) => (
            <div key={`${route.id}-${stopId}-${index}`} className="flex items-center gap-1 rounded border border-black/10 bg-white/65 p-1">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#315f4a] text-[11px] font-semibold text-white">
                {index + 1}
              </span>
              <span className="min-w-0 flex-1 truncate" title={routeStopName(stopId)}>
                {routeStopName(stopId)}
              </span>
              <Button
                type="button"
                title="Move waypoint earlier"
                size="icon"
                variant="secondary"
                className="h-6 w-6 shrink-0"
                disabled={index === 0}
                onClick={() => moveRouteWaypoint(route.id, index, -1)}
              >
                <ArrowUp className="h-3 w-3" />
              </Button>
              <Button
                type="button"
                title="Move waypoint later"
                size="icon"
                variant="secondary"
                className="h-6 w-6 shrink-0"
                disabled={index === route.stopIds.length - 1}
                onClick={() => moveRouteWaypoint(route.id, index, 1)}
              >
                <ArrowDown className="h-3 w-3" />
              </Button>
              <Button
                type="button"
                title="Remove waypoint"
                size="icon"
                variant="secondary"
                className="h-6 w-6 shrink-0"
                disabled={route.stopIds.length <= 2}
                onClick={() => removeRouteWaypoint(route.id, index)}
              >
                <X className="h-3 w-3" />
              </Button>
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Button type="button" title="Add more stops to this route" size="sm" variant={isSelectedRoute && selectedTool === "create-route" ? "default" : "secondary"} onClick={() => extendRoute(route.id)}>
            <Plus className="h-3.5 w-3.5" />
            Extend
          </Button>
          <Button type="button" title="Start route buses" size="sm" variant="secondary" onClick={() => startRouteBuses(route.id)}>
            Start
          </Button>
          <Button type="button" title="Send route buses to depot" size="sm" variant="secondary" onClick={() => sendRouteBusesToDepot(route.id)}>
            Depot
          </Button>
          <Button type="button" title="Remove route" size="sm" variant="secondary" onClick={() => removeRoute(route.id)}>
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    );
  };

  return (
    <div className="pointer-events-none absolute inset-x-2 top-3 z-30 flex items-start justify-between gap-3 sm:inset-x-4 sm:top-4 md:gap-4">
      <section className="pointer-events-auto flex w-full items-center justify-between gap-2 rounded-md border border-black/10 bg-white/90 p-2 text-xs text-[#172018] shadow-lg backdrop-blur md:hidden">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <Coins className="h-3.5 w-3.5 text-[#b7791f]" />
            ${money.toLocaleString()}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <MousePointer2 className="h-3.5 w-3.5 text-[#315f4a]" />
            {toolLabels[selectedTool]}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Bus className="h-3.5 w-3.5 text-[#1e4fbf]" />
            {buses.length}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Route className="h-3.5 w-3.5 text-[#b7791f]" />
            {routes.length}
          </span>
        </div>
        <Button
          type="button"
          title="Open game menu"
          size="icon"
          className="h-9 w-9 shrink-0"
          onClick={() => setMobileMenuOpen(true)}
        >
          <Menu className="h-4 w-4" />
        </Button>
      </section>

      {mobileMenuOpen ? (
        <section className="pointer-events-auto fixed inset-x-2 bottom-20 top-3 z-30 overflow-hidden rounded-md border border-black/10 bg-white/95 text-xs text-[#172018] shadow-2xl backdrop-blur md:hidden">
          <div className="flex items-center justify-between border-b border-black/10 p-2">
            <div className="font-semibold">Game Menu</div>
            <Button
              type="button"
              title="Close menu"
              size="icon"
              variant="secondary"
              className="h-8 w-8"
              onClick={() => setMobileMenuOpen(false)}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="grid grid-cols-4 gap-1 border-b border-black/10 bg-[#f7f4ea]/80 p-1.5">
            {[
              { id: "overview" as const, label: "Info", icon: Coins },
              { id: "fleet" as const, label: "Fleet", icon: Bus },
              { id: "routes" as const, label: "Routes", icon: Route },
              { id: "world" as const, label: "World", icon: Building2 },
            ].map(({ id, label, icon: Icon }) => (
              <Button
                key={id}
                type="button"
                title={label}
                size="sm"
                variant={mobilePanel === id ? "default" : "secondary"}
                className="h-9 gap-1 px-1 text-[11px]"
                onClick={() => setMobilePanel(id)}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </Button>
            ))}
          </div>
          <div className="h-[calc(100%-5.8rem)] space-y-3 overflow-y-auto p-2 overscroll-contain">
            {mobilePanel === "overview" ? (
              <>
	            <div className="grid grid-cols-2 gap-2 rounded border border-black/10 bg-white/75 p-2">
	              <div className="font-semibold">${money.toLocaleString()}</div>
	              <div>{toolLabels[selectedTool]}</div>
	              <div>{stops.length} stops</div>
	              <div>{routes.length} routes</div>
	              <div>{buses.length}/{depots.reduce((total, depot) => total + depot.capacity, 0)} bays</div>
	              <div>{onboardPassengers}/{buses.length * BUS_CAPACITY || BUS_CAPACITY} pax</div>
	              <div>{cities.length} towns</div>
	              <div>{industries.length} sites</div>
	            </div>

	            <div className="grid grid-cols-2 gap-2 rounded border border-black/10 bg-white/75 p-2">
	              <Button type="button" title="Show or hide terrain grid" size="sm" variant={showGrid ? "default" : "secondary"} onClick={() => setShowGrid(!showGrid)}>
	                Grid
	              </Button>
	              <Button type="button" title="Show or hide contact shadows" size="sm" variant={showShadows ? "default" : "secondary"} onClick={() => setShowShadows(!showShadows)}>
	                Shadows
	              </Button>
	            </div>

	            {seedForm("grid gap-1.5 rounded border border-black/10 bg-white/75 p-2")}

            {roadDraftPoints.length > 0 ? (
              <div className="rounded border border-black/10 bg-white/75 p-2">
                <div className="mb-2 font-semibold">Road draft: {roadDraftPoints.length} controls</div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" title="Finish road" size="sm" disabled={roadDraftPoints.length < 2} onClick={() => commitRoadDraft()}>
                    <Check className="h-4 w-4" />
                    Finish
                  </Button>
                  <Button type="button" title="Undo last road point" size="sm" variant="secondary" onClick={undoRoadDraftPoint}>
                    <RotateCcw className="h-4 w-4" />
                    Undo
                  </Button>
                  <Button type="button" title="Cancel road draft" size="sm" variant="secondary" onClick={cancelRoadDraft}>
                    <X className="h-4 w-4" />
                    Cancel
                  </Button>
                </div>
              </div>
            ) : null}

            {selectedBus ? (
              <div className="rounded border border-black/10 bg-white/75 p-2">
                <div className="font-semibold">Bus control: {selectedBus.id}</div>
                <select
                  className="mt-2 w-full rounded border border-black/15 bg-white px-2 py-1 text-xs"
                  value={selectedBus.routeId ?? ""}
                  onChange={(event) => assignBusRoute(selectedBus.id, event.target.value || null)}
                >
                  <option value="">No route</option>
                  {routes.map((route) => (
                    <option key={route.id} value={route.id}>
                      {route.name}
                    </option>
                  ))}
                </select>
                <div className="mt-2">
                  {selectedBus.autoRefuel && selectedBus.status === "to-depot" ? "refuel trip" : selectedBus.autoRefuel && selectedBus.status === "in-depot" ? "refueling" : selectedBus.status} - {selectedBus.passengers}/{BUS_CAPACITY} pax - {Math.round((selectedBus.energy / selectedBus.maxEnergy) * 100)}%
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Button type="button" title="Start service" size="sm" variant="secondary" disabled={!selectedBusRoute || selectedBus.status === "in-service"} onClick={() => startBusService(selectedBus.id)}>
                    Start
                  </Button>
                  <Button type="button" title="Send home" size="sm" variant="secondary" disabled={selectedBus.status !== "in-service"} onClick={() => sendBusToDepot(selectedBus.id)}>
                    Home
                  </Button>
                  <Button type="button" title="Remove bus" size="sm" variant="secondary" onClick={() => removeBus(selectedBus.id)}>
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </Button>
                </div>
              </div>
            ) : null}

            {selectedStop ? (
              <div className="rounded border border-black/10 bg-white/75 p-2">
                <div className="font-semibold">{selectedStop.name}</div>
                <div>Waiting: {selectedStop.passengers}</div>
                <div>Fare: {selectedStop.farePercent ?? 100}%</div>
                <div>Appeal: {selectedStop.appeal ?? 100}%</div>
                <div>Routes: {linkedStopRoutes.map((route) => route.name).join(", ") || "none"}</div>
              </div>
            ) : null}

            {selectedDepot ? (
              <div className="rounded border border-black/10 bg-white/75 p-2">
                <div className="font-semibold">{selectedDepot.name}</div>
                <div>Bus bays: {selectedDepot.capacity}</div>
                <div>Fleet: {buses.length}/{depots.reduce((total, depot) => total + depot.capacity, 0)}</div>
              </div>
            ) : null}
            {logs.length > 0 ? (
              <div className="space-y-1 rounded border border-black/10 bg-white/75 p-2">
                <div className="font-semibold">Log</div>
                {logs.map((log) => (
                  <p key={log.id}>{log.text}</p>
                ))}
              </div>
            ) : null}
            {diagnosticsPanel("rounded border border-black/10 bg-white/75 p-2")}
              </>
            ) : null}

            {mobilePanel === "fleet" ? (
            <div className="space-y-2">
              <div className="font-semibold">Fleet</div>
              {buses.map((bus) => {
                const busRoute = bus.routeId ? routes.find((route) => route.id === bus.routeId) : null;
                return (
                  <div key={bus.id} className="rounded border border-black/10 bg-white/75 p-2">
                    <div className="flex items-center justify-between gap-2">
                      <button type="button" className="font-medium hover:underline" onClick={() => selectBus(bus.id)}>
                        {bus.id}
                      </button>
                      <span>{bus.status}</span>
                    </div>
                    <div>{busRoute?.name ?? "No route"} - {bus.passengers}/{BUS_CAPACITY} pax - {Math.round((bus.energy / bus.maxEnergy) * 100)}%</div>
                    <select
                      className="mt-1 w-full rounded border border-black/15 bg-white px-2 py-1 text-xs"
                      value={bus.routeId ?? ""}
                      onChange={(event) => assignBusRoute(bus.id, event.target.value || null)}
                    >
                      <option value="">No route</option>
                      {routes.map((route) => (
                        <option key={route.id} value={route.id}>
                          {route.name}
                        </option>
                      ))}
                    </select>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <Button type="button" title="Select bus" size="sm" variant="secondary" onClick={() => selectBus(bus.id)}>
                        Select
                      </Button>
                      <Button type="button" title="Start service" size="sm" variant="secondary" disabled={!busRoute || bus.status === "in-service"} onClick={() => startBusService(bus.id)}>
                        Start
                      </Button>
                      <Button type="button" title="Send home" size="sm" variant="secondary" disabled={bus.status !== "in-service"} onClick={() => sendBusToDepot(bus.id)}>
                        Home
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
            ) : null}

	            {mobilePanel === "routes" ? (
	            <div className="space-y-2">
	              <div className="font-semibold">Routes</div>
	              {routes.map((route) => routeCard(route))}
	            </div>
	            ) : null}

            {mobilePanel === "world" ? (
              <>
            <div className="grid gap-2">
              <div className="font-semibold">World</div>
              <div className="rounded border border-black/10 bg-white/75 p-2">
                <div className="font-medium">Settlements</div>
                {cities.map((city) => (
                  <div key={city.id}>{city.name}: {city.population}</div>
                ))}
              </div>
              <div className="rounded border border-black/10 bg-white/75 p-2">
                <div className="font-medium">Production</div>
                {industries.map((industry) => (
                  <div key={industry.id}>
                    {industry.name}: {industry.produces}{industry.demand ? ` needs ${industry.demand}` : ""}
                  </div>
                ))}
              </div>
            </div>
              </>
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="pointer-events-auto hidden max-h-[42vh] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-md border border-black/10 bg-white/88 p-2.5 text-xs text-[#172018] shadow-lg backdrop-blur sm:p-3 sm:text-sm md:block md:max-h-none md:max-w-none">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 font-semibold">
            <Coins className="h-4 w-4 text-[#b7791f]" />
            ${money.toLocaleString()}
          </span>
          <span className="inline-flex items-center gap-2">
            <MousePointer2 className="h-4 w-4 text-[#315f4a]" />
            {toolLabels[selectedTool]}
          </span>
          <span className="inline-flex items-center gap-2">
            <MapPinned className="h-4 w-4 text-[#9f2f2f]" />
            {stops.length} stops
          </span>
          <span className="inline-flex items-center gap-2">
            <Warehouse className="h-4 w-4 text-[#5b4a38]" />
            {buses.length}/{depots.reduce((total, depot) => total + depot.capacity, 0)} bays
          </span>
          <span className="inline-flex items-center gap-2">
            <Route className="h-4 w-4 text-[#b7791f]" />
            {routes.length} routes
          </span>
          <span className="inline-flex items-center gap-2">
            <Building2 className="h-4 w-4 text-[#8b4a2b]" />
            {cities.length} towns
          </span>
          <span className="inline-flex items-center gap-2">
            <Factory className="h-4 w-4 text-[#46673c]" />
            {industries.length} sites
          </span>
          <span className="inline-flex items-center gap-2">
            <Bus className="h-4 w-4 text-[#1e4fbf]" />
            {onboardPassengers}/{buses.length * BUS_CAPACITY || BUS_CAPACITY}
          </span>
        </div>
	        <div className="mt-2 text-xs text-[#4c584b]">
	          Hover {hoveredTile ? `${hoveredTile.x}, ${hoveredTile.y}` : "--"} - Selected{" "}
	          {selectedTile ? `${selectedTile.x}, ${selectedTile.y}` : "--"} - Waiting {waitingPassengers}
	          {roadDraftPoints.length > 0 ? ` - Road controls ${roadDraftPoints.length}` : ""}
	          {selectedRoadAlignmentId ? " - Road selected" : ""}
	        </div>
	        <div className="mt-2 flex flex-wrap gap-1.5">
	          <Button type="button" title="Show or hide terrain grid" size="sm" variant={showGrid ? "default" : "secondary"} onClick={() => setShowGrid(!showGrid)}>
	            Grid
	          </Button>
	          <Button type="button" title="Show or hide contact shadows" size="sm" variant={showShadows ? "default" : "secondary"} onClick={() => setShowShadows(!showShadows)}>
	            Shadows
	          </Button>
	        </div>
	        {seedForm("mt-3 grid gap-1.5 rounded border border-black/10 bg-white/70 p-2 md:hidden")}
        {roadDraftPoints.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              type="button"
              title="Finish road"
              size="sm"
              disabled={roadDraftPoints.length < 2}
              onClick={() => commitRoadDraft()}
            >
              <Check className="h-4 w-4" />
              Finish
            </Button>
            <Button type="button" title="Undo last road point" size="sm" variant="secondary" onClick={undoRoadDraftPoint}>
              <RotateCcw className="h-4 w-4" />
              Undo
            </Button>
            <Button type="button" title="Cancel road draft" size="sm" variant="secondary" onClick={cancelRoadDraft}>
              <X className="h-4 w-4" />
              Cancel
            </Button>
          </div>
        ) : null}
        {selectedStop ? (
          <div className="mt-3 rounded border border-black/10 bg-white/70 p-2 text-xs">
            <div className="font-semibold">{selectedStop.name}</div>
            <div>Waiting: {selectedStop.passengers}</div>
            <div>Fare: {selectedStop.farePercent ?? 100}%</div>
            <div>Appeal: {selectedStop.appeal ?? 100}%</div>
            <div>Routes: {linkedStopRoutes.map((route) => route.name).join(", ") || "none"}</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Button type="button" title="Remove stop" size="sm" variant="secondary" onClick={() => removeStop(selectedStop.id)}>
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </Button>
            </div>
          </div>
        ) : null}
        {selectedRoad ? (
          <div className="mt-3 rounded border border-black/10 bg-white/70 p-2 text-xs">
            <div className="font-semibold">{selectedRoad.name}</div>
            <div>Controls: {selectedRoad.controlPoints.length}</div>
            <div>Network nodes: {selectedRoad.nodeIds.length}</div>
            <div>Routes: {linkedRoadRoutes.map((route) => route.name).join(", ") || "none"}</div>
          </div>
        ) : null}
        {selectedDepot ? (
          <div className="mt-3 rounded border border-black/10 bg-white/70 p-2 text-xs">
            <div className="font-semibold">{selectedDepot.name}</div>
            <div>Bus bays: {selectedDepot.capacity}</div>
            <div>Fleet: {buses.length}/{depots.reduce((total, depot) => total + depot.capacity, 0)}</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Button type="button" title="Remove depot" size="sm" variant="secondary" onClick={() => removeDepot(selectedDepot.id)}>
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </Button>
            </div>
          </div>
        ) : null}
        {selectedBus ? (
          <div className="mt-3 rounded border border-black/10 bg-white/70 p-2 text-xs">
            <div className="font-semibold">Bus control: {selectedBus.id}</div>
            <label className="mt-1 block">
              <span className="mb-1 block text-[#4c584b]">Route</span>
              <select
                className="w-full rounded border border-black/15 bg-white px-2 py-1 text-xs"
                value={selectedBus.routeId ?? ""}
                onChange={(event) => assignBusRoute(selectedBus.id, event.target.value || null)}
              >
                <option value="">none</option>
                {routes.map((route) => (
                  <option key={route.id} value={route.id}>
                    {route.name}
                  </option>
                ))}
              </select>
            </label>
            <div>Passengers: {selectedBus.passengers}/{BUS_CAPACITY}</div>
            <div>Energy: {Math.round((selectedBus.energy / selectedBus.maxEnergy) * 100)}% {selectedBus.fuel}</div>
            <div>Position: {selectedBus.x.toFixed(1)}, {selectedBus.y.toFixed(1)}</div>
            <div>
              State: {selectedBus.autoRefuel && selectedBus.status === "to-depot" ? "refuel trip" : selectedBus.autoRefuel && selectedBus.status === "in-depot" ? "refueling" : selectedBus.status === "in-service" && (selectedBus.dwellRemainingSeconds ?? 0) > 0 ? "loading" : selectedBus.status}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Button
                type="button"
                title="Start service"
                size="sm"
                variant="secondary"
                disabled={!selectedBusRoute || selectedBus.status === "in-service"}
                onClick={() => startBusService(selectedBus.id)}
              >
                Start
              </Button>
              <Button
                type="button"
                title="Send to depot"
                size="sm"
                variant="secondary"
                disabled={selectedBus.status !== "in-service"}
                onClick={() => sendBusToDepot(selectedBus.id)}
              >
                Send home
              </Button>
              <Button type="button" title="Remove bus" size="sm" variant="secondary" onClick={() => removeBus(selectedBus.id)}>
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </Button>
            </div>
          </div>
        ) : null}
      </section>

      <div className="hidden items-start gap-2 md:flex">
        {desktopMenuOpen ? (
          <section className="pointer-events-auto max-h-[calc(100vh-2rem)] w-[22rem] max-w-sm overflow-y-auto overscroll-contain rounded-md border border-black/10 bg-white/88 p-3 text-xs text-[#334033] shadow-lg backdrop-blur">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="font-semibold text-[#172018]">Game Menu</div>
              <Button
                type="button"
                title="Close game menu"
                size="icon"
                variant="secondary"
                className="h-8 w-8"
                onClick={() => setDesktopMenuOpen(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            {seedForm("mb-2 grid gap-1.5")}
            {buses.length > 0 ? (
              <div className="mb-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-[#172018]">Fleet</div>
                  <div>{buses.length}/{depots.reduce((total, depot) => total + depot.capacity, 0)} bays</div>
                </div>
                {buses.map((bus) => {
                  const busRoute = bus.routeId ? routes.find((route) => route.id === bus.routeId) : null;
                  const isSelected = selectedBusId === bus.id;
                  return (
                    <div
                      key={bus.id}
                      className={`rounded border p-2 ${isSelected ? "border-[#1e4fbf]/45 bg-[#e7f0ff]" : "border-black/10 bg-white/70"}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          className="text-left font-medium text-[#172018] hover:underline"
                          onClick={() => selectBus(bus.id)}
                        >
                          {bus.id}
                        </button>
                        <span>{bus.status === "in-service" && (bus.dwellRemainingSeconds ?? 0) > 0 ? "loading" : bus.status}</span>
                      </div>
                      <div>{busRoute?.name ?? "No route"} - {bus.passengers}/{BUS_CAPACITY} pax - {Math.round((bus.energy / bus.maxEnergy) * 100)}%</div>
                      <select
                        className="mt-1 w-full rounded border border-black/15 bg-white px-2 py-1 text-xs"
                        value={bus.routeId ?? ""}
                        onChange={(event) => assignBusRoute(bus.id, event.target.value || null)}
                        title="Assign route"
                      >
                        <option value="">No route</option>
                        {routes.map((route) => (
                          <option key={route.id} value={route.id}>
                            {route.name}
                          </option>
                        ))}
                      </select>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        <Button
                          type="button"
                          title="Select bus"
                          size="sm"
                          variant="secondary"
                          onClick={() => selectBus(bus.id)}
                        >
                          Select
                        </Button>
                        <Button
                          type="button"
                          title="Start service"
                          size="sm"
                          variant="secondary"
                          disabled={!busRoute || bus.status === "in-service"}
                          onClick={() => startBusService(bus.id)}
                        >
                          Start
                        </Button>
                        <Button
                          type="button"
                          title="Send home"
                          size="sm"
                          variant="secondary"
                          disabled={bus.status !== "in-service"}
                          onClick={() => sendBusToDepot(bus.id)}
                        >
                          Home
                        </Button>
                        <Button type="button" title="Remove bus" size="sm" variant="secondary" onClick={() => removeBus(bus.id)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
	            {routes.length > 0 ? (
	              <div className="mb-3 space-y-2">
	                <div className="font-semibold text-[#172018]">Routes</div>
	                {routes.map((route) => routeCard(route))}
	              </div>
	            ) : null}
            <div className="mb-3 grid gap-2">
              <div className="font-semibold text-[#172018]">World</div>
              <div className="rounded border border-black/10 bg-white/70 p-2">
                <div className="font-medium">Settlements</div>
                {cities.map((city) => (
                  <div key={city.id}>
                    {city.name}: {city.population} people
                  </div>
                ))}
              </div>
              <div className="rounded border border-black/10 bg-white/70 p-2">
                <div className="font-medium">Production</div>
                {industries.map((industry) => (
                  <div key={industry.id}>
                    {industry.name}: {industry.produces}
                    {industry.demand ? ` needs ${industry.demand}` : ""}
                  </div>
                ))}
              </div>
            </div>
            {diagnosticsPanel("mb-3 rounded border border-black/10 bg-white/70 p-2")}
            {logs.map((log) => (
              <p key={log.id} className="leading-5">
                {log.text}
              </p>
            ))}
          </section>
        ) : (
          <Button
            type="button"
            title="Open game menu"
            size="icon"
            className="pointer-events-auto h-10 w-10"
            onClick={() => setDesktopMenuOpen(true)}
          >
            <Menu className="h-4 w-4" />
          </Button>
        )}
      </div>
    </div>
  );
}
