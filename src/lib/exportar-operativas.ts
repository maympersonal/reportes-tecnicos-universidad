import type { EstadisticasOperativas } from "@/lib/estadisticas-operativas"

export function tablasOperativas(d: EstadisticasOperativas) {
  const tabla = (nombre: string, descripcion: string, headers: string[], rows: (string | number)[][]) => ({ nombre, descripcion, headers, rows })
  return [
    tabla("Actividad del período", `Del ${d.periodo.desde} al ${d.periodo.hasta}. Resoluciones y reaperturas por fecha del evento; recurrencias por creación.`, ["Indicador", "Valor"], [
      ["Reportes resueltos únicos", d.resueltos], ["Resoluciones (ciclos)", d.resoluciones], ["Sin responsable registrado", d.sinResponsable],
      ["Reportes reabiertos únicos", d.reportesReabiertos], ["Reaperturas", d.reaperturas], ["Recurrencias registradas", d.recurrencias],
      ["Pendientes actuales (sin filtro)", d.pendientesActuales], ["Historial insuficiente para evolución", d.historialIncompleto], ["Recurrencias sin equipo identificable", d.sinIdentificadorEquipo],
    ]),
    tabla("Antigüedad de pendientes", "Estado actual, sin filtro de fechas. Edad desde la creación.", ["Antigüedad", "Reportes"], d.porAntiguedad.map((r) => [r.name, r.value])),
    tabla("Prioridad de pendientes", "Estado actual, sin filtro de fechas.", ["Prioridad", "Reportes"], d.porPrioridad.map((r) => [r.prioridad, r.value])),
    tabla("Pendientes antiguos", "Diez casos abiertos más antiguos.", ["Reporte", "Días", "Prioridad"], d.pendientesAntiguos.map((r) => [r.codigo, r.dias, r.prioridad])),
    tabla("Evolución mensual", "Pendientes al cierre de cada mes o fecha final. Resueltos únicos por mes; resoluciones incluyen nuevos ciclos.", ["Mes", "Creados", "Resueltos", "Resoluciones", "Pendientes acumulados"], d.mensual.map((r) => [r.key, r.total, r.resueltos, r.resoluciones, r.pendientes])),
    tabla("Responsables de solución", "Participación explícita en el período. Las asignaciones no atribuyen resoluciones.", ["Técnico", "Reportes únicos", "Resoluciones", "Colaboraciones"], d.porResponsable.map((r) => [r.name, r.reportes, r.resoluciones, r.colaboraciones])),
    tabla("Tiempos por tipo", "Horas naturales desde creación o reapertura hasta resolución. Una observación por ciclo resuelto en el período.", ["Tipo", "Resoluciones", "Promedio (h)", "Mediana (h)"], d.tiemposPorTipo.map((r) => [r.name, r.resoluciones, r.promedio, r.mediana])),
    tabla("Recurrencias por equipo", "Recurrencias vinculadas a un reporte anterior. Un reporte con varios equipos puede aparecer en varias filas.", ["Equipo", "Tipo", "Recurrencias"], d.recurrenciasPorEquipo.map((r) => [r.name, r.tipo, r.reportes])),
    tabla("Recurrencias por ubicación", "Recurrencias vinculadas a un reporte anterior, agrupadas por área, ubicación y tipo.", ["Ubicación", "Tipo", "Recurrencias"], d.recurrenciasPorUbicacion.map((r) => [r.name, r.tipo, r.reportes])),
  ]
}
