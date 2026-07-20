import { describe, it, expect } from "vitest";
import { validateAgainstSchema } from "../validateRequest";

describe("validateAgainstSchema", () => {
  describe("type checks", () => {
    it("accepts matching types", () => {
      const errors = validateAgainstSchema("hello", { type: "string" });
      expect(errors).toHaveLength(0);
    });

    it("rejects mismatched types", () => {
      const errors = validateAgainstSchema(42, { type: "string" });
      expect(errors).toHaveLength(1);
      expect(errors[0].message).toContain("Expected type");
    });

    it("accepts nullable null", () => {
      const errors = validateAgainstSchema(null, { type: "string", nullable: true });
      expect(errors).toHaveLength(0);
    });

    it("accepts union types", () => {
      const errors = validateAgainstSchema(42, { type: ["string", "number"] });
      expect(errors).toHaveLength(0);
    });
  });

  describe("string constraints", () => {
    it("checks minLength", () => {
      const errors = validateAgainstSchema("ab", { type: "string", minLength: 3 });
      expect(errors).toHaveLength(1);
      expect(errors[0].message).toContain("at least 3");
    });

    it("checks maxLength", () => {
      const errors = validateAgainstSchema("abcde", { type: "string", maxLength: 3 });
      expect(errors).toHaveLength(1);
      expect(errors[0].message).toContain("at most 3");
    });

    it("checks enum", () => {
      const errors = validateAgainstSchema("invalid", {
        type: "string",
        enum: ["public", "private"],
      });
      expect(errors).toHaveLength(1);
      expect(errors[0].message).toContain("public, private");
    });

    it("checks pattern", () => {
      const errors = validateAgainstSchema("abc", {
        type: "string",
        pattern: "^[A-Z]{3}$",
      });
      expect(errors).toHaveLength(1);
    });

    it("validates format: uri", () => {
      const errors = validateAgainstSchema("not-a-url", {
        type: "string",
        format: "uri",
      });
      expect(errors).toHaveLength(1);
    });

    it("validates format: email", () => {
      const valid = validateAgainstSchema("user@example.com", {
        type: "string",
        format: "email",
      });
      expect(valid).toHaveLength(0);

      const invalid = validateAgainstSchema("not-an-email", {
        type: "string",
        format: "email",
      });
      expect(invalid).toHaveLength(1);
    });

    it("validates format: date-time", () => {
      const valid = validateAgainstSchema("2024-06-15T10:30:00.000Z", {
        type: "string",
        format: "date-time",
      });
      expect(valid).toHaveLength(0);

      const invalid = validateAgainstSchema("not-a-date", {
        type: "string",
        format: "date-time",
      });
      expect(invalid).toHaveLength(1);
    });
  });

  describe("number constraints", () => {
    it("checks minimum", () => {
      const errors = validateAgainstSchema(5, { type: "number", minimum: 10 });
      expect(errors).toHaveLength(1);
    });

    it("checks maximum", () => {
      const errors = validateAgainstSchema(100, { type: "number", maximum: 50 });
      expect(errors).toHaveLength(1);
    });

    it("checks integer type", () => {
      const errors = validateAgainstSchema(3.14, { type: "integer" });
      expect(errors).toHaveLength(1);
    });

    it("accepts valid integers", () => {
      const errors = validateAgainstSchema(42, { type: "integer" });
      expect(errors).toHaveLength(0);
    });
  });

  describe("array constraints", () => {
    it("checks minItems", () => {
      const errors = validateAgainstSchema([1], {
        type: "array",
        minItems: 3,
      });
      expect(errors).toHaveLength(1);
    });

    it("checks maxItems", () => {
      const errors = validateAgainstSchema([1, 2, 3, 4], {
        type: "array",
        maxItems: 3,
      });
      expect(errors).toHaveLength(1);
    });

    it("validates item schemas", () => {
      const errors = validateAgainstSchema([1, "two", 3], {
        type: "array",
        items: { type: "number" },
      });
      expect(errors).toHaveLength(1);
      expect(errors[0].path).toBe("$[1]");
    });
  });

  describe("object constraints", () => {
    it("checks required fields", () => {
      const errors = validateAgainstSchema(
        { title: "Hello" },
        {
          type: "object",
          required: ["title", "price"],
          properties: {
            title: { type: "string" },
            price: { type: "number" },
          },
        }
      );
      expect(errors).toHaveLength(1);
      expect(errors[0].path).toBe("$.price");
    });

    it("validates nested property schemas", () => {
      const errors = validateAgainstSchema(
        { profile: { name: 42 } },
        {
          type: "object",
          properties: {
            profile: {
              type: "object",
              properties: {
                name: { type: "string" },
              },
            },
          },
        }
      );
      expect(errors).toHaveLength(1);
      expect(errors[0].path).toContain("profile.name");
    });

    it("rejects additional properties when disabled", () => {
      const errors = validateAgainstSchema(
        { title: "Hello", extraField: "bad" },
        {
          type: "object",
          additionalProperties: false,
          properties: {
            title: { type: "string" },
          },
        }
      );
      expect(errors).toHaveLength(1);
      expect(errors[0].message).toContain("Unexpected");
    });
  });
});
