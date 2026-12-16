
const crypto = require("crypto");

const {
  readJSON,
  writeJSON
} = require("../github-storage");

const PRODUCT_API = "https://dummyjson.com/products?limit=0";

const DEFAULT_REWARD = 2500;
const MAX_BRANDS = 5;

const CACHE_FILE = "data/recommendations-daily.json";
const SETTINGS_FILE = "data/settings.json";

function nigeriaDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

function creatorId(name) {
  return "brand-" + name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function dailyScore(date, brand) {
  return crypto
    .createHash("sha256")
    .update(date + ":" + brand)
    .digest("hex");
}

function validImage(product) {
  return String(
    product.thumbnail ||
    product.images?.[0] ||
    ""
  );
}

function validReward(value) {
  const reward = Number(value);

  return Number.isSafeInteger(reward) &&
    reward >= 1 &&
    reward <= 1000000
    ? reward
    : DEFAULT_REWARD;
}

/* READ ADMIN REWARD */
async function getAdminReward() {
  const result = await readJSON(SETTINGS_FILE, {});
  const settings = result.data || {};

  return validReward(
    settings.earningSettings?.recommendationReward
  );
}

/* READ DAILY SNAPSHOT */
async function getDailyCache(date) {
  const result = await readJSON(CACHE_FILE, {});
  const cache = result.data || {};

  if (
    cache.date === date &&
    cache.recommendations &&
    typeof cache.recommendations === "object"
  ) {
    return {
      recommendations: cache.recommendations,
      reward: cache.reward,
      sha: result.sha
    };
  }

  return {
    recommendations: null,
    reward: null,
    sha: result.sha
  };
}

/* GENERATE DAILY BRANDS */
async function generateRecommendations(date, reward) {
  const response = await fetch(PRODUCT_API, {
    method: "GET",
    headers: {
      "Accept": "application/json"
    },
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error(
      "Product source returned HTTP " + response.status
    );
  }

  const result = await response.json();

  if (!Array.isArray(result.products)) {
    throw new Error("Invalid product catalogue response");
  }

  const grouped = {};

  for (const product of result.products) {
    const brand = String(product.brand || "").trim();
    const name = String(product.title || "").trim();
    const image = validImage(product);

    if (!brand || !name || !image) continue;

    const key = brand.toLowerCase();

    if (!grouped[key]) {
      grouped[key] = {
        name: brand,
        products: []
      };
    }

    grouped[key].products.push({
      name,
      image
    });
  }

  const eligibleBrands = Object.values(grouped)
    .filter(item => item.products.length >= 2)
    .sort((a, b) => {
      return dailyScore(date, a.name)
        .localeCompare(dailyScore(date, b.name));
    })
    .slice(0, MAX_BRANDS);

  const recommendations = {};

  eligibleBrands.forEach(brand => {
    const id = creatorId(brand.name);

    recommendations[id] = {
      creatorId: id,
      creatorName: brand.name,
      profileImage: brand.products[0].image,
      reward,
      products: brand.products.slice(0, 2)
    };
  });

  if (!Object.keys(recommendations).length) {
    throw new Error("No eligible brands found");
  }

  return recommendations;
}

/* SAVE DAILY SNAPSHOT */
async function saveDailyCache(date, recommendations, reward, sha) {
  return writeJSON(
    CACHE_FILE,
    {
      date,
      reward,
      recommendations,
      updatedAt: new Date().toISOString()
    },
    sha
  );
}

/* UPDATE REWARD WITHOUT REGENERATING BRANDS */
async function updateSnapshotReward(date, cached, reward) {
  const recommendations = {};

  for (const [id, creator] of Object.entries(cached.recommendations)) {
    recommendations[id] = {
      ...creator,
      reward
    };
  }

  await writeJSON(
    CACHE_FILE,
    {
      date,
      reward,
      recommendations,
      updatedAt: new Date().toISOString()
    },
    cached.sha
  );

  return recommendations;
}

module.exports = async (req, res) => {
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
      message: "Method not allowed"
    });
  }

  try {
    const date = nigeriaDate();

    /* CHECK SAVED DAILY SNAPSHOT */
    const cached = await getDailyCache(date);

    if (cached.recommendations) {

      /* LEGACY SNAPSHOT: ADD ITS FIRST SAVED REWARD */
      if (!cached.reward) {
        const reward = await getAdminReward();

        const recommendations = await updateSnapshotReward(
          date,
          cached,
          reward
        );

        return res.status(200).json({
          ok: true,
          date,
          reward,
          recommendations,
          cached: true
        });
      }

      /*
       * CHECK WHETHER ADMIN REWARD HAS CHANGED.
       * One settings read per API request, not per task claim.
       */
      const currentReward = await getAdminReward();
      const savedReward = validReward(cached.reward);

      if (currentReward !== savedReward) {
        const recommendations = await updateSnapshotReward(
          date,
          cached,
          currentReward
        );

        return res.status(200).json({
          ok: true,
          date,
          reward: currentReward,
          recommendations,
          cached: true,
          rewardUpdated: true
        });
      }

      return res.status(200).json({
        ok: true,
        date,
        reward: savedReward,
        recommendations: cached.recommendations,
        cached: true
      });
    }

    /* FIRST REQUEST OF THE DAY */
    const reward = await getAdminReward();

    const recommendations = await generateRecommendations(
      date,
      reward
    );

    try {
      await saveDailyCache(
        date,
        recommendations,
        reward,
        cached.sha
      );
    } catch (saveError) {
      console.error(
        "Daily recommendations cache save failed:",
        saveError
      );

      try {
        const latest = await getDailyCache(date);

        if (latest.recommendations) {
          return res.status(200).json({
            ok: true,
            date,
            reward: validReward(latest.reward || reward),
            recommendations: latest.recommendations,
            cached: true
          });
        }
      } catch (readError) {
        console.error(
          "Daily recommendations cache recovery failed:",
          readError
        );
      }
    }

    return res.status(200).json({
      ok: true,
      date,
      reward,
      recommendations,
      cached: false
    });

  } catch (error) {
    console.error("Public recommendations API error:", error);

    return res.status(502).json({
      ok: false,
      message: "Unable to retrieve product recommendations"
    });
  }
};
