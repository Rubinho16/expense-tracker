/**
 * Emoji sugerido a partir do nome da categoria (português e inglês). Lista simples e editável:
 * as entradas mais específicas vêm primeiro. Palavras com 3 letras ou menos têm de bater por inteiro.
 */
const RULES: [string[], string][] = [
  [['compras de casa', 'supermercado', 'mercearia', 'hipermercado', 'grocer', 'mercadona', 'continente', 'pingo doce', 'lidl', 'aldi'], '🛒'],
  [['restaurante', 'restaurant', 'jantar', 'almoco', 'refeic', 'comida', 'food', 'takeaway', 'take away', 'delivery'], '🍽️'],
  [['pastelaria', 'padaria', 'bakery', 'pequeno-almoco', 'pequeno almoco', 'breakfast'], '🥐'],
  [['cafe', 'coffee', 'cafes'], '☕'],
  [['bar', 'bares', 'bebida', 'drinks', 'cerveja', 'beer', 'vinho', 'wine', 'copos', 'noitada'], '🍺'],
  [['pizza', 'hamburg', 'burger', 'fast food', 'fast-food'], '🍕'],
  [['renda', 'rent', 'aluguer', 'hipoteca', 'mortgage', 'condominio'], '🔑'],
  [['eletricidade', 'electricidade', 'electricity', 'luz', 'energia', 'energy'], '💡'],
  [['agua', 'water'], '💧'],
  [['combustivel', 'gasolina', 'gasoleo', 'diesel', 'fuel', 'petrol', 'gas station', 'bomba'], '⛽'],
  [['gas'], '🔥'],
  [['internet', 'wifi', 'fibra', 'broadband'], '🌐'],
  [['telemovel', 'telefone', 'phone', 'mobile', 'telecom', 'tarifario'], '📱'],
  [['mobiliario', 'moveis', 'furniture', 'decoracao', 'decor', 'ikea'], '🛋️'],
  [['bricolage', 'obras', 'diy', 'reparac', 'manutenc', 'repair', 'ferramenta'], '🛠️'],
  [['limpeza', 'cleaning', 'detergente'], '🧹'],
  [['lavandaria', 'laundry'], '🧺'],
  [['jardim', 'garden', 'plantas', 'plants'], '🌱'],
  [['casa', 'home', 'habitacao', 'housing', 'house', 'lar'], '🏠'],
  [['uber', 'taxi', 'bolt', 'cabify'], '🚕'],
  [['autocarro', 'bus'], '🚌'],
  [['metro', 'comboio', 'train', 'cp ', 'renfe'], '🚆'],
  [['estacionamento', 'parking', 'parque'], '🅿️'],
  [['portagem', 'portagens', 'toll', 'via verde'], '🛣️'],
  [['carro', 'car', 'auto', 'automovel', 'oficina', 'mecanico'], '🚗'],
  [['bicicleta', 'bike', 'trotinete', 'scooter'], '🚲'],
  [['transporte', 'transport', 'mobilidade', 'deslocac', 'commute'], '🚆'],
  [['hotel', 'alojamento', 'airbnb', 'hostel', 'accommodation'], '🏨'],
  [['aviao', 'voo', 'voos', 'flight', 'viagem', 'viagens', 'travel', 'ferias', 'holiday', 'vacation', 'turismo'], '✈️'],
  [['farmacia', 'pharmacy', 'medicamento', 'medicine', 'remedio'], '💊'],
  [['dentista', 'dentist'], '🦷'],
  [['saude', 'health', 'medico', 'doctor', 'hospital', 'clinica', 'consulta', 'analises'], '🩺'],
  [['ginasio', 'gym', 'desporto', 'sport', 'fitness', 'treino', 'padel', 'futebol', 'yoga'], '🏋️'],
  [['cinema', 'filme', 'movie', 'teatro', 'theatre', 'theater'], '🎬'],
  [['musica', 'music', 'concerto', 'concert', 'festival'], '🎵'],
  [['jogo', 'game', 'gaming', 'playstation', 'xbox', 'nintendo'], '🎮'],
  [['livro', 'book', 'livraria', 'leitura'], '📚'],
  [['subscric', 'subscription', 'assinatura', 'streaming', 'netflix', 'spotify', 'hbo', 'disney', 'prime'], '📺'],
  [['lazer', 'leisure', 'entretenimento', 'entertainment', 'divers', 'fun', 'saidas', 'hobbies', 'hobby'], '🎉'],
  [['educac', 'education', 'escola', 'school', 'curso', 'course', 'universidade', 'faculdade', 'propinas', 'formacao'], '🎓'],
  [['sapato', 'shoe', 'calcado', 'tenis'], '👟'],
  [['roupa', 'clothes', 'clothing', 'vestuario', 'moda', 'fashion', 'zara'], '👕'],
  [['presente', 'gift', 'prenda', 'oferta', 'aniversario', 'natal', 'christmas'], '🎁'],
  [['compras', 'shopping', 'loja', 'store', 'amazon'], '🛍️'],
  [['animal', 'animais', 'pet', 'pets', 'cao', 'gato', 'dog', 'cat', 'veterinario', 'vet'], '🐾'],
  [['bebe', 'baby', 'crianca', 'filho', 'filha', 'kids', 'children', 'creche', 'brinquedo'], '🧸'],
  [['cabeleireiro', 'barbeiro', 'hair', 'beleza', 'beauty', 'estetica', 'manicure'], '💇'],
  [['higiene', 'cuidados pessoais', 'personal care', 'cosmetic', 'perfum'], '🧴'],
  [['seguro', 'insurance'], '🛡️'],
  [['imposto', 'tax', 'taxes', 'financas', 'irs', 'iuc', 'imi'], '🧾'],
  [['comissao', 'comissoes', 'fee', 'fees', 'juros', 'interest'], '🏦'],
  [['banco', 'bank'], '🏦'],
  [['poupanca', 'saving', 'investimento', 'investment', 'reserva', 'emergencia'], '💰'],
  [['salario', 'salary', 'ordenado', 'vencimento', 'rendimento', 'income', 'reembolso', 'refund'], '💶'],
  [['transferencia', 'transfer', 'cambio', 'exchange'], '🔁'],
  [['tecnologia', 'tech', 'eletronica', 'electronica', 'electronics', 'computador', 'computer', 'software', 'apps'], '💻'],
  [['trabalho', 'work', 'escritorio', 'office', 'negocio', 'business'], '💼'],
  [['correio', 'correios', 'envio', 'shipping', 'ctt', 'portes'], '📮'],
  [['doac', 'donation', 'caridade', 'charity', 'solidar'], '🤝'],
  [['tabaco', 'tabacaria', 'tobacco'], '🚬'],
  [['outro', 'outros', 'other', 'others', 'diversos', 'misc', 'varios', 'geral', 'general'], '📦'],
];

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 -]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function suggestEmoji(name: string): string | null {
  const n = normalize(name);
  if (!n) return null;
  const tokens = n.split(' ');
  for (const [words, emoji] of RULES) {
    for (const w of words) {
      const k = w.trim();
      if (k.includes(' ') || k.includes('-')) {
        if (` ${n} `.includes(` ${k} `) || n.includes(k)) return emoji;
      } else if (k.length <= 3) {
        if (tokens.includes(k)) return emoji;
      } else if (tokens.some((tk) => tk.startsWith(k))) {
        return emoji;
      }
    }
  }
  return null;
}

