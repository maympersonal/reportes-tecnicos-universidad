"use client"

import type { ReactNode } from "react"
import type { EstadisticasOperativas } from "@/lib/estadisticas-operativas"
import { useAppStore } from "@/lib/store"
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts"

function Datos({ title, description, headers, rows }: { title: string; description: string; headers: string[]; rows: { key: string; cells: ReactNode[] }[] }) {
  return <Card className="min-w-0">
    <CardHeader><CardTitle className="text-base">{title}</CardTitle><CardDescription>{description}</CardDescription></CardHeader>
    <CardContent>
      {!rows.length ? <p className="py-4 text-sm text-muted-foreground">Sin registros para este período.</p> : (
        <div className="max-h-80 overflow-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{title}</caption>
            <thead><tr>{headers.map((h) => <th key={h} scope="col" className="border-b p-2 font-medium">{h}</th>)}</tr></thead>
            <tbody>{rows.map((r) => <tr key={r.key}>{r.cells.map((value, i) => <td key={i} className="border-b p-2">{value}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </CardContent>
  </Card>
}

export function OperativasPanel({ data, loading }: { data?: EstadisticasOperativas; loading: boolean }) {
  const setView = useAppStore((s) => s.setView)
  if (loading) return <Skeleton className="h-64 w-full" />
  if (!data) return null
  const prioridad: Record<string, string> = { critica: "Crítica", alta: "Alta", media: "Media", baja: "Baja" }
  return <section className="space-y-4" aria-label="Seguimiento de problemas y soluciones">
    <div>
      <h2 className="text-lg font-semibold">Seguimiento de problemas y soluciones</h2>
      <p className="text-sm text-muted-foreground">Actividad del {data.periodo.desde} al {data.periodo.hasta}. Sin filtros se muestran los últimos seis meses.</p>
    </div>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[
        ["Resueltos en el período", data.resueltos, `${data.resoluciones} resoluciones, incluidas las posteriores a una reapertura`],
        ["Reportes reabiertos", data.reportesReabiertos, `${data.reaperturas} reaperturas en el período`],
        ["Recurrencias registradas", data.recurrencias, "Nuevos reportes vinculados a un problema anterior"],
        ["Pendientes actuales", data.pendientesActuales, "Pendientes y en proceso, sin limitar por fechas"],
      ].map(([title, value, description]) => <Card key={String(title)}><CardContent className="p-4"><p className="text-xs text-muted-foreground">{title}</p><p className="my-1 text-2xl font-bold">{value}</p><p className="text-xs text-muted-foreground">{description}</p></CardContent></Card>)}
    </div>
    <div className="grid gap-4 md:grid-cols-2">
      <Datos title="Pendientes por antigüedad" description="Edad desde la creación hasta hoy. Incluye los reportes en proceso y reabiertos." headers={["Antigüedad", "Reportes"]} rows={data.porAntiguedad.map((r) => ({ key: r.name, cells: [r.name, r.value] }))} />
      <Datos title="Pendientes por prioridad" description="Todos los problemas que siguen abiertos, independientemente del período seleccionado." headers={["Prioridad", "Reportes"]} rows={data.porPrioridad.map((r) => ({ key: r.prioridad, cells: [prioridad[r.prioridad] ?? r.prioridad, r.value] }))} />
    </div>
    <Datos title="Pendientes más antiguos" description="Los diez casos abiertos con mayor antigüedad. Abre un reporte para consultar su historial." headers={["Reporte", "Días", "Prioridad"]} rows={data.pendientesAntiguos.map((r) => ({ key: r.id, cells: [<Button key={r.id} variant="link" className="h-auto p-0" onClick={() => setView("reporte-detail", { reporteId: r.id })}>{r.codigo}</Button>, r.dias, prioridad[r.prioridad] ?? r.prioridad] }))} />
    <Card>
      <CardHeader><CardTitle className="text-base">Evolución de pendientes acumulados</CardTitle><CardDescription>Reportes que seguían abiertos al cierre de cada mes. El último punto se corta en la fecha final del filtro o en hoy.</CardDescription></CardHeader>
      <CardContent>
        {data.historialIncompleto > 0 && <p className="mb-3 text-sm text-amber-700 dark:text-amber-300">{data.historialIncompleto} reporte(s) sin historial suficiente no se incluyen en esta evolución; sí en los pendientes actuales.</p>}
        {data.mensual.length ? <ResponsiveContainer width="100%" minWidth={0} height={220} debounce={100}>
          <LineChart data={data.mensual} margin={{ right: 16, top: 8 }}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="label" fontSize={11} /><YAxis allowDecimals={false} fontSize={11} />
            <Tooltip /><Line dataKey="pendientes" name="Pendientes acumulados" stroke="#f59e0b" strokeWidth={2} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer> : <p className="text-sm text-muted-foreground">Sin meses transcurridos en el período.</p>}
      </CardContent>
    </Card>
    <Datos title="Resoluciones por responsable" description="Participación declarada al resolver. Una resolución tiene un responsable; las colaboraciones se cuentan por separado. Los reportes son únicos por responsable en el período." headers={["Técnico", "Reportes", "Resoluciones", "Colaboraciones"]} rows={data.porResponsable.map((r) => ({ key: r.id ?? "sin-registrar", cells: [r.name, r.reportes, r.resoluciones, r.colaboraciones] }))} />
    {data.sinResponsable > 0 && <p className="text-sm text-muted-foreground">{data.sinResponsable} resolución(es) sin responsable registrado. Las asignaciones y quien cambió el estado no se usan para atribuirlas.</p>}
    <Datos title="Tiempo de resolución por tipo de problema" description="Horas naturales de cada ciclo: desde la creación o última reapertura hasta su resolución en el período. Cada ciclo aporta una observación; cerrar un reporte ya resuelto no añade otra." headers={["Tipo", "Resoluciones", "Promedio (h)", "Mediana (h)"]} rows={data.tiemposPorTipo.map((r, i) => ({ key: `${r.name}-${i}`, cells: [r.name, r.resoluciones, r.promedio, r.mediana] }))} />
    <div className="grid gap-4 lg:grid-cols-2">
      <Datos title="Recurrencias por equipo" description="Reportes recurrentes creados en el período. Se identifica el equipo por código de activo o, si falta, marca y serie." headers={["Equipo", "Tipo de problema", "Recurrencias"]} rows={data.recurrenciasPorEquipo.map((r, i) => ({ key: String(i), cells: [r.name, r.tipo, r.reportes] }))} />
      <Datos title="Recurrencias por ubicación" description="Reportes vinculados explícitamente a uno anterior, agrupados por área, ubicación y tipo de problema." headers={["Ubicación", "Tipo de problema", "Recurrencias"]} rows={data.recurrenciasPorUbicacion.map((r, i) => ({ key: String(i), cells: [r.name, r.tipo, r.reportes] }))} />
    </div>
    <p className="text-xs text-muted-foreground">Un reporte con varios equipos puede aparecer en varias filas; el total de recurrencias cuenta cada reporte una sola vez. {data.sinIdentificadorEquipo > 0 && `${data.sinIdentificadorEquipo} recurrencia(s) no tienen un equipo identificable y solo se agrupan por ubicación.`}</p>
  </section>
}
