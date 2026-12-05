import Link from "next/link";
import { AnalyticsView } from "@/components/analytics-view";
import { PageHeader } from "@/components/ui-kit";
import { verifySession } from "@/lib/auth";
import { listBatches } from "@/lib/batches";
import { getAnalytics, RANGES, type RangeKey } from "@/lib/queries/analytics";
import { cn } from "@/lib/utils";

export const metadata = { title: "Analytics" };

const RANGE_LABEL: Record<RangeKey, string> = { "30": "Last 30 days", "90": "Last 90 days", all: "All time" };

export default async function AnalyticsPage({ searchParams }: PageProps<"/analytics">) {
  await verifySession();
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

  const batches = await listBatches();
  const batch = batches.find((b) => b.id === one(sp.batch)) ?? batches[0];
  const rq = one(sp.range);
  const range: RangeKey = rq && rq in RANGES ? (rq as RangeKey) : "90";
  const a = batch ? await getAnalytics(batch.id, range) : null;
  const href = (b: string, r: RangeKey) => `/analytics?batch=${b}&range=${r}`;
  const pill = (active: boolean) =>
    cn("rounded-md px-3 py-1.5 text-sm transition-colors", active ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Analytics" description="How the batch is doing across contests, class attendance, homework and practice." />

      {/* One filter row above everything it scopes */}
      <div className="flex flex-wrap items-center gap-3">
        {batches.length > 1 && (
          <nav aria-label="Batch" className="inline-flex rounded-lg border border-border bg-card/40 p-1">
            {batches.map((b) => (
              <Link key={b.id} href={href(b.id, range)} aria-current={b.id === batch?.id ? "page" : undefined} className={pill(b.id === batch?.id)}>
                {b.name}
              </Link>
            ))}
          </nav>
        )}
        {batch && (
          <nav aria-label="Time range" className="inline-flex rounded-lg border border-border bg-card/40 p-1">
            {(Object.keys(RANGE_LABEL) as RangeKey[]).map((r) => (
              <Link key={r} href={href(batch.id, r)} aria-current={r === range ? "page" : undefined} className={pill(r === range)}>
                {RANGE_LABEL[r]}
              </Link>
            ))}
          </nav>
        )}
        {batch && batches.length <= 1 && <span className="text-sm text-muted-foreground">{batch.name}</span>}
      </div>

      {a ? <AnalyticsView a={a} /> : <p className="text-sm text-muted-foreground">No batches yet. Create one in Settings.</p>}
    </div>
  );
}
