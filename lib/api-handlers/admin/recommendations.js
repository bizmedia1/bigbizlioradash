const {
  readJSON,
  writeJSON,
  writeFile,
  deleteFile
} = require("../../github-storage");

const { randomUUID } = require("crypto");

const DATA_FILE = "data/recommendations.json";
const MAX_IMAGE_SIZE = 1400000;

const BRANDS = {
  "creator-1": "Golden Penny",
  "creator-2": "Dangote",
  "creator-3": "Meta",
  "creator-4": "Sun King",
  "creator-5": "Hisense"
};

function isAuthorized(req) {
  const token = process.env.ADMIN_SECRET;

  return Boolean(
    token &&
    req.headers.authorization === `Bearer ${token}`
  );
}

function validateText(value, label) {
  const text = String(value || "").trim();

  if (!text || text.length > 100) {
    throw new Error(`${label} is required (maximum 100 characters)`);
  }

  return text;
}

function validateImage(value, label) {
  if (typeof value !== "string") {
    throw new Error(`${label} image is required`);
  }

  const match = value.match(
    /^data:(image\/jpeg|image\/png|image\/webp);base64,([A-Za-z0-9+/=]+)$/
  );

  if (!match) {
    throw new Error(`${label} must be JPEG, PNG or WebP`);
  }

  const buffer = Buffer.from(match[2], "base64");

  if (!buffer.length || buffer.length > MAX_IMAGE_SIZE) {
    throw new Error(`${label} image must be smaller than 1.4 MB`);
  }

  return {
    base64: match[2],
    extension: {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp"
    }[match[1]]
  };
}

async function loadData() {
  const result = await readJSON(DATA_FILE, {});

  return {
    data: result.data || {},
    sha: result.sha
  };
}

async function removeOldImages(recommendation) {
  for (const product of recommendation?.products || []) {
    const path = product?.imagePath;

    if (
      typeof path === "string" &&
      path.startsWith("uploads/recommendations/")
    ) {
      try {
        await deleteFile(path);
      } catch (error) {
        if (error.status !== 404) {
          console.error("Image cleanup failed:", error);
        }
      }
    }
  }
}

function adminFormat(data) {
  return Object.entries(data).map(([creatorId, item]) => ({
    id: creatorId,
    creator: creatorId,
    creatorId,
    creatorName: BRANDS[creatorId],
    rewardAmount: item.reward,
    reward: item.reward,
    products: (item.products || []).map(product => ({
      name: product.name,
      image: product.image,
      imageUrl: product.image
    })),
    updatedAt: item.updatedAt
  }));
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (!["GET", "POST", "DELETE"].includes(req.method)) {
    return res.status(405).json({
      ok: false,
      message: "Method not allowed"
    });
  }

  if (!isAuthorized(req)) {
    return res.status(401).json({
      ok: false,
      message: "Unauthorized"
    });
  }

  try {
    const current = await loadData();

    if (req.method === "GET") {
      return res.status(200).json({
        ok: true,
        recommendations: adminFormat(current.data)
      });
    }

    const input = req.body || {};

    if (req.method === "DELETE") {
      const creatorId = String(input.id || input.creatorId || "");

      if (!Object.prototype.hasOwnProperty.call(BRANDS, creatorId)) {
        return res.status(400).json({
          ok: false,
          message: "Invalid brand"
        });
      }

      const existing = current.data[creatorId];

      if (!existing) {
        return res.status(404).json({
          ok: false,
          message: "Recommendation not found"
        });
      }

      const updated = { ...current.data };
      delete updated[creatorId];

      await writeJSON(DATA_FILE, updated, current.sha);
      await removeOldImages(existing);

      return res.status(200).json({
        ok: true,
        message: "Recommendation deleted",
        recommendations: adminFormat(updated)
      });
    }

    const creatorId = String(
      input.creatorId || input.creator || ""
    );

    if (!Object.prototype.hasOwnProperty.call(BRANDS, creatorId)) {
      return res.status(400).json({
        ok: false,
        message: "Select a valid brand"
      });
    }

    const reward = Number(input.reward ?? input.rewardAmount);

    if (
      !Number.isSafeInteger(reward) ||
      reward < 1 ||
      reward > 100000000
    ) {
      return res.status(400).json({
        ok: false,
        message: "Enter a valid reward amount"
      });
    }

    const products = Array.isArray(input.products)
      ? input.products
      : [];

    const productOne = products[0] || {};
    const productTwo = products[1] || {};

    const productOneName = validateText(
      input.productOneName || productOne.name,
      "Product 1 name"
    );

    const productTwoName = validateText(
      input.productTwoName || productTwo.name,
      "Product 2 name"
    );

    const imageOne = validateImage(
      input.productOneImage || productOne.imageData,
      "Product 1"
    );

    const imageTwo = validateImage(
      input.productTwoImage || productTwo.imageData,
      "Product 2"
    );

    const uploadId = randomUUID();

    const pathOne =
      `uploads/recommendations/${creatorId}-${uploadId}-product-1.${imageOne.extension}`;

    const pathTwo =
      `uploads/recommendations/${creatorId}-${uploadId}-product-2.${imageTwo.extension}`;

    const uploadedOne = await writeFile(pathOne, imageOne.base64);

    let uploadedTwo;

    try {
      uploadedTwo = await writeFile(pathTwo, imageTwo.base64);
    } catch (error) {
      await deleteFile(pathOne).catch(() => {});
      throw error;
    }

    const previous = current.data[creatorId];

    const updated = {
      ...current.data,
      [creatorId]: {
        creatorId,
        creatorName: BRANDS[creatorId],
        reward,
        products: [
          {
            name: productOneName,
            image: uploadedOne.content.download_url,
            imagePath: pathOne
          },
          {
            name: productTwoName,
            image: uploadedTwo.content.download_url,
            imagePath: pathTwo
          }
        ],
        updatedAt: new Date().toISOString()
      }
    };

    await writeJSON(DATA_FILE, updated, current.sha);

    if (previous) {
      await removeOldImages(previous);
    }

    return res.status(200).json({
      ok: true,
      message: "Recommendation saved successfully",
      recommendations: adminFormat(updated)
    });

  } catch (error) {
    console.error("Recommendations admin API error:", error);

    return res.status(error.status === 409 ? 409 : 400).json({
      ok: false,
      message: error.message || "Unable to process recommendation"
    });
  }
};
