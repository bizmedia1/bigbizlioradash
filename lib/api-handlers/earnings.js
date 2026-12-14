
const crypto = require("crypto");

const {
  readJSON,
  writeJSON
} = require("../github-storage");

const { verifyToken } = require("../liora-auth");

const ACCOUNTS_FILE = "data/accounts.json";

const DAILY_CAPS = {
  business: 3500,
  individual: 1250
};

const TIME_ZONE = "Africa/Lagos";

function getUser(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : "";

  const session = verifyToken(token);

  return String(session?.email || "").trim().toLowerCase() || null;
}

function getFile(email) {
  const id = crypto
    .createHash("sha256")
    .update(email)
    .digest("hex");

  return `data/earnings/${id}.json`;
}

function emptyLedger(email) {
  return {
    email,
    balances: {
      commission: 0,
      leisure: 0,
      video: 0,
      total: 0
    },
    transactions: [],
    updatedAt: new Date().toISOString()
  };
}

function normalizeLedger(ledger, email) {
  ledger = ledger && typeof ledger === "object"
    ? ledger
    : emptyLedger(email);

  ledger.email = email;

  ledger.balances ||= {};

  for (const type of ["commission", "leisure", "video", "total"]) {
    const value = Number(ledger.balances[type] || 0);

    ledger.balances[type] =
      Number.isFinite(value) && value >= 0
        ? value
        : 0;
  }

  if (!Array.isArray(ledger.transactions)) {
    ledger.transactions = [];
  }

  return ledger;
}

/* --------------------------------
   LAGOS DATE
-------------------------------- */

function getLagosDate(value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(value);

  const values = {};

  for (const part of parts) {
    values[part.type] = part.value;
  }

  return (
    values.year + "-" +
    values.month + "-" +
    values.day
  );
}

/* --------------------------------
   SERVER-SIDE PACKAGE
-------------------------------- */

async function getUserPackage(email) {
  const result = await readJSON(ACCOUNTS_FILE, {});
  const accounts = result.data || {};

  const account = accounts[email];

  if (!account || typeof account !== "object") {
    return null;
  }

  const activated =
    account.activated === true ||
    account.isActivated === true ||
    String(account.activationStatus || "").toLowerCase() === "active" ||
    String(account.accountStatus || "").toLowerCase() === "active";

  if (!activated) {
    return null;
  }

  const packageId = String(
    account.packageId ||
    account.activationPackageId ||
    ""
  ).trim().toLowerCase();

  const packageName = String(
    account.packageName ||
    account.activationPackageName ||
    ""
  ).trim().toLowerCase();

  if (packageId === "business" || packageName === "business") {
    return {
      id: "business",
      name: "Business",
      dailyCap: DAILY_CAPS.business
    };
  }

  if (packageId === "individual" || packageName === "individual") {
    return {
      id: "individual",
      name: "Individual",
      dailyCap: DAILY_CAPS.individual
    };
  }

  return null;
}

/* --------------------------------
   DAILY TASK TOTAL
-------------------------------- */

function getDailyTaskTotal(ledger, date) {
  let total = 0;

  for (const tx of ledger.transactions) {
    if (
      tx.type !== "leisure" &&
      tx.type !== "video"
    ) {
      continue;
    }

    const createdAt = new Date(tx.createdAt);

    if (Number.isNaN(createdAt.getTime())) {
      continue;
    }

    if (getLagosDate(createdAt) !== date) {
      continue;
    }

    const amount = Number(tx.amount || 0);

    if (Number.isFinite(amount) && amount > 0) {
      total += amount;
    }
  }

  return total;
}

function getDailySummary(ledger, pkg) {
  const date = getLagosDate();
  const earned = getDailyTaskTotal(ledger, date);
  const cap = pkg?.dailyCap || 0;

  return {
    date,
    packageId: pkg?.id || null,
    packageName: pkg?.name || null,
    cap,
    earned,
    remaining: Math.max(0, cap - earned),
    percentage: cap > 0
      ? Math.min(100, (earned / cap) * 100)
      : 0,
    completed: cap > 0 && earned >= cap
  };
}

/* --------------------------------
   RESPONSE
-------------------------------- */

function sendLedger(res, ledger, pkg, added = 0) {
  return res.status(200).json({
    ok: true,
    added,
    package: pkg
      ? {
          id: pkg.id,
          name: pkg.name,
          dailyCap: pkg.dailyCap
        }
      : null,
    dailyTask: getDailySummary(ledger, pkg),
    ledger
  });
}

