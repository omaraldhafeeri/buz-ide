import {
  Completion,
  CompletionContext,
  CompletionResult,
  snippetCompletion,
} from "@codemirror/autocomplete";
import { jsonParseLinter } from "@codemirror/lang-json";
import { linter } from "@codemirror/lint";
import { EditorState, Extension } from "@codemirror/state";

const RUST_COMPLETIONS: Completion[] = [
  snippetCompletion("fn ${name}(${params}) -> ${ReturnType} {\n  ${}\n}", {
    label: "fn",
    type: "keyword",
    detail: "function",
  }),
  snippetCompletion("pub fn ${name}(${params}) {\n  ${}\n}", {
    label: "pub fn",
    type: "keyword",
    detail: "public function",
  }),
  snippetCompletion("struct ${Name} {\n  ${field}: ${Type},\n}", {
    label: "struct",
    type: "keyword",
    detail: "struct definition",
  }),
  snippetCompletion("enum ${Name} {\n  ${Variant},\n}", {
    label: "enum",
    type: "keyword",
    detail: "enum definition",
  }),
  snippetCompletion("impl ${Name} {\n  ${}\n}", {
    label: "impl",
    type: "keyword",
    detail: "impl block",
  }),
  snippetCompletion("match ${expr} {\n  ${pattern} => ${},\n  _ => {},\n}", {
    label: "match",
    type: "keyword",
    detail: "match expression",
  }),
  snippetCompletion("println!(\"${}\");", {
    label: "println!",
    type: "function",
    detail: "macro",
  }),
  snippetCompletion("format!(\"${}\")", {
    label: "format!",
    type: "function",
    detail: "macro",
  }),
  snippetCompletion("let mut ${name} = ${value};", {
    label: "let mut",
    type: "keyword",
    detail: "mutable binding",
  }),
  ...[
    "let", "mut", "const", "static", "pub", "use", "mod", "crate", "super",
    "self", "Self", "trait", "where", "async", "await", "move", "return",
    "if", "else", "for", "in", "while", "loop", "break", "continue",
    "Option", "Some", "None", "Result", "Ok", "Err", "String", "Vec", "HashMap", "Arc", "Mutex",
  ].map((kw): Completion => ({ label: kw, type: kw[0] === kw[0].toUpperCase() ? "type" : "keyword" })),
];

const JAVA_COMPLETIONS: Completion[] = [
  snippetCompletion("public class ${ClassName} {\n  ${}\n}", {
    label: "public class",
    type: "keyword",
    detail: "class declaration",
  }),
  snippetCompletion("public static void main(String[] args) {\n  ${}\n}", {
    label: "psvm",
    type: "snippet",
    detail: "main method",
  }),
  snippetCompletion("System.out.println(${});", {
    label: "sout",
    type: "snippet",
    detail: "System.out.println",
  }),
  snippetCompletion("for (int ${i} = 0; ${i} < ${n}; ${i}++) {\n  ${}\n}", {
    label: "fori",
    type: "snippet",
    detail: "indexed for loop",
  }),
  snippetCompletion("try {\n  ${}\n} catch (Exception ${e}) {\n  ${e}.printStackTrace();\n}", {
    label: "try",
    type: "keyword",
    detail: "try/catch block",
  }),
  ...[
    "public", "private", "protected", "static", "final", "abstract", "class",
    "interface", "extends", "implements", "new", "return", "void", "boolean",
    "int", "long", "double", "float", "char", "String", "System", "List",
    "ArrayList", "Map", "HashMap", "if", "else", "switch", "case", "while",
    "for", "break", "continue", "import", "package", "this", "super", "null", "true", "false",
  ].map((kw): Completion => ({ label: kw, type: kw[0] === kw[0].toUpperCase() ? "class" : "keyword" })),
];

const CPP_COMPLETIONS: Completion[] = [
  snippetCompletion("#include <${iostream}>", {
    label: "#include",
    type: "keyword",
    detail: "header include",
  }),
  snippetCompletion("int main(int argc, char* argv[]) {\n  ${}\n  return 0;\n}", {
    label: "main",
    type: "snippet",
    detail: "main entry point",
  }),
  snippetCompletion("std::cout << ${} << std::endl;", {
    label: "cout",
    type: "snippet",
    detail: "std::cout",
  }),
  snippetCompletion("for (size_t ${i} = 0; ${i} < ${n}; ++${i}) {\n  ${}\n}", {
    label: "for",
    type: "keyword",
    detail: "for loop",
  }),
  ...[
    "auto", "const", "constexpr", "static", "struct", "class", "enum", "namespace",
    "template", "typename", "using", "public", "private", "protected", "virtual",
    "override", "return", "nullptr", "sizeof", "void", "int", "double", "bool",
    "char", "size_t", "std::string", "std::vector", "std::map", "std::unique_ptr",
    "if", "else", "switch", "case", "while", "break", "continue", "true", "false",
  ].map((kw): Completion => ({ label: kw, type: kw.startsWith("std::") ? "type" : "keyword" })),
];

