// Gera app/dark.css a partir de app/globals.css: cada cor clara vira a sua versão escura.
// Rode depois de mudar cores no globals.css:  npm run dark-css
import fs from "node:fs";
import postcss from "postcss";

const SRC = new URL("../app/globals.css", import.meta.url);
const OUT = new URL("../app/dark.css", import.meta.url);
const PREFIX = 'html[data-theme="dark"]';

// Partes que já são escuras no tema claro (cartão de saldo, fundo das janelas): ficam iguais.
const KEEP_SELECTOR = /\.balance-card|\.modal-backdrop|\.receipt-viewer\b(?!-)|\.accumulated|\.big-number\.negative/;
// Sombras continuam escuras.
const KEEP_PROP = /shadow/;

// --- sRGB <-> OKLab ---
const toLin = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGam = c => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
function rgbToOklab([r, g, b]) {
  [r, g, b] = [r, g, b].map(v => toLin(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function oklabToRgb([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return rgb.map(v => Math.round(Math.min(1, Math.max(0, toGam(v))) * 255));
}

// Curva de claridade: branco vira o fundo escuro, texto escuro vira texto claro.
const CURVE = [[0, 0.97], [0.2, 0.95], [0.3, 0.9], [0.4, 0.84], [0.5, 0.78], [0.6, 0.72], [0.7, 0.6], [0.8, 0.45], [0.9, 0.34], [0.95, 0.29], [1, 0.235]];
function mapL(L) {
  for (let i = 1; i < CURVE.length; i++) {
    const [x0, y0] = CURVE[i - 1], [x1, y1] = CURVE[i];
    if (L <= x1) return y0 + ((L - x0) / (x1 - x0)) * (y1 - y0);
  }
  return CURVE.at(-1)[1];
}

const hex2 = n => n.toString(16).padStart(2, "0");
function darkHex(hex) {
  let h = hex.slice(1);
  if (h.length <= 4) h = [...h].map(c => c + c).join("");
  const rgb = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
  const alpha = h.slice(6);
  const [L, a, b] = rgbToOklab(rgb);
  const L2 = mapL(L);
  // Tons pastel (fundos claros) viram superfícies escuras levemente tingidas.
  const k = L > 0.85 ? 0.9 : 1;
  return "#" + oklabToRgb([L2, a * k, b * k]).map(hex2).join("") + alpha;
}

const css = fs.readFileSync(SRC, "utf8");
const root = postcss.parse(css);
const out = postcss.root();
let count = 0;

root.walkRules(rule => {
  const decls = [];
  rule.walkDecls(d => {
    // Cores com var() também são repetidas, para não perder a disputa de especificidade
    // para outra regra escura (ex.: .chip escuro vencendo .chip-active).
    if (!/#[0-9a-fA-F]{3,8}\b|var\(--/.test(d.value) || KEEP_PROP.test(d.prop) || (d.prop.startsWith("--") && !/#[0-9a-fA-F]{3,8}\b/.test(d.value))) return;
    const keep = KEEP_SELECTOR.test(rule.selector);
    decls.push(postcss.decl({ prop: d.prop, value: keep ? d.value : d.value.replace(/#[0-9a-fA-F]{3,8}\b/g, darkHex), important: d.important }));
  });
  if (!decls.length) return;
  const selector = rule.selectors.map(s => (s.trim() === ":root" || s.trim() === "html" ? PREFIX : `${PREFIX} ${s}`)).join(",");
  const r = postcss.rule({ selector });
  decls.forEach(d => r.append(d));
  // Mantém o mesmo @media da regra original.
  let target = out;
  if (rule.parent.type === "atrule") {
    const at = postcss.atRule({ name: rule.parent.name, params: rule.parent.params });
    out.append(at);
    target = at;
  }
  target.append(r);
  count++;
});

const header = "/* GERADO por scripts/gen-dark-css.mjs a partir do globals.css. Não edite à mão: rode `npm run dark-css`. */\n";
// O fundo da página fica mais escuro que os cartões (no escuro, o que está "por cima" é mais claro).
const extra = `${PREFIX}{color-scheme:dark}\n`;
const tail = `${PREFIX}{--bg:#121413}\n`;
fs.writeFileSync(OUT, header + extra + out.toString().replace(/\n\s*\n/g, "\n") + "\n" + tail);
console.log(`dark.css: ${count} regras`);