/* --------------------------------
   API HANDLER
-------------------------------- */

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

  if (!["GET", "POST"].includes(req.method)) {
    return res.status(405).json({
      ok: false,
      message: "Method not allowed"
    });
  }

  try {
    const email = getUser(req);

    if (!email) {
      return res.status(401).json({
        ok: false,
        message: "Authentication required."
      });
    }

    const file = getFile(email);

    const pkg = await getUserPackage(email);

    /* --------------------------------
       GET CURRENT LEDGER
    -------------------------------- */

    if (req.method === "GET") {
      const result = await readJSON(
        file,
        emptyLedger(email)
      );

      const ledger = normalizeLedger(
        result.data,
        email
      );

      return sendLedger(res, ledger, pkg);
    }

    /* --------------------------------
       VALIDATE INCOMING TRANSACTIONS
    -------------------------------- */

    const incoming = req.body?.transactions;

    if (
      !Array.isArray(incoming) ||
      incoming.length > 100
    ) {
      return res.status(400).json({
        ok: false,
        message: "Invalid transactions."
      });
    }

    for (const tx of incoming) {
      const id = String(tx?.id || "").trim();
      const type = String(tx?.type || "");
      const amount = Number(tx?.amount);

      if (
        !id ||
        id.length > 150 ||
        !["commission", "leisure", "video"].includes(type) ||
        !Number.isFinite(amount) ||
        amount <= 0 ||
        amount > 10000000
      ) {
        return res.status(400).json({
          ok: false,
          message: "A transaction contains invalid data."
        });
      }
    }

    /* --------------------------------
       SAVE WITH SHA CONFLICT RETRIES
    -------------------------------- */

    for (let attempt = 0; attempt < 4; attempt++) {
      const result = await readJSON(
        file,
        emptyLedger(email)
      );

      const ledger = normalizeLedger(
        result.data,
        email
      );

      const knownIds = new Set(
        ledger.transactions.map(item => String(item.id))
      );

      let added = 0;

      for (const tx of incoming) {
        const id = String(tx.id).trim();
        const type = String(tx.type);
        const requestedAmount = Number(tx.amount);

        // Prevent duplicate credits.
        if (knownIds.has(id)) {
          continue;
        }

        let acceptedAmount = requestedAmount;
        let capped = false;

        /*
         * Commission is not part of the daily task cap.
         *
         * Only leisure (recommendations) and video
         * (Brand Status) are limited by the package.
         */

        if (type === "leisure" || type === "video") {
          if (!pkg) {
            return res.status(403).json({
              ok: false,
              message:
                "An active Business or Individual package is required for task earnings."
            });
          }

          const today = getLagosDate();

          const alreadyEarned = getDailyTaskTotal(
            ledger,
            today
          );

          const remaining = Math.max(
            0,
            pkg.dailyCap - alreadyEarned
          );

          acceptedAmount = Math.min(
            requestedAmount,
            remaining
          );

          capped = acceptedAmount < requestedAmount;
        }

        /*
         * Even when acceptedAmount is zero, record the
         * transaction ID. This prevents the same rejected
         * task from being submitted repeatedly.
         */

        const transaction = {
          id,
          type,
          amount: acceptedAmount,
          requestedAmount,
          capped,
          source: String(tx.source || "unknown").slice(0, 80),
          referenceId: String(tx.referenceId || "").slice(0, 150),
          createdAt: new Date().toISOString()
        };

        ledger.transactions.push(transaction);

        knownIds.add(id);

        if (acceptedAmount > 0) {
          ledger.balances[type] =
            Number(ledger.balances[type] || 0) +
            acceptedAmount;

          ledger.balances.total =
            Number(ledger.balances.total || 0) +
            acceptedAmount;
        }

        added++;
      }

      ledger.updatedAt = new Date().toISOString();

      // Keep the file manageable.
      if (ledger.transactions.length > 10000) {
        ledger.transactions =
          ledger.transactions.slice(-10000);
      }

      try {
        await writeJSON(
          file,
          ledger,
          result.sha
        );

        return sendLedger(
          res,
          ledger,
          pkg,
          added
        );

      } catch (error) {
        if (error.status === 409 && attempt < 3) {
          continue;
        }

        throw error;
      }
    }

    throw new Error(
      "Unable to save earnings. Please retry."
    );

  } catch (error) {
    console.error(
      "Liora earnings API error:",
      error
    );

    return res.status(500).json({
      ok: false,
      message: "Unable to process earnings."
    });
  }
};
