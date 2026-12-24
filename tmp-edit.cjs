const fs = require('fs');
function edit(p, pairs) {
  let s = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  for (const [a, b] of pairs) { if (!s.includes(a)) throw new Error(`nf ${p}: ${a.slice(0, 70)}`); s = s.replace(a, b); }
  fs.writeFileSync(p, s);
}
edit('src/domain/emoji.ts', [[
  "/** Último \"carácter\" visível",
  `/**
 * Como suggestEmoji, mas nunca devolve um emoji que já está em uso (used): se o sugerido já existe noutra
 * categoria, ou o nome não sugere nenhum, escolhe o primeiro livre da lista. Só devolve null se já estiverem todos usados.
 */
export function suggestUniqueEmoji(name: string, used: string[]): string | null {
  const taken = new Set(used);
  const s = suggestEmoji(name);
  if (s && !taken.has(s)) return s;
  return EMOJI_CHOICES.find((e) => e !== '🏷' && !taken.has(e)) ?? null;
}
/** Último "carácter" visível`]]);
edit('src/ui/CategoriesScreen.tsx', [
  ["import { EMOJI_CHOICES, lastGrapheme, suggestEmoji } from '../domain/emoji';", "import { EMOJI_CHOICES, lastGrapheme, suggestUniqueEmoji } from '../domain/emoji';"],
  ["  const auto = !iconTouched ? suggestEmoji(name) : null;", "  // Por defeito, cada categoria tem um ícone que mais nenhuma usa.\n  const auto = !iconTouched ? suggestUniqueEmoji(name, categories.filter((c) => c.id !== init?.id).map((c) => c.icon)) : null;"],
]);
edit('src/ui/ValidationWindow.tsx', [
  ["import { suggestEmoji } from '../domain/emoji';", "import { suggestUniqueEmoji } from '../domain/emoji';"],
  ["      let colorIdx = cats.filter((c) => !c.parentId).length;", "      let colorIdx = cats.filter((c) => !c.parentId).length;\n      const iconFor = (name: string, fallback: string) => suggestUniqueEmoji(name, cats.map((c) => c.icon)) ?? fallback;"],
  ["icon: suggestEmoji(m.name) ?? '🏷',", "icon: iconFor(m.name, '🏷'),"],
  ["icon: suggestEmoji(m.sub) ?? top.icon,", "icon: iconFor(m.sub, top.icon),"],
]);
console.log('ok');