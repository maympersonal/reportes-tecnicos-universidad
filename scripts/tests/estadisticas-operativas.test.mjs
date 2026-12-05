import assert from "node:assert/strict"
import { readFile, mkdtemp, rm, writeFile } from "node:fs/promises"
import { stripTypeScriptTypes } from "node:module"
import { SourceTextModule, SyntheticModule } from "node:vm"
import { execFileSync } from "node:child_process"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { PrismaClient } from "@prisma/client"
import * as crypto from "node:crypto"
import * as XLSX from "xlsx"
import * as jsPDF from "jspdf"
import autoTable from "jspdf-autotable"

const root = new URL("../../", import.meta.url)
const source = await readFile(new URL("src/lib/estadisticas-operativas.ts", root), "utf8")
const pure = new SourceTextModule(stripTypeScriptTypes(source))
await pure.link(() => { throw new Error("Los cálculos deben ser puros") })
await pure.evaluate()
const { calcularOperativas, periodoEstadistico } = pure.namespace
const date = (s) => new Date(`${s}T12:00:00`)
const ana = { id: "ana", name: "Ana" }, bea = { id: "bea", name: "Bea" }
const cambio = (fecha, anterior, nuevo, responsable = null, colaboradores = []) => ({ fecha: date(fecha), estadoAnterior: anterior, estadoNuevo: nuevo, responsable, colaboradores })
const reporte = (id, fields = {}) => ({ id, codigo: id, estado: "pendiente", prioridad: "media", fechaCreacion: date("2026-01-01"), fechaResolucion: null, tipoTarea: { id: "tipo", nombre: "Red" }, area: { id: "area", nombre: "Área" }, ubicacion: "Laboratorio", reincidenciaDeId: null, equipos: [], historial: [], ...fields })

test("resoluciones por fecha del evento, ciclos, responsables y saldo histórico", () => {
  const r = reporte("a", { historial: [
    cambio("2026-01-01", null, "pendiente"), cambio("2026-02-10", "pendiente", "resuelto", ana),
    cambio("2026-02-12", "resuelto", "cerrado"), cambio("2026-03-10", "cerrado", "en_proceso"),
    cambio("2026-03-12", "en_proceso", "resuelto", bea, [ana, ana, bea]),
    cambio("2026-03-13", "resuelto", "resuelto", bea), cambio("2026-03-20", "resuelto", "pendiente"),
  ] })
  const now = date("2026-03-31")
  const d = calcularOperativas([r], periodoEstadistico("2026-01-01", "2026-03-31", now), now)
  assert.equal(d.resueltos, 1)
  assert.equal(d.resoluciones, 2)
  assert.equal(d.reaperturas, 2)
  assert.equal(d.reportesReabiertos, 1)
  assert.deepEqual(d.mensual.map((m) => [m.total, m.resueltos, m.pendientes]), [[1, 0, 1], [0, 1, 0], [0, 1, 1]])
  const march = calcularOperativas([r], periodoEstadistico("2026-03-01", "2026-03-31", now), now)
  assert.equal(march.resoluciones, 1)
  assert.equal(march.porResponsable.find((p) => p.id === "bea").resoluciones, 1)
  assert.equal(march.porResponsable.find((p) => p.id === "ana").colaboraciones, 1)
  assert.equal(march.porResponsable.find((p) => p.id === "bea").colaboraciones, 0)
  assert.equal(march.tiemposPorTipo[0].promedio, 48)
})

test("antigüedad en los límites 7/30 días, prioridades y pendientes sin filtro de creación", () => {
  const now = date("2026-05-31")
  const rows = [6, 7, 30, 31].map((days, i) => reporte(String(i), { prioridad: ["critica", "alta", "media", "baja"][i], fechaCreacion: new Date(now - days * 86400000) }))
  const d = calcularOperativas(rows, periodoEstadistico("2026-05-31", "2026-05-31", now), now)
  assert.equal(d.pendientesActuales, 4)
  assert.deepEqual(d.porAntiguedad.map((r) => r.value), [1, 2, 1])
  assert.deepEqual(d.porPrioridad.map((r) => r.value), [1, 1, 1, 1])
  assert.equal(d.pendientesAntiguos[0].dias, 31)
  assert.equal(d.mensual[0].total, 0)
  assert.equal(d.mensual[0].pendientes, 4)
})

