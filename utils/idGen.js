import * as dbc from "../db/dbController.js";

/**
 * Generates one unused ID for a record of the given type.
 * @param {string} type - Record type.
 * @returns {Promise<string>}
 */
export async function generateId(type) {
  return (await generateIds(type, 1))[0];
}

/**
 * Generates several different unused IDs for records of the given type, checking them all at once.
 * @param {string} type - Record type.
 * @param {number} count - How many IDs to generate.
 * @returns {Promise<string[]>}
 */
export async function generateIds(type, count) {
  const typeToLetterMap = {
    event: "E",
    user: "U",
    booking: "B",
    space: "S",
    category: "C",
    passwordReset: "R",
    magicLink: "M",
  };

  const typeToTableMap = {
    event: "events",
    user: "users",
    booking: "bookings",
    space: "spaces",
    category: "categories",
    passwordReset: "passwordresets",
    magicLink: "magiclinks",
  };

  const letter = typeToLetterMap[type];
  if (!letter) {
    throw new Error(`Invalid type: ${type}`);
  }

  const ids = new Set();
  while (ids.size < count) {
    const candidates = new Set();
    while (ids.size + candidates.size < count) {
      const candidate = generateCombination(letter);
      if (!ids.has(candidate)) candidates.add(candidate);
    }
    const taken = await dbc.dbGetExistingIds(typeToTableMap[type], [...candidates]);
    candidates.forEach((candidate) => {
      if (!taken.has(candidate)) ids.add(candidate);
    });
  }

  return [...ids];
}

function generateCombination(letter) {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const numbers = "0123456789";

  const randomLetters = Array.from({ length: 2 }, () => letters[Math.floor(Math.random() * letters.length)]).join("");
  const randomNumbers = Array.from({ length: 2 }, () => numbers[Math.floor(Math.random() * numbers.length)]).join("");

  const combined = `${randomLetters}${randomNumbers}`
    .split("")
    .sort(() => Math.random() - 0.5)
    .join("");

  return `${letter}${combined}`;
}
