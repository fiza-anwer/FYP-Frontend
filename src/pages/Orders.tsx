import { useState, useEffect, useMemo, useCallback } from "react";
import SelectField from "../components/form/SelectField";
import { useSearchParams } from "react-router";
import PageBreadcrumb from "../components/common/PageBreadCrumb";
import PageMeta from "../components/common/PageMeta";
import StickyToolbar from "../components/common/StickyToolbar";
import DataGrid, { type DataGridColumn } from "../components/common/DataGrid";
import { tenantApi, type Order, type Company, type Consignment, type CarrierIntegration, type CarrierIntegrationService } from "../api/client";
import { OrderPlatformLogos } from "../components/common/ChannelSyncStatus";
import Label from "../components/form/Label";

function formatDate(d: string) {
  try {
    return new Date(d).toLocaleString();
  } catch {
    return d;
  }
}

function statusBadge(status: string) {
  const s = String(status ?? "—");
  const classes =
    s === "dispatched"
      ? "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400"
      : s === "consigned"
      ? "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400"
      : "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300";
  return <span className={"inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium " + classes}>{s}</span>;
}

type OrderWithConsignment = Order & { _consignment?: Consignment | null };

function buildColumns(): DataGridColumn<OrderWithConsignment>[] {
  return [
    { key: "order_number", label: "Order #", render: (v) => <span className="font-medium text-gray-900 dark:text-white">{String(v ?? "—")}</span> },
    { key: "email", label: "Email" },
    {
      key: "phone",
      label: "Phone",
      render: (_, row) => row.address?.phone || <span className="text-gray-400">—</span>,
    },
    {
      key: "address",
      label: "Shipping address",
      render: (_, row) => {
        const a = row.address;
        if (!a || (!a.address1 && !a.city && !a.postal_code && !a.country_code)) return <span className="text-gray-400">—</span>;
        const parts = [a.address1, a.city, a.postal_code, a.country_code].filter(Boolean);
        return <span className="text-sm text-gray-700 dark:text-gray-300" title={parts.join(", ")}>{parts.join(", ") || "—"}</span>;
      },
    },
    {
      key: "total",
      label: "Total",
      render: (v) => (typeof v === "number" ? v.toFixed(2) : typeof v === "string" ? v : "—"),
    },
    {
      key: "financial_status",
      label: "Financial",
      render: (v) => (typeof v === "string" && v ? v : "—"),
    },
    {
      key: "fulfillment_status",
      label: "Fulfillment",
      render: (v) =>
        typeof v === "string" && v ? (
          <span className={v === "fulfilled" ? "text-green-600 dark:text-green-400 font-medium" : ""}>{v}</span>
        ) : "—",
    },
    { key: "created_at", label: "Date", render: (v) => formatDate(String(v ?? "")) },
    { key: "order_status", label: "Order status", render: (_, row) => statusBadge(row.status) },
    { key: "platform", label: "Platform", render: (_, row) => <OrderPlatformLogos order={row} /> },
  ];
}

const DEFAULT_STATUSES = ["imported", "consigned"];
const DISPATCHED_STATUS = "dispatched";
const PK = "PK";

function hasValidAddress(order: OrderWithConsignment): boolean {
  const a = order?.address;
  if (!a) return false;
  return !!(a.address1 || a.city || a.postal_code || a.country_code);
}

function normCountry(code: string | undefined): string {
  if (!code) return "";
  const s = String(code).trim().toUpperCase();
  if (s === "PAK" || s === "PAKISTAN") return PK;
  return s.slice(0, 2);
}

/** Suggest carrier from route: domestic PK→PK => Leopard, international PK→other => DHL */
function getSuggestedCarrierSlug(
  originCountry: string,
  destinationCountry: string
): "leopard" | "dhl" | null {
  const o = normCountry(originCountry) || PK;
  const d = normCountry(destinationCountry);
  if (!d) return null;
  if (o === PK && d === PK) return "leopard";
  if (o === PK && d !== PK) return "dhl";
  return null;
}

