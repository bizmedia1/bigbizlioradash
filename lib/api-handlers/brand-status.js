
const { readJSON, writeJSON } = require("../github-storage");

const FILE = "data/brand-status-daily.json";
const SOURCE_URL = "https://dummyjson.com/products?limit=0";
const TIME_ZONE = "Africa/Lagos";
const MAX_BRANDS = 100;

const NIGERIAN_PRIORITY = [
  "opay", "moniepoint", "palmpay", "kuda", "paystack",
  "flutterwave", "mtn", "airtel", "globacom", "jumia",
  "interswitch", "paga", "access bank", "first bank",
  "zenith bank", "uba", "gtbank", "shoprite"
];

const KNOWN_DOMAINS = {
  "opay": "opayweb.com",
  "moniepoint": "moniepoint.com",
  "palmpay": "palmpay.com",
  "kuda": "kuda.com",
  "paystack": "paystack.com",
  "flutterwave": "flutterwave.com",
  "mtn": "mtn.ng",
  "airtel": "airtel.com.ng",
  "globacom": "gloworld.com",
  "jumia": "jumia.com.ng",
  "interswitch": "interswitchgroup.com",
  "paga": "paga.com",
  "access bank": "accessbankplc.com",
  "first bank": "firstbanknigeria.com",
  "zenith bank": "zenithbank.com",
  "uba": "ubagroup.com",
  "gtbank": "gtbank.com",
  "shoprite": "shoprite.com.ng",
  "samsung": "samsung.com",
  "apple": "apple.com",
  "nike": "nike.com",
  "adidas": "adidas.com",
  "coca-cola": "coca-cola.com",
  "microsoft": "microsoft.com",
  "google": "google.com",
  "sony": "sony.com",
  "hp": "hp.com",
  "dell": "dell.com",
  "lenovo": "lenovo.com",
  "xiaomi": "mi.com",
  "tecno": "tecno-mobile.com",
  "infinix": "infinixmobility.com"
};

function getLagosDate() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());

  const values = {};

  for (const part of parts) {
    values[part.type] = part.value;
  }

  return `${values.year}-${values.month}-${values.day}`;
}

function slugify(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 70);
}

function cleanName(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

function getDomain(brandName) {
  const normalized = cleanName(brandName).toLowerCase();

  if (KNOWN_DOMAINS[normalized]) {
    return KNOWN_DOMAINS[normalized];
  }

  const slug = slugify(normalized);

  return slug ? `${slug}.com` : "";
}

function getLogoUrl(brandName) {
  const domain = getDomain(brandName);

  if (!domain) return "";

  return (
    "https://www.google.com/s2/favicons?domain=" +
    encodeURIComponent(domain) +
    "&sz=128"
  );
}

function isValidImage(url) {
  if (typeof url !== "string") return false;

  try {
    const parsed = new URL(url);

    return (
      parsed.protocol === "https:" &&
      /\.(jpg|jpeg|png|webp|avif)(\?.*)?$/i.test(
        parsed.pathname + parsed.search
      )
    );
  } catch {
    return false;
  }
}

function chooseDailyProduct(products, brandId, date) {
  const sorted = [...products].sort((a, b) =>
    Number(a.id || 0) - Number(b.id || 0)
  );

  if (!sorted.length) return null;

  let hash = 0;
  const seed = `${brandId}-${date}`;

  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
  }

  return sorted[Math.abs(hash) % sorted.length];
}

function isNigerianPriority(name) {
  const normalized = cleanName(name).toLowerCase();

  return NIGERIAN_PRIORITY.some(item =>
    normalized.includes(item)
  );
}

async function fetchProducts() {
  const response = await fetch(SOURCE_URL, {
    headers: { Accept: "application/json" }
  });

  if (!response.ok) {
    throw new Error(
      `Product source returned HTTP ${response.status}`
    );
  }

  const result = await response.json();

  if (!Array.isArray(result.products)) {
    throw new Error("Invalid product catalogue response.");
  }

  return result.products;
}

