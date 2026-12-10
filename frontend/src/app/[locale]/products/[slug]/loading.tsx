import PublicLayout from '@/components/layout/PublicLayout';

export default function Loading() {
  return (
    <PublicLayout>
      <div className="site-container py-8 animate-pulse">
        <div className="mb-6 h-4 w-64 rounded bg-slate-200/80" />
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <div className="aspect-[4/3] w-full rounded-2xl border border-slate-200 bg-white" />
          </div>
          <div className="lg:col-span-6 space-y-4">
            <div className="h-5 w-28 rounded-full bg-slate-200" />
            <div className="h-8 w-4/5 rounded-lg bg-slate-200" />
            <div className="h-5 w-48 rounded bg-slate-200/80" />
            <div className="h-24 w-full rounded-xl bg-white border border-slate-200" />
            <div className="grid grid-cols-2 gap-3 pt-2">
              <div className="h-12 rounded-xl bg-slate-200" />
              <div className="h-12 rounded-xl bg-slate-200/80" />
            </div>
          </div>
        </div>
      </div>
    </PublicLayout>
  );
}
