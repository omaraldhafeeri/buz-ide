import { describe, it, expect } from "vitest";
import { detectFileIconKey } from "./FileTypeIcon";
import {
  hasExplicitExtension,
  resolveFinalFileName,
  filterFileTypes,
  normalizeCustomExt,
  NEW_FILE_TYPES,
} from "./NewFilePalette";

describe("NewFilePalette helpers", () => {
  it("detects explicit extensions accurately", () => {
    expect(hasExplicitExtension("main.java")).toBe(true);
    expect(hasExplicitExtension("src/app.c")).toBe(true);
    expect(hasExplicitExtension("notes.md")).toBe(true);
    expect(hasExplicitExtension("main")).toBe(false);
    expect(hasExplicitExtension(".gitignore")).toBe(false);
    expect(hasExplicitExtension("folder.v1/main")).toBe(false);
  });

  it("filters matching and similar file types like a search box", () => {
    const jMatches = filterFileTypes("main.j").map((t) => t.id);
    expect(jMatches).toEqual(["java", "js", "json"]);

    const cMatches = filterFileTypes("app.c").map((t) => t.id);
    expect(cMatches[0]).toBe("c");
    expect(cMatches).toContain("cpp");
    expect(cMatches).toContain("css");
    expect(cMatches).not.toContain("python");

    const pyMatches = filterFileTypes("py").map((t) => t.id);
    expect(pyMatches).toEqual(["python"]);

    // Non-language filename keeps full list so user can pick any type
    expect(filterFileTypes("calculator").length).toBe(NEW_FILE_TYPES.length);
  });

  it("supports custom extension normalization and filename resolution", () => {
    expect(normalizeCustomExt("sql")).toBe(".sql");
    expect(normalizeCustomExt(".env")).toBe(".env");
    expect(normalizeCustomExt("  ..yaml ")).toBe(".yaml");

    expect(resolveFinalFileName("main", ".java")).toBe("main.java");
    expect(resolveFinalFileName("main.j", ".js")).toBe("main.js");
    expect(resolveFinalFileName("schema", "sql", true)).toBe("schema.sql");
    expect(resolveFinalFileName("src/hello", ".c")).toBe("src/hello.c");
    expect(resolveFinalFileName("   ", ".py")).toBe("");
  });
});

describe("FileTypeIcon detection", () => {
  it("maps filenames and extensions to expected icon keys", () => {
    expect(detectFileIconKey("Main.java")).toBe("java");
    expect(detectFileIconKey("app.c")).toBe("c");
    expect(detectFileIconKey("engine.cpp")).toBe("cpp");
    expect(detectFileIconKey("script.py")).toBe("python");
    expect(detectFileIconKey("PLAN.md")).toBe("md");
    expect(detectFileIconKey("schema.sql")).toBe("sql");
    expect(detectFileIconKey(".gitignore")).toBe("git");
    expect(detectFileIconKey("unknown.xyz")).toBe("default");
  });
});
