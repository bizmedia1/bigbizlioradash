
const { readJSON, writeJSON } = require("../github-storage");

const FILE = "data/brand-status-daily.json";
const TIME_ZONE = "Africa/Lagos";

const BRANDS = [
  ["chowdeck", "Chowdeck"],
  ["opay", "Opay"],
  ["moniepoint", "Moniepoint"],
  ["okash", "Okash"],
  ["sun-king", "Sun King"],
  ["bokku", "Bokku"],
  ["indomie", "Indomie"],
  ["dangote", "Dangote"],
  ["gtbank", "GTBank"],
  ["access-bank", "Access Bank"],
  ["firstbank", "FirstBank"],
  ["zenith-bank", "Zenith Bank"],
  ["uba", "UBA"],
  ["fidelity-bank", "Fidelity Bank"],
  ["fcmb", "FCMB"],
  ["sterling-bank", "Sterling Bank"],
  ["union-bank", "Union Bank"],
  ["kuda", "Kuda"],
  ["carbon", "Carbon"],
  ["palmpay", "PalmPay"],
  ["fairmoney", "FairMoney"],
  ["paga", "Paga"],
  ["interswitch", "Interswitch"],
  ["flutterwave", "Flutterwave"],
  ["paystack", "Paystack"],
  ["remita", "Remita"],
  ["jiji", "Jiji"],
  ["jumia", "Jumia"],
  ["konga", "Konga"],
  ["slot", "Slot"],
  ["tecno", "TECNO"],
  ["itel", "itel"],
  ["infinix", "Infinix"],
  ["mtn", "MTN Nigeria"],
  ["airtel", "Airtel Nigeria"],
  ["glo", "Globacom"],
  ["9mobile", "9mobile"],
  ["showmax", "Showmax"],
  ["dstv", "DStv"],
  ["gotv", "GOtv"],
  ["bet9ja", "Bet9ja"],
  ["sportybet", "SportyBet"],
  ["shoprite", "Shoprite"],
  ["spar", "SPAR"],
  ["foodco", "FoodCo"],
  ["chicken-republic", "Chicken Republic"],
  ["dominos", "Domino's Pizza"],
  ["coldstone", "Cold Stone"],
  ["rite-foods", "Rite Foods"],
  ["peak", "Peak Milk"]
];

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

function escapeQuery(value) {
  return String(value || "")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function searchCommons(brandId, brandName) {
  const query = escapeQuery(`${brandName} Nigeria`);

  const params = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: `filetype:bitmap "${query}"`,
    gsrnamespace: "6",
    gsrlimit: "5",
    prop: "imageinfo",
    iiprop: "url|extmetadata",
    iiurlwidth: "1200",
    format: "json",
    origin: "*"
  });

  const response = await fetch(
    `https://commons.wikimedia.org/w/api.php?${params}`,
    {
      headers: {
        "User-Agent": "LioraBrandStatus/1.0 (daily public media collection)"
      }
    }
  );

  if (!response.ok) {
    throw new Error(`Wikimedia returned HTTP ${response.status}`);
  }

  const result = await response.json();
  const pages = Object.values(result?.query?.pages || {});

  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!info) continue;

    const metadata = info.extmetadata || {};
    const license =
      metadata.LicenseShortName?.value ||
      metadata.License?.value ||
      "";

    const mediaUrl = info.thumburl || info.url || "";

    if (
      !mediaUrl ||
      !/^https:\/\/upload\.wikimedia\.org\//i.test(mediaUrl) ||
      !license
    ) {
      continue;
    }

    return {
      id: `commons-${brandId}-${getLagosDate()}`,
      brandId,
      mediaType: "image",
      mediaUrl,
      caption: String(page.title || brandName)
        .replace(/^File:/, "")
        .replace(/_/g, " "),
      active: true,
      createdAt: new Date().toISOString(),
      source: "Wikimedia Commons",
      license,
      licenseUrl: metadata.LicenseUrl?.value || "",
      attribution: metadata.Artist?.value || ""
    };
  }

  return null;
}

async function mapWithLimit(items, limit, callback) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const index = nextIndex++;

      if (index >= items.length) return;

      try {
        results[index] = await callback(items[index]);
      } catch (error) {
        console.warn(
          "Brand media search failed:",
          items[index][0],
          error.message
        );

        results[index] = null;
      }
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(limit, items.length) },
      () => worker()
    )
  );

  return results;
}

async function createDailySnapshot() {
  const results = await mapWithLimit(
    BRANDS,
    8,
    async function ([brandId, brandName]) {
      return searchCommons(brandId, brandName);
    }
  );

  return {
    version: 1,
    date: getLagosDate(),
    generatedAt: new Date().toISOString(),
    source: "Wikimedia Commons",
    posts: results.filter(Boolean)
  };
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
      version: 1,
      date: "",
      posts: []
    });

    const current = saved?.data || {};

    let snapshot = current;
    let cached = true;

    if (
      current.date !== today ||
      !Array.isArray(current.posts)
    ) {
      cached = false;

      snapshot = await createDailySnapshot();

      await writeJSON(
        FILE,
        snapshot,
        saved?.sha
      );
    }

    const posts = (snapshot.posts || [])
      .filter(post =>
        post &&
        typeof post.id === "string" &&
        typeof post.brandId === "string" &&
        post.mediaType === "image" &&
        typeof post.mediaUrl === "string" &&
        post.mediaUrl.startsWith("https://")
      )
      .map(post => ({
        id: post.id,
        brandId: post.brandId,
        mediaType: post.mediaType,
        mediaUrl: post.mediaUrl,
        caption: post.caption || "",
        createdAt: post.createdAt || "",
        source: post.source || "",
        license: post.license || "",
        licenseUrl: post.licenseUrl || "",
        attribution: post.attribution || ""
      }));

    return res.status(200).json({
      ok: true,
      date: today,
      cached,
      posts
    });

  } catch (error) {
    console.error("Public brand status API:", error);

    return res.status(500).json({
      ok: false,
      message: "Unable to load brand statuses."
    });
  }
};
