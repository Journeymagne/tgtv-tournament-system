const { ValidationError } = require("../../http/io");

// Store an absolute instant; browsers convert the organizer's local date/time.
function normalizeDeadline(value, subject) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new ValidationError({
      Registration: "Registration deadline must be a date and time with a timezone",
      Faction: "Faction deadline must be a date and time with a timezone",
      Round: "Round deadline must be a date and time with a timezone"
    }[subject]);
  }
  const invalid = { Registration: "Invalid registration deadline", Faction: "Invalid faction deadline", Round: "Invalid round deadline" }[subject];
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new ValidationError(invalid);
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  const calendarDate = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (calendarDate.getUTCFullYear() !== year || calendarDate.getUTCMonth() + 1 !== month || calendarDate.getUTCDate() !== day) {
    throw new ValidationError(invalid);
  }
  return date.toISOString();
}

function normalizeRoundDeadline(value) {
  return normalizeDeadline(value, "Round");
}

function roundDeadlinePatch(tournament, body) {
  if (!Object.hasOwn(body, "endsAt")) return {};
  if (tournament.venueMode !== "tts") throw new ValidationError("Round deadlines are available for TTS tournaments");
  return { endsAt: normalizeRoundDeadline(body.endsAt) };
}

module.exports = { normalizeDeadline, normalizeRoundDeadline, roundDeadlinePatch };
