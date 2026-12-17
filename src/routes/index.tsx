import { createFileRoute } from "@tanstack/react-router";
import { NockApp } from "@/components/nock/nock-app";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return <NockApp />;
}
