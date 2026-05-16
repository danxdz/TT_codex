"use client";

import { useEffect, useRef, useState } from "react";
import { Battery, Bus as BusIcon, Eye, EyeOff, Home, MapPinned, Pause, Pin, Play, Trash2, UsersRound, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { BUS_CAPACITY } from "@/lib/game/constants";
import { useGameStore } from "@/lib/game/store";

type WindowPosition = {
  x: number;
  y: number;
};

type PreviewSize = 1 | 2 | 3;

type InspectorConfig = {
  position: WindowPosition;
  panelPositions: Record<string, WindowPosition>;
  previewCollapsed: boolean;
  previewSize: PreviewSize;
};

const DEFAULT_POSITION: WindowPosition = { x: 18, y: 112 };
const INSPECTOR_CONFIG_KEY = "transport-tycoon-transport-inspector";

const PREVIEW_SIZES: Record<PreviewSize, { width: string; height: string; clampWidth: number; clampHeight: number }> = {
  1: { width: "w-[14.5rem] sm:w-[15.5rem]", height: "h-28", clampWidth: 248, clampHeight: 112 },
  2: { width: "w-[18.5rem] sm:w-[20rem]", height: "h-40", clampWidth: 320, clampHeight: 160 },
  3: { width: "w-[22rem] sm:w-[25rem]", height: "h-56", clampWidth: 400, clampHeight: 224 },
};

function clampPosition(position: WindowPosition, previewSize: PreviewSize = 1) {
  if (typeof window === "undefined") {
    return position;
  }

  const size = PREVIEW_SIZES[previewSize];
  return {
    x: Math.max(8, Math.min(window.innerWidth - size.clampWidth - 8, position.x)),
    y: Math.max(8, Math.min(window.innerHeight - size.clampHeight - 156, position.y)),
  };
}

function isPreviewSize(value: unknown): value is PreviewSize {
  return value === 1 || value === 2 || value === 3;
}

function readInspectorConfig(): InspectorConfig {
  const fallback: InspectorConfig = {
    position: DEFAULT_POSITION,
    panelPositions: {},
    previewCollapsed: false,
    previewSize: 1,
  };

  if (typeof window === "undefined") {
    return fallback;
  }

  try {
    const parsed = JSON.parse(window.localStorage.getItem(INSPECTOR_CONFIG_KEY) ?? "null") as Partial<InspectorConfig> | null;
    if (!parsed) {
      return fallback;
    }

    const previewSize = isPreviewSize(parsed.previewSize) ? parsed.previewSize : fallback.previewSize;
    const rawPosition = parsed.position;
    const position =
      rawPosition && Number.isFinite(rawPosition.x) && Number.isFinite(rawPosition.y)
        ? clampPosition(rawPosition, previewSize)
        : fallback.position;
    const panelPositions = Object.fromEntries(
      Object.entries(parsed.panelPositions ?? {}).filter((entry): entry is [string, WindowPosition] => {
        const position = entry[1];
        return Boolean(position && Number.isFinite(position.x) && Number.isFinite(position.y));
      }),
    );

    return {
      position,
      panelPositions,
      previewCollapsed: Boolean(parsed.previewCollapsed),
      previewSize,
    };
  } catch {
    return fallback;
  }
}

function offsetPosition(base: WindowPosition, index: number, previewSize: PreviewSize) {
  return clampPosition({ x: base.x + index * 26, y: base.y + index * 28 }, previewSize);
}

function useIsMobileLayout() {
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const update = () => setIsMobile(window.innerWidth < 768);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  return isMobile;
}

interface BusPanelProps {
  busId: string;
  index: number;
  position: WindowPosition;
  isMobile: boolean;
  previewCollapsed: boolean;
  previewSize: PreviewSize;
  setPreviewCollapsed: (collapsed: boolean | ((value: boolean) => boolean)) => void;
  setPreviewSize: (size: PreviewSize) => void;
  setPanelPosition: (busId: string, position: WindowPosition) => void;
  closePanel: (busId: string) => void;
}

function BusPanel({
  busId,
  index,
  position,
  isMobile,
  previewCollapsed,
  previewSize,
  setPreviewCollapsed,
  setPreviewSize,
  setPanelPosition,
  closePanel,
}: BusPanelProps) {
  const routes = useGameStore((state) => state.routes);
  const assignBusRoute = useGameStore((state) => state.assignBusRoute);
  const startBusService = useGameStore((state) => state.startBusService);
  const toggleBusPaused = useGameStore((state) => state.toggleBusPaused);
  const sendBusToDepot = useGameStore((state) => state.sendBusToDepot);
  const removeBus = useGameStore((state) => state.removeBus);
  const selectBus = useGameStore((state) => state.selectBus);
  const locateBus = useGameStore((state) => state.locateBus);
  const setBusCameraFollow = useGameStore((state) => state.setBusCameraFollow);
  const busCameraFollowId = useGameStore((state) => state.busCameraFollowId);
  const setBusCameraViewportForBus = useGameStore((state) => state.setBusCameraViewportForBus);
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const bus = useGameStore(
    useShallow((state) => {
      const candidate = state.buses.find((item) => item.id === busId);
      return candidate
        ? {
            id: candidate.id,
            routeId: candidate.routeId,
            passengers: candidate.passengers,
            tripFarePerPassenger: candidate.tripFarePerPassenger,
            energy: candidate.energy,
            maxEnergy: candidate.maxEnergy,
	            speed: candidate.speed,
	            status: candidate.status,
	            paused: candidate.paused,
	            autoRefuel: candidate.autoRefuel,
	            dwellRemainingSeconds: candidate.dwellRemainingSeconds,
	            dwellDurationSeconds: candidate.dwellDurationSeconds,
	          }
	        : null;
	    }),
  );
  const busRoute = bus?.routeId ? routes.find((route) => route.id === bus.routeId) : null;
	  const energyPercent = bus ? Math.round((bus.energy / bus.maxEnergy) * 100) : 0;
	  const speedKmh = bus ? Math.round(bus.speed * 16 * 3.6) : 0;
  const servicePercent =
    bus && (bus.dwellDurationSeconds ?? 0) > 0
      ? Math.round(Math.max(0, Math.min(1, 1 - (bus.dwellRemainingSeconds ?? 0) / (bus.dwellDurationSeconds ?? 1))) * 100)
      : 0;
  const isServicing = servicePercent > 0 && servicePercent < 100;
  const previewVisible = Boolean(bus && !previewCollapsed);
  const canStartBus = Boolean(bus && busRoute && bus.status !== "in-service" && bus.status !== "leaving-depot");
  const canPauseBus = Boolean(bus && bus.status !== "in-depot");
  const playPauseTitle = bus?.paused ? "Resume bus" : canStartBus ? "Start service" : "Pause bus";
  const playPauseDisabled = bus?.paused ? false : canStartBus ? false : !canPauseBus;
  const statusLabel = bus?.autoRefuel && bus.status === "to-depot" ? "refuel trip" : bus?.autoRefuel && bus.status === "in-depot" ? "refueling" : bus?.paused ? "paused" : bus?.status;
  const isFollowingBus = busCameraFollowId === bus?.id;
  const handlePlayPause = () => {
    if (!bus) {
      return;
    }

    if (bus.paused) {
      toggleBusPaused(bus.id);
      return;
    }

    if (canStartBus) {
      startBusService(bus.id);
      return;
    }

    if (canPauseBus) {
      toggleBusPaused(bus.id);
    }
  };

  useEffect(() => {
    if (!previewVisible) {
      setBusCameraViewportForBus(busId, null);
      return;
    }

    const syncViewport = () => {
      const rect = previewRef.current?.getBoundingClientRect();
      if (!rect) {
        return;
      }

      setBusCameraViewportForBus(busId, {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      });
    };

    syncViewport();
    window.addEventListener("resize", syncViewport);
    return () => {
      window.removeEventListener("resize", syncViewport);
      setBusCameraViewportForBus(busId, null);
    };
  }, [busId, previewVisible, previewSize, position, setBusCameraViewportForBus]);

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) {
        return;
      }

      setPanelPosition(busId, clampPosition({ x: event.clientX - drag.dx, y: event.clientY - drag.dy }, previewSize));
    };

    const handlePointerUp = () => {
      dragRef.current = null;
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [busId, previewSize, setPanelPosition]);

  useEffect(() => {
    if (!bus) {
      closePanel(busId);
    }
  }, [bus, busId, closePanel]);

  if (!bus) {
    return null;
  }

  return (
    <div
      className={`pointer-events-none ${isMobile ? "relative w-full" : `absolute ${PREVIEW_SIZES[previewSize].width}`}`}
      style={isMobile ? { zIndex: 20 + index } : { left: position.x, top: position.y, zIndex: 20 + index }}
    >
      <section className="pointer-events-none overflow-hidden rounded-md border border-black/15 text-xs text-[#172018] shadow-2xl">
        <div
          className={`pointer-events-auto flex touch-none items-center justify-between gap-2 border-b border-black/10 bg-[#f7f4ea] px-2 py-1 ${isMobile ? "" : "cursor-move"}`}
          onPointerDown={(event) => {
            if (isMobile) {
              return;
            }
            const rect = event.currentTarget.parentElement?.getBoundingClientRect();
            if (!rect) {
              return;
            }
            dragRef.current = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
          }}
          onDoubleClick={() => selectBus(bus.id)}
        >
          <div className="flex min-w-0 items-center gap-2">
            <BusIcon className="h-3.5 w-3.5 shrink-0 text-[#1e4fbf]" />
            <div className="min-w-0">
              <div className="truncate text-[12px] font-semibold">{bus.id}</div>
              <div className="truncate text-[10px] text-[#4c584b]">{busRoute?.name ?? "No route"}</div>
            </div>
          </div>
          <div className="flex shrink-0 gap-1">
            <Button
              type="button"
              title={previewCollapsed ? "Show camera preview" : "Hide camera preview"}
              size="icon"
              variant="ghost"
              className="h-6 w-6"
              onClick={() => setPreviewCollapsed((value) => !value)}
            >
              {previewCollapsed ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            </Button>
            <Button
              type="button"
              title="Locate bus on main map"
              size="icon"
              variant="ghost"
              className="h-6 w-6"
              onClick={() => locateBus(bus.id)}
            >
              <MapPinned className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              title={isFollowingBus ? "Stop following bus" : "Follow bus on main map"}
              size="icon"
              variant={isFollowingBus ? "default" : "ghost"}
              className="h-6 w-6"
              onClick={() => {
                selectBus(bus.id);
                setBusCameraFollow(isFollowingBus ? null : bus.id);
              }}
            >
              <Pin className="h-3.5 w-3.5" />
            </Button>
            <Button type="button" title="Close bus window" size="icon" variant="ghost" className="h-6 w-6" onClick={() => closePanel(bus.id)}>
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {previewVisible ? (
          <div
            ref={previewRef}
            className={`pointer-events-none relative ${PREVIEW_SIZES[previewSize].height} overflow-hidden border-b border-black/15 ring-1 ring-inset ring-white/55`}
          >
            <div className="absolute left-1.5 top-1.5 rounded bg-black/45 px-1.5 py-0.5 text-[10px] font-medium text-white">
              {bus.id}
            </div>
            <div className="pointer-events-auto absolute right-1.5 top-1.5 flex overflow-hidden rounded border border-white/40 bg-black/45 text-[10px] font-semibold text-white shadow">
              {([1, 2, 3] as const).map((size) => (
                <button
                  key={size}
                  type="button"
                  title={`${size}x preview size`}
                  className={`h-5 min-w-6 px-1.5 ${previewSize === size ? "bg-white text-[#172018]" : "hover:bg-white/20"}`}
                  onClick={() => setPreviewSize(size)}
                >
                  {size}x
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <div className="pointer-events-auto grid gap-1 bg-white/94 p-1.5 backdrop-blur">
	          <div className="grid grid-cols-3 gap-1 text-[10px]">
	            <div className="min-w-0 rounded border border-black/10 bg-white/70 px-1.5 py-0.5">
	              <div className="text-[9px] uppercase tracking-wide text-[#607060]">State</div>
	              <div className="flex min-w-0 items-center gap-1">
	              <MapPinned className="h-3 w-3 shrink-0 text-[#4c584b]" />
	              <div className="truncate font-semibold">{statusLabel}</div>
	              </div>
	            </div>
	            <div className="rounded border border-black/10 bg-white/70 px-1.5 py-0.5">
	              <div className="text-[9px] uppercase tracking-wide text-[#607060]">Load</div>
	              <div className="flex items-center gap-1">
	              <UsersRound className="h-3 w-3 text-[#4c584b]" />
	              <div className="font-semibold">{bus.passengers}/{BUS_CAPACITY}</div>
	              </div>
	            </div>
	            <div className="rounded border border-black/10 bg-white/70 px-1.5 py-0.5">
	              <div className="text-[9px] uppercase tracking-wide text-[#607060]">Energy</div>
	              <div className="flex items-center gap-1">
	              <Battery className="h-3 w-3 text-[#4c584b]" />
	              <div className="font-semibold">{energyPercent}%</div>
	              </div>
	            </div>
	          </div>
	
	          <div className="grid grid-cols-3 gap-1 text-[10px]">
	            <div className="rounded border border-black/10 bg-white/70 px-1.5 py-0.5">
	              <div className="text-[9px] uppercase tracking-wide text-[#607060]">Speed</div>
	              <div className="font-semibold">{speedKmh} km/h</div>
	            </div>
	            <div className="rounded border border-black/10 bg-white/70 px-1.5 py-0.5">
	              <div className="text-[9px] uppercase tracking-wide text-[#607060]">Ticket</div>
	              <div className="font-semibold">{bus.tripFarePerPassenger && bus.passengers > 0 ? `$${bus.tripFarePerPassenger}/pax` : "--"}</div>
	            </div>
	            <div className="rounded border border-black/10 bg-white/70 px-1.5 py-0.5">
	              <div className="text-[9px] uppercase tracking-wide text-[#607060]">Service</div>
	              <div className="font-semibold">{isServicing ? `${servicePercent}%` : "--"}</div>
	            </div>
	          </div>

          <label>
            <select
              className="h-7 w-full rounded border border-black/15 bg-white px-2 text-xs"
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
          </label>

	          <div className="grid grid-cols-3 gap-1">
            <Button
              type="button"
              title={playPauseTitle}
              size="icon"
              variant={bus.paused ? "default" : "secondary"}
              className="h-7 w-full"
              disabled={playPauseDisabled}
              onClick={handlePlayPause}
            >
              {bus.paused || canStartBus ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            </Button>
            <Button
              type="button"
              title="Send home"
              size="icon"
              variant="secondary"
              className="h-7 w-full"
              disabled={bus.status !== "in-service"}
              onClick={() => sendBusToDepot(bus.id)}
            >
              <Home className="h-4 w-4" />
            </Button>
            <Button type="button" title="Remove bus" size="icon" variant="destructive" className="h-7 w-full" onClick={() => removeBus(bus.id)}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}

export function BusInspectorWindow() {
  const [savedConfig] = useState(readInspectorConfig);
  const isMobile = useIsMobileLayout();
  const selectedBusId = useGameStore((state) => state.selectedBusId);
  const busIds = useGameStore(useShallow((state) => state.buses.map((bus) => bus.id)));
  const setBusCameraViewportForBus = useGameStore((state) => state.setBusCameraViewportForBus);
  const [openBusIds, setOpenBusIds] = useState<string[]>([]);
  const [previewCollapsed, setPreviewCollapsed] = useState(savedConfig.previewCollapsed);
  const [previewSize, setPreviewSize] = useState<PreviewSize>(savedConfig.previewSize);
  const [panelPositions, setPanelPositions] = useState<Record<string, WindowPosition>>(savedConfig.panelPositions);

  useEffect(() => {
    if (!selectedBusId) {
      return;
    }

    setOpenBusIds((ids) => (ids.includes(selectedBusId) ? ids : [...ids, selectedBusId]));
    setPanelPositions((positions) =>
      positions[selectedBusId]
        ? positions
        : {
            ...positions,
            [selectedBusId]: offsetPosition(savedConfig.position, openBusIds.length, previewSize),
          },
    );
  }, [selectedBusId, openBusIds.length, previewSize, savedConfig.position]);

  useEffect(() => {
    setOpenBusIds((ids) => ids.filter((busId) => busIds.includes(busId)));
  }, [busIds]);

  useEffect(() => {
    setPanelPositions((positions) =>
      Object.fromEntries(
        Object.entries(positions).map(([busId, position]) => [busId, clampPosition(position, previewSize)]),
      ),
    );
  }, [previewSize]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    window.localStorage.setItem(
      INSPECTOR_CONFIG_KEY,
      JSON.stringify({
        position: panelPositions[openBusIds.at(-1) ?? ""] ?? savedConfig.position,
        panelPositions,
        previewCollapsed,
        previewSize,
      } satisfies InspectorConfig),
    );
  }, [openBusIds, panelPositions, previewCollapsed, previewSize, savedConfig.position]);

  const closePanel = (busId: string) => {
    setOpenBusIds((ids) => ids.filter((candidate) => candidate !== busId));
    setBusCameraViewportForBus(busId, null);
    if (useGameStore.getState().selectedBusId === busId) {
      useGameStore.getState().selectBus(null);
    }
  };

  const setPanelPosition = (busId: string, position: WindowPosition) => {
    setPanelPositions((positions) => ({ ...positions, [busId]: position }));
  };

  if (openBusIds.length === 0) {
    return null;
  }

  return (
    <div
      className={
        isMobile
          ? "pointer-events-none fixed inset-x-2 bottom-24 top-16 z-[25] flex flex-col gap-2 overflow-y-auto overscroll-contain"
          : "pointer-events-none absolute inset-0 z-20"
      }
    >
      {openBusIds.map((busId, index) => (
        <BusPanel
          key={busId}
          busId={busId}
          index={index}
          position={panelPositions[busId] ?? offsetPosition(savedConfig.position, index, previewSize)}
          isMobile={isMobile}
          previewCollapsed={previewCollapsed}
          previewSize={previewSize}
          setPreviewCollapsed={setPreviewCollapsed}
          setPreviewSize={setPreviewSize}
          setPanelPosition={setPanelPosition}
          closePanel={closePanel}
        />
      ))}
    </div>
  );
}
