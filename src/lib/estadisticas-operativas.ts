// Cálculos puros compartidos por la API, las exportaciones y las pruebas.
type Persona = { id: string; name: string }
type Cambio = {
  fecha: Date
  estadoAnterior: string | null
  estadoNuevo: string
  responsable: Persona | null
  colaboradores: Persona[]
}
export type ReporteEstadistico = {
  id: string; codigo: string; estado: string; prioridad: string
  fechaCreacion: Date; fechaResolucion: Date | null
  tipoTarea: { id: string; nombre: string }
  area: { id: string; nombre: string }; ubicacion: string | null
  reincidenciaDeId: string | null
  equipos: { codigoActivo: string | null; serie: string | null; marca: string | null }[]
  historial: Cambio[]
}
export type Periodo = { inicio: Date; fin: Date }
export const esTerminal = (estado: string | null) => estado === "resuelto" || estado === "cerrado"
const abierto = (estado: string | null) => estado === "pendiente" || estado === "en_proceso"
const redondear = (n: number) => Math.round(n * 10) / 10
const fechaLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`

export function periodoEstadistico(desde?: string | null, hasta?: string | null, ahora = new Date()): Periodo {
  const parse = (s: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error("Usa fechas válidas con formato AAAA-MM-DD")
    const d = new Date(`${s}T00:00:00`)
    if (!Number.isFinite(d.getTime()) || fechaLocal(d) !== s) throw new Error("La fecha indicada no es válida")
    return d
  }
  const ultimo = hasta ? parse(hasta) : new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate())
  const inicio = desde ? parse(desde) : new Date(ultimo.getFullYear(), ultimo.getMonth() - 5, 1)
  const fin = new Date(ultimo.getFullYear(), ultimo.getMonth(), ultimo.getDate() + 1)
  if (inicio >= fin) throw new Error("La fecha inicial no puede ser posterior a la final")
  if ((fin.getFullYear() - inicio.getFullYear()) * 12 + fin.getMonth() - inicio.getMonth() > 60) {
    throw new Error("Selecciona un período de hasta cinco años")
  }
  return { inicio, fin }
}

export function calcularOperativas(reportes: ReporteEstadistico[], periodo: Periodo, ahora = new Date()) {
  const { inicio, fin } = periodo
  const corte = new Date(Math.min(fin.getTime(), ahora.getTime() + 1))
  const enPeriodo = (fecha: Date) => fecha >= inicio && fecha < corte
  const series: { key: string; label: string; total: number; resueltos: number; resoluciones: number; pendientes: number }[] = []
  const cortes: Date[] = []
  for (let d = new Date(inicio.getFullYear(), inicio.getMonth(), 1); d < corte; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    series.push({ key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, label: d.toLocaleDateString("es-ES", { month: "short", year: "numeric" }), total: 0, resueltos: 0, resoluciones: 0, pendientes: 0 })
    cortes.push(new Date(Math.min(new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime(), corte.getTime())))
  }
  const mesIndex = new Map(series.map((m, i) => [m.key, i]))
  const indiceMes = (d: Date) => mesIndex.get(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`)
  const antiguedad = ["Menos de 7 días", "De 7 a 30 días", "Más de 30 días"].map((name) => ({ name, value: 0 }))
  const prioridades = ["critica", "alta", "media", "baja"].map((prioridad) => ({ prioridad, value: 0 }))
  const pendientesDetalle: { id: string; codigo: string; dias: number; prioridad: string; fechaCreacion: string }[] = []
  const tecnicos = new Map<string, { id: string | null; name: string; resoluciones: number; reportes: Set<string>; colaboraciones: number }>()
  const tipos = new Map<string, { name: string; horas: number[] }>()
  const repetidos = new Map<string, { name: string; tipo: string; reportes: Set<string> }>()
  const lugares = new Map<string, { name: string; tipo: string; reportes: Set<string> }>()
  const resueltos = new Set<string>(), reabiertos = new Set<string>()
  let resoluciones = 0, reaperturas = 0, recurrencias = 0, sinResponsable = 0, historialIncompleto = 0, sinIdentificadorEquipo = 0
  const tecnico = (p: Persona | null) => {
    const key = p?.id ?? "__sin_registrar"
    if (!tecnicos.has(key)) tecnicos.set(key, { id: p?.id ?? null, name: p?.name ?? "Sin responsable registrado", resoluciones: 0, reportes: new Set(), colaboraciones: 0 })
    return tecnicos.get(key)!
  }
  for (const r of reportes) {
    if (r.fechaCreacion > ahora) continue
    if (abierto(r.estado)) {
      const dias = Math.max(0, Math.floor((ahora.getTime() - r.fechaCreacion.getTime()) / 86_400_000))
      antiguedad[dias < 7 ? 0 : dias <= 30 ? 1 : 2].value++
      const prioridad = prioridades.find((p) => p.prioridad === r.prioridad)
      if (prioridad) prioridad.value++
      pendientesDetalle.push({ id: r.id, codigo: r.codigo, dias, prioridad: r.prioridad, fechaCreacion: r.fechaCreacion.toISOString() })
    }
    if (enPeriodo(r.fechaCreacion)) {
      const index = indiceMes(r.fechaCreacion)
      if (index !== undefined) series[index].total++
      if (r.reincidenciaDeId) {
        recurrencias++
        const normal = (s: string) => s.trim().toLocaleUpperCase("es")
        const add = (map: typeof lugares, key: string, name: string) => {
          if (!map.has(key)) map.set(key, { name, tipo: r.tipoTarea.nombre, reportes: new Set() })
          map.get(key)!.reportes.add(r.id)
        }
        const ubicacion = r.ubicacion?.trim() || "Sin ubicación especificada"
        add(lugares, JSON.stringify([r.area.id, normal(ubicacion), r.tipoTarea.id]), `${r.area.nombre} · ${ubicacion}`)
        let identificado = false
        for (const e of r.equipos) {
          if (e.codigoActivo?.trim()) {
            identificado = true
            add(repetidos, JSON.stringify(["activo", normal(e.codigoActivo), r.tipoTarea.id]), `Activo ${e.codigoActivo.trim()}`)
          } else if (e.serie?.trim()) {
            identificado = true
            add(repetidos, JSON.stringify(["serie", normal(e.marca ?? ""), normal(e.serie), r.tipoTarea.id]), `${e.marca ?? ""} · Serie ${e.serie.trim()}`)
          }
        }
        if (!identificado) sinIdentificadorEquipo++
      }
    }
    const cambios = r.historial.filter((h) => h.fecha >= r.fechaCreacion && h.fecha <= ahora)
      .sort((a, b) => a.fecha.getTime() - b.fecha.getTime())
    // Instalaciones antiguas: conservar la fecha conocida, sin inventar un técnico.
    if (r.fechaResolucion && r.fechaResolucion >= r.fechaCreacion && r.fechaResolucion <= ahora && !cambios.some((h) => !esTerminal(h.estadoAnterior) && esTerminal(h.estadoNuevo))) {
      cambios.push({ fecha: r.fechaResolucion, estadoAnterior: "pendiente", estadoNuevo: "resuelto", responsable: null, colaboradores: [] })
      cambios.sort((a, b) => a.fecha.getTime() - b.fecha.getTime())
    }
    let estadoInicial = cambios[0]?.estadoAnterior ?? (cambios[0]?.estadoNuevo || r.estado)
    if (!cambios.length && esTerminal(r.estado)) estadoInicial = "desconocido"
    const estadoFinal = cambios.at(-1)?.estadoNuevo ?? estadoInicial
    const completo = estadoInicial !== "desconocido" && (estadoFinal === r.estado || (esTerminal(estadoFinal) && esTerminal(r.estado)))
    if (!completo) historialIncompleto++
    let comienzo = r.fechaCreacion
    const mesesResueltos = new Set<number>()
    for (const h of cambios) {
      if (esTerminal(h.estadoAnterior) && abierto(h.estadoNuevo)) {
        comienzo = h.fecha
        if (enPeriodo(h.fecha)) { reaperturas++; reabiertos.add(r.id) }
      }
      if (!esTerminal(h.estadoAnterior) && esTerminal(h.estadoNuevo) && enPeriodo(h.fecha)) {
        resoluciones++
        resueltos.add(r.id)
        const t = tecnico(h.responsable)
        t.resoluciones++; t.reportes.add(r.id)
        if (!h.responsable) sinResponsable++
        for (const p of new Map(h.colaboradores.map((p) => [p.id, p])).values()) {
          if (p.id !== h.responsable?.id) tecnico(p).colaboraciones++
        }
        const horas = (h.fecha.getTime() - comienzo.getTime()) / 3_600_000
        if (Number.isFinite(horas) && horas >= 0) {
          if (!tipos.has(r.tipoTarea.id)) tipos.set(r.tipoTarea.id, { name: r.tipoTarea.nombre, horas: [] })
          tipos.get(r.tipoTarea.id)!.horas.push(horas)
        }
        const index = indiceMes(h.fecha)
        if (index !== undefined) { mesesResueltos.add(index); series[index].resoluciones++ }
      }
    }
    for (const index of mesesResueltos) series[index].resueltos++
    if (completo) {
      let estado = estadoInicial, i = 0
      for (let m = 0; m < cortes.length; m++) {
        while (i < cambios.length && cambios[i].fecha < cortes[m]) estado = cambios[i++].estadoNuevo
        if (r.fechaCreacion < cortes[m] && abierto(estado)) series[m].pendientes++
      }
    }
  }
  const grupos = (map: typeof lugares) => [...map.values()].map((r) => ({ name: r.name, tipo: r.tipo, reportes: r.reportes.size })).sort((a, b) => b.reportes - a.reportes || a.name.localeCompare(b.name))
  return {
    periodo: { desde: fechaLocal(inicio), hasta: fechaLocal(new Date(fin.getTime() - 1)) },
    pendientesActuales: pendientesDetalle.length,
    porAntiguedad: antiguedad, porPrioridad: prioridades,
    pendientesAntiguos: pendientesDetalle.sort((a, b) => a.fechaCreacion.localeCompare(b.fechaCreacion)).slice(0, 10),
    resueltos: resueltos.size, resoluciones, sinResponsable,
    reaperturas, reportesReabiertos: reabiertos.size, recurrencias, sinIdentificadorEquipo,
    porResponsable: [...tecnicos.values()].map((t) => ({ ...t, reportes: t.reportes.size })).sort((a, b) => b.resoluciones - a.resoluciones || a.name.localeCompare(b.name)),
    tiemposPorTipo: [...tipos.values()].map(({ name, horas }) => {
      horas.sort((a, b) => a - b)
      const n = horas.length, mid = Math.floor(n / 2)
      return { name, resoluciones: n, promedio: redondear(horas.reduce((a, b) => a + b, 0) / n), mediana: redondear(n % 2 ? horas[mid] : (horas[mid - 1] + horas[mid]) / 2) }
    }).sort((a, b) => b.promedio - a.promedio),
    recurrenciasPorEquipo: grupos(repetidos), recurrenciasPorUbicacion: grupos(lugares),
    mensual: series, historialIncompleto,
  }
}
export type EstadisticasOperativas = ReturnType<typeof calcularOperativas>
