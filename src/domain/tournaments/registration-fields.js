const { ValidationError } = require("../../http/io");

const fieldTypes = new Set(["text", "textarea", "select", "checkbox"]);

function plainText(value, label, maxLength) {
  if (typeof value !== "string" || /[\u0000\p{Cs}]/u.test(value)) {
    throw new ValidationError('Enter valid text for ' + label);
  }
  const text = value.trim();
  if (text.length > maxLength) throw new ValidationError(label + ' is too long');
  return text;
}

function normalizeRegistrationFields(fields) {
  if (!Array.isArray(fields) || fields.length > 24) {
    throw new ValidationError("Choose up to 24 registration fields");
  }
  const ids = new Set();
  return fields.map(field => {
    if (!field || typeof field !== "object" || !fieldTypes.has(field.type)) {
      throw new ValidationError("Choose a supported registration field type");
    }
    const { id, type, visible = true, required = false } = field;
    if (typeof id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id)
      || id in Object.prototype || id === "prototype" || ids.has(id)) {
      throw new ValidationError("Each registration field needs a unique valid ID");
    }
    ids.add(id);
    if (typeof visible !== "boolean" || typeof required !== "boolean") {
      throw new ValidationError("Use true or false for registration field visibility and requirement");
    }
    const title = plainText(field.title, "Registration field title", 120);
    if (!title) throw new ValidationError("Enter a registration field title");
    const hint = plainText(field.hint ?? "", "Registration field hint", 500);
    let choices = [];
    if (type === "select") {
      if (!Array.isArray(field.choices) || !field.choices.length || field.choices.length > 40) {
        throw new ValidationError("Enter between 1 and 40 registration field choices");
      }
      choices = field.choices.map(choice => plainText(choice, "Registration field choice", 120));
      if (choices.includes("") || new Set(choices).size !== choices.length) {
        throw new ValidationError("Registration field choices must be nonempty and unique");
      }
    }
    return { id, title, hint, type, choices, visible, required };
  });
}

function registrationAnswerSnapshot(fields, answers = {}) {
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
    throw new ValidationError("Send registration answers as an object");
  }
  const visibleFields = fields.filter(field => field.visible);
  const ids = new Set(visibleFields.map(field => field.id));
  if (Object.keys(answers).some(id => !ids.has(id))) {
    throw new ValidationError("The registration form changed. Reload it before registering.");
  }
  const snapshot = [];
  for (const field of visibleFields) {
    const { id, title, type, required } = field;
    let value = Object.hasOwn(answers, id) ? answers[id] : undefined;
    if (value !== undefined) {
      if (type === "checkbox") {
        if (typeof value !== "boolean") throw new ValidationError("Use true or false for " + title);
      } else {
        value = plainText(value, title, type === "textarea" ? 4000 : 500);
        if (type === "select" && value && !field.choices.includes(value)) {
          throw new ValidationError("Choose a listed option for " + title);
        }
      }
    }
    if (required && !value) throw new ValidationError("Complete the required field: " + title);
    if (value !== undefined && value !== "") snapshot.push({ id, title, value });
  }
  return snapshot;
}

module.exports = { normalizeRegistrationFields, registrationAnswerSnapshot };