async function createDailySnapshot() {
  const today = getLagosDate();
  const products = await fetchProducts();
  const grouped = new Map();

  for (const product of products) {
    const brandName = cleanName(product.brand);

    if (!brandName) continue;

    const image =
      (Array.isArray(product.images)
        ? product.images.find(isValidImage)
        : null) ||
      (isValidImage(product.thumbnail)
        ? product.thumbnail
        : "");

    if (!image) continue;

    const brandId = slugify(brandName);

    if (!brandId) continue;

    if (!grouped.has(brandId)) {
      grouped.set(brandId, {
        id: brandId,
        name: brandName,
        username: "@" + brandId.replace(/-/g, ""),
        domain: getDomain(brandName),
        logoUrl: getLogoUrl(brandName),
        products: []
      });
    }

    grouped.get(brandId).products.push({
      id: product.id,
      title: cleanName(product.title),
      image,
      sourceUrl: product.thumbnail || image
    });
  }

  const brands = Array.from(grouped.values())
    .filter(brand => brand.products.length > 0)
    .sort((a, b) => {
      const aPriority = isNigerianPriority(a.name) ? 0 : 1;
      const bPriority = isNigerianPriority(b.name) ? 0 : 1;

      if (aPriority !== bPriority) {
        return aPriority - bPriority;
      }

      return a.name.localeCompare(b.name);
    })
    .slice(0, MAX_BRANDS);

  const posts = [];

  for (const brand of brands) {
    const selected = chooseDailyProduct(
      brand.products,
      brand.id,
      today
    );

    if (!selected) continue;

    posts.push({
      id: `brand-${brand.id}-${today}`,
      brandId: brand.id,
      mediaType: "image",
      mediaUrl: selected.image,
      caption: selected.title || brand.name,
      active: true,
      createdAt: new Date().toISOString(),
      source: "DummyJSON product catalogue",
      sourceUrl: selected.sourceUrl || selected.image
    });

    delete brand.products;
  }

  return {
    version: 2,
    date: today,
    generatedAt: new Date().toISOString(),
    source: "DummyJSON",
    brands,
    posts
  };
}

// Re-read GitHub before every write to obtain the latest SHA.
// Retry if another request creates or updates the file concurrently.
async function saveDailySnapshot(snapshot) {
  let lastError;

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const latest = await readJSON(FILE, {
        version: 2,
        date: "",
        brands: [],
        posts: []
      });

      if (
        latest.data?.date === snapshot.date &&
        Array.isArray(latest.data.brands) &&
        Array.isArray(latest.data.posts)
      ) {
        return latest.data;
      }

      await writeJSON(FILE, snapshot, latest.sha);

      return snapshot;

    } catch (error) {
      lastError = error;

      if (error.status !== 422 && error.status !== 409) {
        throw error;
      }
    }
  }

  throw lastError || new Error(
    "Unable to save daily brand snapshot."
  );
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({
      ok: false,
      message: "Method not allowed."
    });
  }

  try {
    const today = getLagosDate();

    const saved = await readJSON(FILE, {
      version: 2,
      date: "",
      brands: [],
      posts: []
    });

    const current = saved?.data || {};

    let snapshot = current;

    if (
      current.date !== today ||
      !Array.isArray(current.brands) ||
      !Array.isArray(current.posts)
    ) {
      snapshot = await createDailySnapshot();
      snapshot = await saveDailySnapshot(snapshot);
    }

    return res.status(200).json({
      ok: true,
      date: snapshot.date,
      cached: snapshot.date === today,
      brands: snapshot.brands,
      posts: snapshot.posts
    });

  } catch (error) {
    console.error("Dynamic brand status API:", error);

    return res.status(500).json({
      ok: false,
      message: "Unable to load today's brand collection."
    });
  }
};
