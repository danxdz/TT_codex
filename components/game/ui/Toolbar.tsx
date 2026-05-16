"use client";

import { Bus, Construction, Eraser, MapPinPlus, MousePointer2, Route, Warehouse } from "lucide-react";
import type { ComponentType } from "react";
import { Button } from "@/components/ui/button";
import { COSTS } from "@/lib/game/constants";
import { useGameStore } from "@/lib/game/store";
import type { Tool } from "@/lib/game/types";

const toolButtons: Array<{
  tool: Tool;
  label: string;
  title: string;
  icon: ComponentType<{ className?: string }>;
}> = [
  { tool: "select", label: "Select", title: "Select tiles and inspect the map", icon: MousePointer2 },
  { tool: "build-road", label: "Road", title: `Build road ($${COSTS.ROAD_PER_TILE})`, icon: Construction },
  { tool: "remove-road", label: "Remove", title: "Remove road", icon: Eraser },
  { tool: "build-stop", label: "Stop", title: `Build bus stop ($${COSTS.BUS_STOP})`, icon: MapPinPlus },
  { tool: "build-depot", label: "Depot", title: `Build bus depot ($${COSTS.BUS_DEPOT})`, icon: Warehouse },
  { tool: "create-route", label: "Route", title: "Create or extend a route with ordered stops", icon: Route },
  { tool: "terrain", label: "Terrain", title: "Modify clear terrain with in-world controls", icon: Construction },
];

const toolGroups: Array<{ id: string; tools: Tool[] }> = [
  { id: "inspect", tools: ["select"] },
  { id: "roads", tools: ["build-road", "remove-road", "terrain"] },
  { id: "network", tools: ["build-stop", "build-depot", "create-route"] },
];

export function Toolbar() {
	  const selectedTool = useGameStore((state) => state.selectedTool);
	  const routeDraftStopIds = useGameStore((state) => state.routeDraftStopIds);
  const selectedRouteId = useGameStore((state) => state.selectedRouteId);
	  const setTool = useGameStore((state) => state.setTool);
  const buyBus = useGameStore((state) => state.buyBus);

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center px-2 sm:bottom-4 sm:px-3">
      <section className="pointer-events-auto flex max-w-[calc(100vw-1rem)] items-center justify-start gap-1 overflow-x-auto rounded-md border border-black/10 bg-[#f7f4ea]/92 p-1.5 shadow-xl backdrop-blur md:flex-wrap md:justify-center md:gap-1.5">
        {toolGroups.map((group) => (
          <div key={group.id} className="flex shrink-0 items-center gap-1 rounded border border-black/10 bg-white/35 p-0.5">
            {group.tools.map((groupTool) => {
              const button = toolButtons.find(({ tool }) => tool === groupTool);
              if (!button) {
                return null;
              }

              const { tool, label, title, icon: Icon } = button;
              return (
                <Button
                  key={tool}
                  type="button"
                  title={title}
                  size="sm"
                  variant={selectedTool === tool ? "default" : "secondary"}
                  className="h-10 w-10 shrink-0 gap-0 px-0 text-[11px] sm:h-9 sm:w-auto sm:min-w-[4.5rem] sm:gap-1 sm:px-2 md:h-8 md:min-w-[4.75rem] md:gap-1.5 md:px-2.5 md:text-xs"
                  onClick={() => setTool(tool)}
                >
                  <Icon className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                  <span className="hidden sm:inline">{label}</span>
                </Button>
              );
            })}
          </div>
        ))}

        <div className="flex shrink-0 items-center gap-1 rounded border border-black/10 bg-white/35 p-0.5">
          <Button
            type="button"
            title={`Buy one bus ($${COSTS.BUS})`}
            size="sm"
            variant={selectedTool === "buy-bus" ? "default" : "secondary"}
            className="h-10 w-10 shrink-0 gap-0 px-0 text-[11px] sm:h-9 sm:w-auto sm:min-w-[4.5rem] sm:gap-1 sm:px-2 md:h-8 md:min-w-[4.75rem] md:gap-1.5 md:px-2.5 md:text-xs"
            onClick={() => {
              setTool("buy-bus");
              buyBus();
            }}
          >
            <Bus className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
            <span className="hidden sm:inline">Buy bus</span>
          </Button>
        </div>

	        {selectedTool === "create-route" ? (
	          <span className="shrink-0 rounded border border-black/10 bg-white/55 px-2 py-1 text-xs font-medium text-[#4c584b]">
	            {selectedRouteId ? "Adding waypoints" : `Waypoints: ${routeDraftStopIds.length}/2`}
	          </span>
	        ) : null}
      </section>
    </div>
  );
}