test("mediana par/impar, registros antiguos sin atribución y fechas finales inclusivas", () => {
  const now = date("2026-03-31")
  const rows = [2, 4, 100].map((hours, i) => reporte(String(i), { estado: "cerrado", fechaCreacion: new Date(date("2026-03-30") - hours * 3600000), fechaResolucion: date("2026-03-30") }))
  const run = (r) => calcularOperativas(r, periodoEstadistico("2026-03-01", "2026-03-30", now), now)
  assert.equal(run(rows).tiemposPorTipo[0].mediana, 4)
  assert.equal(run(rows).tiemposPorTipo[0].promedio, 35.3)
  assert.equal(run(rows.slice(0, 2)).tiemposPorTipo[0].mediana, 3)
  assert.equal(run(rows).sinResponsable, 3)
  assert.equal(run(rows).porResponsable[0].id, null)
  const unknown = run([reporte("unknown", { estado: "cerrado" })])
  assert.equal(unknown.historialIncompleto, 1)
  assert.equal(unknown.resueltos, 0)
  assert.equal(unknown.mensual[0].pendientes, 0)
})

test("recurrencias requieren vínculo explícito y no duplican reportes con varios equipos", () => {
  const now = date("2026-03-31"), fechaCreacion = date("2026-03-05")
  const equipo = { codigoActivo: "PC-1", serie: null, marca: null }
  const rows = [reporte("a", { fechaCreacion, equipos: [equipo] }), reporte("b", { fechaCreacion, reincidenciaDeId: "a", equipos: [equipo, equipo] }), reporte("c", { fechaCreacion, reincidenciaDeId: "a", ubicacion: "laboratorio", equipos: [{ ...equipo, codigoActivo: " pc-1 " }] }), reporte("d", { fechaCreacion, reincidenciaDeId: "a" })]
  const d = calcularOperativas(rows, periodoEstadistico("2026-03-01", "2026-03-31", now), now)
  assert.equal(d.recurrencias, 3)
  assert.equal(d.recurrenciasPorEquipo[0].reportes, 2)
  assert.equal(d.recurrenciasPorUbicacion[0].reportes, 3)
  assert.equal(d.sinIdentificadorEquipo, 1)
})

test("valida fechas imposibles, rango invertido y limita la serie temporal", () => {
  for (const [a, b] of [["2026-02-30", null], ["no", null], ["2026-03-10", "2026-03-01"], ["2000-01-01", "2026-12-01"]]) assert.throws(() => periodoEstadistico(a, b))
  assert.equal(periodoEstadistico("2024-02-29", "2024-02-29").inicio.getDate(), 29)
  const now = date("2026-03-20")
  assert.equal(calcularOperativas([], periodoEstadistico(null, null, now), now).mensual.length, 6)
})

const mock = (values) => new SyntheticModule(Object.keys(values), function () {
  for (const [key, value] of Object.entries(values)) this.setExport(key, value)
})

