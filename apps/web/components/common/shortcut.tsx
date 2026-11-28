"use client";

import { useSyncExternalStore } from "react";
import { Kbd } from "@/components/ui/kbd";

const subscribe = () => () => {};

function isApplePlatform() {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform ?? nav.platform ?? "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/** Renders "⌘K" on Apple platforms and "Ctrl K" elsewhere (after hydration). */
export function ShortcutKbd({ keyName = "K" }: { keyName?: string }) {
  const apple = useSyncExternalStore(subscribe, isApplePlatform, () => false);
  return <Kbd>{apple ? `⌘${keyName}` : `Ctrl ${keyName}`}</Kbd>;
}
