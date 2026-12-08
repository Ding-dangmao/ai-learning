import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "archive"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
      "@typescript-eslint/no-unused-vars": "off",
      // 存量代码大量使用 any 与 @ts-nocheck，先降级为警告，避免 lint 永远无法通过；
      // 新代码请避免新增 any。
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/ban-ts-comment": "warn",
      // shadcn 组件里大量 `interface X extends Y {}` 的写法，保留允许
      "@typescript-eslint/no-empty-object-type": [
        "error",
        { allowInterfaces: "with-single-extends" },
      ],
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "react-icons", message: "Icons are banned in this codebase." },
            { name: "@heroicons/react", message: "Icons are banned in this codebase." },
            { name: "@mui/icons-material", message: "Icons are banned in this codebase." },
            { name: "@tabler/icons-react", message: "Icons are banned in this codebase." },
            { name: "@radix-ui/react-icons", message: "Icons are banned in this codebase." }
          ],
          // lucide-react 是本项目指定的图标库（见 CLAUDE.md），不要加入禁用列表。
          patterns: [
            "react-icons/*",
            "@heroicons/*",
            "@mui/icons-material/*",
            "@tabler/icons-*",
            "@radix-ui/react-icons/*"
          ]
        }
      ],
    },
  }
);
