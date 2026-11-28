import type { Metadata } from "next";
import { ServerDetail } from "@/components/mcp/server-detail";

export const metadata: Metadata = { title: "MCP Server" };

export default function McpServerRoute() {
  return <ServerDetail />;
}
