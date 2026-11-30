export const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000";

const TOKEN_KEY = "token";
const TOKEN_EXPIRY_KEY = "tokenExpiresAt";

export function getToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function getTokenExpiry(): number | null {
  const storedExpiry = sessionStorage.getItem(TOKEN_EXPIRY_KEY);
  if (!storedExpiry) return null;
  const expiry = Date.parse(storedExpiry);
  return Number.isFinite(expiry) ? expiry : null;
}

export function setToken(token: string, expiresAt: string): void {
  const expiry = Date.parse(expiresAt);
  if (!Number.isFinite(expiry) || expiry <= Date.now()) {
    throw new Error("The sign-in response contains an invalid session expiry.");
  }
  clearApiCaches();
  sessionStorage.setItem(TOKEN_KEY, token);
  sessionStorage.setItem(TOKEN_EXPIRY_KEY, expiresAt);
}

/** Open consignment label in new window (uses auth). Pass a window opened on click to avoid pop-up blockers. */
export async function openConsignmentLabel(
  consignmentId: string,
  targetWindow?: Window | null
): Promise<void> {
  const token = getToken();
  const res = await fetch(`${API_BASE}/api/tenant/consignments/${consignmentId}/label`, {
    redirect: "manual",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const w = targetWindow ?? null;

  if (res.status === 302) {
    const url = res.headers.get("Location");
    if (url) {
      if (w) w.location.href = url;
      else window.open(url, "_blank");
    }
    return;
  }
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  const isPdfOrImage =
    contentType.includes("application/pdf") ||
    contentType.includes("pdf") ||
    contentType.startsWith("image/") ||
    contentType.includes("application/octet-stream");
  if (res.ok && isPdfOrImage) {
    const blob = await res.blob();
    const blobType = blob.type?.toLowerCase() || "";
    const forcePdf =
      !blobType.includes("image/") &&
      (blobType.includes("octet-stream") || !blobType || blobType.includes("pdf"));
    const finalBlob =
      forcePdf && blob.size > 0
        ? new Blob([blob], { type: "application/pdf" })
        : blob;
    const url = URL.createObjectURL(finalBlob);
    if (w) {
      w.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } else {
      const opened = window.open(url, "_blank", "noopener");
      if (opened) setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    return;
  }
  if (res.ok && contentType.includes("text/html")) {
    const html = await res.text();
    if (w) {
      w.document.write(html);
      w.document.close();
    } else {
      const opened = window.open("", "_blank");
      if (opened) {
        opened.document.write(html);
        opened.document.close();
      }
    }
    return;
  }
  if (!res.ok) {
    if (w && !w.closed) w.close();
    const data = await res.json().catch(() => ({}));
    const msg = (data as { error?: string }).error;
    const fallback = `Failed to load label (${res.status})`;
    throw new Error(msg && String(msg).trim() ? msg : fallback);
  }
  if (res.ok) {
    const blob = await res.blob();
    const finalBlob =
      blob.size > 0 && !(blob.type || "").toLowerCase().startsWith("image/")
        ? new Blob([blob], { type: "application/pdf" })
        : blob;
    const url = URL.createObjectURL(finalBlob);
    if (w) {
      w.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } else {
      const opened = window.open(url, "_blank", "noopener");
      if (opened) setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    return;
  }
  if (w && !w.closed) w.close();
  throw new Error("Unsupported label format");
}

let onUnauthorized: (() => void) | null = null;

export function setOnUnauthorized(fn: (() => void) | null) {
  onUnauthorized = fn;
}

type ProductsResponse = { products: Product[]; has_more?: boolean };
type OrdersResponse = { orders: Order[]; has_more?: boolean };
type ConsignmentsResponse = { consignments: Consignment[]; has_more?: boolean };
type DashboardResponse = DashboardAnalytics;
const PRODUCTS_CACHE_TTL_MS = 30_000;
const PERSISTED_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const API_CACHE_STORAGE_PREFIX = "unisell:api-cache:v1:";
type CachedResponse<T> = {
  promise: Promise<T>;
  expiresAt: number;
  cachedAt?: number;
  response?: T;
};
const productsCache = new Map<string, CachedResponse<ProductsResponse>>();
const ordersCache = new Map<string, CachedResponse<OrdersResponse>>();
const consignmentsCache = new Map<string, CachedResponse<ConsignmentsResponse>>();
const dashboardCache = new Map<string, CachedResponse<DashboardResponse>>();
let productsCacheGeneration = 0;
let productsCacheToken: string | null = getToken();

function getApiCacheStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch (error) {
    console.warn("Could not access the session data cache:", error);
    return null;
  }
}

function removePersistedApiCache(cacheName?: string) {
  const storage = getApiCacheStorage();
  if (!storage) return;
  const prefix = cacheName
    ? `${API_CACHE_STORAGE_PREFIX}${cacheName}:`
    : API_CACHE_STORAGE_PREFIX;
  try {
    for (let index = storage.length - 1; index >= 0; index -= 1) {
      const key = storage.key(index);
      if (key?.startsWith(prefix)) storage.removeItem(key);
    }
  } catch (error) {
    console.warn("Could not clear cached API data:", error);
  }
}

export function clearApiCaches() {
  productsCache.clear();
  ordersCache.clear();
  consignmentsCache.clear();
  dashboardCache.clear();
  removePersistedApiCache();
  productsCacheGeneration += 1;
  productsCacheToken = getToken();
}

function syncApiCacheToken() {
  const token = getToken();
  if (productsCacheToken !== token) clearApiCaches();
}

function getCachedResponse<T>(
  cache: Map<string, CachedResponse<T>>,
  cacheKey: string,
  path: string,
  cacheName: string
): Promise<T> {
  syncApiCacheToken();
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.promise;

  const requestGeneration = productsCacheGeneration;
  const request = api<T>(path)
    .then((response) => {
      if (requestGeneration === productsCacheGeneration) {
        const cachedAt = Date.now();
        cache.set(cacheKey, {
          promise: Promise.resolve(response),
          expiresAt: cachedAt + PRODUCTS_CACHE_TTL_MS,
          cachedAt,
          response,
        });
        const storage = getApiCacheStorage();
        if (storage) {
          try {
            storage.setItem(
              `${API_CACHE_STORAGE_PREFIX}${cacheName}:${cacheKey}`,
              JSON.stringify({ cachedAt, response })
            );
          } catch (error) {
            console.warn("Could not persist cached API data:", error);
          }
        }
      }
      return response;
    })
    .catch((error: unknown) => {
      if (requestGeneration === productsCacheGeneration) cache.delete(cacheKey);
      throw error;
    });
  cache.set(cacheKey, {
    promise: request,
    expiresAt: Date.now() + PRODUCTS_CACHE_TTL_MS,
  });
  return request;
}

function readCachedResponse<T>(
  cache: Map<string, CachedResponse<T>>,
  cacheKey: string,
  cacheName: string
): T | null {
  syncApiCacheToken();
  const cached = cache.get(cacheKey);
  if (
    cached?.response !== undefined &&
    cached.cachedAt !== undefined &&
    Date.now() - cached.cachedAt <= PERSISTED_CACHE_MAX_AGE_MS
  ) {
    return cached.response;
  }

  const storage = getApiCacheStorage();
  if (!storage) return null;
  const storageKey = `${API_CACHE_STORAGE_PREFIX}${cacheName}:${cacheKey}`;
  let raw: string | null;
  try {
    raw = storage.getItem(storageKey);
  } catch (error) {
    console.warn("Could not read cached API data:", error);
    return null;
  }
  if (!raw) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("cachedAt" in parsed) ||
      typeof parsed.cachedAt !== "number" ||
      !("response" in parsed) ||
      Date.now() - parsed.cachedAt > PERSISTED_CACHE_MAX_AGE_MS
    ) {
      storage.removeItem(storageKey);
      return null;
    }
    return parsed.response as T;
  } catch (error) {
    try {
      storage.removeItem(storageKey);
    } catch (removeError) {
      console.warn("Could not remove invalid cached API data:", removeError);
    }
    console.warn("Could not read cached API data:", error);
    return null;
  }
}

function invalidateProductsCache() {
  productsCache.clear();
  dashboardCache.clear();
  removePersistedApiCache("products");
  removePersistedApiCache("dashboard");
  productsCacheGeneration += 1;
  productsCacheToken = getToken();
}

function invalidateOrdersCache() {
  ordersCache.clear();
  dashboardCache.clear();
  removePersistedApiCache("orders");
  removePersistedApiCache("dashboard");
  productsCacheGeneration += 1;
}

function invalidateConsignmentsCache() {
  consignmentsCache.clear();
  dashboardCache.clear();
  removePersistedApiCache("consignments");
  removePersistedApiCache("dashboard");
  productsCacheGeneration += 1;
}

function invalidateTenantListCaches() {
  productsCache.clear();
  ordersCache.clear();
  consignmentsCache.clear();
  dashboardCache.clear();
  removePersistedApiCache();
  productsCacheGeneration += 1;
  productsCacheToken = getToken();
}

export async function api<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers as Record<string, string>),
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/failed to fetch|networkerror|load failed/i.test(msg)) {
      throw new Error(
        `Cannot reach UniSell backend at ${API_BASE}. In VS Code/Cursor open E:\\UniSell\\backend and run npm run dev, then refresh.`
      );
    }
    throw err instanceof Error ? err : new Error(msg);
  }
  if (res.status === 401 && onUnauthorized) {
    onUnauthorized();
    throw new Error("Unauthorized");
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error || `Request failed: ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

// Types
export type IntegrationCredentialSchema = { key: string; label: string; type: string; placeholder?: string; required?: boolean };

export type Company = {
  id: string;
  name: string;
  address?: { address1?: string; city?: string; postal_code?: string; country_code?: string };
  created_at?: string;
  updated_at?: string;
};

export type CompanyIntegration = {
  id: string;
  company_id: string;
  integration_id: string;
  integration_name?: string;
  integration_slug?: string;
  credentials?: Record<string, unknown>;
  status?: number;
   /** Features enabled for this integration: orders, products, inventory */
  features?: string[];
  company_name?: string;
  created_at?: string;
  updated_at?: string;
};

export type DashboardProductStat = {
  product_id: string;
  title: string;
  sku: string;
  order_count: number;
  price?: number | null;
  product_type?: string;
};

export type DashboardStaleProduct = {
  product_id: string;
  title: string;
  sku: string;
  last_order_at: string | null;
  days_without_order: number | null;
  strategy: { id: string; label: string; detail: string };
};

export type DashboardAnalytics = {
  hero_product: DashboardProductStat | null;
  hero_product_month: DashboardProductStat | null;
  top_products: DashboardProductStat[];
  recent_orders: Order[];
  orders_by_day: Array<{ date: string; count: number }>;
  revenue_by_month: Array<{ month: string; label: string; revenue: number }>;
  stale_products: DashboardStaleProduct[];
  summary: {
    total_orders: number;
    total_products: number;
    orders_last_30_days: number;
    revenue_this_month: number;
  };
  range_summary?: {
    total_orders: number;
    total_revenue: number;
    average_order_value: number;
  };
  orders_in_range?: Order[];
};

export type Order = {
  id: string;
  company_id: string | null;
  company_name: string | null;
  status: string;
  external_id?: string;
  order_number?: string | number;
  email?: string;
  total?: number;
  currency?: string;
  financial_status?: string;
  fulfillment_status?: string;
  source?: string;
  created_at?: string;
  address?: {
    address1?: string;
    city?: string;
    postal_code?: string;
    country_code?: string;
    name?: string;
    first_name?: string;
    last_name?: string;
    phone?: string;
  };
};

export type Consignment = {
  id: string;
  order_id: string;
  carrier_integration_id?: string;
  carrier_service_id?: string;
  carrier_name?: string;
  carrier_service_name?: string;
  tracking_number: string;
  label_url: string | null;
  tracking_url: string | null;
  status?: string;
  created_at?: string;
  updated_at?: string;
};

export type ProductVariant = {
  id?: string;
  sku?: string;
  title?: string;
  option1?: string;
  option2?: string;
  price?: number | null;
  price_old?: number;
  inventory_quantity?: number;
};

export type DarazCategory = {
  id: string;
  path: string;
};

export type DarazCategoryAttribute = {
  name: string;
  label: string;
  en_name?: string;
  id?: string;
  input_type?: string;
  attribute_type?: string;
  is_mandatory?: boolean | number | string;
  is_sale_prop?: boolean | number;
  options: Array<{ name: string; label: string; value: string }>;
};

export type Product = {
  id: string;
  company_id: string | null;
  company_name?: string | null;
  external_id?: string | null;
  title: string;
  sku?: string | null;
  product_type?: string | null;
  daraz_category_id?: string | null;
  daraz_attributes?: Record<string, string>;
  status?: string;
  source?: string;
  price?: number | null;
  price_old?: number | null;
  quantity?: number;
  allocated?: number;
  shopify_synced?: boolean;
  daraz_synced?: boolean;
  coupon?: string | null;
  page_title?: string | null;
  meta_description?: string | null;
  handle?: string | null;
  description?: string | null;
  sizes?: string[];
  shipping_country?: string | null;
  images?: string[];
  tags?: string[];
  vendor?: string | null;
  integration_scope?: "all" | "selected";
  integration_slugs?: string[];
  variants?: ProductVariant[];
  variant_count?: number;
  created_at?: string;
  updated_at?: string;
};

export type InventoryRow = {
  product_id: string;
  title: string;
  sku: string;
  quantity: number;
  allocated: number;
  shopify_synced: boolean;
  daraz_synced?: boolean;
  source?: string | null;
};

export type InventoryItem = {
  id: string;
  product_id: string;
  quantity: number;
  allocated: number;
  updated_at?: string;
};

export type CarrierIntegration = {
  id: string;
  carrier_id: string;
  carrier_name?: string;
  carrier_slug?: string;
  credentials?: Record<string, unknown>;
  credentials_schema?: IntegrationCredentialSchema[];
  status?: number;
  created_at?: string;
  updated_at?: string;
};

export type CarrierIntegrationService = {
  id: string;
  carrier_integration_id: string;
  carrier_service_id: string;
  carrier_service_name?: string;
  carrier_service_code?: string;
  code?: string;
  name?: string;
  created_at?: string;
  updated_at?: string;
};

// Auth API (no Bearer for signup/login)
export type StockAlertItem = {
  id: string | null;
  product_id: string;
  title: string;
  sku: string;
  quantity: number;
  created_at?: string;
  email_sent?: boolean;
};

export type StockAlertSummary = {
  count: number;
  alerts: StockAlertItem[];
  email_configured: boolean;
};

export type LoginResponse = {
  token?: string;
  expires_at?: string;
  user?: {
    email: string;
    role: string;
    tenant_name?: string;
    name?: string;
    avatar?: string;
    isSuperadmin: boolean;
    member_since?: string | null;
    last_login_at?: string | null;
    email_verified?: boolean;
  };
  stock_alerts?: StockAlertSummary;
};
export type TenantRow = {
  id: string;
  tenant_name: string;
  email: string;
  selected_plan?: string;
  status: string;
  created_at?: string;
};

export const authApi = {
  login: (body: { email: string; password: string }) =>
    fetch(`${API_BASE}/api/auth/login`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || "Login failed");
      return data as LoginResponse;
    }),
  signup: (body: { email: string; password: string; tenant_name: string; selected_plan: string }) =>
    fetch(`${API_BASE}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || "Signup failed");
      return data as { message?: string };
    }),
  getTenants: () =>
    api<TenantRow[]>("/api/auth/tenants"),
  approveTenant: (id: string) =>
    api<{ message: string }>(`/api/auth/tenants/${id}/approve`, { method: "POST" }),
  rejectTenant: (id: string) =>
    api<{ message: string }>(`/api/auth/tenants/${id}/reject`, { method: "POST" }),
};

