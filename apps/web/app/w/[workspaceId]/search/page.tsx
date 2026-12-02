import type { Metadata } from "next";
import { SearchPage } from "@/components/search/search-page";

export const metadata: Metadata = { title: "Universal Search" };

export default function SearchRoute() {
  return <SearchPage />;
}
