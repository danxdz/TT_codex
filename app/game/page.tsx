"use client";

import { useEffect, useState } from "react";
import { GameCanvas } from "@/components/game/GameCanvas";
import { BusInspectorWindow } from "@/components/game/ui/BusInspectorWindow";
import { GameHUD } from "@/components/game/ui/GameHUD";
import { StopInspectorWindow } from "@/components/game/ui/StopInspectorWindow";
import { Toolbar } from "@/components/game/ui/Toolbar";
import { useGameStore } from "@/lib/game/store";

export default function GamePage() {
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let active = true;
    if (!useGameStore.persist) {
      setHydrated(true);
      return;
    }

    const unsubscribe = useGameStore.persist.onFinishHydration(() => {
      if (active) {
        setHydrated(true);
      }
    });

    Promise.resolve(useGameStore.persist.rehydrate()).finally(() => {
      if (active) {
        setHydrated(useGameStore.persist.hasHydrated());
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  if (!hydrated) {
    return (
      <main className="grid h-screen w-screen place-items-center overflow-hidden bg-[#dce6d0] text-sm font-medium text-[#172018]">
        Loading saved world...
      </main>
    );
  }

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#dce6d0]">
      <GameCanvas />
      <GameHUD />
      <StopInspectorWindow />
      <BusInspectorWindow />
      <Toolbar />
    </main>
  );
}
