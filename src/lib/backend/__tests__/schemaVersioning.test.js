import { describe, it, expect, beforeEach } from "vitest";
import {
  registerUpcast,
  upcast,
  stampSchemaVersion,
  currentVersion,
} from "../schemaVersioning";

// Fresh registry per test (we rely on the module's global registry;
// resetting it requires re-import. In practice these tests run in
// isolation thanks to vitest's module cache.)
const modPath = "../schemaVersioning";

describe("schemaVersioning", () => {
  beforeEach(() => {
    // Clear the module registry via vitest reset
    vi.resetModules();
  });

  describe("registerUpcast", () => {
    it("registers an upcast function", async () => {
      const mod = await import(modPath);
      const payload = { schemaVersion: 1, name: "old" };

      mod.registerUpcast("workflow.test", 1, 2, (p) => ({
        ...p,
        name: p.name.toUpperCase(),
      }));

      const result = mod.upcast("workflow.test", payload);
      expect(result.name).toBe("OLD");
      expect(result.schemaVersion).toBe(2);
    });

    it("throws on duplicate registration", async () => {
      const mod = await import(modPath);
      mod.registerUpcast("workflow.dup", 1, 2, (p) => p);
      expect(() => mod.registerUpcast("workflow.dup", 1, 2, (p) => p)).toThrow();
    });
  });

  describe("upcast", () => {
    it("returns payload unchanged when version is current", async () => {
      const mod = await import(modPath);
      const payload = { schemaVersion: mod.currentVersion("workflow.noop"), foo: "bar" };
      const result = mod.upcast("workflow.noop", payload);
      expect(result.foo).toBe("bar");
      expect(result.schemaVersion).toBe(mod.currentVersion("workflow.noop"));
    });

    it("chains multiple upcasts sequentially", async () => {
      const mod = await import(modPath);

      mod.registerUpcast("workflow.chain", 1, 2, (p) => ({
        ...p,
        step1: true,
      }));
      mod.registerUpcast("workflow.chain", 2, 3, (p) => ({
        ...p,
        step2: true,
      }));

      const result = mod.upcast("workflow.chain", { schemaVersion: 1 });
      expect(result.step1).toBe(true);
      expect(result.step2).toBe(true);
      expect(result.schemaVersion).toBe(3);
    });

    it("handles missing schemaVersion as version 1", async () => {
      const mod = await import(modPath);

      mod.registerUpcast("workflow.missing", 1, 2, (p) => ({
        ...p,
        upcasted: true,
      }));

      const result = mod.upcast("workflow.missing", { foo: "bar" });
      expect(result.upcasted).toBe(true);
    });
  });

  describe("stampSchemaVersion", () => {
    it("stamps the current version on a new payload", async () => {
      const mod = await import(modPath);
      const stamped = mod.stampSchemaVersion("workflow.stamped", {
        foo: "bar",
      });
      expect(stamped.foo).toBe("bar");
      expect(stamped.schemaVersion).toBe(mod.currentVersion("workflow.stamped"));
    });
  });

  describe("currentVersion", () => {
    it("returns 1 when no upcasts are registered", async () => {
      const mod = await import(modPath);
      expect(mod.currentVersion("workflow.unregistered")).toBe(1);
    });

    it("returns the highest to version registered", async () => {
      const mod = await import(modPath);
      mod.registerUpcast("workflow.vcheck", 1, 2, (p) => p);
      mod.registerUpcast("workflow.vcheck", 2, 5, (p) => p);
      expect(mod.currentVersion("workflow.vcheck")).toBe(5);
    });
  });
});
