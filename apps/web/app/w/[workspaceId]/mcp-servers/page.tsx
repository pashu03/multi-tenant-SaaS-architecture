import type { Metadata } from "next";
import { ServersPage } from "@/components/mcp/servers-page";

export const metadata: Metadata = { title: "Custom MCP Servers" };

export default function McpServersRoute() {
  return <ServersPage />;
}
