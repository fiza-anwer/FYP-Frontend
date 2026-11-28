import { useState, useEffect, useRef } from "react";
import SelectField from "../components/form/SelectField";
import PageBreadcrumb from "../components/common/PageBreadCrumb";
import PageMeta from "../components/common/PageMeta";
import StickyToolbar from "../components/common/StickyToolbar";
import DataGrid, { type DataGridColumn } from "../components/common/DataGrid";
import { tenantApi, type CarrierIntegration, type IntegrationCredentialSchema } from "../api/client";
import Label from "../components/form/Label";
import Input from "../components/form/input/InputField";
import Checkbox from "../components/form/input/Checkbox";
import SetupFormShell, { SetupFormAside, SetupFormSection } from "../components/setup/SetupFormShell";

function credentialsFormValues(credentials: Record<string, unknown> | undefined): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(credentials ?? {})) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      values[key] = String(value);
    }
  }
  return values;
}

export default function CarrierIntegrations() {
  const [carriers, setCarriers] = useState<Array<{ id: string; name: string; slug: string; credentials_schema: IntegrationCredentialSchema[] }>>([]);
  const [carrierIntegrations, setCarrierIntegrations] = useState<CarrierIntegration[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [formVisible, setFormVisible] = useState(false);
  const [editing, setEditing] = useState<CarrierIntegration | null>(null);
  const [formCarrierId, setFormCarrierId] = useState("");
  const [formCredentials, setFormCredentials] = useState<Record<string, string>>({});
  const [formActive, setFormActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const formContainerRef = useRef<HTMLDivElement>(null);

  const load = async () => {
    setError("");
    try {
      const [carriersRes, ciRes] = await Promise.all([
        tenantApi.getCarriers(),
        tenantApi.getCarrierIntegrations(),
      ]);
      setCarriers(Array.isArray(carriersRes?.carriers) ? carriersRes.carriers : []);
      setCarrierIntegrations(Array.isArray(ciRes?.carrier_integrations) ? ciRes.carrier_integrations : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const selectedSchema = carriers.find((c) => c.id === formCarrierId)?.credentials_schema || [];

  const openCreate = () => {
    setEditing(null);
    setFormCarrierId("");
    setFormCredentials({});
    setFormActive(true);
    setFormVisible(true);
  };

  const openEdit = (ci: CarrierIntegration) => {
    setEditing(ci);
    setFormCarrierId(ci.carrier_id);
    setFormCredentials(credentialsFormValues(ci.credentials));
    setFormActive(ci.status === 1);
    setFormVisible(true);
  };

  const closeForm = () => {
    setFormVisible(false);
    setEditing(null);
  };

  useEffect(() => {
    if (formVisible && formContainerRef.current) {
      formContainerRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [formVisible]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSaving(true);
    try {
      if (editing) {
        await tenantApi.updateCarrierIntegration(editing.id, {
          credentials: formCredentials,
          status: formActive ? 1 : 0,
        });
      } else {
        if (!formCarrierId) {
          setError("Select a carrier");
          setSaving(false);
          return;
        }
        await tenantApi.createCarrierIntegration({
          carrier_id: formCarrierId,
          credentials: formCredentials,
          status: formActive ? 1 : 0,
        });
      }
      closeForm();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (ci: CarrierIntegration) => {
    if (!confirm("Delete " + ci.carrier_name + " integration?")) return;
    setError("");
    try {
      await tenantApi.deleteCarrierIntegration(ci.id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed");
    }
  };

  const columns: DataGridColumn<CarrierIntegration>[] = [
    {
      key: "carrier_name",
      label: "Carrier",
      render: (v) => <span className="font-medium text-gray-900 dark:text-white">{String(v ?? "—")}</span>,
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
          <button type="button" onClick={() => openEdit(row)} className="text-sm font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300">
            Edit
          </button>
          <button type="button" onClick={() => handleDelete(row)} className="text-sm font-medium text-rose-500 hover:text-rose-600 dark:text-rose-400 dark:hover:text-rose-300">
            Delete
          </button>
        </span>
      ),
    },
  ];

  return (
    <div>
      <PageMeta title="Carrier Integrations | UniSell" description="Manage carrier integrations." />
      <PageBreadcrumb pageTitle="Carrier Integrations" />
      <div className="space-y-4" data-tour="carrier-integrations-list">
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400">
            {error}
          </div>
        )}

        {formVisible ? (
          <div ref={formContainerRef}>
            <SetupFormShell
              title={editing ? "Edit carrier integration" : "Add carrier integration"}
              subtitle="Connect a courier or logistics provider to book shipments and print labels."
              badge="Courier"
              onCancel={closeForm}
              onSubmit={handleSave}
              aside={
                <SetupFormAside
                  title="Shipping setup"
                  accent="emerald"
                  steps={[
                    { label: "Select carrier", detail: "Choose your courier partner from the list." },
                    { label: "Add credentials", detail: "Account ID and API keys from the carrier portal." },
                    { label: "Activate", detail: "Enable the integration when credentials are verified." },
                  ]}
                  tips={[
                    "Credentials are stored securely per tenant.",
                    "Inactive carriers are hidden from consignment booking.",
                    "Configure carrier services after saving the integration.",
                  ]}
                />
              }
              footer={
                <div className="mt-8 flex flex-wrap items-center justify-end gap-3 border-t border-gray-200 pt-6 dark:border-gray-700">
                  <button type="button" onClick={closeForm} className="rounded-lg border border-gray-300 px-5 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700">
                    Cancel
                  </button>
                  <button type="submit" disabled={saving} className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-emerald-500/25 hover:bg-emerald-700 disabled:opacity-60 dark:bg-emerald-500 dark:hover:bg-emerald-600">
                    {saving ? "Saving…" : editing ? "Update carrier" : "Connect carrier"}
                  </button>
                </div>
              }
            >
              <SetupFormSection title="Carrier" description="Which logistics partner to connect.">
                <div>
                  <Label>Carrier</Label>
                  <SelectField
                    value={formCarrierId}
                    onChange={(e) => { setFormCarrierId(e.target.value); setFormCredentials({}); }}
                    disabled={!!editing}
                    className="mt-1.5 h-11 w-full rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
                  >
                    <option value="">Select carrier</option>
                    {carriers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </SelectField>
                  {!editing && carriers.length === 0 && (
                    <p className="mt-2 text-sm text-amber-600 dark:text-amber-400">No carriers available. Run backend migrations, then refresh.</p>
                  )}
                </div>
              </SetupFormSection>

              {selectedSchema.length > 0 && (
                <SetupFormSection title="Credentials" description="API access from your carrier account.">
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

              <SetupFormSection title="Status">
                <div className="flex items-center gap-2">
                  <Checkbox checked={formActive} onChange={setFormActive} />
                  <span className="text-sm text-gray-700 dark:text-gray-300">Active — available for consignments and label printing</span>
                </div>
              </SetupFormSection>
            </SetupFormShell>
          </div>
        ) : (
          <>
            <StickyToolbar className="flex justify-end">
              <button type="button" onClick={openCreate} data-tour="carrier-integrations-add" className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600">
                Add carrier integration
              </button>
            </StickyToolbar>
            <DataGrid
              columns={columns}
              data={carrierIntegrations}
              keyExtractor={(ci) => ci.id}
              emptyMessage="No carrier integrations yet. Click Add carrier integration to connect a carrier."
              loading={loading}
            />
          </>
        )}
      </div>
    </div>
  );
}
