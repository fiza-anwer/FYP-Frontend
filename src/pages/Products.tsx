import { useEffect, useState, useMemo, useCallback, useRef } from "react";
import SelectField from "../components/form/SelectField";
import { Link, useSearchParams } from "react-router";
import PageBreadcrumb from "../components/common/PageBreadCrumb";
import PageMeta from "../components/common/PageMeta";
import StickyToolbar from "../components/common/StickyToolbar";
import DataGrid, { type DataGridColumn } from "../components/common/DataGrid";
import {
  ProductNameCell,
  ProductPlatformLogos,
  getProductPushTargets,
} from "../components/common/ChannelSyncStatus";
import {
  tenantApi,
  type Product,
  type ProductVariant,
  type Company,
  type CompanyIntegration,
  type DarazCategory,
  type DarazCategoryAttribute,
} from "../api/client";
import Input from "../components/form/input/InputField";
import Label from "../components/form/Label";
import ProductTitleField from "../components/form/ProductTitleField";
import TextArea from "../components/form/input/TextArea";
import Radio from "../components/form/input/Radio";
import Checkbox from "../components/form/input/Checkbox";
import { PlusIcon, TrashBinIcon } from "../icons";
import { formatSentenceCase, formatSku, formatSkuPreview, formatTitleCase } from "../utils/textFormatting";

type SortKey = "name_asc" | "name_desc" | "price_asc" | "price_desc" | "newest" | "oldest";

/** One row in the list = one variant (or the product when it has no variants). */
type ProductListRow = {
  product: Product;
  variant: ProductVariant | null;
  variantIndex: number;
};

function getRowId(row: ProductListRow): string {
  return `${row.product.id}-${row.variantIndex}-${row.variant?.id ?? "0"}`;
}

const SIZE_OPTIONS = ["XS", "S", "M", "L", "XL"];
const DARAZ_AUTO_FILLED_ATTRIBUTE_NAMES = new Set([
  "outerid",
  "sku",
  "sellersku",
  "price",
  "productprice",
  "sellingprice",
  "currentprice",
  "name",
  "nameen",
  "title",
  "titleen",
  "productname",
  "productnameen",
  "englishname",
  "englishproductname",
  "nameinenglishlanguage",
  "description",
  "descriptionen",
  "englishdescription",
  "descriptioninenglish",
  "productdescription",
  "productdescriptionen",
  "englishproductdescription",
  "productdescriptioninenglish",
  "shortdescription",
  "shortdescriptionen",
  "englishshortdescription",
]);
const DARAZ_DESCRIPTION_ATTRIBUTE_NAMES = new Set([
  "description",
  "descriptionen",
  "englishdescription",
  "descriptioninenglish",
  "productdescription",
  "productdescriptionen",
  "englishproductdescription",
  "productdescriptioninenglish",
  "shortdescription",
  "shortdescriptionen",
  "englishshortdescription",
]);

function companyWillSyncToStores(
  companyId: string,
  integrationSlugs: string[],
  companyIntegrations: CompanyIntegration[],
  integrationScope: "all" | "selected" = integrationSlugs.length > 0 ? "selected" : "all"
): boolean {
  if (!companyId) return false;
  const active = companyIntegrations.filter(
    (ci) => (ci.company_id || "") === companyId && ci.status === 1
  );
  if (active.length === 0) return false;
  if (integrationScope === "all") return true;
  return integrationSlugs.some((slug) =>
    active.some((ci) => (ci.integration_slug || "") === slug)
  );
}

function darazTargetsForForm(
  companyId: string,
  integrationSlugs: string[],
  companyIntegrations: CompanyIntegration[],
  integrationScope: "all" | "selected" = integrationSlugs.length > 0 ? "selected" : "all"
): boolean {
  if (!companyId) return false;
  const active = companyIntegrations.filter(
    (ci) =>
      (ci.company_id || "") === companyId &&
      ci.status === 1 &&
      ci.integration_slug === "daraz" &&
      (!Array.isArray(ci.features) || ci.features.includes("products"))
  );
  if (active.length === 0) return false;
  if (integrationScope === "all") return true;
  return integrationSlugs.includes("daraz");
}

