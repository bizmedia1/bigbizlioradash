
const { readJSON, writeJSON } = require("../../github-storage");

const SETTINGS_FILE = "data/settings.json";
const CACHE_FILE = "data/recommendations-daily.json";

function isAuthorized(req) {
  const token = process.env.ADMIN_SECRET;
  return Boolean(token && req.headers.authorization === `Bearer ${token}`);
}

function nigeriaDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

async function updateRecommendationSnapshot(reward) {
  const result = await readJSON(CACHE_FILE, {});
  const cache = result.data || {};
  const date = nigeriaDate();

  if (
    cache.date !== date ||
    !cache.recommendations ||
    typeof cache.recommendations !== "object"
  ) {
    return false;
  }

  if (Number(cache.reward) === reward) {
    return true;
  }

  const recommendations = {};

  for (const [id, creator] of Object.entries(cache.recommendations)) {
    recommendations[id] = {
      ...creator,
      reward
    };
  }

  await writeJSON(
    CACHE_FILE,
    {
      ...cache,
      date,
      reward,
      recommendations,
      updatedAt: new Date().toISOString()
    },
    result.sha
  );

  return true;
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  if (!["GET", "PUT"].includes(req.method)) {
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
    const current = await readJSON(SETTINGS_FILE);
    const old = current.data || {};

    if (req.method === "GET") {
      return res.status(200).json({
        ok: true,
        settings: {
          ...old,
          businessPaymentAmount: Number(old.businessPaymentAmount ?? 6300),
          individualPaymentAmount: Number(old.individualPaymentAmount ?? 3100),
          earningSettings: {
            recommendationReward: Number(
              old.earningSettings?.recommendationReward ?? 500
            ),
            brandStatusReward: Number(
              old.earningSettings?.brandStatusReward ?? 0
            )
          }
        }
      });
    }

    const input = req.body || {};

    const businessAmount = Number(
      input.businessPaymentAmount ?? old.businessPaymentAmount ?? 6300
    );

    const individualAmount = Number(
      input.individualPaymentAmount ?? old.individualPaymentAmount ?? 3100
    );

    if (
      !Number.isFinite(businessAmount) || businessAmount < 100 ||
      !Number.isFinite(individualAmount) || individualAmount < 100
    ) {
      return res.status(400).json({
        ok: false,
        message: "Both activation fees must be at least ₦100"
      });
    }

    const oldMethods = old.paymentMethods || {};

    const methods = {
      paga: input.paymentMethods?.paga ?? oldMethods.paga,
      manualBank: input.paymentMethods?.manualBank ?? oldMethods.manualBank
    };

    if (
      typeof methods.paga !== "boolean" ||
      typeof methods.manualBank !== "boolean"
    ) {
      return res.status(400).json({
        ok: false,
        message: "Invalid payment method settings"
      });
    }

    if (!methods.paga && !methods.manualBank) {
      return res.status(400).json({
        ok: false,
        message: "At least one payment method must remain enabled"
      });
    }

    const oldBank = old.manualBank || {};

    const bank = {
      accountNumber: input.manualBank?.accountNumber ?? oldBank.accountNumber ?? "",
      bankName: input.manualBank?.bankName ?? oldBank.bankName ?? "",
      accountName: input.manualBank?.accountName ?? oldBank.accountName ?? ""
    };

    if (
      typeof bank.accountNumber !== "string" ||
      typeof bank.bankName !== "string" ||
      typeof bank.accountName !== "string"
    ) {
      return res.status(400).json({
        ok: false,
        message: "Invalid bank details"
      });
    }

    const oldEarnings = old.earningSettings || {};
    const incomingEarnings = input.earningSettings || {};

    const recommendationReward = Number(
      incomingEarnings.recommendationReward ??
      oldEarnings.recommendationReward ??
      500
    );

    const brandStatusReward = Number(
      incomingEarnings.brandStatusReward ??
      oldEarnings.brandStatusReward ??
      0
    );

    if (
      !Number.isSafeInteger(recommendationReward) ||
      recommendationReward < 1 ||
      !Number.isSafeInteger(brandStatusReward) ||
      brandStatusReward < 0
    ) {
      return res.status(400).json({
        ok: false,
        message: "Invalid earning reward amounts"
      });
    }

    const updated = {
      ...old,
      businessPaymentAmount: businessAmount,
      individualPaymentAmount: individualAmount,
      paymentMethods: methods,
      manualBank: bank,
      earningSettings: {
        ...oldEarnings,
        recommendationReward,
        brandStatusReward
      },
      adminName:
        typeof input.adminName === "string"
          ? input.adminName.trim().slice(0, 60)
          : old.adminName
    };

    delete updated.paymentAmount;
    delete updated.productRecommendations;

    await writeJSON(SETTINGS_FILE, updated, current.sha);

    let snapshotUpdated = false;

    try {
      snapshotUpdated = await updateRecommendationSnapshot(
        recommendationReward
      );
    } catch (snapshotError) {
      console.error(
        "Recommendation snapshot update failed:",
        snapshotError
      );
    }

    return res.status(200).json({
      ok: true,
      message: "Settings updated",
      snapshotUpdated,
      settings: updated
    });

  } catch (error) {
    console.error("Settings API error:", error);

    return res.status(400).json({
      ok: false,
      message: error.message || "Unable to process settings"
    });
  }
};
