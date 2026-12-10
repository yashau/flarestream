import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  component: Home,
});

function Home() {
  return <main className="p-6 text-sm">FlareStream admin</main>;
}