const PYTHON_EXTRA_COMPLETIONS: Completion[] = [
  snippetCompletion("def ${name}(${params}):\n    ${pass}", {
    label: "def",
    type: "keyword",
    detail: "function",
  }),
  snippetCompletion("class ${Name}:\n    def __init__(self${params}):\n        ${pass}", {
    label: "class",
    type: "keyword",
    detail: "class",
  }),
  snippetCompletion("if __name__ == \"__main__\":\n    ${main()}", {
    label: "ifmain",
    type: "snippet",
    detail: "script entrypoint",
  }),
];

const CSS_EXTRA_COMPLETIONS: Completion[] = [
  "display", "flex-direction", "justify-content", "align-items", "gap",
  "grid-template-columns", "grid-template-rows", "place-items",
  "position", "top", "right", "bottom", "left", "z-index",
  "width", "height", "min-width", "max-width", "min-height", "max-height",
  "margin", "padding", "box-sizing", "overflow", "overflow-x", "overflow-y",
  "background", "background-color", "color", "font-family", "font-size",
  "font-weight", "line-height", "text-align", "border", "border-radius",
  "box-shadow", "opacity", "cursor", "transition", "transform", "animation",
].map((prop): Completion => ({ label: prop, type: "property", boost: -5 }));

function getStaticCompletionsForFile(fileName: string): Completion[] {
  const lower = fileName.toLowerCase();
  const dotIdx = lower.lastIndexOf(".");
  const ext = dotIdx >= 0 ? lower.slice(dotIdx) : "";
  switch (ext) {
    case ".rs":
      return RUST_COMPLETIONS;
    case ".java":
      return JAVA_COMPLETIONS;
    case ".c":
    case ".h":
    case ".cpp":
    case ".cc":
    case ".cxx":
    case ".hpp":
      return CPP_COMPLETIONS;
    case ".py":
      return PYTHON_EXTRA_COMPLETIONS;
    case ".css":
      return CSS_EXTRA_COMPLETIONS;
    default:
      return [];
  }
}

/**
 * Extracts unique identifiers already present in the current document so
 * local variables/functions autocomplete immediately even with no LSP server.
 */
function collectDocumentIdentifiers(
  context: CompletionContext,
  currentWord: string
): Completion[] {
  const text = context.state.doc.toString();
  if (text.length > 150_000) return [];
  const seen = new Set<string>();
  const regex = /\b[A-Za-z_][A-Za-z0-9_]{2,}\b/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const token = match[0];
    if (token !== currentWord) {
      seen.add(token);
      if (seen.size >= 120) break;
    }
  }
  return Array.from(seen).map((label) => ({
    label,
    type: "variable",
    boost: -20,
  }));
}

export function createSyntaxCompletionExtensions(fileName: string): Extension[] {
  const staticItems = getStaticCompletionsForFile(fileName);
  const lower = fileName.toLowerCase();

  const matchPattern = lower.endsWith(".css")
    ? /[\w-]+/
    : /\.(c|h|cpp|cc|cxx|hpp)$/.test(lower)
      ? /[#\w:]+/
      : lower.endsWith(".rs")
        ? /[\w!]+/
        : /[#\w$]+/;

  const validPattern = lower.endsWith(".css")
    ? /^[\w-]*$/
    : /\.(c|h|cpp|cc|cxx|hpp)$/.test(lower)
      ? /^[#\w:]*$/
      : lower.endsWith(".rs")
        ? /^[\w!]*$/
        : /^[#\w$]*$/;

  const syntaxSource = (context: CompletionContext): CompletionResult | null => {
    const word = context.matchBefore(matchPattern);
    if (!word || (word.from === word.to && !context.explicit)) return null;

    const staticLabels = new Set(staticItems.map((i) => i.label));
    const localIds = collectDocumentIdentifiers(context, word.text).filter(
      (i) => !staticLabels.has(i.label)
    );
    const options = [...staticItems, ...localIds];
    if (options.length === 0) return null;

    return {
      from: word.from,
      options,
      validFor: validPattern,
    };
  };

  const exts: Extension[] = [
    EditorState.languageData.of(() => [{ autocomplete: syntaxSource }]),
  ];

  // Built-in instant JSON syntax linter (red squiggles even with no LSP server)
  if (lower.endsWith(".json")) {
    exts.push(linter(jsonParseLinter()));
  }

  return exts;
}
