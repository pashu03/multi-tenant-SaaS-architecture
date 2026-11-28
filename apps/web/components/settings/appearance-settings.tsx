"use client";

import { useTheme } from "next-themes";
import { THEME_OPTIONS, useHydrated } from "@/components/common/theme-toggle";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { useUIStore } from "@/lib/stores/ui";
import { cn } from "@/lib/utils";
import { SettingsCard } from "./settings-card";

export function AppearanceSettings() {
  const { theme, setTheme } = useTheme();
  const hydrated = useHydrated();
  const collapsed = useUIStore((s) => s.sidebarCollapsed);
  const setCollapsed = useUIStore((s) => s.setSidebarCollapsed);
  const current = hydrated ? (theme ?? "system") : "system";

  return (
    <div className="space-y-6">
      <SettingsCard title="Theme" description="Choose how OmniDesk looks on this device.">
        <RadioGroup value={current} onValueChange={setTheme} className="grid gap-2 sm:grid-cols-3" aria-label="Theme">
          {THEME_OPTIONS.map((option) => (
            <Label
              key={option.value}
              htmlFor={`theme-${option.value}`}
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-lg border p-3 font-normal",
                current === option.value && "border-primary ring-1 ring-primary/30",
              )}
            >
              <RadioGroupItem id={`theme-${option.value}`} value={option.value} />
              <option.icon className="size-4 text-muted-foreground" aria-hidden />
              {option.label}
            </Label>
          ))}
        </RadioGroup>
      </SettingsCard>
      <SettingsCard title="Layout" description="Preferences are stored in this browser only.">
        <label className="flex items-center justify-between gap-4 text-sm">
          <span>Collapse the sidebar to icons</span>
          <Switch checked={collapsed} onCheckedChange={setCollapsed} />
        </label>
      </SettingsCard>
    </div>
  );
}