// Tenant API
type ProductListParams = {
  company_id?: string;
  search?: string;
  product_type?: string;
  sort?: string;
  limit?: number;
  offset?: number;
};

type OrderListParams = {
  company_id?: string;
  sort?: string;
  search?: string;
  order_ids?: string[];
  limit?: number;
  offset?: number;
};

type ConsignmentListParams = {
  order_id?: string;
  company_id?: string;
  limit?: number;
  offset?: number;
};

function productsQuery(params?: ProductListParams): string {
  const search = new URLSearchParams();
  if (params?.company_id) search.set("company_id", params.company_id);
  if (params?.search?.trim()) search.set("search", params.search.trim());
  if (params?.product_type?.trim()) search.set("product_type", params.product_type.trim());
  if (params?.sort?.trim()) search.set("sort", params.sort.trim());
  if (params?.limit !== undefined) search.set("limit", String(params.limit));
  if (params?.offset !== undefined) search.set("offset", String(params.offset));
  return search.toString() ? `?${search.toString()}` : "";
}

function ordersQuery(params?: OrderListParams): string {
  const search = new URLSearchParams();
  if (params?.company_id) search.set("company_id", params.company_id);
  if (params?.sort?.trim()) search.set("sort", params.sort.trim());
  if (params?.search?.trim()) search.set("search", params.search.trim());
  if (params?.order_ids?.length) search.set("order_ids", params.order_ids.join(","));
  if (params?.limit !== undefined) search.set("limit", String(params.limit));
  if (params?.offset !== undefined) search.set("offset", String(params.offset));
  return search.toString() ? `?${search.toString()}` : "";
}

