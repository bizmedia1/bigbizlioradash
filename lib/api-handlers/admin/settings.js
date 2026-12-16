
const { readJSON, writeJSON } = require("../../github-storage");

function isAuthorized(req) {
  const token = process.env.ADMIN_SECRET;
  return Boolean(token && req.headers.authorization === `Bearer ${token}`);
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
    const filePath = "data/settings.json";
    const current = await readJSON(filePath);
    const old = current.data || {};

    if (req.method === "GET") {
      return res.status(200).json({
        ok: true,
        settings: {
          ...old,
          businessPaymentAmount:
            Number(old.businessPaymentAmount ?? 6300),
          individualPaymentAmount:
            Number(old.individualPaymentAmount ?? 3100),
          earningSettings: {
            ...(old.earningSettings || {}),
            recommendationReward: Number(
              old.earningSettings?.recommendationReward ?? 2500
            )
          }
        }
      });
    }

    const input = req.body || {};

    const businessAmount = Number(
      input.businessPaymentAmount ??
      old.businessPaymentAmount ??
      6300
    );

    const individualAmount = Number(
      input.individualPaymentAmount ??
      old.individualPaymentAmount ??
      3100
    );

    if (
      !Number.isFinite(businessAmount) ||
      businessAmount < 100 ||
      !Number.isFinite(individualAmount) ||
      individualAmount < 100
    ) {
      return res.status(400).json({
        ok: false,
        message: "Both activation fees must be at least ₦100"
      });
    }

    const oldMethods = old.paymentMethods || {};

    const methods = {
      paga: input.paymentMethods?.paga ?? oldMethods.paga,
      manualBank:
        input.paymentMethods?.manualBank ?? oldMethods.manualBank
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
      accountNumber:
        input.manualBank?.accountNumber ?? oldBank.accountNumber ?? "",
      bankName:
        input.manualBank?.bankName ?? oldBank.bankName ?? "",
      accountName:
        input.manualBank?.accountName ?? oldBank.accountName ?? ""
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

    const recommendationReward = Number(
      input.earningSettings?.recommendationReward ??
      oldEarnings.recommendationReward ??
      2500
    );

    if (
      !Number.isSafeInteger(recommendationReward) ||
      recommendationReward < 1 ||
      recommendationReward > 1000000
    ) {
      return res.status(400).json({
        ok: false,
        message: "Recommendation reward must be between ₦1 and ₦1,000,000"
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
        recommendationReward
      },
      adminName:
        typeof input.adminName === "string"
          ? input.adminName.trim().slice(0, 60)
          : old.adminName
    };

    delete updated.paymentAmount;
    delete updated.productRecommendations;

    await writeJSON(filePath, updated, current.sha);

    /*
     * Immediately update the existing daily recommendation snapshot.
     * This runs only when the admin saves settings.
     */
    try {
      const cacheFile = "data/recommendations-daily.json";
      const cacheResult = await readJSON(cacheFile, {});
      const cache = cacheResult.data || {};

      if (
        cache.recommendations &&
        typeof cache.recommendations === "object"
      ) {
        const recommendations = {};

        for (const [id, creator] of Object.entries(cache.recommendations)) {
          recommendations[id] = {
            ...creator,
            reward: recommendationReward
          };
        }

        await writeJSON(
          cacheFile,
          {
            ...cache,
            reward: recommendationReward,
            recommendations,
            updatedAt: new Date().toISOString()
          },
          cacheResult.sha
        );
      }
    } catch (cacheError) {
      console.error(
        "Recommendation reward cache update failed:",
        cacheError
      );

      return res.status(500).json({
        ok: false,
        message: "Settings saved, but recommendation cache update failed. Please retry saving."
      });
    }

    return res.status(200).json({
      ok: true,
      message: "Settings updated",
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
