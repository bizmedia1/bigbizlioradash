
const crypto = require("crypto");

const { readJSON, writeJSON } = require("../github-storage");
const { createToken, verifyToken } = require("../liora-auth");

const FILE = "data/accounts.json";

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function isActivated(account) {
  if (!account) return false;

  return (
    account.activated === true ||
    account.isActivated === true ||
    account.is_activated === true ||
    account.activationStatus === "active" ||
    account.activation_status === "active" ||
    account.accountStatus === "active" ||
    account.account_status === "active"
  );
}

function getPackageDetails(account) {
  const packageId = String(
    account.packageId ||
    account.activationPackageId ||
    ""
  ).trim().toLowerCase();

  const packages = {
    business: "Business",
    individual: "Individual"
  };

  const packageName = packages[packageId] || null;

  return {
    packageId: packageName ? packageId : null,
    packageName,
    activationPackageId: packageName ? packageId : null,
    activationPackageName: packageName
  };
}

function getBearerToken(req) {
  const header = String(
    req.headers.authorization || ""
  );

  const match = header.match(/^Bearer\s+(.+)$/i);

  return match ? match[1].trim() : "";
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, OPTIONS"
  );
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization"
  );
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  try {
    /*
     * AUTHENTICATED ACCOUNT STATUS
     */

    if (req.method === "GET") {
      const token = getBearerToken(req);

      if (!token) {
        return res.status(401).json({
          ok: false,
          message: "Authentication token is required."
        });
      }

      const decoded = verifyToken(token);

      if (!decoded || !decoded.email) {
        return res.status(401).json({
          ok: false,
          message: "Invalid or expired session."
        });
      }

      const email = normalizeEmail(decoded.email);

      const result = await readJSON(FILE, {});
      const accounts = result.data || {};
      const account = accounts[email];

      if (!account) {
        return res.status(404).json({
          ok: false,
          message: "Account not found."
        });
      }

      const activated = isActivated(account);
      const packageDetails = getPackageDetails(account);

      return res.status(200).json({
        ok: true,
        email,
        activated,
        isActivated: activated,
        activationStatus: activated ? "active" : "inactive",
        ...packageDetails
      });
    }

    /*
     * SIGNUP AND LOGIN
     */

    if (req.method !== "POST") {
      return res.status(405).json({
        ok: false,
        message: "Method not allowed."
      });
    }

    const {
      action,
      fullName,
      email,
      country,
      phone,
      password
    } = req.body || {};

    const normalizedEmail = normalizeEmail(email);
    const pass = String(password || "");

    if (
      !normalizedEmail ||
      !pass ||
      !["signup", "login"].includes(action)
    ) {
      return res.status(400).json({
        ok: false,
        message: "Invalid authentication details."
      });
    }

    const result = await readJSON(FILE, {});
    const accounts = result.data || {};

    let account = accounts[normalizedEmail];

    if (action === "signup") {
      if (account) {
        return res.status(409).json({
          ok: false,
          message: "An account with this email already exists."
        });
      }

      const salt = crypto.randomBytes(16).toString("hex");

      const passwordHash = crypto
        .scryptSync(pass, salt, 64)
        .toString("hex");

      account = {
        fullName: String(fullName || "").trim(),
        email: normalizedEmail,
        country: String(country || ""),
        phone: String(phone || ""),
        passwordSalt: salt,
        passwordHash,
        profileImage: "",
        createdAt: new Date().toISOString(),

        activated: false,
        isActivated: false,
        is_activated: false,
        activationStatus: "inactive",
        activation_status: "inactive",
        accountStatus: "inactive",
        account_status: "inactive"
      };

      if (
        !account.fullName ||
        !account.country ||
        !account.phone
      ) {
        return res.status(400).json({
          ok: false,
          message: "Complete all registration details."
        });
      }

      accounts[normalizedEmail] = account;

      await writeJSON(
        FILE,
        accounts,
        result.sha
      );

    } else {
      if (!account) {
        return res.status(401).json({
          ok: false,
          message: "Account not found."
        });
      }

      const hash = crypto.scryptSync(
        pass,
        account.passwordSalt,
        64
      );

      const saved = Buffer.from(
        account.passwordHash,
        "hex"
      );

      if (
        hash.length !== saved.length ||
        !crypto.timingSafeEqual(hash, saved)
      ) {
        return res.status(401).json({
          ok: false,
          message: "Incorrect email or password."
        });
      }
    }

    const activated = isActivated(account);
    const packageDetails = getPackageDetails(account);
    const token = createToken(normalizedEmail);

    return res.status(200).json({
      ok: true,
      token,
      account: {
        fullName: account.fullName,
        email: account.email,
        country: account.country,
        phone: account.phone,
        profileImage: account.profileImage,
        createdAt: account.createdAt,
        activated,
        isActivated: activated,
        activationStatus: activated ? "active" : "inactive",
        ...packageDetails
      }
    });

  } catch (error) {
    console.error("Liora authentication API error:", error);

    return res.status(500).json({
      ok: false,
      message: "Authentication failed. Please try again."
    });
  }
};
