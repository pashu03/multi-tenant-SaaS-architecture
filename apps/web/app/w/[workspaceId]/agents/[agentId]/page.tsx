import type { Metadata } from "next";
import { AgentDetail } from "@/components/agents/agent-detail";

export const metadata: Metadata = { title: "AI Agent" };

export default function AgentRoute() {
  return <AgentDetail />;
}
