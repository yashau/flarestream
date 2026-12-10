import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AddonDetailHeader } from "@/components/addon-detail/addon-detail-header";
import { FiltersTab } from "@/components/addon-detail/filters-tab";
import { OverviewTab } from "@/components/addon-detail/overview-tab";
import { PreviewTab } from "@/components/addon-detail/preview-tab";
import { SettingsTab } from "@/components/addon-detail/settings-tab";
import { QueryError } from "@/components/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { addonQuery, addonStatsQuery } from "@/lib/api";
import { DEFAULT_STATS_DAYS } from "@/lib/stats";

const TABS = ["overview", "filters", "preview", "settings"] as const;
type Tab = (typeof TABS)[number];

export const Route = createFileRoute("/addons/$addonId")({
  validateSearch: (search: Record<string, unknown>): { tab?: Tab } => {
    const tab = TABS.find((t) => t === search.tab);
    return tab && tab !== "overview" ? { tab } : {};
  },
  loader: ({ context: { queryClient }, params }) => {
    void queryClient.prefetchQuery(addonQuery(params.addonId));
    void queryClient.prefetchQuery(addonStatsQuery(params.addonId, DEFAULT_STATS_DAYS));
  },
  component: AddonDetailPage,
});

function AddonDetailPage() {
  const { addonId } = Route.useParams();
  const { tab = "overview" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const addon = useQuery(addonQuery(addonId));

  if (addon.isPending) {
    return (
      <div className="flex flex-col gap-4" aria-busy>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-8 w-80" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (addon.isError) {
    return (
      <QueryError
        error={addon.error}
        title="Couldn't load this addon"
        onRetry={() => void addon.refetch()}
      />
    );
  }

  return (
    <>
      <AddonDetailHeader addon={addon.data} />
      <Tabs
        value={tab}
        onValueChange={(next) => {
          const t = TABS.find((x) => x === next);
          if (t) void navigate({ search: t === "overview" ? {} : { tab: t }, replace: true });
        }}
      >
        <TabsList className="w-full sm:w-fit">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="filters">Filters</TabsTrigger>
          <TabsTrigger value="preview">Preview</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="pt-4">
          <OverviewTab addonId={addonId} />
        </TabsContent>
        {/* keepMounted: unsaved edits survive switching to Preview and back */}
        <TabsContent value="filters" keepMounted className="pt-4">
          <FiltersTab addon={addon.data} />
        </TabsContent>
        <TabsContent value="preview" keepMounted className="pt-4">
          <PreviewTab addonId={addonId} />
        </TabsContent>
        <TabsContent value="settings" keepMounted className="pt-4">
          <SettingsTab addon={addon.data} />
        </TabsContent>
      </Tabs>
    </>
  );
}
