// odd/tasks/ai-experience.md S13, T9d: the curated map from an ON's issuer (BYMA Educa's free text) to the listed company's
// BYMA ticker. It must absorb case, accents, "S.A." and punctuation, and must NOT guess: a subsidiary or a namesake is unmapped.
import { describe, it, expect } from 'vitest'
import { ON_ISSUERS, issuerTicker, normalizeIssuer } from '../on-issuers'

describe('normalizeIssuer', () => {
  it('lower case, no accents, no dots, no legal form at the end', () => {
    expect(normalizeIssuer('PAMPA ENERGÍA S.A.')).toBe('pampa energia')
    expect(normalizeIssuer('  Compañía   de Transporte, S.A.  ')).toBe('compania de transporte')
    expect(normalizeIssuer('Aluar Aluminio Argentino S.A.I.C.')).toBe('aluar aluminio argentino')
    expect(normalizeIssuer('Loma Negra C.I.A.S.A.')).toBe('loma negra')
    expect(normalizeIssuer('YPF Sociedad Anónima')).toBe('ypf')
    expect(normalizeIssuer('Banco Macro S.A.U.')).toBe('banco macro')
  })

  it('keeps a legal form that is not at the end, and turns punctuation and "&" into spaces', () => {
    expect(normalizeIssuer('Sa Pepe-Hermanos')).toBe('sa pepe hermanos')
    expect(normalizeIssuer('Arcor & Cía')).toBe('arcor y cia')
  })

  it('is empty for nothing', () => {
    expect(normalizeIssuer('')).toBe('')
    expect(normalizeIssuer('S.A.')).toBe('')
  })
})

describe('issuerTicker', () => {
  // The spellings BYMA Educa and the prospectuses use for each listed issuer: upper case or title case, with or without
  // accent, "S.A." or "Sociedad Anónima".
  it.each([
    ['YPF S.A.', 'BCBA:YPFD'],
    ['YPF SOCIEDAD ANONIMA', 'BCBA:YPFD'],
    ['PAMPA ENERGIA S.A.', 'BCBA:PAMP'],
    ['Pampa Energía S.A.', 'BCBA:PAMP'],
    ['Transportadora de Gas del Sur S.A.', 'BCBA:TGSU2'],
    ['TGS', 'BCBA:TGSU2'],
    ['Telecom Argentina S.A.', 'BCBA:TECO2'],
    ['TELECOM ARGENTINA SA', 'BCBA:TECO2'],
    ['Grupo Financiero Galicia S.A.', 'BCBA:GGAL'],
    ['Banco Macro S.A.', 'BCBA:BMA'],
    ['BANCO MACRO S.A.', 'BCBA:BMA'],
    ['Central Puerto S.A.', 'BCBA:CEPU'],
    ['Edenor S.A.', 'BCBA:EDN'],
    ['Empresa Distribuidora y Comercializadora Norte S.A.', 'BCBA:EDN'],
    ['Loma Negra C.I.A.S.A.', 'BCBA:LOMA'],
    ['Loma Negra Compañía Industrial Argentina S.A.', 'BCBA:LOMA'],
    ['Aluar Aluminio Argentino S.A.I.C.', 'BCBA:ALUA'],
    ['Compañía de Transporte de Energía Eléctrica en Alta Tensión Transener S.A.', 'BCBA:TRAN'],
    ['Transener', 'BCBA:TRAN'],
    ['Arcor S.A.I.C.', 'BCBA:ARCO'],
  ])('%s is %s', (issuer, ticker) => {
    expect(issuerTicker(issuer)).toBe(ticker)
  })

  it('does not guess: a subsidiary, a namesake, an unlisted issuer, an empty or missing name is unmapped', () => {
    for (const issuer of ['YPF Luz S.A.', 'YPF Energía Eléctrica S.A.', 'Banco de Galicia y Buenos Aires S.A.U.', 'Pampa Holding', 'Pan American Energy S.L.', 'Emisor de Prueba S.A.', 'S.A.', '', '   ', null, undefined]) {
      expect(issuerTicker(issuer)).toBeNull()
    }
  })
})

describe('ON_ISSUERS', () => {
  it('every ticker is a BYMA ticker the asset page accepts, and no spelling belongs to two companies', () => {
    const seen = new Map<string, string>()
    for (const [ticker, names] of Object.entries(ON_ISSUERS)) {
      expect(ticker).toMatch(/^BCBA:[A-Z0-9]{2,6}$/)
      expect(names.length).toBeGreaterThan(0)
      for (const name of names) {
        const key = normalizeIssuer(name)
        expect(key, name).not.toBe('')
        expect(seen.get(key), `${name} is in two companies`).toBeUndefined()
        seen.set(key, ticker)
        expect(issuerTicker(name)).toBe(ticker)
      }
    }
  })
})
