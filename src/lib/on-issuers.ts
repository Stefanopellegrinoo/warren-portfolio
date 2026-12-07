// odd/tasks/ai-experience.md S13, T9d: an ON's issuer is free text from BYMA Educa (`em`), linked to no company. This maps
// the main listed issuers to their BYMA ticker, so the ON page can show the company's balance reading and link to its page.
//
// ponytail: a curated list, matched exactly after normalizing (case, accents, punctuation, the legal form at the end). No
// fuzzy match, so a subsidiary or a namesake ("YPF Luz", "Banco de Galicia" under Grupo Financiero Galicia) stays unmapped
// instead of showing another company's balance. When an issuer is missing, add its spellings here; nothing else changes.

/** The BYMA ticker, as the asset page names it, and the spellings of the company's own name (the legal form is optional). */
export const ON_ISSUERS: Record<string, string[]> = {
  'BCBA:YPFD': ['YPF'],
  'BCBA:PAMP': ['Pampa Energía'],
  'BCBA:TGSU2': ['Transportadora de Gas del Sur', 'TGS'],
  'BCBA:TECO2': ['Telecom Argentina'],
  'BCBA:GGAL': ['Grupo Financiero Galicia'],
  'BCBA:BMA': ['Banco Macro'],
  'BCBA:CEPU': ['Central Puerto'],
  'BCBA:EDN': ['Edenor', 'Empresa Distribuidora y Comercializadora Norte'],
  'BCBA:LOMA': ['Loma Negra', 'Loma Negra Compañía Industrial Argentina'],
  'BCBA:ALUA': ['Aluar Aluminio Argentino', 'Aluar'],
  'BCBA:TRAN': ['Compañía de Transporte de Energía Eléctrica en Alta Tensión Transener', 'Transener'],
  'BCBA:ARCO': ['Arcor'],
}

// "S.A.", "S.A.U.", "S.A.I.C.", "C.I.A.S.A.", "Sociedad Anónima (Unipersonal)", at the end of the name.
const LEGAL_FORM = /(?: (?:sa|sau|saic|saica|sacif|ciasa|s a|s a u|s a i c|sociedad anonima(?: unipersonal)?))+$/

/** "PAMPA ENERGÍA S.A." is "pampa energia": lower case, no accents, dots dropped, other punctuation a space, no legal form. */
export function normalizeIssuer(name: string): string {
  const plain = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\./g, '')
    .replace(/&/g, ' y ')
    .replace(/[^a-z0-9]+/g, ' ')
  return ` ${plain.trim()}`.replace(LEGAL_FORM, '').trim()
}

const BY_NAME = new Map(Object.entries(ON_ISSUERS).flatMap(([ticker, names]) => names.map((n) => [normalizeIssuer(n), ticker] as const)))

/** The listed company's BYMA ticker for an ON's issuer, or null when it is not one of the mapped issuers. */
export function issuerTicker(issuer: string | null | undefined): string | null {
  const key = issuer ? normalizeIssuer(issuer) : ''
  return key ? BY_NAME.get(key) ?? null : null
}
