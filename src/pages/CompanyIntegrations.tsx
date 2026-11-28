import { useState, useEffect, useRef, useCallback } from "react";
import SelectField from "../components/form/SelectField";
import axios from "axios";
import PageBreadcrumb from "../components/common/PageBreadCrumb";
import PageMeta from "../components/common/PageMeta";
import StickyToolbar from "../components/common/StickyToolbar";
import DataGrid, { type DataGridColumn } from "../components/common/DataGrid";
import { tenantApi, API_BASE, type CompanyIntegration, type Company, type IntegrationCredentialSchema } from "../api/client";
import Label from "../components/form/Label";
import Input from "../components/form/input/InputField";
import Checkbox from "../components/form/input/Checkbox";
import SetupFormShell, { SetupFormAside, SetupFormSection } from "../components/setup/SetupFormShell";

function errorMessage(e: unknown, fallback: string): string {
  if (axios.isAxiosError(e)) {
    const data = e.response?.data as { error?: string } | undefined;
    return data?.error || e.message || fallback;
  }
  return e instanceof Error ? e.message : fallback;
}

function credentialsFormValues(credentials: Record<string, unknown> | undefined): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(credentials ?? {})) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      values[key] = String(value);
    }
  }
  return values;
}

export default function CompanyIntegrations() {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [integrations, setIntegrations] = useState<Array<{ id: string; name: string; slug: string; credentials_schema: IntegrationCredentialSchema[] }>>([]);
  const [companyIntegrations, setCompanyIntegrations] = useState<CompanyIntegration[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [formVisible, setFormVisible] = useState(false);
  const [editing, setEditing] = useState<CompanyIntegration | null>(null);
  const [formCompanyId, setFormCompanyId] = useState("");
  const [formIntegrationId, setFormIntegrationId] = useState("");
  const [formCredentials, setFormCredentials] = useState<Record<string, string>>({});
  const [formActive, setFormActive] = useState(true);
  const [formFeatures, setFormFeatures] = useState<{ orders: boolean; products: boolean; inventory: boolean }>({
    orders: true,
    products: true,
    inventory: true,
  });
  const [saving, setSaving] = useState(false);
  const [successMessage, setSuccessMessage] = useState("");
  const [darazConnecting, setDarazConnecting] = useState(false);
  const [darazOAuthConnected, setDarazOAuthConnected] = useState(false);
  const formContainerRef = useRef<HTMLDivElement>(null);

  // Refs so the popup message listener always sees the latest form values.
  const credsRef = useRef<Record<string, string>>({});
  credsRef.current = formCredentials;
  // The app (key/secret) the current Daraz tokens were issued for. Changing the app invalidates them.
  const connectedAppRef = useRef<{ key: string; secret: string } | null>(null);
  const exchangingRef = useRef(false);

  const selectedIntegration = integrations.find((i) => i.id === formIntegrationId);
  const isDarazSelected = selectedIntegration?.slug === "daraz";
  const hasSavedSecret = formCredentials.app_secret_set === "true";

  const load = async () => {
    setError("");
    try {
      const [companiesRes, intRes, ciRes] = await Promise.all([
        tenantApi.getCompanies(),
        tenantApi.getIntegrations(),
        tenantApi.getCompanyIntegrations(),
      ]);
      setCompanies(Array.isArray(companiesRes?.companies) ? companiesRes.companies : []);
      setIntegrations(Array.isArray(intRes?.integrations) ? intRes.integrations : []);
      setCompanyIntegrations(Array.isArray(ciRes?.company_integrations) ? ciRes.company_integrations : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const selectedSchema =
    isDarazSelected ? [] : selectedIntegration?.credentials_schema || [];

  const openCreate = () => {
    setSuccessMessage("");
    setEditing(null);
    setFormCompanyId("");
    setFormIntegrationId("");
    setFormCredentials({});
    setDarazOAuthConnected(false);
    setDarazConnecting(false);
    connectedAppRef.current = null;
    setFormActive(true);
    setFormFeatures({ orders: true, products: true, inventory: true });
    setFormVisible(true);
  };

  const openEdit = (ci: CompanyIntegration) => {
    setEditing(ci);
    setFormCompanyId(ci.company_id || "");
    setFormIntegrationId(ci.integration_id);
    setFormCredentials(credentialsFormValues(ci.credentials));
    const isDaraz = ci.integration_slug === "daraz";
    const connected =
      isDaraz &&
      !!(
        ci.credentials?.oauth_connected ||
        ci.credentials?.access_token ||
        ci.credentials?.authorization_code
      );
    setDarazOAuthConnected(connected);
    // The secret is never sent back to the browser, so only the key is known here.
    connectedAppRef.current = connected ? { key: String(ci.credentials?.app_key ?? ""), secret: "" } : null;
    setDarazConnecting(false);
    setFormActive(ci.status === 1);
    const features = Array.isArray(ci.features) ? ci.features : ["orders", "products", "inventory"];
    setFormFeatures({
      orders: features.includes("orders"),
      products: features.includes("products"),
      inventory: features.includes("inventory"),
    });
    setFormVisible(true);
  };

  const closeForm = () => {
    setFormVisible(false);
    setEditing(null);
    connectedAppRef.current = null;
  };

  useEffect(() => {
    if (formVisible && formContainerRef.current) {
      formContainerRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [formVisible]);

  // Popup → page: Daraz sends back a one-time code. Exchange it right away (codes expire fast)
  // using the App Key/Secret currently typed into the form.
  useEffect(() => {
    if (!formVisible) return;
    const listener = async (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== "object" || data.type !== "DARAZ_OAUTH_CODE") return;

      if (data.ok === false || !data.code) {
        setDarazConnecting(false);
        setDarazOAuthConnected(false);
        setError(String(data.error || "Daraz connect failed"));
        return;
      }

      exchangingRef.current = true;
      const appKey = (credsRef.current.app_key || "").trim();
      const appSecret = (credsRef.current.app_secret || "").trim();
      try {
        const res = await axios.post<{ credentials: Record<string, string> }>(
          `${API_BASE}/api/daraz/exchange`,
          { app_key: appKey, app_secret: appSecret, code: String(data.code) }
        );
        const tokens = res.data?.credentials || {};
        connectedAppRef.current = { key: appKey, secret: appSecret };
        setFormCredentials((prev) => ({
          ...prev,
          ...tokens,
          app_key: appKey,
          app_secret: appSecret,
          oauth_connected: "true",
          authorization_code: "",
        }));
        setDarazOAuthConnected(true);
        setError("");
      } catch (e) {
        setDarazOAuthConnected(false);
        setError(errorMessage(e, "Daraz token exchange failed"));
      } finally {
        exchangingRef.current = false;
        setDarazConnecting(false);
      }
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, [formVisible]);

  const clearDarazTokens = (creds: Record<string, string>): Record<string, string> => {
    const next = { ...creds };
    delete next.access_token;
    delete next.refresh_token;
    delete next.expires_in;
    delete next.refresh_expires_in;
    next.oauth_connected = "";
    return next;
  };

  // Typing a different App Key/Secret after connecting makes the existing tokens useless
  // (they belong to the other app), so the user has to connect again.
  const handleDarazAppFieldChange = (field: "app_key" | "app_secret", value: string) => {
    const key = (field === "app_key" ? value : credsRef.current.app_key ?? "").trim();
    const secret = (field === "app_secret" ? value : credsRef.current.app_secret ?? "").trim();
    const base = connectedAppRef.current;
    const appChanged = !!base && (key !== base.key || (secret !== "" && secret !== base.secret));
    const disconnect = darazOAuthConnected && appChanged;

    setFormCredentials((prev) => {
      const next = { ...prev, [field]: value };
      return disconnect ? clearDarazTokens(next) : next;
    });
    if (disconnect) {
      setDarazOAuthConnected(false);
      connectedAppRef.current = null;
    }
  };

  const connectDaraz = useCallback(async () => {
    if (!formCompanyId) {
      setError("Select a company before connecting Daraz.");
      return;
    }
    const appKey = (credsRef.current.app_key || "").trim();
    const appSecret = (credsRef.current.app_secret || "").trim();
    if ((appKey && !appSecret) || (!appKey && appSecret)) {
      setError(
        credsRef.current.app_secret_set === "true"
          ? "Enter the App Secret again to reconnect (it is never shown after saving)."
          : "Enter both the App Key and the App Secret, or leave both empty to use the server's default Daraz app."
      );
      return;
    }
    setError("");
    setDarazConnecting(true);
    exchangingRef.current = false;
    try {
      const res = await axios.get<{ url: string }>(`${API_BASE}/api/daraz/connect`, {
        params: appKey ? { app_key: appKey } : {},
      });
      const url = res.data?.url;
      if (!url) throw new Error("No authorization URL returned from server");
      const popup = window.open(url, "Daraz Login", "width=600,height=700");
      if (!popup) {
        throw new Error("Popup blocked. Allow popups for this site and try again.");
      }
      // If the user closes the popup without finishing, stop showing "Opening Daraz…".
      const watch = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(watch);
          window.setTimeout(() => {
            if (!exchangingRef.current) setDarazConnecting(false);
          }, 1000);
        }
      }, 500);
    } catch (e) {
      setError(errorMessage(e, "Failed to connect Daraz"));
      setDarazConnecting(false);
    }
  }, [formCompanyId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSaving(true);
    const selectedFeatures: string[] = [];
    if (formFeatures.orders) selectedFeatures.push("orders");
    if (formFeatures.products) selectedFeatures.push("products");
    if (formFeatures.inventory) selectedFeatures.push("inventory");
    if (selectedFeatures.length === 0) {
      setError("Select at least one feature: Orders, Products, or Inventory.");
      setSaving(false);
      return;
    }

    // Display-only flag from the server; never send it back.
    const credentialsPayload: Record<string, string> = { ...formCredentials };
    delete credentialsPayload.app_secret_set;
    if (isDarazSelected) {
      credentialsPayload.app_key = (credentialsPayload.app_key || "").trim();
      credentialsPayload.app_secret = (credentialsPayload.app_secret || "").trim();
    }

    // When editing, only force a new Daraz sign-in if the app itself was changed.
    const darazAppChanged =
      !!editing &&
      isDarazSelected &&
      (credentialsPayload.app_key !== String(editing.credentials?.app_key ?? "") ||
        credentialsPayload.app_secret !== "");

    try {
      if (editing) {
        if (isDarazSelected && darazAppChanged && !darazOAuthConnected) {
          setError("You changed the Daraz app. Click “Connect Daraz account” again before saving.");
          setSaving(false);
          return;
        }
        await tenantApi.updateCompanyIntegration(editing.id, {
          company_id: formCompanyId || undefined,
          credentials: credentialsPayload,
          status: formActive ? 1 : 0,
          features: selectedFeatures,
        });
      } else {
        if (!formCompanyId) {
          setError("Select a company");
          setSaving(false);
          return;
        }
        if (!formIntegrationId) {
          setError("Select an integration");
          setSaving(false);
          return;
        }
        if (isDarazSelected && !darazOAuthConnected) {
          setError("Connect your Daraz account using the button below before saving.");
          setSaving(false);
          return;
        }
        await tenantApi.createCompanyIntegration({
          company_id: formCompanyId,
          integration_id: formIntegrationId,
          credentials: credentialsPayload,
          status: formActive ? 1 : 0,
          features: selectedFeatures,
        });
      }
      closeForm();
      await load();
      if (isDarazSelected) {
        setSuccessMessage(
          "Daraz connected. Products are importing now (or use Sync on the Inventory page). This can take a minute."
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (ci: CompanyIntegration) => {
    if (!confirm("Delete " + ci.integration_name + " integration?")) return;
    setError("");
    try {
      await tenantApi.deleteCompanyIntegration(ci.id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed");
    }
  };

  const integrationColumns: DataGridColumn<CompanyIntegration>[] = [
    {
      key: "company_name",
      label: "Company",
      render: (v) => <span className="font-medium text-gray-900 dark:text-white">{String(v ?? "—")}</span>,
    },
    {
      key: "integration_name",
      label: "Integration",
      render: (v) => <span className="text-gray-700 dark:text-gray-300">{String(v ?? "—")}</span>,
    },
    {
      key: "status",
      label: "Status",
      render: (_, row) => (
        <span
          className={
            "inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium " +
            (row.status === 1
              ? "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400"
              : "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-400")
          }
        >
          {row.status === 1 ? "Active" : "Inactive"}
        </span>
      ),
    },
    {
      key: "id",
      label: "Actions",
      align: "right",
      render: (_, row) => (
        <span className="flex justify-end gap-3">
          <button
            type="button"
            onClick={() => openEdit(row)}
            className="text-sm font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
          >
            Edit
          </button>
          <button
            type="button"
            onClick={() => handleDelete(row)}
            className="text-sm font-medium text-rose-500 hover:text-rose-600 dark:text-rose-400 dark:hover:text-rose-300"
          >
            Delete
          </button>
        </span>
      ),
    },
  ];

  return (
    <div>
      <PageMeta title="Company Integrations | UniSell" description="Manage your company integrations." />
      <PageBreadcrumb pageTitle="Company Integrations" />
      <div className="space-y-4" data-tour="integrations-list">
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400">
            {error}
          </div>
        )}
        {successMessage && (
          <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-700 dark:border-green-800 dark:bg-green-900/20 dark:text-green-400">
            {successMessage}
          </div>
        )}

        {formVisible ? (
          <div ref={formContainerRef}>
            <SetupFormShell
              title={editing ? "Edit integration" : "Add integration"}
              subtitle="Connect a marketplace or sales channel to sync orders, products, and inventory."
              badge="Integration"
              onCancel={closeForm}
              onSubmit={handleSave}
              aside={
                <SetupFormAside
                  title={isDarazSelected ? "Connect Daraz" : "Link your store"}
                  accent="sky"
                  steps={[
                    { label: "Pick company", detail: "Choose which legal entity owns this store connection." },
                    { label: "Choose channel", detail: "Select the marketplace or platform to integrate." },
                    ...(isDarazSelected
                      ? [
                          { label: "Daraz app", detail: "Enter the App Key and App Secret of this company's Daraz Open Platform app." },
                          { label: "OAuth sign-in", detail: "Sign in with that seller account in the Daraz popup before saving." },
                        ]
                      : [{ label: "Enter credentials", detail: "API keys from your platform developer console." }]),
                    { label: "Enable features", detail: "Turn on orders, products, and/or inventory sync." },
                  ]}
                  tips={
                    isDarazSelected
                      ? [
                          "Use the app that belongs to this company's seller account (Daraz Open Platform → App Console).",
                          "Allow popups for this site when connecting Daraz.",
                          "Callback URL of the app must be the server's /api/daraz/callback URL.",
                          "Product import may take a minute after first connect.",
                        ]
                      : [
                          "Create a company first if the dropdown is empty.",
                          "Inactive integrations skip scheduled sync jobs.",
                          "You can edit credentials without changing company or channel.",
                        ]
                  }
                />
              }
              footer={
                <div className="mt-8 flex flex-wrap items-center justify-end gap-3 border-t border-gray-200 pt-6 dark:border-gray-700">
                  <button type="button" onClick={closeForm} className="rounded-lg border border-gray-300 px-5 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700">
                    Cancel
                  </button>
                  <button type="submit" disabled={saving} className="rounded-lg bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-sky-500/25 hover:bg-sky-700 disabled:opacity-60 dark:bg-sky-500 dark:hover:bg-sky-600">
                    {saving ? "Saving…" : editing ? "Update integration" : "Create integration"}
                  </button>
                </div>
              }
            >
              <SetupFormSection title="Connection" description="Which company and sales channel to link.">
                <div>
                  <Label>Company</Label>
                  <SelectField
                    value={formCompanyId}
                    onChange={(e) => setFormCompanyId(e.target.value)}
                    disabled={!!editing}
                    className="mt-1.5 h-11 w-full rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
                  >
                    <option value="">Select company</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </SelectField>
                  {!editing && companies.length === 0 && (
                    <p className="mt-2 text-sm text-amber-600 dark:text-amber-400">Create a company first from the Companies page.</p>
                  )}
                </div>
                <div>
                  <Label>Integration</Label>
                  <SelectField
                    value={formIntegrationId}
                    onChange={(e) => {
                      setFormIntegrationId(e.target.value);
                      setFormCredentials({});
                      setDarazOAuthConnected(false);
                      setDarazConnecting(false);
                      connectedAppRef.current = null;
                    }}
                    disabled={!!editing}
                    className="mt-1.5 h-11 w-full rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
                  >
                    <option value="">Select integration</option>
                    {integrations.map((i) => (
                      <option key={i.id} value={i.id}>{i.name}</option>
                    ))}
                  </SelectField>
                  {!editing && integrations.length === 0 && (
                    <p className="mt-2 text-sm text-amber-600 dark:text-amber-400">No integrations available. Run backend migration then refresh.</p>
                  )}
                </div>
              </SetupFormSection>

              {isDarazSelected && (
                <SetupFormSection
                  title="Daraz app & account"
                  description="Each company signs in through its own Daraz Open Platform app. Enter the app's keys, then sign in with the seller account that owns it."
                >
                  <div>
                    <Label className="text-sm">App Key</Label>
                    <Input
                      type="text"
                      placeholder="From Daraz Open Platform → App Console → Manage"
                      value={formCredentials.app_key ?? ""}
                      onChange={(e) => handleDarazAppFieldChange("app_key", e.target.value)}
                      className="mt-1.5"
                    />
                  </div>
                  <div>
                    <Label className="text-sm">App Secret</Label>
                    <Input
                      type="password"
                      placeholder={
                        hasSavedSecret
                          ? "Saved — leave empty to keep it, or enter it to replace / reconnect"
                          : "From the same app in the App Console"
                      }
                      value={formCredentials.app_secret ?? ""}
                      onChange={(e) => handleDarazAppFieldChange("app_secret", e.target.value)}
                      className="mt-1.5"
                    />
                    <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
                      The secret is stored encrypted and is never shown again. Leave both fields empty only if the
                      server is set up with a single default Daraz app.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {darazOAuthConnected ? (
                      <span className="inline-flex rounded-lg border border-green-300 bg-green-50 px-4 py-2.5 text-sm font-medium text-green-800 dark:border-green-700 dark:bg-green-900/20 dark:text-green-300">
                        Daraz connected ✓
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={connectDaraz}
                        disabled={darazConnecting || !formCompanyId}
                        className="rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-sky-700 disabled:opacity-60 dark:bg-sky-500 dark:hover:bg-sky-600"
                      >
                        {darazConnecting ? "Connecting to Daraz…" : "Connect Daraz account"}
                      </button>
                    )}
                    {darazOAuthConnected && (
                      <button
                        type="button"
                        onClick={() => {
                          setDarazOAuthConnected(false);
                          connectedAppRef.current = null;
                          setFormCredentials((prev) => clearDarazTokens(prev));
                        }}
                        className="text-sm text-gray-600 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
                      >
                        Connect again
                      </button>
                    )}
                  </div>
                  {!formCompanyId && (
                    <p className="text-sm text-amber-600 dark:text-amber-400">Select a company first, then connect Daraz.</p>
                  )}
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Callback URL in the Daraz app must match <code className="text-xs">/api/daraz/callback</code> on your server.
                    After Connect succeeds, click <strong>Save</strong> to store the connection.
                  </p>
                </SetupFormSection>
              )}

              {selectedSchema.length > 0 && (
                <SetupFormSection title="Credentials" description="API keys from your platform developer console.">
                  {selectedSchema.map((field) => (
                    <div key={field.key}>
                      <Label className="text-sm">{field.label}</Label>
                      <Input
                        type={field.type === "password" ? "password" : "text"}
                        placeholder={field.placeholder}
                        value={formCredentials[field.key] ?? ""}
                        onChange={(e) => setFormCredentials((prev) => ({ ...prev, [field.key]: e.target.value }))}
                        className="mt-1.5"
                      />
                    </div>
                  ))}
                </SetupFormSection>
              )}

              <SetupFormSection title="Sync options" description="Control what UniSell syncs for this connection.">
                <div className="flex items-center gap-2">
                  <Checkbox checked={formActive} onChange={setFormActive} />
                  <span className="text-sm text-gray-700 dark:text-gray-300">
                    Active (sync jobs will run for this integration)
                  </span>
                </div>
                <div>
                  <Label className="text-sm">Features</Label>
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    Choose what this integration should handle for the company.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-4">
                    <label className="inline-flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                      <Checkbox checked={formFeatures.orders} onChange={(v) => setFormFeatures((prev) => ({ ...prev, orders: v }))} />
                      <span>Orders</span>
                    </label>
                    <label className="inline-flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                      <Checkbox checked={formFeatures.products} onChange={(v) => setFormFeatures((prev) => ({ ...prev, products: v }))} />
                      <span>Products</span>
                    </label>
                    <label className="inline-flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                      <Checkbox checked={formFeatures.inventory} onChange={(v) => setFormFeatures((prev) => ({ ...prev, inventory: v }))} />
                      <span>Inventory</span>
                    </label>
                  </div>
                </div>
              </SetupFormSection>
            </SetupFormShell>
          </div>
        ) : (
          <>
            <StickyToolbar className="flex justify-end">
              <button
                type="button"
                onClick={openCreate}
                data-tour="integrations-add"
                className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600"
              >
                Add integration
              </button>
            </StickyToolbar>
            <DataGrid
              columns={integrationColumns}
              data={companyIntegrations}
              keyExtractor={(ci) => ci.id}
              emptyMessage="No integrations yet. Click Add integration to connect a store."
              loading={loading}
            />
          </>
        )}
      </div>
    </div>
  );
}
