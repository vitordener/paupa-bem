import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";
const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });
const eslintConfig = [
  { ignores: ["node_modules/**", ".next/**", "out/**", "next-env.d.ts", "supabase/functions/**", "public/ocr/**"] },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
];
export default eslintConfig;
