
const crypto = require("crypto");

const PRODUCT_API = "https://dummyjson.com/products?limit=0";
const DAILY_REWARD = 2500;
const MAX_BRANDS = 5;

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

    const date = nigeriaDate();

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
        reward: DAILY_REWARD,
        products: brand.products.slice(0, 2)
      };
    });

    return res.status(200).json({
      ok: true,
      date,
      recommendations
    });

  } catch (error) {
    console.error("Public recommendations API error:", error);

    return res.status(502).json({
      ok: false,
      message: "Unable to retrieve product recommendations"
    });
  }
};
