
const { readJSON } = require("../github-storage");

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
    const result = await readJSON("data/settings.json");
    const settings = result.data || {};

    const businessPaymentAmount = Number(
      settings.businessPaymentAmount ?? settings.paymentAmount ?? 6300
    );

    const individualPaymentAmount = Number(
      settings.individualPaymentAmount ?? settings.paymentAmount ?? 3100
    );

    if (
      !Number.isFinite(businessPaymentAmount) ||
      businessPaymentAmount < 100 ||
      !Number.isFinite(individualPaymentAmount) ||
      individualPaymentAmount < 100
    ) {
      throw new Error("Activation fee settings are invalid.");
    }

    return res.status(200).json({
      ok: true,
      businessPaymentAmount,
      individualPaymentAmount,
      paymentMethods: settings.paymentMethods || {},
      manualBank: settings.manualBank || {}
    });
  } catch (error) {
    console.error("Public settings API error:", error);

    return res.status(500).json({
      ok: false,
      message: error.message || "Unable to load payment settings"
    });
  }
};