function consignmentsQuery(params?: ConsignmentListParams): string {
  const search = new URLSearchParams();
  if (params?.order_id) search.set("order_id", params.order_id);
  if (params?.company_id) search.set("company_id", params.company_id);
  if (params?.limit !== undefined) search.set("limit", String(params.limit));
  if (params?.offset !== undefined) search.set("offset", String(params.offset));
  return search.toString() ? `?${search.toString()}` : "";
}

export const tenantApi = {
  uploadProductImage: (image: string) =>
    api<{ url: string }>("/api/tenant/products/images/upload", {
      method: "POST",
      body: JSON.stringify({ image }),
    }),
  getDashboardAnalytics: (params?: { start_date?: string; end_date?: string; include_orders?: boolean }) => {
    const search = new URLSearchParams();
    if (params?.start_date) search.set("start_date", params.start_date);
    if (params?.end_date) search.set("end_date", params.end_date);
    if (params?.include_orders) search.set("include_orders", "true");
    const query = search.toString();
    const suffix = query ? `?${query}` : "";
    return getCachedResponse(dashboardCache, suffix, `/api/tenant/dashboard/analytics${suffix}`, "dashboard");
  },
  getCompanies: () =>
    api<{ companies: Company[] }>("/api/tenant/companies"),
  createCompany: (body: { name: string; address1?: string; city?: string; postal_code?: string; country_code?: string }) =>
    api<Company>("/api/tenant/companies", { method: "POST", body: JSON.stringify(body) }),
  updateCompany: (id: string, body: { name: string; address1?: string; city?: string; postal_code?: string; country_code?: string }) =>
    api<Company>(`/api/tenant/companies/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteCompany: (id: string) =>
    api<{ message: string }>(`/api/tenant/companies/${id}`, { method: "DELETE" }),
  cleanupOrphanedData: () =>
    api<{ deleted_orders: number; deleted_products: number; deleted_consignments: number; deleted_company_integrations: number }>(
      "/api/tenant/cleanup-orphaned-data",
      { method: "POST" }
    ),
  getIntegrations: () =>
    api<{ integrations: Array<{ id: string; name: string; slug: string; credentials_schema: IntegrationCredentialSchema[] }> }>("/api/tenant/integrations"),
  getCompanyIntegrations: () =>
    api<{ company_integrations: CompanyIntegration[] }>("/api/tenant/company-integrations"),
  createCompanyIntegration: (body: {
    company_id: string;
    integration_id: string;
    credentials?: Record<string, unknown>;
    status?: number;
    features?: string[];
  }) =>
    api<CompanyIntegration>("/api/tenant/company-integrations", { method: "POST", body: JSON.stringify(body) }),
  updateCompanyIntegration: (id: string, body: {
    company_id?: string;
    credentials?: Record<string, unknown>;
    status?: number;
    features?: string[];
  }) =>
    api<CompanyIntegration>(`/api/tenant/company-integrations/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteCompanyIntegration: (id: string) =>
    api<{ message: string }>(`/api/tenant/company-integrations/${id}`, { method: "DELETE" }),
  getOrders: (params?: OrderListParams) => {
    const q = ordersQuery(params);
    return getCachedResponse(ordersCache, q, `/api/tenant/orders${q}`, "orders");
  },
  getCachedOrders: (params?: OrderListParams) =>
    readCachedResponse(ordersCache, ordersQuery(params), "orders"),
  getConsignments: (params?: ConsignmentListParams) => {
    const q = consignmentsQuery(params);
    return getCachedResponse(consignmentsCache, q, `/api/tenant/consignments${q}`, "consignments");
  },
  getCachedConsignments: (params?: ConsignmentListParams) =>
    readCachedResponse(consignmentsCache, consignmentsQuery(params), "consignments"),
  getCarriers: () =>
    api<{ carriers: Array<{ id: string; name: string; slug: string; credentials_schema: IntegrationCredentialSchema[] }> }>("/api/tenant/carriers"),
  getCarrierIntegrations: () =>
    api<{ carrier_integrations: CarrierIntegration[] }>("/api/tenant/carrier-integrations"),
  getCarrierServices: (params?: { carrier_id?: string }) => {
    const q = params?.carrier_id ? `?carrier_id=${encodeURIComponent(params.carrier_id)}` : "";
    return api<{ carrier_services: Array<{ id: string; carrier_id: string; name: string; code: string }> }>(`/api/tenant/carrier-services${q}`);
  },
  createCarrierIntegration: (body: { carrier_id: string; credentials?: Record<string, unknown>; status?: number }) =>
    api<CarrierIntegration>("/api/tenant/carrier-integrations", { method: "POST", body: JSON.stringify(body) }),
  updateCarrierIntegration: (id: string, body: { credentials?: Record<string, unknown>; status?: number }) =>
    api<CarrierIntegration>(`/api/tenant/carrier-integrations/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteCarrierIntegration: (id: string) =>
    api<{ message: string }>(`/api/tenant/carrier-integrations/${id}`, { method: "DELETE" }),
  getCarrierIntegrationServices: (params?: { carrier_integration_id?: string }) => {
    const q = params?.carrier_integration_id ? `?carrier_integration_id=${encodeURIComponent(params.carrier_integration_id)}` : "";
    return api<{ carrier_integration_services: CarrierIntegrationService[] }>(`/api/tenant/carrier-integration-services${q}`);
  },
  createCarrierIntegrationService: (body: { carrier_integration_id: string; carrier_service_id: string }) =>
    api<CarrierIntegrationService>("/api/tenant/carrier-integration-services", { method: "POST", body: JSON.stringify(body) }),
  deleteCarrierIntegrationService: (id: string) =>
    api<void>(`/api/tenant/carrier-integration-services/${id}`, { method: "DELETE" }),
  createConsignments: async (body: {
    order_ids: string[];
    carrier_integration_id: string;
    carrier_service_id: string;
  }) => {
    const result = await api<{ created: number; errors: Array<{ order_id: string; error: string }> }>("/api/tenant/consignments", {
      method: "POST",
      body: JSON.stringify(body),
    });
    invalidateConsignmentsCache();
    return result;
  },
  dispatchOrders: async (body: { order_ids: string[] }) => {
    const result = await api<{ dispatched: number; errors: Array<{ order_id: string; error: string }> }>("/api/tenant/orders/dispatch", {
      method: "POST",
      body: JSON.stringify(body),
    });
    invalidateOrdersCache();
    return result;
  },
  backfillOrdersCompany: async (body: { company_id: string; source: string }) => {
    const result = await api<{ updated: number }>("/api/tenant/orders/backfill-company", {
      method: "POST",
      body: JSON.stringify(body),
    });
    invalidateOrdersCache();
    return result;
  },
  getProducts: (params?: ProductListParams) => {
    const q = productsQuery(params);
    return getCachedResponse(productsCache, q, `/api/tenant/products${q}`, "products");
  },
  getCachedProducts: (params?: ProductListParams) =>
    readCachedResponse(productsCache, productsQuery(params), "products"),
  standardizeProductText: async () => {
    const result = await api<{
      scanned: number;
      updated: number;
      update_failed: number;
      shopify_updated: number;
      shopify_failed: number;
      daraz_manual_update_required: number;
      errors: Array<{ product_id: string; channel: string; message: string }>;
    }>("/api/tenant/products/standardize-text", { method: "POST" });
    invalidateProductsCache();
    return result;
  },
  getDarazCategories: (companyId: string) => {
    const query = new URLSearchParams({ company_id: companyId });
    return api<{ categories: DarazCategory[] }>(
      `/api/tenant/products/daraz/categories?${query.toString()}`
    );
  },
  getDarazCategoryAttributes: (companyId: string, categoryId: string) => {
    const query = new URLSearchParams({ company_id: companyId });
    return api<{ attributes: DarazCategoryAttribute[] }>(
      `/api/tenant/products/daraz/categories/${encodeURIComponent(categoryId)}/attributes?${query.toString()}`
    );
  },
  createProduct: async (body: {
    title: string;
    company_id?: string;
    sku?: string;
    product_type?: string;
    price?: number;
    price_old?: number;
    coupon?: string;
    status?: string;
    source?: string;
    page_title?: string;
    meta_description?: string;
    handle?: string;
    description?: string;
    sizes?: string[];
    shipping_country?: string;
    images?: string[];
    tags?: string[];
    vendor?: string;
    integration_scope?: "all" | "selected";
    integration_slugs?: string[];
    quantity?: number;
    variants?: ProductVariant[];
    daraz_category_id?: string | null;
    daraz_attributes?: Record<string, string>;
  }) => {
    const product = await api<Product>("/api/tenant/products", {
      method: "POST",
      body: JSON.stringify(body),
    });
    invalidateProductsCache();
    return product;
  },
  updateProduct: async (
    id: string,
    body: {
      title?: string;
      company_id?: string | null;
      sku?: string;
      product_type?: string;
      price?: number | null;
      price_old?: number | null;
      coupon?: string;
      status?: string;
      page_title?: string;
      meta_description?: string;
      handle?: string;
      description?: string;
      sizes?: string[];
      shipping_country?: string;
      images?: string[];
      tags?: string[];
      vendor?: string;
      integration_scope?: "all" | "selected";
      integration_slugs?: string[];
      variants?: ProductVariant[];
      daraz_category_id?: string | null;
      daraz_attributes?: Record<string, string>;
    }
  ) => {
    const product = await api<Product>(`/api/tenant/products/${id}`, {
      method: "PUT",
      body: JSON.stringify(body),
    });
    invalidateProductsCache();
    return product;
  },
  deleteProduct: async (id: string) => {
    const result = await api<{ message: string }>(`/api/tenant/products/${id}`, { method: "DELETE" });
    invalidateProductsCache();
    return result;
  },
  pushProductToShopify: async (id: string) => {
    const product = await api<Product>(`/api/tenant/products/${id}/push-to-shopify`, { method: "POST" });
    invalidateProductsCache();
    return product;
  },
  pushProductToDaraz: async (id: string) => {
    const product = await api<Product & { message?: string }>(`/api/tenant/products/${id}/push-to-daraz`, { method: "POST" });
    invalidateProductsCache();
    return product;
  },
  getAiConfig: () =>
    api<{ configured: boolean; model: string; models: string[] }>("/api/tenant/ai/config"),
  generateProductListing: (keywords: string, model?: string) =>
    api<{
      listing: {
        title: string;
        description: string;
        page_title: string;
        meta_description: string;
        handle: string;
        sku: string;
        product_type: string;
        price: number | null;
        price_old: number | null;
        vendor: string;
        tags: string[];
      };
      model_used?: string;
    }>("/api/tenant/products/ai-generate", {
      method: "POST",
      body: JSON.stringify({ keywords, model: model || undefined }),
    }),
  suggestEnglishProductName: (title: string) =>
    api<{ title: string; model_used?: string }>("/api/tenant/products/suggest-english-title", {
      method: "POST",
      body: JSON.stringify({ title }),
    }),
  getInventory: (params?: {
    company_id?: string;
    search?: string;
    product_type?: string;
    sort?: string;
  }) => {
    const searchParams = new URLSearchParams();
    if (params?.company_id) searchParams.set("company_id", params.company_id);
    if (params?.search?.trim()) searchParams.set("search", params.search.trim());
    if (params?.product_type?.trim()) searchParams.set("product_type", params.product_type.trim());
    if (params?.sort?.trim()) searchParams.set("sort", params.sort.trim());
    const q = searchParams.toString() ? `?${searchParams.toString()}` : "";
    return api<{ inventory: InventoryRow[] }>(`/api/tenant/inventory${q}`);
  },
  getInventoryByProduct: (productId: string) =>
    api<InventoryItem | null>(`/api/tenant/inventory/${productId}`),
  syncAll: async () => {
    const result = await api<{
      products_imported: number;
      products_updated?: number;
      products_fetched?: number;
      products_pushed?: number;
      products_pushed_daraz?: number;
      orders_imported: number;
      orders_updated?: number;
      orders_fetched?: number;
      inventory_synced: number;
      errors: Array<{ scope: string; error: string; product_id?: string; channel?: string }>;
    }>("/api/tenant/sync", { method: "POST" });
    invalidateTenantListCaches();
    return result;
  },
  getSyncStatus: () =>
    api<{
      status: null | {
        running: boolean;
        phase: string;
        progress: number;
        started_at: number;
        updated_at: number;
        products_pushed: number;
        products_pushed_daraz: number;
        products_fetched: number;
        products_imported: number;
        products_updated: number;
        orders_fetched: number;
        orders_imported: number;
        orders_updated: number;
        inventory_synced: number;
        errors: Array<{ scope: string; error: string }>;
      };
    }>("/api/tenant/sync/status"),
  patchInventory: async (productId: string, body: { quantity: number }) => {
    const result = await api<{ quantity: number; allocated: number }>(`/api/tenant/inventory/${productId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    invalidateProductsCache();
    return result;
  },
  getStockAlerts: () => api<StockAlertSummary>("/api/tenant/stock-alerts"),
  dismissStockAlerts: (alertIds?: string[]) =>
    api<{ ok: boolean }>("/api/tenant/stock-alerts/dismiss", {
      method: "POST",
      body: JSON.stringify(alertIds?.length ? { alert_ids: alertIds } : {}),
    }),
};

export async function preloadTenantListData(): Promise<void> {
  const [, consignments] = await Promise.all([
    tenantApi.getOrders({ sort: "newest", limit: 10, offset: 0 }),
    tenantApi.getConsignments({ limit: 10, offset: 0 }),
  ]);
  const orderIds = (consignments.consignments || []).map((consignment) => consignment.order_id);
  if (orderIds.length > 0) {
    await tenantApi.getOrders({ order_ids: orderIds });
  }
}
