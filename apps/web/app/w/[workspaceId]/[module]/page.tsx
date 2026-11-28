import type { Metadata } from "next";
import { PlannedModulePage } from "@/components/planned/planned-module";

export const metadata: Metadata = { title: "Coming soon" };

export default function PlannedModuleRoute() {
  return <PlannedModulePage />;
}