/** Emojis para escolher com um toque (sem repetidos). */
export const EMOJI_CHOICES: string[] = [...new Set(RULES.map(([, e]) => e).concat(['🏷️', '❤️', '⭐', '🎯', '🧠', '🍎', '🥦', '🍷', '🎂', '🏖️', '⚽', '🎨', '📷', '🔧', '🚿', '🧾']))];

/**
 * Como suggestEmoji, mas nunca devolve um emoji que já está em uso (used): se o sugerido já existe noutra
 * categoria, ou o nome não sugere nenhum, escolhe o primeiro livre da lista. Só devolve null se já estiverem todos usados.
 */
export function suggestUniqueEmoji(name: string, used: string[]): string | null {
  const taken = new Set(used);
  const s = suggestEmoji(name);
  if (s && !taken.has(s)) return s;
  return EMOJI_CHOICES.find((e) => e !== '🏷' && !taken.has(e)) ?? null;
}
/**
 * Emoji para uma subcategoria: o sugerido pelo nome, se estiver livre ou for o da principal; senão o da principal.
 * (Uma subcategoria pode ter o emoji da categoria mãe, mas não o de outra categoria.)
 */
export function suggestSubEmoji(name: string, used: string[], parentIcon: string): string {
  const s = suggestEmoji(name);
  return s && (s === parentIcon || !used.includes(s)) ? s : parentIcon;
}
/** Último "carácter" visível (um emoji pode ocupar vários códigos, por exemplo 👨‍👩‍👧 ou 🇵🇹). */
export function lastGrapheme(s: string): string {
  const text = s.trim();
  if (!text) return '';
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter;
  const parts = Seg ? Array.from(new Seg(undefined, { granularity: 'grapheme' }).segment(text), (x) => x.segment) : Array.from(text);
  return parts[parts.length - 1] ?? '';
}