export default function Orders() {
  const [initialOrders] = useState(() =>
    tenantApi.getCachedOrders({ sort: "newest", limit: 10, offset: 0 })
  );
  const [searchParams] = useSearchParams();
  const headerSearch = searchParams.get("search")?.trim() ?? "";
  const [companies, setCompanies] = useState<Company[]>([]);
  const [allOrders, setAllOrders] = useState<Order[]>(initialOrders?.orders ?? []);
  const [carrierIntegrations, setCarrierIntegrations] = useState<CarrierIntegration[]>([]);
  const [carrierIntegrationServices, setCarrierIntegrationServices] = useState<CarrierIntegrationService[]>([]);
  const [loading, setLoading] = useState(!initialOrders);
  const [loadingMoreOrders, setLoadingMoreOrders] = useState(false);
  const [hasMoreOrders, setHasMoreOrders] = useState(false);
  const [nextOrdersOffset, setNextOrdersOffset] = useState(0);
  const [error, setError] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [platformFilter, setPlatformFilter] = useState("");
  const [includeDispatched, setIncludeDispatched] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [backfillCompanyId, setBackfillCompanyId] = useState("");
  const [backfillSource, setBackfillSource] = useState("");
  const [backfilling, setBackfilling] = useState(false);
  const [backfillSuccess, setBackfillSuccess] = useState<string | null>(null);
  const [consignmentModalOpen, setConsignmentModalOpen] = useState(false);
  const [consignmentCarrierId, setConsignmentCarrierId] = useState("");
  const [consignmentServiceId, setConsignmentServiceId] = useState("");
  const [consignmentSubmitting, setConsignmentSubmitting] = useState(false);
  const [consignmentSuccessCount, setConsignmentSuccessCount] = useState<number | null>(null);
  const [orderSort, setOrderSort] = useState<"newest" | "oldest">("newest");

  const load = useCallback(async () => {
    setError("");
    setBackfillSuccess(null);
    try {
      const orderParams: { company_id?: string; sort?: string; limit: number; offset: number } = {
        sort: orderSort,
        limit: 10,
        offset: 0,
      };
      if (companyFilter) orderParams.company_id = companyFilter;
      const cached = tenantApi.getCachedOrders(orderParams);
      setAllOrders(cached?.orders ?? []);
      setNextOrdersOffset(cached?.orders.length ?? 0);
      setHasMoreOrders(!!cached?.has_more);
      setLoading(!cached);
      const ordersRes = await tenantApi.getOrders(orderParams);
      const firstOrders = Array.isArray(ordersRes?.orders) ? ordersRes.orders : [];
      setAllOrders(firstOrders);
      setNextOrdersOffset(firstOrders.length);
      setHasMoreOrders(!!ordersRes?.has_more);
      setLoading(false);
      const [companiesRes, carriersRes] = await Promise.all([
        tenantApi.getCompanies(),
        tenantApi.getCarrierIntegrations(),
      ]);
      setCompanies(Array.isArray(companiesRes?.companies) ? companiesRes.companies : []);
      setCarrierIntegrations(Array.isArray(carriersRes?.carrier_integrations) ? carriersRes.carrier_integrations : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load orders");
    } finally {
      setLoading(false);
    }
  }, [companyFilter, orderSort]);

  const loadMoreOrders = async () => {
    if (loadingMoreOrders || !hasMoreOrders) return;
    setLoadingMoreOrders(true);
    try {
      const res = await tenantApi.getOrders({
        company_id: companyFilter || undefined,
        sort: orderSort,
        limit: 10,
        offset: nextOrdersOffset,
      });
      const moreOrders = Array.isArray(res?.orders) ? res.orders : [];
      setAllOrders((current) => [...current, ...moreOrders]);
      setNextOrdersOffset((offset) => offset + moreOrders.length);
      setHasMoreOrders(!!res?.has_more);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load more orders");
      setHasMoreOrders(false);
    } finally {
      setLoadingMoreOrders(false);
    }
  };

  useEffect(() => {
    load();
  }, [load]);

  const loadCarrierServices = async (carrierIntegrationId: string) => {
    if (!carrierIntegrationId) {
      setCarrierIntegrationServices([]);
      return;
    }
    try {
      const res = await tenantApi.getCarrierIntegrationServices({ carrier_integration_id: carrierIntegrationId });
      setCarrierIntegrationServices(res.carrier_integration_services);
    } catch {
      setCarrierIntegrationServices([]);
    }
  };

  useEffect(() => {
    if (consignmentCarrierId) loadCarrierServices(consignmentCarrierId);
    else setCarrierIntegrationServices([]);
  }, [consignmentCarrierId]);

  const ordersWithoutCompany = allOrders.filter((o) => !o.company_id);
  const unassignedSources = [...new Set(ordersWithoutCompany.map((o) => o.source).filter(Boolean))] as string[];
  const statusFilter = includeDispatched ? [...DEFAULT_STATUSES, DISPATCHED_STATUS] : DEFAULT_STATUSES;
  const ordersFilteredByCompany = companyFilter
    ? allOrders.filter((o) => o.company_id === companyFilter)
    : allOrders;
  const ordersFilteredByPlatform = ordersFilteredByCompany.filter((o) => {
  const source = (o.source || "local").toLowerCase();
  if (platformFilter === "shopify" || platformFilter === "daraz") {
    return source === platformFilter;
  }
  return true; // no platform selected / "all"
});
  const ordersFilteredByStatus = ordersFilteredByPlatform.filter((o) => statusFilter.includes(o.status));
  const ordersFilteredBySearch = useMemo(() => {
    if (!headerSearch) return ordersFilteredByStatus;
    const q = headerSearch.toLowerCase();
    return ordersFilteredByStatus.filter((o) => {
      const num = String(o.order_number ?? "");
      const email = (o.email ?? "").toLowerCase();
      const ext = (o.external_id ?? "").toLowerCase();
      const company = (o.company_name ?? "").toLowerCase();
      return num.includes(q) || email.includes(q) || ext.includes(q) || company.includes(q);
    });
  }, [ordersFilteredByStatus, headerSearch]);
  const ordersToShow = [...ordersFilteredBySearch].sort((a, b) => {
    const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
    const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
    return orderSort === "newest" ? tb - ta : ta - tb;
  });
  const columns = buildColumns();

  const handleSelectionChange = (ids: string[]) => {
    setSelectedIds(new Set(ids));
  };

  const selectedOrders = ordersToShow.filter((o) => selectedIds.has(o.id));
  const selectedOrdersWithAddress = selectedOrders.filter(hasValidAddress);
  const selectedWithAddress = selectedOrdersWithAddress.map((o) => o.id);
  const selectedWithoutAddress = selectedOrders.filter((o) => !hasValidAddress(o));

  const firstSelectedWithAddress = selectedOrders.find(hasValidAddress);
  const originCountry = firstSelectedWithAddress?.company_id
    ? (companies.find((c) => c.id === firstSelectedWithAddress.company_id)?.address?.country_code ?? PK)
    : PK;
  const destinationCountry = firstSelectedWithAddress?.address?.country_code ?? "";
  const suggestedSlug = getSuggestedCarrierSlug(originCountry, destinationCountry);
  const suggestedIntegration = suggestedSlug
    ? carrierIntegrations.find((ci) => (ci.carrier_slug || "").toLowerCase() === suggestedSlug)
    : null;

  const applySuggestion = async () => {
    if (!suggestedIntegration) return;
    try {
      const res = await tenantApi.getCarrierIntegrationServices({
        carrier_integration_id: suggestedIntegration.id,
      });
      const services = res?.carrier_integration_services ?? [];
      setConsignmentCarrierId(suggestedIntegration.id);
      setCarrierIntegrationServices(services);
      setConsignmentServiceId(services[0]?.carrier_service_id ?? "");
    } catch {
      setCarrierIntegrationServices([]);
      setConsignmentServiceId("");
    }
  };

  const handleCreateConsignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consignmentCarrierId || !consignmentServiceId || selectedWithAddress.length === 0) return;
    setError("");
    setConsignmentSubmitting(true);
    try {
      const res = await tenantApi.createConsignments({
        order_ids: selectedWithAddress,
        carrier_integration_id: consignmentCarrierId,
        carrier_service_id: consignmentServiceId,
      });
      let responseError = "";
      if (res.errors?.length) {
        responseError = res.errors
          .map((x) => {
            const msg = String(x.error || "").replace(/<\s*\/?\s*html[\s\S]*/i, "").trim();
            const short = /Huawei WAF|Leopard’s side|use Leopard|not DHL|domestic Pakistan/i.test(
              msg
            )
              ? msg.slice(0, 280)
              : /No product available for this route/i.test(msg)
                ? "DHL has no service for this route. For Pakistan → Pakistan use Leopard Courier."
                : /502|404|Bad Gateway|HTML error page|temporarily unavailable|down or unreachable|Cannot reach Leopard|fetch failed|timed out|ETIMEDOUT/i.test(
                    msg
                  )
                  ? "Cannot reach Leopard courier right now. Retry in a minute — their API may be briefly unreachable."
                  : msg.slice(0, 200) || "Consignment failed";
            return `${String(x.order_id).slice(-6)}: ${short}`;
          })
          .join("; ");
      }
      if (res.created > 0) {
        setConsignmentSuccessCount(res.created);
        setConsignmentCarrierId("");
        setConsignmentServiceId("");
        setSelectedIds(new Set());
        setTimeout(() => setConsignmentSuccessCount(null), 5000);
      }
      if (res.created > 0) await load();
      if (selectedWithoutAddress.length > 0) {
        responseError = `${selectedWithoutAddress.length} order(s) have no shipping address and were excluded. Add an address to ship them.`;
      }
      if (responseError) setError(responseError);
      setConsignmentModalOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Create consignment failed");
      setConsignmentModalOpen(false);
    } finally {
      setConsignmentSubmitting(false);
    }
  };

  const openConsignmentModal = async () => {
    setConsignmentSuccessCount(null);
    setConsignmentModalOpen(true);
    if (suggestedIntegration) {
      await applySuggestion();
    } else {
      setConsignmentCarrierId("");
      setConsignmentServiceId("");
    }
  };

  const handleBackfill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!backfillCompanyId || !backfillSource) return;
    setError("");
    setBackfillSuccess(null);
    setBackfilling(true);
    try {
      const res = await tenantApi.backfillOrdersCompany({ company_id: backfillCompanyId, source: backfillSource });
      setBackfillSuccess(`Assigned ${res.updated} order(s) to the company.`);
      setBackfillSource("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Backfill failed");
    } finally {
      setBackfilling(false);
    }
  };

  return (
    <>
      <PageMeta title="Orders | UniSell" description="Imported orders from your integrations." />
      <PageBreadcrumb pageTitle="Orders" />
      <div className="space-y-4">
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400">
            {error}
          </div>
        )}
        {backfillSuccess && (
          <div className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700 dark:border-green-800 dark:bg-green-900/20 dark:text-green-400">
            {backfillSuccess}
          </div>
        )}
        {consignmentSuccessCount != null && consignmentSuccessCount > 0 && (
          <div className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700 dark:border-green-800 dark:bg-green-900/20 dark:text-green-400">
            {consignmentSuccessCount} consignment(s) created. Use Print label to open each shipping label.
          </div>
        )}
        <StickyToolbar className="flex flex-wrap items-center gap-4 py-2" data-tour="orders-toolbar">
          <SelectField
            value={companyFilter}
            onChange={(e) => setCompanyFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-gray-300 rounded-lg dark:bg-gray-700 dark:border-gray-600 dark:text-white min-w-[160px]"
            aria-label="Filter by company"
          >
            <option value="">All companies</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            value={platformFilter}
            onChange={(e) => setPlatformFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-gray-300 rounded-lg dark:bg-gray-700 dark:border-gray-600 dark:text-white min-w-[160px]"
            aria-label="Filter by platform"
          >
            <option value="">All platforms</option>
            <option value="shopify">Shopify</option>
            <option value="daraz">Daraz</option>
          </SelectField>
          <SelectField
            value={orderSort}
            onChange={(e) => setOrderSort(e.target.value as "newest" | "oldest")}
            className="px-3 py-2 text-sm border border-gray-300 rounded-lg dark:bg-gray-700 dark:border-gray-600 dark:text-white min-w-[140px]"
            aria-label="Sort order"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </SelectField>
          <label className="flex items-center gap-2 cursor-pointer text-sm text-gray-700 dark:text-gray-300">
            <input
              type="checkbox"
              checked={includeDispatched}
              onChange={(e) => setIncludeDispatched(e.target.checked)}
              className="rounded border-gray-300 text-brand-600 focus:ring-brand-500"
            />
            Include dispatched
          </label>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              data-tour="orders-consignment"
              onClick={openConsignmentModal}
              disabled={selectedWithAddress.length === 0}
              className="px-3 py-2 text-sm font-medium text-white rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed"
              title={selectedWithoutAddress.length > 0 ? `${selectedWithoutAddress.length} selected have no address` : ""}
            >
              Create consignment {selectedWithAddress.length > 0 ? `(${selectedWithAddress.length})` : ""}
            </button>
          </div>
        </StickyToolbar>
        {ordersWithoutCompany.length > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/80 dark:bg-amber-900/20 dark:border-amber-800 p-3">
            <p className="text-sm text-amber-800 dark:text-amber-300 mb-3">
              <strong>{ordersWithoutCompany.length}</strong> order{ordersWithoutCompany.length !== 1 ? "s" : ""} without company — assign to show in company filter.
            </p>
            <form onSubmit={handleBackfill} className="flex flex-wrap items-end gap-4">
              <div>
                <label className="block text-xs font-medium text-amber-900 dark:text-amber-200 mb-1">Company</label>
                <SelectField
                  value={backfillCompanyId}
                  onChange={(e) => setBackfillCompanyId(e.target.value)}
                  required
                  className="px-3 py-2 border border-gray-300 rounded-lg dark:bg-gray-700 dark:border-gray-600 dark:text-white min-w-[180px]"
                >
                  <option value="">Select company</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </SelectField>
              </div>
              <div>
                <label className="block text-xs font-medium text-amber-900 dark:text-amber-200 mb-1">Source (e.g. shopify)</label>
                <SelectField
                  value={backfillSource}
                  onChange={(e) => setBackfillSource(e.target.value)}
                  required
                  className="px-3 py-2 border border-gray-300 rounded-lg dark:bg-gray-700 dark:border-gray-600 dark:text-white min-w-[140px]"
                >
                  <option value="">Select source</option>
                  {unassignedSources.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </SelectField>
              </div>
              <button
                type="submit"
                disabled={backfilling}
                className="px-4 py-2 text-sm font-medium text-white rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50"
              >
                {backfilling ? "Assigning…" : "Assign to company"}
              </button>
            </form>
          </div>
        )}
        <DataGrid
          columns={columns}
          data={ordersToShow}
          keyExtractor={(o) => o.id}
          emptyMessage={companyFilter ? "No orders for this company." : "No orders yet. Add an active integration (e.g. Shopify) and wait for the next import."}
          loading={loading}
          hasMore={hasMoreOrders}
          loadingMore={loadingMoreOrders}
          onLoadMore={loadMoreOrders}
          resetKey={`${companyFilter}:${orderSort}`}
          selectable
          selectedIds={Array.from(selectedIds)}
          onSelectionChange={handleSelectionChange}
        />
      </div>

      {consignmentModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => !consignmentSubmitting && setConsignmentModalOpen(false)}>
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-xl max-w-md w-full mx-4 p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">Create consignment (real-time label)</h3>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
              Uses: order shipping address (destination), company address (origin), carrier credentials. One label per selected order.
            </p>
            {suggestedIntegration && firstSelectedWithAddress && (
              <div className="mb-4 rounded-lg border border-brand-200 bg-brand-50/80 dark:bg-brand-900/20 dark:border-brand-800 p-3">
                <p className="text-sm font-medium text-brand-800 dark:text-brand-200 mb-1">Suggested carrier</p>
                <p className="text-sm text-brand-700 dark:text-brand-300 mb-2">
                  {suggestedSlug === "leopard"
                    ? "Domestic (Pakistan → Pakistan): use Leopard Courier"
                    : suggestedSlug === "dhl"
                    ? "International (Pakistan → other country): use DHL"
                    : ""}
                </p>
                <button
                  type="button"
                  onClick={applySuggestion}
                  className="text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 rounded-lg px-3 py-1.5"
                >
                  Use suggestion
                </button>
              </div>
            )}
            <form onSubmit={handleCreateConsignment} className="space-y-4">
              <div>
                <Label htmlFor="carrier">Carrier integration</Label>
                <SelectField
                  id="carrier"
                  value={consignmentCarrierId}
                  onChange={(e) => {
                    setConsignmentCarrierId(e.target.value);
                    setConsignmentServiceId("");
                  }}
                  required
                  className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-lg dark:bg-gray-700 dark:border-gray-600 dark:text-white"
                >
                  <option value="">Select carrier</option>
                  {[...carrierIntegrations]
                    .sort((a, b) => {
                      if (suggestedIntegration?.id === a.id) return -1;
                      if (suggestedIntegration?.id === b.id) return 1;
                      return 0;
                    })
                    .map((ci) => (
                    <option key={ci.id} value={ci.id}>
                      {ci.carrier_name}
                      {suggestedIntegration?.id === ci.id ? " (suggested)" : ""}
                    </option>
                  ))}
                </SelectField>
              </div>
              <div>
                <Label htmlFor="service">Carrier service</Label>
                <SelectField
                  id="service"
                  value={consignmentServiceId}
                  onChange={(e) => setConsignmentServiceId(e.target.value)}
                  required
                  disabled={!consignmentCarrierId}
                  className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-lg dark:bg-gray-700 dark:border-gray-600 dark:text-white disabled:opacity-50"
                >
                  <option value="">Select service</option>
                  {carrierIntegrationServices.map((s) => (
                    <option key={s.id} value={s.carrier_service_id}>
                      {s.carrier_service_name} ({s.carrier_service_code})
                    </option>
                  ))}
                </SelectField>
              </div>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {selectedWithAddress.length} order(s) with shipping address will get a label. {selectedWithoutAddress.length > 0 && `${selectedWithoutAddress.length} selected have no address and were excluded.`}
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => !consignmentSubmitting && setConsignmentModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={consignmentSubmitting || !consignmentCarrierId || !consignmentServiceId || selectedWithAddress.length === 0}
                  className="px-4 py-2 text-sm font-medium text-white rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-50 min-w-[120px]"
                >
                  {consignmentSubmitting ? "Creating…" : "Create"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