test("API y SQLite: participación, recurrencia, permisos, reaperturas y Excel", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "operativas-"))
  const url = `file:${join(dir, "test.db")}`
  await writeFile(join(dir, "test.db"), "")
  const db = new PrismaClient({ datasourceUrl: url })
  t.after(async () => { await db.$disconnect(); await rm(dir, { recursive: true, force: true }) })
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], { cwd: root, env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" })
  for (const [id, role, activo] of [["admin", "admin", true], ["ana", "tecnico", true], ["bea", "tecnico", true], ["carla", "tecnico", true], ["baja", "tecnico", false], ["auditor", "auditor", true]]) {
    await db.user.create({ data: { id, username: id, name: id, email: `${id}@example.invalid`, password: "hash", role, activo } })
    await db.session.create({ data: { token: id, userId: id, expiresAt: new Date(Date.now() + 120000) } })
  }
  await db.tipoArea.create({ data: { id: "ta", nombre: "Tipo" } })
  await db.area.create({ data: { id: "area", nombre: "Área", tipoAreaId: "ta" } })
  await db.tipoTarea.create({ data: { id: "tipo", codigo: "RED", nombre: "Red" } })
  const modules = { "@/lib/db": mock({ db }), crypto: mock(crypto), xlsx: mock(XLSX), jspdf: mock(jsPDF), "jspdf-autotable": mock({ default: autoTable }), "next/server": mock({ NextRequest: Request, NextResponse: Response }) }
  const loadModule = async (name) => {
    if (modules[name]) return modules[name]
    const path = name.startsWith("@/") ? `src/${name.slice(2)}.ts` : name
    const module = new SourceTextModule(stripTypeScriptTypes(await readFile(new URL(path, root), "utf8")), { importModuleDynamically: async (name) => {
      const dep = await loadModule(name)
      if (dep.status === "unlinked") await dep.link(loadModule)
      if (dep.status === "linked") await dep.evaluate()
      return dep
    } })
    modules[name] = module
    return module
  }
  async function call(path, method = "GET", body, actor = "admin", id = "", qs = "") {
    const module = await loadModule(`src/app/api/${path}/route.ts`)
    if (module.status === "unlinked") await module.link(loadModule)
    if (module.status === "linked") await module.evaluate()
    const req = new Request(`http://localhost/api/${path}${qs}`, { method, headers: { authorization: `Bearer ${actor}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    req.nextUrl = new URL(req.url)
    return module.namespace[method](req, { params: Promise.resolve({ id }) })
  }
  const base = { tipoTareaId: "tipo", areaId: "area", descripcion: "Problema", usuarioNombre: "Cliente", usuarioCorreo: "cliente@example.invalid", ubicacion: "Lab" }
  const first = await (await call("reportes", "POST", { ...base, tecnicosAsignadosIds: ["ana", "bea"] })).json()
  const id = first.item.id, codigo = first.item.codigo
  const old = new Date(Date.now() - 90 * 86400000)
  await db.reporte.update({ where: { id }, data: { fechaCreacion: old, historial: { updateMany: { where: { estadoAnterior: null }, data: { fecha: old } } } } })
  const state = (body, actor = "admin") => call("reportes/[id]/cambiar-estado", "POST", body, actor, id)
  await t.test("exige participación válida y no guarda nada al rechazar", async () => {
    for (const responsableResolucionId of [undefined, "", "inexistente", "baja", "auditor"]) {
      assert.equal((await state({ estado: "resuelto", responsableResolucionId })).status, 400)
    }
    assert.equal((await state({ estado: "resuelto", responsableResolucionId: "ana", colaboradoresResolucionIds: "bea" })).status, 400)
    assert.equal((await state({ estado: "resuelto", responsableResolucionId: "ana" }, "carla")).status, 403)
    assert.equal(await db.historialEstado.count({ where: { reporteId: id } }), 1)
    assert.equal((await db.reporte.findUnique({ where: { id } })).estado, "pendiente")
  })
  await t.test("registra al responsable real y colaboradores, independientemente del actor", async () => {
    const response = await state({ estado: "resuelto", responsableResolucionId: "ana", colaboradoresResolucionIds: ["bea", "bea", "ana"], solucion: "Cambio de cable" })
    assert.equal(response.status, 200)
    const { item } = await response.json()
    const h = item.historial.at(-1)
    assert.equal(h.usuarioId, "admin")
    assert.equal(h.responsable.id, "ana")
    assert.deepEqual(h.colaboradores.map((t) => t.id), ["bea"])
    assert.equal(h.solucionRegistrada, "Cambio de cable")
    assert.equal((await state({ estado: "cerrado" })).status, 200)
    let d = await (await call("estadisticas/operativas")).json()
    assert.equal(d.resueltos, 1); assert.equal(d.resoluciones, 1)
    assert.equal(d.porResponsable.find((t) => t.id === "ana").resoluciones, 1)
    assert.equal((await state({ estado: "pendiente" })).status, 200)
    assert.equal((await state({ estado: "resuelto", responsableResolucionId: "bea" })).status, 200)
    d = await (await call("estadisticas/operativas")).json()
    assert.equal(d.resueltos, 1); assert.equal(d.resoluciones, 2)
    assert.equal(d.reaperturas, 1); assert.equal(d.reportesReabiertos, 1)
  })
  await t.test("vincula recurrencias, rechaza ciclos y respeta acceso al antecedente", async () => {
    assert.equal((await call("reportes", "POST", { ...base, reincidenciaDeCodigo: codigo }, "carla")).status, 400)
    const response = await call("reportes", "POST", { ...base, reincidenciaDeCodigo: codigo, tecnicosAsignadosIds: ["bea"], equipos: [{ codigoActivo: "PC-1" }, { codigoActivo: "PC-1" }] })
    assert.equal(response.status, 201)
    const { item } = await response.json()
    assert.equal(item.reincidenciaDe.id, id)
    assert.equal((await call("reportes/[id]", "PATCH", { reincidenciaDeCodigo: codigo }, "admin", id)).status, 400)
    assert.equal((await call("reportes/[id]", "PATCH", { reincidenciaDeCodigo: item.codigo }, "admin", id)).status, 400)
    const d = await (await call("estadisticas/operativas")).json()
    assert.equal(d.recurrencias, 1); assert.equal(d.recurrenciasPorEquipo[0].reportes, 1)
    const own = await (await call("estadisticas/operativas", "GET", undefined, "ana")).json()
    assert.equal(own.recurrencias, 0)
    assert.equal((await call("estadisticas/operativas", "GET", undefined, "missing")).status, 401)
    assert.equal((await call("estadisticas/operativas", "GET", undefined, "admin", "", "?desde=2026-02-30")).status, 400)
  })
  await t.test("PDF incluye las tablas operativas con el período elegido", async () => {
    const response = await call("exportar/informe/pdf")
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("content-type"), "application/pdf")
    const pdf = Buffer.from(await response.arrayBuffer()).toString("latin1")
    assert.ok(pdf.startsWith("%PDF"))
    assert.match(pdf, /Responsables de soluci/)
    assert.match(pdf, /Recurrencias por equipo/)
    assert.match(pdf, /Mediana/)
  })
  await t.test("Excel incluye las nuevas métricas y las mismas cifras", async () => {
    const response = await call("exportar/estadisticas/excel")
    assert.equal(response.status, 200)
    const wb = XLSX.read(Buffer.from(await response.arrayBuffer()), { type: "buffer" })
    for (const name of ["Actividad del período", "Evolución mensual", "Responsables de solución", "Tiempos por tipo", "Recurrencias por equipo"]) assert.ok(wb.SheetNames.includes(name), name)
    const rows = XLSX.utils.sheet_to_json(wb.Sheets["Actividad del período"], { header: 1 })
    assert.equal(rows.find((r) => r[0] === "Resoluciones (ciclos)")[1], 2)
    assert.equal(rows.find((r) => r[0] === "Recurrencias registradas")[1], 1)
  })
  await t.test("dos resoluciones simultáneas no duplican el evento", async () => {
    const { item } = await (await call("reportes", "POST", base)).json()
    const results = await Promise.all(["ana", "bea"].map((responsableResolucionId) => call("reportes/[id]/cambiar-estado", "POST", { estado: "resuelto", responsableResolucionId }, "admin", item.id)))
    assert.equal(results.filter((r) => r.status === 200).length, 1)
    assert.ok(results.every((r) => [200, 400, 409].includes(r.status)))
    assert.equal(await db.historialEstado.count({ where: { reporteId: item.id, estadoNuevo: "resuelto" } }), 1)
  })
  await t.test("solo una cuenta administradora puede autoeliminarse y borrar su atribución", async () => {
    const antes = await db.historialEstado.count({ where: { colaboradores: { some: { id: "bea" } } } })
    assert.equal((await call("auth/me/eliminar", "DELETE", { confirm: "ELIMINAR" }, "bea")).status, 403)
    assert.equal(await db.historialEstado.count({ where: { colaboradores: { some: { id: "bea" } } } }), antes)
    assert.equal((await db.user.findUnique({ where: { id: "bea" } })).activo, true)
    await db.user.update({ where: { id: "bea" }, data: { role: "admin" } })
    assert.equal((await call("auth/me/eliminar", "DELETE", { confirm: "ELIMINAR" }, "bea")).status, 200)
    assert.equal(await db.historialEstado.count({ where: { responsableId: "bea" } }), 0)
    assert.equal(await db.historialEstado.count({ where: { colaboradores: { some: { id: "bea" } } } }), 0)
  })

})
