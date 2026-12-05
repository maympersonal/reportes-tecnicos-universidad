type Tecnico = { id: string; name: string }
type Asignacion = {
  tecnicoAsignadoId?: string | null
  tecnicosAsignados?: { id: string }[]
}

// Incluye asignaciones anteriores a la relación múltiple, sin duplicarlas.
export function idsTecnicos(r: Asignacion): string[] {
  return [...new Set([
    ...(r.tecnicoAsignadoId ? [r.tecnicoAsignadoId] : []),
    ...(r.tecnicosAsignados ?? []).map((t) => t.id),
  ])]
}

export function tecnicosReporte(r: { tecnicoAsignado?: Tecnico | null; tecnicosAsignados?: Tecnico[] }): Tecnico[] {
  const tecnicos = new Map<string, Tecnico>()
  for (const t of [r.tecnicoAsignado, ...(r.tecnicosAsignados ?? [])]) {
    if (t) tecnicos.set(t.id, { id: t.id, name: t.name })
  }
  return [...tecnicos.values()].sort((a, b) => a.name.localeCompare(b.name, "es"))
}

export function nombresTecnicos(r: Parameters<typeof tecnicosReporte>[0]): string | null {
  return tecnicosReporte(r).map((t) => t.name).join(", ") || null
}

export function asignadoWhere(id: string) {
  return { OR: [{ tecnicoAsignadoId: id }, { tecnicosAsignados: { some: { id } } }] }
}

export function reportesDelTecnico<T extends { id: string }>(t: { reportesAsignados: T[]; reportesCompartidos: T[] }): T[] {
  return [...new Map([...t.reportesAsignados, ...t.reportesCompartidos].map((r) => [r.id, r])).values()]
}