function validateDarazImageUrls(images: string[]): string | null {
  const urls = images.map((s) => s.trim()).filter(Boolean);
  if (urls.length === 0) return "Add at least one image URL to sync to Daraz.";
  for (const u of urls) {
    if (!/^https:\/\//i.test(u)) return "Image URLs must start with https://";
    if (/\.html?(\?|#|$)/i.test(u)) {
      return "One URL is a web page, not a photo. Right-click the product photo → Copy image address (should end with .jpg or .png).";
    }
    if (/\.(jpe?g|png)(\?|#|$)/i.test(u)) continue;
    if (/slatic\.net|cdn\.shopify\.com|picsum\.photos|i\.imgur\.com|cloudinary\.com/i.test(u)) continue;
    if (/bluestone\.com|\/jewell|\/collections\/|\/products\/[^/]+\/?(\?|$)/i.test(u)) {
      return "Use a direct image link (ends with .jpg or .png), not a jewellery shop page URL.";
    }
    return "Use a direct image link ending in .jpg or .png.";
  }
  return null;
}

function isRequiredDarazAttribute(attribute: DarazCategoryAttribute): boolean {
  return (
    attribute.is_mandatory === true ||
    attribute.is_mandatory === 1 ||
    attribute.is_mandatory === "1" ||
    String(attribute.is_mandatory || "").toLowerCase() === "true"
  );
}

function isDarazAutoFilledAttribute(attribute: DarazCategoryAttribute): boolean {
  return [attribute.name, attribute.label, attribute.en_name, attribute.id].some((value) =>
    DARAZ_AUTO_FILLED_ATTRIBUTE_NAMES.has(
      String(value || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "")
    )
  );
}

function isDarazDescriptionAttribute(attribute: DarazCategoryAttribute): boolean {
  return [attribute.name, attribute.label, attribute.en_name, attribute.id].some((value) =>
    DARAZ_DESCRIPTION_ATTRIBUTE_NAMES.has(
      String(value || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "")
    )
  );
}

function emptyForm() {
  return {
    title: "",
    description: "",
    sku: "",
    product_type: "",
    price: "",
    price_old: "",
    quantity: "",
    status: "active" as "active" | "draft" | "archived",
    sizes: [] as string[],
    images: [] as string[],
    tags: [] as string[],
    vendor: "",
    company_id: "" as string,
    integration_scope: "all" as "all" | "selected",
    integration_slugs: [] as string[],
    daraz_category_id: "",
    daraz_attributes: {} as Record<string, string>,
    variants: [] as ProductVariant[],
  };
}

export default function Products() {
  const [initialProducts] = useState(() =>
    tenantApi.getCachedProducts({ sort: "newest", limit: 10, offset: 0 })
  );
  const [searchParams] = useSearchParams();
  const [products, setProducts] = useState<Product[]>(initialProducts?.products ?? []);
  const [loading, setLoading] = useState(!initialProducts);
  const [loadingMoreProducts, setLoadingMoreProducts] = useState(false);
  const [hasMoreProducts, setHasMoreProducts] = useState(false);
  const [nextProductsOffset, setNextProductsOffset] = useState(0);
  const [error, setError] = useState("");
  const [search, setSearch] = useState(() => searchParams.get("search") ?? "");
  const [mobileToolbarOpen, setMobileToolbarOpen] = useState(false);
  useEffect(() => {
    const q = searchParams.get("search");
    if (q !== null) setSearch(q);
  }, [searchParams]);
  const [statusFilter, setStatusFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [sort, setSort] = useState<SortKey>("newest");
  const [formVisible, setFormVisible] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  /** When set, we're editing only this variant index of the product (from list row). */
  const [editingVariantIndex, setEditingVariantIndex] = useState<number | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [selectedRowIds, setSelectedRowIds] = useState<string[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyIntegrations, setCompanyIntegrations] = useState<CompanyIntegration[]>([]);
  const [darazCategories, setDarazCategories] = useState<DarazCategory[]>([]);
  const [darazCategorySearch, setDarazCategorySearch] = useState("");
  const [darazCategoryPickerOpen, setDarazCategoryPickerOpen] = useState(false);
  const [darazCategoryAttributes, setDarazCategoryAttributes] = useState<DarazCategoryAttribute[]>([]);
  const [darazCategoriesLoading, setDarazCategoriesLoading] = useState(false);
  const [darazAttributesLoading, setDarazAttributesLoading] = useState(false);
  const [darazMetadataError, setDarazMetadataError] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [platformFilter, setPlatformFilter] = useState("");
  const [retryingKey, setRetryingKey] = useState<string | null>(null);
  const [toolbarPushInProgress, setToolbarPushInProgress] = useState<"Shopify" | "Daraz" | null>(null);
  const [failedSyncKeys, setFailedSyncKeys] = useState<Set<string>>(() => new Set());
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [listingChoiceOpen, setListingChoiceOpen] = useState(false);
  const [aiKeywordsOpen, setAiKeywordsOpen] = useState(false);
  const [aiKeywords, setAiKeywords] = useState("");
  const [aiCompanyId, setAiCompanyId] = useState("");
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiModel, setAiModel] = useState("");
  const [aiModels, setAiModels] = useState<string[]>([]);
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [aiConfigLoading, setAiConfigLoading] = useState(false);
  const formContainerRef = useRef<HTMLDivElement>(null);
  const productImageInputRef = useRef<HTMLInputElement>(null);
  const formTargetsDaraz = darazTargetsForForm(
    form.company_id,
    form.integration_slugs,
    companyIntegrations,
    form.integration_scope
  );
  const requiresDarazListing = formTargetsDaraz && !editing?.daraz_synced;
  const matchingDarazCategories = useMemo(() => {
    const terms = darazCategorySearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return darazCategories;
    return darazCategories.filter((category) => {
      const path = category.path.toLowerCase();
      return terms.every((term) => path.includes(term));
    });
  }, [darazCategories, darazCategorySearch]);
  const selectedDarazCategory = darazCategories.find(
    (category) => category.id === form.daraz_category_id
  );
  const visibleDarazCategories = selectedDarazCategory &&
    !matchingDarazCategories.some((category) => category.id === selectedDarazCategory.id)
    ? [selectedDarazCategory, ...matchingDarazCategories]
    : matchingDarazCategories;

  const load = useCallback(async () => {
    setError("");
    try {
      const params: { company_id?: string; product_type?: string; sort?: string; limit: number; offset: number } = {
        limit: 10,
        offset: 0,
      };
      if (companyFilter) params.company_id = companyFilter;
      if (typeFilter.trim()) params.product_type = typeFilter.trim();
      params.sort = sort;
      const cached = tenantApi.getCachedProducts(params);
      setProducts(cached?.products ?? []);
      setNextProductsOffset(cached?.products.length ?? 0);
      setHasMoreProducts(!!cached?.has_more);
      setLoading(!cached);
      const res = await tenantApi.getProducts(params);
      const firstProducts = Array.isArray(res?.products) ? res.products : [];
      setProducts(firstProducts);
      setNextProductsOffset(firstProducts.length);
      setHasMoreProducts(!!res?.has_more);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load products");
    } finally {
      setLoading(false);
    }
  }, [companyFilter, typeFilter, sort]);

  const loadMoreProducts = useCallback(async () => {
    if (loadingMoreProducts || !hasMoreProducts) return;
    setLoadingMoreProducts(true);
    try {
      const res = await tenantApi.getProducts({
        company_id: companyFilter || undefined,
        product_type: typeFilter.trim() || undefined,
        sort,
        limit: 10,
        offset: nextProductsOffset,
      });
      const moreProducts = Array.isArray(res?.products) ? res.products : [];
      setProducts((current) => {
        const seenIds = new Set(current.map((product) => product.id));
        const uniqueMoreProducts = moreProducts.filter((product) => {
          if (seenIds.has(product.id)) return false;
          seenIds.add(product.id);
          return true;
        });
        return [...current, ...uniqueMoreProducts];
      });
      setNextProductsOffset((offset) => offset + moreProducts.length);
      setHasMoreProducts(!!res?.has_more);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load more products");
      setHasMoreProducts(false);
    } finally {
      setLoadingMoreProducts(false);
    }
  }, [companyFilter, hasMoreProducts, loadingMoreProducts, nextProductsOffset, sort, typeFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    tenantApi.getCompanies().then((res) => setCompanies(res.companies || [])).catch(() => setCompanies([]));
  }, []);
  useEffect(() => {
    tenantApi.getCompanyIntegrations().then((res) => setCompanyIntegrations(res.company_integrations || [])).catch(() => setCompanyIntegrations([]));
  }, []);

  useEffect(() => {
    let active = true;
    setDarazCategories([]);
    setDarazMetadataError("");
    if (!formVisible || !formTargetsDaraz || !form.company_id) {
      setDarazCategoriesLoading(false);
      return () => {
        active = false;
      };
    }

    setDarazCategoriesLoading(true);
    tenantApi
      .getDarazCategories(form.company_id)
      .then((response) => {
        if (active) setDarazCategories(response.categories || []);
      })
      .catch((loadError) => {
        if (active) {
          setDarazMetadataError(
            loadError instanceof Error ? loadError.message : "Could not load Daraz categories."
          );
        }
      })
      .finally(() => {
        if (active) setDarazCategoriesLoading(false);
      });

    return () => {
      active = false;
    };
  }, [form.company_id, formTargetsDaraz, formVisible]);

  useEffect(() => {
    let active = true;
    setDarazCategoryAttributes([]);
    if (!formVisible || !formTargetsDaraz || !form.company_id || !form.daraz_category_id) {
      setDarazAttributesLoading(false);
      return () => {
        active = false;
      };
    }

    setDarazMetadataError("");
    setDarazAttributesLoading(true);
    tenantApi
      .getDarazCategoryAttributes(form.company_id, form.daraz_category_id)
      .then((response) => {
        if (active) setDarazCategoryAttributes(response.attributes || []);
      })
      .catch((loadError) => {
        if (active) {
          setDarazMetadataError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load required Daraz fields for this category."
          );
        }
      })
      .finally(() => {
        if (active) setDarazAttributesLoading(false);
      });

    return () => {
      active = false;
    };
  }, [form.company_id, form.daraz_category_id, formTargetsDaraz, formVisible]);

  useEffect(() => {
    if (formVisible && formContainerRef.current) {
      formContainerRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [formVisible]);

  const openCreateForm = (prefill?: ReturnType<typeof emptyForm>) => {
    setError("");
    setEditing(null);
    setEditingVariantIndex(null);
    setSyncWarning(null);
    setForm(prefill ?? emptyForm());
    setFormVisible(true);
  };

  const openCreate = () => {
    setListingChoiceOpen(true);
  };

  const startManualListing = () => {
    setListingChoiceOpen(false);
    openCreateForm();
  };

  const startAiListing = () => {
    setListingChoiceOpen(false);
    setAiKeywords("");
    setAiCompanyId(companyFilter || companies[0]?.id || "");
    setAiKeywordsOpen(true);
  };

  useEffect(() => {
    if (!aiKeywordsOpen) return;
    setAiConfigLoading(true);
    tenantApi
      .getAiConfig()
      .then((cfg) => {
        setAiConfigured(cfg.configured);
        setAiModels(cfg.models || []);
        setAiModel(cfg.model || cfg.models?.[0] || "gemini-2.5-flash-lite");
      })
      .catch(() => {
        setAiConfigured(false);
        setAiModels(["gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-flash-latest"]);
        setAiModel("gemini-2.5-flash-lite");
      })
      .finally(() => setAiConfigLoading(false));
  }, [aiKeywordsOpen]);

  const runAiListing = async () => {
    const keywords = aiKeywords.trim();
    if (!keywords) {
      setError("Enter keywords describing your product.");
      return;
    }
    if (!aiConfigured) {
      setError("Gemini API key is missing. Add GEMINI_API_KEY to backend/.env and restart the server.");
      return;
    }
    setError("");
    setAiGenerating(true);
    try {
      const { listing, model_used } = await tenantApi.generateProductListing(keywords, aiModel || undefined);
      if (model_used && model_used !== aiModel) {
        setAiModel(model_used);
      }
      setAiKeywordsOpen(false);
      // Empty integration_slugs = publish to ALL connected platforms (Shopify + Daraz).
      openCreateForm({
        ...emptyForm(),
        company_id: aiCompanyId,
        integration_slugs: [],
        title: listing.title,
        description: listing.description,
        sku: (listing.sku || "").trim() || `US-${Date.now().toString(36).toUpperCase()}`,
        product_type: (listing.product_type || "").trim() || "Accessories",
        price: listing.price != null ? String(listing.price) : "",
        price_old: listing.price_old != null ? String(listing.price_old) : "",
        vendor: "",
        tags: listing.tags ?? [],
        quantity: "5",
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "AI listing failed");
    } finally {
      setAiGenerating(false);
    }
  };

  /** Open edit form. When variantIndex is set, only that variant is shown and saved. */
  const openEdit = (p: Product, variantIndex?: number) => {
    setError("");
    setEditing(p);
    setEditingVariantIndex(variantIndex ?? null);
    const variants = Array.isArray(p.variants) ? p.variants : [];
    const singleVariant =
      variantIndex != null && variants[variantIndex] != null ? [variants[variantIndex]] : variants;
    const variantForPrice =
      variantIndex != null && variants[variantIndex] != null
        ? variants[variantIndex]
        : null;
    const displayPrice = variantForPrice?.price ?? p.price;
    const displayPriceOld = p.price_old;
    setForm({
      title: p.title ?? "",
      description: p.description ?? "",
      sku: formatSku(p.sku),
      product_type: p.product_type ?? "",
      price: displayPrice != null ? String(displayPrice) : "",
      price_old: displayPriceOld != null ? String(displayPriceOld) : "",
      quantity: p.quantity != null ? String(p.quantity) : "",
      status: (["active", "draft", "archived"].includes(String(p.status || "")) ? (p.status as "active" | "draft" | "archived") : (p.status === "published" ? "active" : p.status === "scheduled" ? "draft" : p.status === "hidden" ? "archived" : "active")) as "active" | "draft" | "archived",
      sizes: Array.isArray(p.sizes) ? p.sizes : [],
      images: Array.isArray(p.images) ? p.images : [],
      tags: Array.isArray(p.tags) ? p.tags : [],
      vendor: p.vendor ?? "",
      company_id: p.company_id ?? "",
      integration_scope:
        p.integration_scope ??
        (Array.isArray(p.integration_slugs) && p.integration_slugs.length > 0 ? "selected" : "all"),
      integration_slugs: Array.isArray(p.integration_slugs) ? p.integration_slugs : [],
      daraz_category_id: p.daraz_category_id ?? "",
      daraz_attributes: p.daraz_attributes ?? {},
      variants: singleVariant.map((variant) => ({
        ...variant,
        ...(variant.sku != null ? { sku: formatSku(variant.sku) } : {}),
      })),
    });
    setFormVisible(true);
  };

  const closeForm = () => {
    setFormVisible(false);
    setEditing(null);
    setEditingVariantIndex(null);
  };

  const handleBrowseProductImages = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (files.length === 0) return;

    const unsupported = files.find(
      (file) => !["image/png", "image/jpeg", "image/webp"].includes(file.type)
    );
    if (unsupported) {
      setError("Please select PNG, JPEG, or WebP images only.");
      return;
    }

    const oversized = files.find((file) => file.size > 5 * 1024 * 1024);
    if (oversized) {
      setError(`"${oversized.name}" is larger than 5 MB.`);
      return;
    }

    setError("");
    setUploadingImage(true);
    try {
      const imageUrls = await Promise.all(
        files.map(
          (file) =>
            new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = async () => {
                try {
                  const dataUrl = String(reader.result || "");
                  const result = await tenantApi.uploadProductImage(dataUrl);
                  resolve(result.url);
                } catch (uploadError) {
                  reject(uploadError);
                }
              };
              reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
              reader.readAsDataURL(file);
            })
        )
      );
      setForm((current) => ({
        ...current,
        images: [...current.images, ...imageUrls],
      }));
      setError("");
    } catch (browseError) {
      setError(browseError instanceof Error ? browseError.message : "Could not read the selected images.");
    } finally {
      setUploadingImage(false);
    }
  };

  const toggleSize = (size: string) => {
    setForm((prev) => ({
      ...prev,
      sizes: prev.sizes.includes(size)
        ? prev.sizes.filter((s) => s !== size)
        : [...prev.sizes, size],
    }));
  };

  const changeDarazCategory = (categoryId: string) => {
    setDarazCategoryPickerOpen(false);
    setForm((prev) => ({
      ...prev,
      daraz_category_id: categoryId,
      daraz_attributes: {},
    }));
  };

  const changeDarazAttribute = (name: string, value: string) => {
    setForm((prev) => ({
      ...prev,
      daraz_attributes: { ...prev.daraz_attributes, [name]: value },
    }));
  };

  const addVariant = () => {
    setForm((prev) => ({
      ...prev,
      variants: [...prev.variants, { sku: "", option1: "", price: undefined }],
    }));
  };

  const updateVariant = (index: number, field: keyof ProductVariant, value: string | number | undefined) => {
    setForm((prev) => {
      const next = [...prev.variants];
      next[index] = { ...next[index], [field]: value };
      return { ...prev, variants: next };
    });
  };

  const removeVariant = (index: number) => {
    setForm((prev) => ({
      ...prev,
      variants: prev.variants.filter((_, i) => i !== index),
    }));
  };

  const parsePrice = (val: string | number | undefined | null): number | null => {
    if (val === undefined || val === null || (typeof val === "string" && val.trim() === "")) return null;
    const n = Number(typeof val === "string" ? val.trim() : val);
    return Number.isNaN(n) ? null : n;
  };

  const parseQuantity = (val: string): number | null => {
    const t = val.trim();
    if (t === "") return null;
    const n = Number(t);
    if (Number.isNaN(n) || n < 0) return null;
    return Math.floor(n);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || uploadingImage) return;
    const title = form.title.trim();
    const standardizedTitle = formatTitleCase(title);
    if (!standardizedTitle) {
      setError("Product title is required.");
      return;
    }
    const willSyncToStores = companyWillSyncToStores(
      form.company_id,
      form.integration_slugs,
      companyIntegrations,
      form.integration_scope
    );
    const categoryTrimmed = form.product_type.trim();
    if (willSyncToStores && !categoryTrimmed) {
      setError(
        "Category is required when publishing to connected stores (e.g. Laptops, Jewellery, T-Shirts)."
      );
      return;
    }
    if (willSyncToStores && !form.sku.trim()) {
      setError("SKU is required when publishing to Shopify/Daraz (Daraz uses it as Seller SKU).");
      return;
    }
    const wantsDaraz = darazTargetsForForm(
      form.company_id,
      form.integration_slugs,
      companyIntegrations,
      form.integration_scope
    );
    const currentPrice = parsePrice(form.price) ?? parsePrice(form.variants[0]?.price);
    if (wantsDaraz && (currentPrice == null || currentPrice <= 0)) {
      setError("Enter a product price greater than zero; this price is used on Daraz.");
      return;
    }
    if (requiresDarazListing) {
      if (darazCategoriesLoading || darazAttributesLoading) {
        setError("Wait for Daraz categories and required fields to finish loading.");
        return;
      }
      if (darazMetadataError) {
        setError(darazMetadataError);
        return;
      }
      if (!form.daraz_category_id) {
        setError("Select a category from the connected Daraz account.");
        return;
      }
      const missingAttributes = darazCategoryAttributes
        .filter((attribute) => isRequiredDarazAttribute(attribute) && !isDarazAutoFilledAttribute(attribute))
        .filter((attribute) => !form.daraz_attributes[attribute.name]?.trim())
        .map((attribute) => attribute.label || attribute.name);
      if (missingAttributes.length > 0) {
        setError(`Complete the required Daraz fields: ${missingAttributes.join(", ")}.`);
        return;
      }
      if (
        darazCategoryAttributes.some(
          (attribute) =>
            isRequiredDarazAttribute(attribute) && isDarazDescriptionAttribute(attribute)
        ) &&
        !form.description.trim()
      ) {
        setError("Enter the product description; Daraz's English description uses this value.");
        return;
      }
    }
    if (wantsDaraz) {
      const imgErr = validateDarazImageUrls(form.images);
      if (imgErr) {
        setError(imgErr);
        return;
      }
    }
    setError("");
    setSaving(true);
    try {
      const price = parsePrice(form.price);
      const price_old = parsePrice(form.price_old);
      const stockQty = parseQuantity(form.quantity);
      const variants = form.variants.map((v) => ({
        ...v,
        ...(v.sku != null ? { sku: formatSku(v.sku) } : {}),
        ...(v.title != null ? { title: formatSentenceCase(v.title) } : {}),
        ...(v.option1 != null ? { option1: formatSentenceCase(v.option1) } : {}),
        ...(v.option2 != null ? { option2: formatSentenceCase(v.option2) } : {}),
        price: parsePrice(v.price as string | number),
        ...(stockQty != null && v.inventory_quantity == null ? { inventory_quantity: stockQty } : {}),
      }));
      if (editing) {
        let variantsToSend: ProductVariant[] | undefined = variants.length ? variants : undefined;
        if (editingVariantIndex != null && editing.variants?.length) {
          const merged = editing.variants.map((v) => ({ ...v }));
          const updated = variants[0];
          if (updated) {
            merged[editingVariantIndex] = { ...merged[editingVariantIndex], ...updated };
            if (price !== null) merged[editingVariantIndex].price = price;
            variantsToSend = merged;
          }
        }
        const updatePayload = {
          title: standardizedTitle,
          company_id: form.company_id.trim() || null,
          description: form.description.trim() || undefined,
          sku: formatSku(form.sku) || undefined,
          product_type: formatTitleCase(form.product_type) || undefined,
          price: price !== null ? price : null,
          price_old: price_old !== null ? price_old : null,
          status: form.status,
          sizes: form.sizes.length ? form.sizes : undefined,
          images: form.images.length ? form.images : undefined,
          tags: form.tags.length ? form.tags : undefined,
          daraz_category_id: form.daraz_category_id || null,
          daraz_attributes: form.daraz_attributes,
          integration_slugs: form.integration_slugs,
          integration_scope: form.integration_scope,
          variants: variantsToSend,
        };
        const data = await tenantApi.updateProduct(editing.id, updatePayload) as Product & {
          daraz_sync_warning?: string;
          shopify_sync_warning?: string;
          category_warning?: string;
          shopify_synced?: boolean;
          daraz_synced?: boolean;
        };
        if (stockQty != null) {
          await tenantApi.patchInventory(editing.id, { quantity: stockQty });
        }
        const parts: string[] = [];
        if (data?.shopify_synced) parts.push("Shopify ✓");
        if (data?.daraz_synced) parts.push("Daraz ✓");
        if (data?.shopify_sync_warning) parts.push(`Shopify: ${data.shopify_sync_warning}`);
        if (data?.daraz_sync_warning) parts.push(`Daraz: ${data.daraz_sync_warning}`);
        if (data?.category_warning) parts.push(data.category_warning);
        setSyncWarning(parts.length ? parts.join(" · ") : null);
        await load();
        closeForm();
        return;
      } else {
        const created = await tenantApi.createProduct({
          title: standardizedTitle,
          company_id: form.company_id.trim() || undefined,
          description: form.description.trim() || undefined,
          sku: formatSku(form.sku) || undefined,
          product_type: formatTitleCase(form.product_type) || undefined,
          price: price !== null ? price : undefined,
          price_old: price_old !== null ? price_old : undefined,
          status: form.status,
          sizes: form.sizes.length ? form.sizes : undefined,
          images: form.images.length ? form.images : undefined,
          tags: form.tags.length ? form.tags : undefined,
          vendor: wantsDaraz ? "No Brand" : undefined,
          daraz_category_id: form.daraz_category_id || undefined,
          daraz_attributes: form.daraz_attributes,
          integration_slugs: form.integration_slugs,
          integration_scope: form.integration_scope,
          source: "local",
          quantity: stockQty != null ? stockQty : undefined,
          variants: variants.length ? variants : undefined,
        }) as Product & {
          category_warning?: string;
          daraz_sync_warning?: string;
          shopify_sync_warning?: string;
          shopify_synced?: boolean;
          daraz_synced?: boolean;
        };
        const parts: string[] = [];
        if (created?.shopify_synced) parts.push("Shopify ✓");
        if (created?.daraz_synced) parts.push("Daraz ✓");
        if (created?.shopify_sync_warning) parts.push(`Shopify: ${created.shopify_sync_warning}`);
        if (created?.daraz_sync_warning) parts.push(`Daraz: ${created.daraz_sync_warning}`);
        if (created?.category_warning) parts.push(created.category_warning);
        if (parts.length) {
          setSyncWarning(parts.join(" · "));
        } else if (created?.company_id) {
          setSyncWarning(
            "Product saved locally (no channel sync ran). Check Company has Shopify/Daraz connected with credentials, or select the imported Daraz product → Push to Shopify."
          );
        } else {
          setSyncWarning(null);
        }
        setCompanyFilter(created?.company_id ?? "");
      }
      await load();
      closeForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed.");
      setSyncWarning(null);
    } finally {
      setSaving(false);
    }
  };

  /** One row per variant (or one row per product when no variants). */
  const flattenedRows = useMemo(() => {
    const rows: ProductListRow[] = [];
    for (const product of products) {
      const variants = product.variants ?? [];
      if (variants.length > 0) {
        variants.forEach((variant, idx) => {
          rows.push({ product, variant, variantIndex: idx });
        });
      } else {
        rows.push({ product, variant: null, variantIndex: 0 });
      }
    }
    return rows;
  }, [products]);

  const filteredAndSorted = useMemo(() => {
    let list = [...flattenedRows];
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter((row) => {
        const p = row.product;
        const v = row.variant;
        return (
          (p.title ?? "").toLowerCase().includes(q) ||
          (p.sku ?? "").toLowerCase().includes(q) ||
          (p.product_type ?? "").toLowerCase().includes(q) ||
          (v?.sku ?? "").toLowerCase().includes(q) ||
          (v?.option1 ?? "").toLowerCase().includes(q) ||
          (v?.title ?? "").toLowerCase().includes(q)
        );
      });
    }
    if (statusFilter) {
      list = list.filter((row) => {
        const s = row.product.status ?? "active";
        const normalized = s === "published" ? "active" : s === "scheduled" ? "draft" : s === "hidden" ? "archived" : s;
        return normalized === statusFilter;
      });
    }
    if (typeFilter.trim()) {
      const typeLower = typeFilter.trim().toLowerCase();
      list = list.filter((row) => (row.product.product_type ?? "").trim().toLowerCase() === typeLower);
    }
    if (platformFilter === "shopify") {
      list = list.filter(
        (row) =>
          !!row.product.shopify_synced || (row.product.source || "").toLowerCase() === "shopify"
      );
    } else if (platformFilter === "daraz") {
      list = list.filter(
        (row) => !!row.product.daraz_synced || (row.product.source || "").toLowerCase() === "daraz"
      );
    } else if (platformFilter === "both") {
      list = list.filter((row) => !!row.product.shopify_synced && !!row.product.daraz_synced);
    } else if (platformFilter === "local") {
      list = list.filter(
        (row) =>
          !row.product.shopify_synced &&
          !row.product.daraz_synced &&
          (row.product.source || "local").toLowerCase() === "local"
      );
    }
    const rowPrice = (row: ProductListRow) => row.variant?.price ?? row.product.price ?? 0;
    switch (sort) {
      case "name_asc":
        list.sort((a, b) => (a.product.title ?? "").localeCompare(b.product.title ?? ""));
        break;
      case "name_desc":
        list.sort((a, b) => (b.product.title ?? "").localeCompare(a.product.title ?? ""));
        break;
      case "price_asc":
        list.sort((a, b) => rowPrice(a) - rowPrice(b));
        break;
      case "price_desc":
        list.sort((a, b) => rowPrice(b) - rowPrice(a));
        break;
      case "oldest":
        list.sort((a, b) => {
          const ta = a.product.created_at ? new Date(a.product.created_at).getTime() : 0;
          const tb = b.product.created_at ? new Date(b.product.created_at).getTime() : 0;
          return ta - tb;
        });
        break;
      case "newest":
      default:
        list.sort((a, b) => {
          const ta = a.product.created_at ? new Date(a.product.created_at).getTime() : 0;
          const tb = b.product.created_at ? new Date(b.product.created_at).getTime() : 0;
          return tb - ta;
        });
        break;
    }
    return list;
  }, [flattenedRows, search, statusFilter, typeFilter, platformFilter, sort]);

  const selectedRows = useMemo(
    () => filteredAndSorted.filter((row) => selectedRowIds.includes(getRowId(row))),
    [filteredAndSorted, selectedRowIds]
  );
  const hasSelection = selectedRows.length > 0;

  const handleToolbarEdit = () => {
    if (!hasSelection) return;
    const row = selectedRows[0];
    openEdit(row.product, row.variantIndex);
  };

  const selectedProduct = hasSelection ? selectedRows[0].product : null;
  const canPushShopify =
    !!selectedProduct &&
    !selectedProduct.shopify_synced &&
    getProductPushTargets(selectedProduct, companyIntegrations).includes("shopify");
  const canPushDaraz =
    !!selectedProduct &&
    !selectedProduct.daraz_synced &&
    getProductPushTargets(selectedProduct, companyIntegrations).includes("daraz");

  const handleToolbarPushShopify = async () => {
    if (!selectedProduct || !canPushShopify) return;
    setError("");
    setSyncWarning(null);
    setToolbarPushInProgress("Shopify");
    try {
      const data = (await tenantApi.pushProductToShopify(selectedProduct.id)) as Product & {
        category_warning?: string;
      };
      setSyncWarning(
        data?.category_warning
          ? `Shopify: ${data.category_warning}`
          : "Pushed to Shopify. This Daraz/local product is now linked for inventory sync."
      );
      setSelectedRowIds([]);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Push to Shopify failed.");
    } finally {
      setToolbarPushInProgress(null);
    }
  };

  const handleToolbarPushDaraz = async () => {
    if (!selectedProduct || !canPushDaraz) return;
    setError("");
    setSyncWarning(null);
    const imgs = Array.isArray(selectedProduct.images) ? selectedProduct.images : [];
    const imgErr = validateDarazImageUrls(imgs);
    if (imgErr) {
      setError(imgErr);
      return;
    }
    setToolbarPushInProgress("Daraz");
    try {
      const data = await tenantApi.pushProductToDaraz(selectedProduct.id);
      setSyncWarning(data?.message || "Pushed to Daraz.");
      setSelectedRowIds([]);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Push to Daraz failed.");
    } finally {
      setToolbarPushInProgress(null);
    }
  };

  const handleToolbarDelete = async () => {
    if (!hasSelection) return;
    const uniqueProducts = new Map<string, Product>();
    for (const row of selectedRows) {
      uniqueProducts.set(row.product.id, row.product);
    }
    const list = Array.from(uniqueProducts.values());
    const label =
      list.length === 1
        ? `Delete product "${list[0].title}"?`
        : `Delete ${list.length} selected products?`;
    if (!window.confirm(label)) return;
    setError("");
    try {
      for (const p of list) {
        await tenantApi.deleteProduct(p.id);
      }
      setSelectedRowIds([]);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed.");
    }
  };

  const uniqueTypes = useMemo(() => {
    const byLower = new Map<string, string>();
    products.forEach((p) => {
      const t = (p.product_type ?? "").trim();
      if (t) {
        const key = t.toLowerCase();
        if (!byLower.has(key)) byLower.set(key, formatTitleCase(t));
      }
    });
    return Array.from(byLower.values()).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  }, [products]);

  const handleRetryShopify = useCallback(
    async (product: Product) => {
      const key = `${product.id}:shopify`;
      setError("");
      setSyncWarning(null);
      setRetryingKey(key);
      try {
        const data = (await tenantApi.pushProductToShopify(product.id)) as Product & {
          category_warning?: string;
        };
        setFailedSyncKeys((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
        setSyncWarning(
          data?.category_warning
            ? `Shopify: ${data.category_warning}`
            : "Pushed to Shopify."
        );
        await load();
      } catch (err) {
        setFailedSyncKeys((prev) => new Set(prev).add(key));
        setError(err instanceof Error ? err.message : "Push to Shopify failed.");
      } finally {
        setRetryingKey(null);
      }
    },
    [load]
  );

  const handleRetryDaraz = useCallback(
    async (product: Product) => {
      const key = `${product.id}:daraz`;
      setError("");
      setSyncWarning(null);
      const imgs = Array.isArray(product.images) ? product.images : [];
      const imgErr = validateDarazImageUrls(imgs);
      if (imgErr) {
        setError(imgErr);
        setFailedSyncKeys((prev) => new Set(prev).add(key));
        return;
      }
      setRetryingKey(key);
      try {
        const data = await tenantApi.pushProductToDaraz(product.id);
        setFailedSyncKeys((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
        setSyncWarning(data?.message || "Pushed to Daraz.");
        await load();
      } catch (err) {
        setFailedSyncKeys((prev) => new Set(prev).add(key));
        setError(err instanceof Error ? err.message : "Push to Daraz failed.");
      } finally {
        setRetryingKey(null);
      }
    },
    [load]
  );

  const columns: DataGridColumn<ProductListRow>[] = useMemo(() => {
    const cols: DataGridColumn<ProductListRow>[] = [
      {
        key: "title",
        label: "Product",
        render: (_, row) => (
          <ProductNameCell
            title={formatTitleCase(row.product.title)}
            status={row.product.status}
          />
        ),
      },
      {
        key: "sku",
        label: "SKU",
        render: (_, row) => {
          const sku = formatSku(row.variant?.sku ?? row.product.sku) || "—";
          return (
            <>
              <span className="block max-w-[80px] truncate sm:hidden" title={sku}>
                {formatSkuPreview(sku, 7)}
              </span>
              <span className="hidden max-w-[180px] truncate sm:block" title={sku}>
              {formatSkuPreview(sku)}
              </span>
            </>
          );
        },
      },
      { key: "product_type", label: "Category", render: (_, row) => formatTitleCase(row.product.product_type) || "—" },
      {
        key: "option",
        label: "Variant (e.g. size/color)",
        render: (_, row) => formatSentenceCase(row.variant?.option1 ?? row.variant?.title) || "—",
      },
      {
        key: "price",
        label: "Price",
        align: "right",
        render: (_, row) => {
          const p = row.variant?.price ?? row.product.price;
          const old = row.product.price_old;
          if (p != null && old != null)
            return (
              <span>
                {Number(p).toFixed(2)}{" "}
                <span className="text-gray-400 line-through text-xs">{Number(old).toFixed(2)}</span>
              </span>
            );
          if (p != null) return Number(p).toFixed(2);
          return "—";
        },
      },
      {
        key: "quantity",
        label: "Quantity",
        align: "right",
        render: (_, row) => {
          const q = row.product.quantity;
          return typeof q === "number" ? q : 0;
        },
      },
    ];

    // Platform logos only when viewing All platforms
    if (platformFilter === "") {
      cols.push({
        key: "platform",
        label: "Platform",
        render: (_, row) => (
          <ProductPlatformLogos
            product={row.product}
            companyIntegrations={companyIntegrations}
            onRetryShopify={handleRetryShopify}
            onRetryDaraz={handleRetryDaraz}
            retryingShopify={retryingKey === `${row.product.id}:shopify`}
            retryingDaraz={retryingKey === `${row.product.id}:daraz`}
            failedShopify={failedSyncKeys.has(`${row.product.id}:shopify`)}
            failedDaraz={failedSyncKeys.has(`${row.product.id}:daraz`)}
          />
        ),
      });
    }

    return cols;
  }, [
    platformFilter,
    companyIntegrations,
    handleRetryShopify,
    handleRetryDaraz,
    retryingKey,
    failedSyncKeys,
  ]);

  const activePushPlatform =
    toolbarPushInProgress ??
    (retryingKey?.endsWith(":shopify") ? "Shopify" : retryingKey?.endsWith(":daraz") ? "Daraz" : null);

  return (
    <div>
      <PageMeta
        title="Products | UniSell"
        description="All products from your connected stores and local catalog."
      />
      <PageBreadcrumb pageTitle="Products" />

      <div className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50/80 px-4 py-3 text-sm text-rose-700 dark:border-rose-800 dark:bg-rose-900/20 dark:text-rose-300">
            {error}
          </div>
        )}
        {syncWarning && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-sm text-amber-800 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200">
            {syncWarning.includes("Setup → Company Integrations") ? (
              <>
                {syncWarning.split("Setup → Company Integrations")[0]}
                <Link to="/company-integrations" className="font-medium underline hover:no-underline">
                  Setup → Company Integrations
                </Link>
                {syncWarning.split("Setup → Company Integrations")[1] || ""}
              </>
            ) : (
              syncWarning
            )}
            <button
              type="button"
              onClick={() => setSyncWarning(null)}
              className="ml-2 underline focus:outline-none"
            >
              Dismiss
            </button>
          </div>
        )}
        {activePushPlatform && (
          <div
            className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-800 dark:border-sky-800 dark:bg-sky-900/20 dark:text-sky-200"
            role="status"
            aria-live="polite"
          >
            Publishing product to {activePushPlatform}…
            <div
              className="mt-2 h-2 overflow-hidden rounded-full bg-sky-200 dark:bg-sky-950"
              role="progressbar"
              aria-label={`Publishing product to ${activePushPlatform}`}
            >
              <div className="h-full w-1/3 animate-pulse rounded-full bg-sky-600 dark:bg-sky-400" />
            </div>
          </div>
        )}

        {formVisible ? (
          <div
            ref={formContainerRef}
            className="overflow-hidden rounded-2xl border border-gray-200/90 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900/50"
          >
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-gray-100 px-6 py-4 dark:border-gray-800">
              <div>
                <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100">
                  {editing
                    ? editingVariantIndex != null
                      ? "Edit variant"
                      : "Edit product"
                    : "Add product"}
                </h2>
                {!editing && (
                  <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                    Add to your catalog and optionally publish to connected stores (Shopify, Daraz, and others).
                  </p>
                )}
                {editing && editingVariantIndex != null && (
                  <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                    Editing this variant only. Other variants of &quot;{editing.title}&quot; are unchanged.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={closeForm}
                className="shrink-0 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-600 shadow-sm hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700"
              >
                ← Back to list
              </button>
            </div>

            <form id="product-form" onSubmit={handleSave} className="p-6">
              <div className="grid gap-8 lg:grid-cols-2">
                <div className="space-y-6">
                  <section className="rounded-xl border border-gray-100 bg-gray-50/50 p-5 dark:border-gray-800 dark:bg-gray-800/30">
                    <h3 className="mb-4 text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      Pricing
                    </h3>
                    <div className="space-y-4">
                      <div>
                        <Label>
                          Product price
                          {formTargetsDaraz && (
                            <span className="ml-1 text-rose-600 dark:text-rose-400">*</span>
                          )}
                        </Label>
                        <Input
                          type="text"
                          inputMode="decimal"
                          value={form.price}
                          onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))}
                          placeholder="e.g. 29.99"
                          className="mt-1.5"
                          required={formTargetsDaraz}
                        />
                        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                          This price is used for Daraz and connected stores.
                        </p>
                      </div>
                      <div>
                        <Label>Quantity in stock</Label>
                        <Input
                          type="text"
                          inputMode="numeric"
                          value={form.quantity}
                          onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value.replace(/[^\d]/g, "") }))}
                          placeholder="e.g. 100"
                          className="mt-1.5"
                        />
                        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                          Starting inventory for this product. You can adjust it later from Inventory.
                        </p>
                      </div>
                    </div>
                  </section>

                  <section className="rounded-xl border border-gray-100 bg-gray-50/50 p-5 dark:border-gray-800 dark:bg-gray-800/30">
                    <h3 className="mb-4 text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      Visibility
                    </h3>
                    <p className="mb-3 text-xs text-gray-500 dark:text-gray-400">
                      Active products can be listed on connected stores; draft and archived are hidden from sale.
                    </p>
                    <div className="flex flex-wrap gap-6">
                      <Radio
                        id="vis-active"
                        name="visibility"
                        value="active"
                        checked={form.status === "active"}
                        label="Active"
                        onChange={(v) => setForm((f) => ({ ...f, status: v as "active" }))}
                      />
                      <Radio
                        id="vis-draft"
                        name="visibility"
                        value="draft"
                        checked={form.status === "draft"}
                        label="Draft"
                        onChange={(v) => setForm((f) => ({ ...f, status: v as "draft" }))}
                      />
                      <Radio
                        id="vis-archived"
                        name="visibility"
                        value="archived"
                        checked={form.status === "archived"}
                        label="Archived"
                        onChange={(v) => setForm((f) => ({ ...f, status: v as "archived" }))}
                      />
                    </div>
                  </section>

                  <section className="rounded-xl border border-gray-100 bg-gray-50/50 p-5 dark:border-gray-800 dark:bg-gray-800/30">
                    <h3 className="mb-4 text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      Size
                    </h3>
                    <div className="flex flex-wrap gap-4">
                      {SIZE_OPTIONS.map((size) => (
                        <Checkbox
                          key={size}
                          label={size}
                          checked={form.sizes.includes(size)}
                          onChange={() => toggleSize(size)}
                        />
                      ))}
                    </div>
                  </section>

                  {editingVariantIndex == null && (
                    <section className="rounded-xl border border-gray-100 bg-gray-50/50 p-5 dark:border-gray-800 dark:bg-gray-800/30">
                      <h3 className="mb-4 text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        Variants
                      </h3>
                      <p className="mb-3 text-xs text-gray-500 dark:text-gray-400">
                        Optional variants with Option 1 (e.g. size or color), SKU, and price per variant. Use a clear option name instead of &quot;Default Title&quot; on connected stores.
                      </p>
                      <div className="space-y-3">
                        {form.variants.map((v, i) => (
                          <div
                            key={i}
                            className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-white p-2 dark:border-gray-700 dark:bg-gray-800"
                          >
                            <Input
                              value={v.sku ?? ""}
                              onChange={(e) => updateVariant(i, "sku", e.target.value)}
                              placeholder="SKU"
                              className="flex-1 min-w-[80px]"
                            />
                            <Input
                              value={v.option1 ?? v.title ?? ""}
                              onChange={(e) => updateVariant(i, "option1", e.target.value)}
                              placeholder="Option 1 (e.g. Size or Color)"
                              className="flex-1 min-w-[80px]"
                            />
                            <Input
                              type="text"
                              inputMode="decimal"
                              value={v.price != null ? String(v.price) : ""}
                              onChange={(e) => {
                                const raw = e.target.value.trim();
                                if (raw === "") {
                                  updateVariant(i, "price", undefined);
                                  return;
                                }
                                const num = Number(raw);
                                updateVariant(i, "price", Number.isNaN(num) ? undefined : num);
                              }}
                              placeholder="Price"
                              className="w-24"
                            />
                            <button
                              type="button"
                              onClick={() => removeVariant(i)}
                              className="rounded p-1.5 text-gray-500 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-900/20"
                              aria-label="Remove variant"
                            >
                              <TrashBinIcon className="h-4 w-4" />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={addVariant}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-gray-300 px-3 py-2 text-sm text-gray-600 hover:border-sky-400 hover:text-sky-600 dark:border-gray-600 dark:text-gray-400 dark:hover:border-sky-500 dark:hover:text-sky-400"
                        >
                          <PlusIcon className="h-4 w-4" />
                          Add variant
                        </button>
                      </div>
                    </section>
                  )}
                </div>

                <div className="space-y-6">
                  <section className="rounded-xl border border-gray-100 bg-gray-50/50 p-5 dark:border-gray-800 dark:bg-gray-800/30">
                    <h3 className="mb-4 text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      Basic information
                    </h3>
                    <div className="space-y-4">
                      <div>
                        <ProductTitleField
                          label="Product title"
                          value={form.title}
                          onChange={(title) => setForm((f) => ({ ...f, title }))}
                          placeholder="e.g. Classic Cotton T-Shirt"
                        />
                        {formTargetsDaraz && (
                          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                            Daraz product name and English name use this title.
                          </p>
                        )}
                      </div>
                      <div>
                        <Label>
                          Product category / Shopify product type
                          {companyWillSyncToStores(
                            form.company_id,
                            form.integration_slugs,
                            companyIntegrations,
                            form.integration_scope
                          ) && (
                            <span className="ml-1 text-rose-600 dark:text-rose-400">*</span>
                          )}
                        </Label>
                        <Input
                          value={form.product_type}
                          onChange={(e) => setForm((f) => ({ ...f, product_type: e.target.value }))}
                          placeholder="e.g. Jewellery, T-Shirts, Mobile Accessories"
                          className="mt-1.5"
                          list="category-suggestions"
                          required={companyWillSyncToStores(
                            form.company_id,
                            form.integration_slugs,
                            companyIntegrations,
                            form.integration_scope
                          )}
                        />
                        <datalist id="category-suggestions">
                          <option value="Jewellery" />
                          <option value="T-Shirts" />
                          <option value="Trousers" />
                          <option value="Mobile Accessories" />
                          <option value="Laptops" />
                          <option value="Beauty" />
                          <option value="Bags" />
                          <option value="Shoes" />
                          <option value="Electronics" />
                          <option value="Accessories" />
                        </datalist>
                        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                          Used as the product type for connected stores. Select the exact Daraz category separately below.
                        </p>
                      </div>
                      <div>
                        <Label>
                          SKU
                          {companyWillSyncToStores(
                            form.company_id,
                            form.integration_slugs,
                            companyIntegrations,
                            form.integration_scope
                          ) && (
                            <span className="ml-1 text-rose-600 dark:text-rose-400">*</span>
                          )}
                        </Label>
                        <Input
                          value={form.sku}
                          onChange={(e) => setForm((f) => ({ ...f, sku: e.target.value }))}
                          placeholder="e.g. LP789-EDP50ML"
                          className="mt-1.5"
                          required={companyWillSyncToStores(
                            form.company_id,
                            form.integration_slugs,
                            companyIntegrations,
                            form.integration_scope
                          )}
                        />
                        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                          Used as the SKU on Shopify variants and as the Daraz Seller SKU.
                        </p>
                      </div>
                      <div>
                        <Label>Tags (comma-separated)</Label>
                        <Input
                          value={form.tags.join(", ")}
                          onChange={(e) =>
                            setForm((f) => ({
                              ...f,
                              tags: e.target.value.split(",").map((s) => s.trim()).filter(Boolean),
                            }))
                          }
                          placeholder="e.g. jewellery, gold, gift"
                          className="mt-1.5"
                        />
                      </div>
                      {!editing && (
                        <>
                          <div>
                            <Label>Company (required to publish on channels)</Label>
                            <SelectField
                              value={form.company_id}
                              onChange={(e) => {
                                const v = e.target.value;
                                setForm((f) => ({
                                  ...f,
                                  company_id: v,
                                  integration_scope: "all",
                                  integration_slugs: [],
                                  daraz_category_id: "",
                                  daraz_attributes: {},
                                }));
                              }}
                              className="mt-1.5 h-11 w-full rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm text-gray-800 shadow-sm focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/20 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-200"
                            >
                              <option value="">Select company (product will be local only if empty)</option>
                              {companies.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name || c.id}
                                </option>
                              ))}
                            </SelectField>
                            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                              If this product already exists for the company (e.g. imported from a store), edit it from the list instead of adding again to avoid duplicates.
                            </p>
                          </div>
                          {form.company_id && (() => {
                            const integrationsForCompany = companyIntegrations.filter(
                              (ci) => (ci.company_id || "") === form.company_id && ci.status === 1
                            );
                            if (integrationsForCompany.length === 0) return null;
                            return (
                              <div className="rounded-lg border border-gray-200 bg-gray-50/50 p-4 dark:border-gray-700 dark:bg-gray-800/30">
                                <Label>Show this product on</Label>
                                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                                  If this company has both Shopify and Daraz, &quot;All platforms&quot; creates the product on both when you save.
                                </p>
                                <div className="mt-3 space-y-2">
                                  <label className="flex items-center gap-2">
                                    <input
                                      type="radio"
                                      name="integration_scope"
                                      checked={form.integration_scope === "all"}
                                      onChange={() => setForm((f) => ({ ...f, integration_scope: "all", integration_slugs: [] }))}
                                      className="h-4 w-4 border-gray-300 text-sky-600 focus:ring-sky-500"
                                    />
                                    <span className="text-sm">All platforms (all stores for this company)</span>
                                  </label>
                                  <label className="flex items-center gap-2">
                                    <input
                                      type="radio"
                                      name="integration_scope"
                                      checked={form.integration_scope === "selected"}
                                      onChange={() =>
                                        setForm((f) => ({
                                          ...f,
                                          integration_scope: "selected",
                                          integration_slugs:
                                            f.integration_slugs.length > 0
                                              ? f.integration_slugs
                                              : integrationsForCompany.map((i) => i.integration_slug || "").filter(Boolean),
                                        }))
                                      }
                                      className="h-4 w-4 border-gray-300 text-sky-600 focus:ring-sky-500"
                                    />
                                    <span className="text-sm">Only selected platforms:</span>
                                  </label>
                                  {form.integration_scope === "selected" && (
                                    <div className="ml-6 flex flex-wrap gap-3">
                                      {integrationsForCompany.map((ci) => (
                                        <label key={ci.id} className="flex items-center gap-2">
                                          <input
                                            type="checkbox"
                                            checked={form.integration_slugs.includes(ci.integration_slug || "")}
                                            onChange={(e) => {
                                              const slug = ci.integration_slug || "";
                                              if (!slug) return;
                                              setForm((f) =>
                                                e.target.checked
                                                  ? { ...f, integration_scope: "selected", integration_slugs: [...new Set([...f.integration_slugs, slug])] }
                                                  : { ...f, integration_scope: "selected", integration_slugs: f.integration_slugs.filter((s) => s !== slug) }
                                              );
                                            }}
                                            className="h-4 w-4 rounded border-gray-300 text-sky-600 focus:ring-sky-500"
                                          />
                                          <span className="text-sm">{ci.integration_name || ci.integration_slug || "Unknown"}</span>
                                        </label>
                                      ))}
                                    </div>
                                  )}
                                  {form.integration_scope === "selected" && form.integration_slugs.length === 0 && (
                                    <p className="ml-6 text-xs text-gray-500 dark:text-gray-400">
                                      No platforms selected; this product will be saved locally only.
                                    </p>
                                  )}
                                </div>
                              </div>
                            );
                          })()}
                        </>
                      )}
                      {editing && form.company_id && (() => {
                        const integrationsForCompany = companyIntegrations.filter(
                          (ci) => (ci.company_id || "") === form.company_id && ci.status === 1
                        );
                        if (integrationsForCompany.length === 0) return null;
                        return (
                          <div className="rounded-lg border border-gray-200 bg-gray-50/50 p-4 dark:border-gray-700 dark:bg-gray-800/30">
                            <Label>Show this product on</Label>
                            <div className="mt-3 space-y-2">
                              <label className="flex items-center gap-2">
                                <input
                                  type="radio"
                                  name="integration_scope_edit"
                                  checked={form.integration_scope === "all"}
                                  onChange={() => setForm((f) => ({ ...f, integration_scope: "all", integration_slugs: [] }))}
                                  className="h-4 w-4 border-gray-300 text-sky-600 focus:ring-sky-500"
                                />
                                <span className="text-sm">All platforms</span>
                              </label>
                              <label className="flex items-center gap-2">
                                <input
                                  type="radio"
                                  name="integration_scope_edit"
                                  checked={form.integration_scope === "selected"}
                                  onChange={() =>
                                    setForm((f) => ({
                                      ...f,
                                      integration_scope: "selected",
                                      integration_slugs:
                                        f.integration_slugs.length > 0
                                          ? f.integration_slugs
                                          : integrationsForCompany.map((i) => i.integration_slug || "").filter(Boolean),
                                    }))
                                  }
                                  className="h-4 w-4 border-gray-300 text-sky-600 focus:ring-sky-500"
                                />
                                <span className="text-sm">Only selected:</span>
                              </label>
                              {form.integration_scope === "selected" && (
                                <div className="ml-6 flex flex-wrap gap-3">
                                  {integrationsForCompany.map((ci) => (
                                    <label key={ci.id} className="flex items-center gap-2">
                                      <input
                                        type="checkbox"
                                        checked={form.integration_slugs.includes(ci.integration_slug || "")}
                                        onChange={(e) => {
                                          const slug = ci.integration_slug || "";
                                          if (!slug) return;
                                          setForm((f) =>
                                            e.target.checked
                                              ? { ...f, integration_scope: "selected", integration_slugs: [...new Set([...f.integration_slugs, slug])] }
                                              : { ...f, integration_scope: "selected", integration_slugs: f.integration_slugs.filter((s) => s !== slug) }
                                          );
                                        }}
                                        className="h-4 w-4 rounded border-gray-300 text-sky-600 focus:ring-sky-500"
                                      />
                                      <span className="text-sm">{ci.integration_name || ci.integration_slug || "Unknown"}</span>
                                    </label>
                                  ))}
                                </div>
                              )}
                              {form.integration_scope === "selected" && form.integration_slugs.length === 0 && (
                                <p className="ml-6 text-xs text-gray-500 dark:text-gray-400">
                                  No platforms selected; this product will be saved locally only.
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  </section>

                  {formTargetsDaraz && (
                    <section className="rounded-xl border border-orange-100 bg-orange-50/40 p-5 dark:border-orange-900/50 dark:bg-orange-950/10">
                      <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-orange-800 dark:text-orange-300">
                        Daraz listing
                      </h3>
                      <p className="mb-4 text-xs text-gray-600 dark:text-gray-400">
                        Choose the exact category once. Product name, description, price, SKU, and Outer ID are reused automatically; complete only category-specific fields.
                      </p>
                      {editing?.daraz_synced && (
                        <p className="mb-4 rounded-lg bg-white/70 p-3 text-xs text-gray-600 dark:bg-gray-900/50 dark:text-gray-400">
                          This product is already on Daraz. Existing listing categories and attributes cannot be changed from UniSell.
                        </p>
                      )}
                      <div>
                        <Label>
                          Daraz category
                          {requiresDarazListing && (
                            <span className="ml-1 text-rose-600 dark:text-rose-400">*</span>
                          )}
                        </Label>
                        {form.daraz_category_id && !darazCategoryPickerOpen ? (
                          <div className="mt-1.5 flex items-center justify-between gap-3 rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-800 shadow-sm dark:border-gray-600 dark:bg-gray-900 dark:text-gray-200">
                            <span className="min-w-0 break-words">
                              {selectedDarazCategory?.path || form.daraz_category_id}
                            </span>
                            {!editing?.daraz_synced && (
                              <button
                                type="button"
                                onClick={() => setDarazCategoryPickerOpen(true)}
                                className="shrink-0 text-sm font-medium text-sky-700 hover:underline dark:text-sky-400"
                              >
                                Change
                              </button>
                            )}
                          </div>
                        ) : (
                          <>
                            <input
                              type="search"
                              value={darazCategorySearch}
                              onChange={(event) => setDarazCategorySearch(event.target.value)}
                              disabled={darazCategoriesLoading || Boolean(editing?.daraz_synced)}
                              placeholder="Search categories (e.g. phone, clothing)"
                              aria-label="Search Daraz categories"
                              className="mt-1.5 h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800 shadow-sm focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/20 disabled:cursor-not-allowed disabled:opacity-60 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-200"
                            />
                            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                              {matchingDarazCategories.length} of {darazCategories.length} categories match. Scroll the list to browse.
                            </p>
                            <select
                              size={Math.min(8, Math.max(2, visibleDarazCategories.length + 1))}
                              value={form.daraz_category_id}
                              onChange={(event) => changeDarazCategory(event.target.value)}
                              disabled={darazCategoriesLoading || Boolean(editing?.daraz_synced)}
                              aria-label="Daraz category options"
                              className="mt-1.5 max-h-48 w-full overflow-y-auto rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm text-gray-800 shadow-sm focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/20 disabled:cursor-not-allowed disabled:opacity-60 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-200"
                            >
                              <option value="" disabled>
                                {darazCategoriesLoading ? "Loading Daraz categories…" : "Select a Daraz category"}
                              </option>
                              {visibleDarazCategories.map((category) => (
                                <option key={category.id} value={category.id}>
                                  {category.id === selectedDarazCategory?.id &&
                                  !matchingDarazCategories.some((match) => match.id === category.id)
                                    ? `${category.path} (current selection)`
                                    : category.path}
                                </option>
                              ))}
                            </select>
                            {darazCategorySearch.trim() && matchingDarazCategories.length === 0 && (
                              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                                No matching categories. Try a broader search term.
                              </p>
                            )}
                            {darazCategories.length === 0 && !darazCategoriesLoading && !darazMetadataError && (
                              <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                                No categories were returned by Daraz for this company.
                              </p>
                            )}
                          </>
                        )}
                      </div>
                      {darazMetadataError && (
                        <p className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-900/20 dark:text-rose-300" role="alert">
                          {darazMetadataError}
                        </p>
                      )}
                      {darazAttributesLoading && (
                        <p className="mt-3 text-sm text-gray-600 dark:text-gray-400" role="status">
                          Loading required fields for this category…
                        </p>
                      )}
                      {form.daraz_category_id &&
                        !darazAttributesLoading &&
                        darazCategoryAttributes.filter(
                          (attribute) =>
                            isRequiredDarazAttribute(attribute) &&
                            !isDarazAutoFilledAttribute(attribute)
                        ).length === 0 && (
                          <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">
                            Daraz returned no additional required fields for this category.
                          </p>
                        )}
                      <div className="mt-4 grid gap-4 sm:grid-cols-2">
                        {darazCategoryAttributes
                          .filter(
                            (attribute) =>
                              isRequiredDarazAttribute(attribute) &&
                              !isDarazAutoFilledAttribute(attribute)
                          )
                          .map((attribute) => {
                            const value = form.daraz_attributes[attribute.name] || "";
                            const multiSelect = /multiSelect/i.test(attribute.input_type || "");
                            const required = requiresDarazListing;
                            if (attribute.options.length > 0 && multiSelect) {
                              const selected = new Set(
                                value.split(",").map((item) => item.trim()).filter(Boolean)
                              );
                              return (
                                <fieldset key={attribute.name} className="sm:col-span-2">
                                  <legend className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">
                                    {attribute.label || attribute.name}
                                    {required && <span className="ml-1 text-rose-600">*</span>}
                                  </legend>
                                  <div className="flex flex-wrap gap-3">
                                    {attribute.options.map((option, optionIndex) => (
                                      <label key={`${attribute.name}-${option.value}-${optionIndex}`} className="flex items-center gap-2 text-sm">
                                        <input
                                          type="checkbox"
                                          checked={selected.has(option.value)}
                                          disabled={Boolean(editing?.daraz_synced)}
                                          onChange={(event) =>
                                            setForm((previous) => {
                                              const values = new Set(
                                                (previous.daraz_attributes[attribute.name] || "")
                                                  .split(",")
                                                  .map((item) => item.trim())
                                                  .filter(Boolean)
                                              );
                                              if (event.target.checked) values.add(option.value);
                                              else values.delete(option.value);
                                              return {
                                                ...previous,
                                                daraz_attributes: {
                                                  ...previous.daraz_attributes,
                                                  [attribute.name]: [...values].join(","),
                                                },
                                              };
                                            })
                                          }
                                          className="h-4 w-4 rounded border-gray-300 text-sky-600 focus:ring-sky-500"
                                        />
                                        {option.label}
                                      </label>
                                    ))}
                                  </div>
                                </fieldset>
                              );
                            }
                            return (
                              <div key={attribute.name}>
                                <Label>
                                  {attribute.label || attribute.name}
                                  {required && <span className="ml-1 text-rose-600 dark:text-rose-400">*</span>}
                                </Label>
                                {attribute.options.length > 0 ? (
                                  <SelectField
                                    value={value}
                                    onChange={(event) =>
                                      changeDarazAttribute(attribute.name, event.target.value)
                                    }
                                    disabled={Boolean(editing?.daraz_synced)}
                                    className="mt-1.5 h-11 w-full rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm text-gray-800 shadow-sm focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/20 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-200"
                                  >
                                    <option value="">Select an option</option>
                                    {attribute.options.map((option, optionIndex) => (
                                      <option key={`${attribute.name}-${option.value}-${optionIndex}`} value={option.value}>
                                        {option.label}
                                      </option>
                                    ))}
                                  </SelectField>
                                ) : (
                                  <Input
                                    type={/numeric|number/i.test(attribute.input_type || "") ? "number" : "text"}
                                    value={value}
                                    onChange={(event) =>
                                      changeDarazAttribute(attribute.name, event.target.value)
                                    }
                                    disabled={Boolean(editing?.daraz_synced)}
                                    className="mt-1.5"
                                  />
                                )}
                              </div>
                            );
                          })}
                      </div>
                    </section>
                  )}

                  <section className="rounded-xl border border-gray-100 bg-gray-50/50 p-5 dark:border-gray-800 dark:bg-gray-800/30">
                    <Label>Description</Label>
                    <TextArea
                      value={form.description}
                      onChange={(v) => setForm((f) => ({ ...f, description: v }))}
                      placeholder="Enter product description here."
                      rows={5}
                      className="mt-1.5"
                    />
                    {formTargetsDaraz && (
                      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                        Daraz description and English description use this text.
                      </p>
                    )}
                  </section>

                  <section className="rounded-xl border border-gray-100 bg-gray-50/50 p-5 dark:border-gray-800 dark:bg-gray-800/30">
                    <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      Product images
                    </h3>
                    <p className="mb-3 text-xs text-gray-500 dark:text-gray-400">
                      One URL per line. Must be a direct photo link (ends with .jpg or .png), not a
                      shop page. Tip: right‑click the photo → Copy image address.
                    </p>
                    <div className="mb-3 flex items-center gap-3">
                      <input
                        ref={productImageInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        multiple
                        disabled={uploadingImage}
                        className="sr-only"
                        onChange={handleBrowseProductImages}
                      />
                      <button
                        type="button"
                        disabled={uploadingImage}
                        onClick={() => productImageInputRef.current?.click()}
                        className="rounded-lg border border-brand-500 px-3 py-2 text-sm font-medium text-brand-600 hover:bg-brand-50 disabled:opacity-60 dark:hover:bg-brand-500/10"
                      >
                        Browse
                      </button>
                      <span className="text-xs text-gray-500 dark:text-gray-400">
                        {uploadingImage ? "Uploading image(s)…" : "PNG, JPG, or WebP, up to 5 MB each"}
                      </span>
                    </div>
                    {form.images.length > 0 && (
                      <div className="mb-3 grid grid-cols-3 gap-3 sm:grid-cols-4">
                        {form.images.map((image, index) =>
                          <div key={`${index}-${image.slice(0, 30)}`} className="relative">
                            <img
                              src={image}
                              alt={`Product preview ${index + 1}`}
                              className="h-24 w-full rounded-lg border border-gray-200 object-cover dark:border-gray-700"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setForm((current) => ({
                                  ...current,
                                  images: current.images.filter((_, imageIndex) => imageIndex !== index),
                                }))
                              }
                              className="absolute right-1 top-1 rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-gray-700 shadow"
                              aria-label="Remove selected image"
                            >
                              x
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    <TextArea
                      value={form.images.join("\n")}
                      onChange={(v) =>
                        setForm((f) => ({
                          ...f,
                          images: v
                            .split("\n")
                            .map((s) => s.trim())
                            .filter(Boolean),
                        }))
                      }
                      placeholder={"https://example.com/image1.jpg\nhttps://example.com/image2.jpg"}
                      rows={3}
                      className="font-mono text-xs"
                    />
                  </section>
                </div>
              </div>

              <div className="mt-8 flex flex-wrap items-center justify-end gap-3 border-t border-gray-200 pt-6 dark:border-gray-700">
                <button
                  type="button"
                  onClick={closeForm}
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || uploadingImage}
                  className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-sky-700 disabled:opacity-60 dark:bg-sky-500 dark:hover:bg-sky-600"
                >
                  {saving ? "Saving…" : "Save"}
                </button>
              </div>
            </form>
          </div>
        ) : (
          <>
            <StickyToolbar className="flex flex-col items-stretch gap-3 lg:flex-row lg:flex-wrap lg:items-center lg:gap-4">
              <div className="w-full min-w-0 flex-1 lg:min-w-[200px]">
                <Input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by name, SKU, option or category…"
                  className="rounded-lg border-gray-200 dark:border-gray-600"
                />
              </div>
              <div className="flex w-full flex-col gap-2 lg:w-full lg:flex-row lg:flex-wrap lg:items-center lg:gap-3">
                <button
                  type="button"
                  aria-expanded={mobileToolbarOpen}
                  aria-controls="product-mobile-controls"
                  onClick={() => setMobileToolbarOpen((open) => !open)}
                  className="flex h-11 w-full items-center justify-between rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 shadow-sm dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 lg:hidden"
                >
                  <span>Filters and actions</span>
                  <span aria-hidden="true">{mobileToolbarOpen ? "−" : "+"}</span>
                </button>
                <div
                  id="product-mobile-controls"
                  className={`${mobileToolbarOpen ? "grid" : "hidden"} grid-cols-2 gap-2 lg:flex lg:flex-wrap lg:items-center lg:gap-3`}
                >
                <button
                  type="button"
                  onClick={handleToolbarEdit}
                  disabled={!hasSelection}
                  className="h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium text-gray-800 shadow-sm hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700 lg:w-auto lg:px-4"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => void handleToolbarPushShopify()}
                  disabled={!canPushShopify || Boolean(activePushPlatform)}
                  title={
                    !hasSelection
                      ? "Select an imported Daraz (or local) product first"
                      : selectedProduct?.shopify_synced
                        ? "Already on Shopify"
                        : "Create this product on Shopify and link channels"
                  }
                  className="h-11 w-full rounded-lg border border-emerald-200 bg-white px-3 text-sm font-medium text-emerald-700 shadow-sm hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-emerald-800 dark:bg-gray-800 dark:text-emerald-400 dark:hover:bg-emerald-900/20 lg:w-auto lg:px-4"
                >
                  {toolbarPushInProgress === "Shopify" ? "Pushing…" : "Push to Shopify"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleToolbarPushDaraz()}
                  disabled={!canPushDaraz || Boolean(activePushPlatform)}
                  className="h-11 w-full rounded-lg border border-orange-200 bg-white px-3 text-sm font-medium text-orange-700 shadow-sm hover:bg-orange-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-orange-800 dark:bg-gray-800 dark:text-orange-400 dark:hover:bg-orange-900/20 lg:w-auto lg:px-4"
                >
                  {toolbarPushInProgress === "Daraz" ? "Pushing…" : "Push to Daraz"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleToolbarDelete()}
                  disabled={!hasSelection}
                  className="h-11 w-full rounded-lg border border-rose-200 bg-white px-3 text-sm font-medium text-rose-600 shadow-sm hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-rose-800 dark:bg-gray-800 dark:text-rose-400 dark:hover:bg-rose-900/20 lg:w-auto lg:px-4"
                >
                  Delete
                </button>
                <SelectField
                  value={companyFilter}
                  onChange={(e) => setCompanyFilter(e.target.value)}
                  className="h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-2 text-sm text-gray-700 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 lg:w-auto lg:px-3"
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
                  className="h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-2 text-sm text-gray-700 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 lg:w-auto lg:px-3"
                  aria-label="Filter by platform"
                >
                  <option value="">All platforms</option>
                  <option value="both">Both (Shopify + Daraz)</option>
                  <option value="shopify">Shopify</option>
                  <option value="daraz">Daraz</option>
                  <option value="local">Local only</option>
                </SelectField>
                <SelectField
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-2 text-sm text-gray-700 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 lg:w-auto lg:px-3"
                >
                  <option value="">All statuses</option>
                  <option value="active">Active</option>
                  <option value="draft">Draft</option>
                  <option value="archived">Archived</option>
                </SelectField>
                <SelectField
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  className="h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-2 text-sm text-gray-700 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 lg:w-auto lg:px-3"
                >
                  <option value="">All categories</option>
                  {uniqueTypes.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </SelectField>
                <SelectField
                  value={sort}
                  onChange={(e) => setSort(e.target.value as SortKey)}
                  className="h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-2 text-sm text-gray-700 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 lg:w-auto lg:px-3"
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="name_asc">Name A–Z</option>
                  <option value="name_desc">Name Z–A</option>
                  <option value="price_asc">Price: low to high</option>
                  <option value="price_desc">Price: high to low</option>
                </SelectField>
                </div>
                <button
                  type="button"
                  onClick={openCreate}
                  data-tour="products-create"
                   className="ml-auto h-11 rounded-lg bg-sky-600 px-4 text-sm font-medium text-white shadow-sm hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-600"
                   >
                  Add product
                </button>
              </div>
            </StickyToolbar>

            <div data-tour="products-table" className="rounded-2xl border border-gray-200/90 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-900/50">
              <DataGrid
                columns={columns}
                data={filteredAndSorted}
                keyExtractor={(row) => getRowId(row)}
                emptyMessage="No products match your filters. Add a product to get started."
                loading={loading}
                hasMore={hasMoreProducts}
                loadingMore={loadingMoreProducts}
                onLoadMore={loadMoreProducts}
                resetKey={`${companyFilter}:${typeFilter}:${sort}`}
                selectable
                mobileCards
                selectedIds={selectedRowIds}
                onSelectionChange={setSelectedRowIds}
                onRowClick={(row) => openEdit(row.product, row.variantIndex)}
                onRowDoubleClick={(row) => openEdit(row.product, row.variantIndex)}
              />
            </div>
          </>
        )}
      </div>

      {listingChoiceOpen && (
        <div
          className="fixed inset-0 z-[100000] flex items-center justify-center bg-black/50 p-4"
          onClick={() => setListingChoiceOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-xl dark:border-gray-700 dark:bg-gray-900"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Add product</h3>
            <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
              Choose how you want to create this listing.
            </p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={startManualListing}
                className="flex-1 rounded-lg border border-gray-300 px-4 py-3 text-sm font-medium text-gray-800 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
              >
                Manual listing
              </button>
              <button
                type="button"
                onClick={startAiListing}
                className="flex-1 rounded-lg bg-sky-600 px-4 py-3 text-sm font-medium text-white hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-600"
              >
                AI listing
              </button>
            </div>
          </div>
        </div>
      )}

      {aiKeywordsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => !aiGenerating && setAiKeywordsOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-gray-200 bg-white p-6 shadow-xl dark:border-gray-700 dark:bg-gray-900"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white">AI product listing</h3>
            <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
              Describe your product in a few words. AI fills title, SKU, category, description, and price for both Shopify and Daraz.
              Pick the company that has those stores connected, then review and save (add an image URL for Daraz).
              Use <strong className="font-medium">gemini-2.5-flash-lite</strong> for fastest results.
            </p>
            {aiConfigLoading ? (
              <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">Loading Gemini models…</p>
            ) : aiConfigured === false ? (
              <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
                Gemini API key not detected. Add GEMINI_API_KEY to backend/.env and restart the server.
              </p>
            ) : (
              <p className="mt-3 text-xs text-green-700 dark:text-green-400">
                Gemini connected{aiModel ? ` · model: ${aiModel}` : ""}
              </p>
            )}
            {aiModels.length > 0 && (
              <div className="mt-4">
                <Label>Gemini model</Label>
                <SelectField
                  value={aiModel}
                  onChange={(e) => setAiModel(e.target.value)}
                  disabled={aiGenerating || aiConfigLoading}
                  className="mt-1.5 h-11 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200"
                >
                  {aiModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </SelectField>
              </div>
            )}
            <div className="mt-4">
              <Label>Company</Label>
              <SelectField
                value={aiCompanyId}
                onChange={(e) => setAiCompanyId(e.target.value)}
                disabled={aiGenerating}
                className="mt-1.5 h-11 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200"
              >
                <option value="">Local only (no store sync)</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name || c.id}
                  </option>
                ))}
              </SelectField>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                Choose which company this product belongs to. Required if you want to publish to connected stores.
              </p>
              {companies.length === 0 && (
                <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                  No companies yet. Create one under Setup → Companies first.
                </p>
              )}
            </div>
            <div className="mt-4">
              <Label>Keywords</Label>
              <Input
                value={aiKeywords}
                onChange={(e) => setAiKeywords(e.target.value)}
                placeholder="e.g. shirt cotton comfort for men"
                className="mt-1.5"
                disabled={aiGenerating}
              />
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                disabled={aiGenerating}
                onClick={() => setAiKeywordsOpen(false)}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-60 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={aiGenerating || !aiKeywords.trim() || aiConfigured === false}
                onClick={() => void runAiListing()}
                className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-60 dark:bg-sky-500"
              >
                {aiGenerating ? "Generating (usually ~5–15s)…" : "Generate listing"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
