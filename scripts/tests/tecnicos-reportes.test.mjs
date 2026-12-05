import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { stripTypeScriptTypes } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { SourceTextModule, SyntheticModule } from "node:vm"
import { PrismaClient } from "@prisma/client"
import * as crypto from "node:crypto"
import * as XLSX from "xlsx"

const root = new URL("../../", import.meta.url)
const mock = (exports) => new SyntheticModule(Object.keys(exports), function () {
  for (const [key, value] of Object.entries(exports)) this.setExport(key, value)
})

test("asignación múltiple con Prisma y SQLite: persistencia, permisos, notificaciones, estadísticas y exportaciones", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "reportes-tecnicos-"))
  await writeFile(join(dir, "test.db"), "")
  const url = `file:${join(dir, "test.db")}`
  const db = new PrismaClient({ datasourceUrl: url })
  t.after(async () => { await db.$disconnect(); await rm(dir, { recursive: true, force: true }) })
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    cwd: root, env: { ...process.env, DATABASE_URL: url }, stdio: "pipe",
  })
  for (const [id, role, activo] of [["admin", "admin", true], ["ana", "tecnico", true], ["bea", "tecnico", true], ["carla", "tecnico", true], ["inactivo", "tecnico", false], ["auditor", "auditor", true]]) {
    await db.user.create({ data: { id, name: id, role, activo, username: id, email: `${id}@example.invalid`, password: "private-hash" } })
    await db.session.create({ data: { token: id, userId: id, expiresAt: new Date(Date.now() + 60_000) } })
  }
  await db.area.create({ data: { id: "area", nombre: "Área" } })
  await db.tipoTarea.create({ data: { id: "tipo", codigo: "tipo", nombre: "Tipo" } })

  // Ejecuta los módulos de producción; solo adapta la respuesta HTTP a Request/Response estándar.
  const modules = {
    "@/lib/db": mock({ db }),
    crypto: mock(crypto),
    "xlsx": mock(XLSX),
    "next/server": mock({ NextRequest: Request, NextResponse: Response }),
  }
  const files = {
    "@/lib/auth": "src/lib/auth.ts", "@/lib/constants": "src/lib/constants.ts",
    "@/lib/tecnicos-reporte": "src/lib/tecnicos-reporte.ts",
    "@/lib/asignacion-reporte": "src/lib/asignacion-reporte.ts",
    "@/lib/reincidencias": "src/lib/reincidencias.ts",
    "@/lib/codigo-reporte": "src/lib/codigo-reporte.ts",
    "@/lib/serialize": "src/lib/serialize.ts", "@/lib/stats": "src/lib/stats.ts",
    collection: "src/app/api/reportes/route.ts", report: "src/app/api/reportes/[id]/route.ts",
    state: "src/app/api/reportes/[id]/cambiar-estado/route.ts",
    statistics: "src/app/api/estadisticas/por-tecnico/route.ts",
    word: "src/app/api/exportar/reportes/[id]/word/route.ts",
    excel: "src/app/api/exportar/reportes/[id]/excel/route.ts",
    listExcel: "src/app/api/exportar/reportes/excel/route.ts",
    erase: "src/app/api/auth/me/eliminar/route.ts",
    candidates: "src/app/api/tecnicos/route.ts",
    areas: "src/app/api/areas/route.ts",
  }
  const resolve = (name) => { assert.ok(modules[name], name); return modules[name] }
  for (const [name, file] of Object.entries(files)) {
    modules[name] = new SourceTextModule(stripTypeScriptTypes(await readFile(new URL(file, root), "utf8")), {
      importModuleDynamically: async (name) => {
        const module = resolve(name)
        if (module.status === "unlinked") await module.link(resolve)
        if (module.status === "linked") await module.evaluate()
        return module
      },
    })
  }
  async function load(name) {
    const module = resolve(name)
    if (module.status === "unlinked") await module.link(resolve)
    if (module.status === "linked") await module.evaluate()
    return module.namespace
  }
  async function call(route, method, body, actor = "admin", id = "", query = "") {
    const req = new Request(`http://localhost/api/reportes${query}`, {
      method, headers: { authorization: `Bearer ${actor}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    req.nextUrl = new URL(req.url)
    return (await load(route))[method](req, { params: Promise.resolve({ id }) })
  }
  const base = { tipoTareaId: "tipo", areaId: "area", descripcion: "Impresora", usuarioNombre: "Cliente", usuarioCorreo: "cliente@example.invalid" }
  const notified = async (id) => (await db.notificacion.findMany({ where: { reporteId: id } })).map((n) => n.usuarioId).sort()
  const clearNotifications = () => db.notificacion.deleteMany()
  let id

  await t.test("catálogo de áreas por nombre sin clasificación y solo activas", async () => {
    await db.area.create({ data: { id: "inactive-area", nombre: "Inactiva", activo: false } })
    const response = await call("areas", "GET")
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { items: [{ id: "area", nombre: "Área", responsable: null }] })
  })

  await t.test("crea, deduplica y devuelve todos los técnicos sin datos privados", async () => {
    const response = await call("collection", "POST", { ...base, tecnicosAsignadosIds: ["ana", "bea", "ana"] })
    assert.equal(response.status, 201)
    const { item } = await response.json()
    id = item.id
    assert.deepEqual(item.tecnicosAsignadosIds.sort(), ["ana", "bea"])
    assert.deepEqual(item.tecnicosAsignados, [{ id: "ana", name: "ana" }, { id: "bea", name: "bea" }])
    assert.equal(item.tecnicoNombre, "ana, bea")
    assert.deepEqual(await notified(id), ["ana", "bea"])
    assert.equal((await db.reporte.findUnique({ where: { id }, include: { tecnicosAsignados: true } })).tecnicosAsignados.length, 2)
  })

  await t.test("cada técnico puede listar, filtrar, consultar y editar; uno ajeno no", async () => {
    for (const actor of ["ana", "bea"]) {
      const listing = await (await call("collection", "GET", undefined, actor, "", `?tecnico=${actor}&q=Impresora`)).json()
      assert.equal(listing.total, 1)
      assert.equal(listing.items[0].tecnicosAsignados.length, 2)
      assert.equal((await call("report", "GET", undefined, actor, id)).status, 200)
      assert.equal((await call("report", "PATCH", { descripcion: "Impresora compartida" }, actor, id)).status, 200)
    }
    assert.equal((await call("report", "GET", undefined, "carla", id)).status, 403)
    assert.equal((await call("report", "PATCH", { descripcion: "No" }, "carla", id)).status, 403)
    const hidden = await (await call("collection", "GET", undefined, "carla", "", "?tecnico=bea&q=Impresora")).json()
    assert.equal(hidden.total, 0)
  })

  await t.test("valida formato, permiso y existencia antes de cualquier escritura", async () => {
    for (const [route, method, body] of [["collection", "POST", base], ["report", "PATCH", { descripcion: "Inválido" }], ["state", "POST", { estado: "resuelto" }]]) {
      assert.equal((await call(route, method, { ...body, tecnicosAsignadosIds: ["carla"] }, "bea", id)).status, 403)
      for (const invalid of [null, "ana", [""], [5], ["missing"], ["auditor"], ["inactivo"]]) {
        assert.equal((await call(route, method, { ...body, tecnicosAsignadosIds: invalid }, "admin", id)).status, 400)
      }
      assert.equal((await call(route, method, { ...body, tecnicosAsignadosIds: ["ana"], tecnicoAsignadoId: "bea" }, "admin", id)).status, 400)
    }
    assert.equal(await db.reporte.count(), 1)
    const saved = await db.reporte.findUnique({ where: { id }, include: { tecnicosAsignados: true } })
    assert.equal(saved.descripcion, "Impresora compartida")
    assert.equal(saved.estado, "pendiente")
    assert.equal(saved.tecnicosAsignados.length, 2)
    assert.equal(await db.historialEstado.count(), 1)
  })

  await t.test("cambio de estado por segundo técnico notifica al creador y al resto", async () => {
    await clearNotifications()
    assert.equal((await call("state", "POST", { estado: "resuelto", responsableResolucionId: "bea", colaboradoresResolucionIds: ["ana"] }, "bea", id)).status, 200)
    assert.deepEqual(await notified(id), ["admin", "ana"])
  })

  await t.test("estadísticas y ranking cuentan el reporte una vez para cada técnico", async () => {
    const { items } = await (await call("statistics", "GET")).json()
    const { buildRanking } = await load("@/lib/stats")
    for (const rows of [items, await buildRanking({ id: "admin", role: "admin" })]) {
      for (const name of ["ana", "bea"]) {
        const row = rows.find((r) => r.name === name)
        assert.equal(row.asignados, 1)
        assert.equal(row.resueltos, 1)
      }
    }
  })

  await t.test("Word y Excel contienen todos los nombres y permiten exportar al segundo técnico", async () => {
    const word = await call("word", "GET", undefined, "bea", id)
    assert.equal(word.status, 200)
    assert.match(await word.text(), /ana, bea/)
    for (const route of ["excel", "listExcel"]) {
      const response = await call(route, "GET", undefined, "bea", id)
      assert.equal(response.status, 200)
      const workbook = XLSX.read(Buffer.from(await response.arrayBuffer()), { type: "buffer" })
      assert.ok(workbook.SheetNames.some((name) => XLSX.utils.sheet_to_csv(workbook.Sheets[name]).includes('ana, bea')))
    }
    assert.equal((await call("word", "GET", undefined, "carla", id)).status, 403)
  })

  await t.test("reasigna, notifica solo a incorporados y permite quitar a todos", async () => {
    await clearNotifications()
    const changed = await (await call("report", "PATCH", { tecnicosAsignadosIds: ["bea", "carla"] }, "admin", id)).json()
    assert.deepEqual(changed.item.tecnicosAsignadosIds.sort(), ["bea", "carla"])
    assert.deepEqual(await notified(id), ["carla"])
    assert.equal((await call("report", "GET", undefined, "ana", id)).status, 403)
    await clearNotifications()
    assert.equal((await call("state", "POST", { estado: "en_proceso", tecnicosAsignadosIds: [] }, "admin", id)).status, 200)
    assert.deepEqual(await notified(id), [])
    const empty = await (await call("report", "GET", undefined, "admin", id)).json()
    assert.deepEqual(empty.item.tecnicosAsignados, [])
    assert.equal(empty.item.tecnicoAsignadoId, null)
    assert.equal(empty.item.tecnicoNombre, null)
  })

  await t.test("conserva asignaciones antiguas y acepta el campo singular compatible", async () => {
    const legacy = await db.reporte.create({ data: { ...base, codigo: "RPT-2025-0001", creadoPorId: "admin", tecnicoAsignadoId: "ana" } })
    const read = await (await call("report", "GET", undefined, "ana", legacy.id)).json()
    assert.deepEqual(read.item.tecnicosAsignadosIds, ["ana"])
    const { buildRanking } = await load("@/lib/stats")
    assert.equal((await buildRanking({ id: "admin", role: "admin" })).find((t) => t.id === "ana").asignados, 1)
    const updated = await (await call("report", "PATCH", { tecnicosAsignadosIds: ["ana", "bea"] }, "admin", legacy.id)).json()
    assert.equal(updated.item.tecnicosAsignados.length, 2)
    assert.equal((await call("report", "PATCH", { tecnicoAsignadoId: "carla" }, "admin", legacy.id)).status, 200)
    const singular = await (await call("report", "GET", undefined, "carla", legacy.id)).json()
    assert.deepEqual(singular.item.tecnicosAsignadosIds, ["carla"])
  })

  await t.test("editar conserva técnicos desactivados existentes y bloquea la autoeliminación del técnico", async () => {
    await call("report", "PATCH", { tecnicosAsignadosIds: ["ana", "bea"] }, "admin", id)
    await db.user.update({ where: { id: "ana" }, data: { activo: false } })
    assert.equal((await call("report", "PATCH", { tecnicosAsignadosIds: ["ana", "bea"] }, "admin", id)).status, 200)
    assert.equal((await call("erase", "DELETE", { confirm: "ELIMINAR" }, "bea")).status, 403)
    const remaining = await (await call("report", "GET", undefined, "admin", id)).json()
    assert.deepEqual(remaining.item.tecnicosAsignadosIds.sort(), ["ana", "bea"])
  })
  await t.test("auditor crea, se asigna y asigna técnicos; conserva su asignación al editar", async () => {
    await db.user.create({ data: { id: "otro-auditor", name: "Otro auditor", role: "auditor", username: "otro-auditor", email: "otro@example.invalid", password: "hash" } })
    const candidates = await (await call("candidates", "GET", undefined, "auditor")).json()
    assert.ok(candidates.items.some((u) => u.id === "auditor"))
    assert.ok(candidates.items.some((u) => u.id === "bea"))
    assert.ok(!candidates.items.some((u) => u.id === "otro-auditor" || u.id === "inactivo" || u.id === "ana"))
    const adminCandidates = await (await call("candidates", "GET")).json()
    assert.ok(!adminCandidates.items.some((u) => u.id === "auditor"))
    assert.equal((await call("candidates", "GET", undefined, "missing")).status, 401)
    const created = await call("collection", "POST", { ...base, tecnicosAsignadosIds: ["auditor", "bea"] }, "auditor")
    assert.equal(created.status, 201)
    const { item } = await created.json()
    assert.deepEqual(item.tecnicosAsignadosIds.sort(), ["auditor", "bea"])
    assert.ok((await notified(item.id)).includes("bea"))
    assert.equal((await call("report", "PATCH", { descripcion: "Actualizado", tecnicosAsignadosIds: ["auditor", "carla"] }, "auditor", item.id)).status, 200)
    assert.equal((await call("report", "PATCH", { tecnicosAsignadosIds: ["auditor", "carla"] }, "admin", item.id)).status, 200)
    for (const invalid of ["otro-auditor", "admin", "inactivo", "missing"]) {
      assert.equal((await call("report", "PATCH", { tecnicosAsignadosIds: [invalid] }, "auditor", item.id)).status, 400)
    }
    assert.equal((await call("report", "PATCH", { descripcion: "Reporte ajeno", tecnicosAsignadosIds: ["auditor", "bea"] }, "auditor", id)).status, 200)
    assert.equal((await call("erase", "DELETE", { confirm: "ELIMINAR" }, "auditor")).status, 403)
    await db.user.update({ where: { id: "auditor" }, data: { permisos: '["reportes.editar","reportes.ver_todos"]' } })
    assert.equal((await call("report", "PATCH", { tecnicosAsignadosIds: ["auditor"] }, "auditor", item.id)).status, 403)
  })

  await t.test("crear como técnico persiste la autoasignación y editar respeta una reasignación posterior", async () => {
    const { buildRanking } = await load("@/lib/stats")
    const antes = (await buildRanking({ id: "admin", role: "admin" })).find((t) => t.id === "bea").asignados
    const response = await call("collection", "POST", { ...base, descripcion: "Autoasignado al creador" }, "bea")
    assert.equal(response.status, 201)
    const { item } = await response.json()
    assert.equal(item.tecnicoAsignadoId, "bea")
    assert.deepEqual(item.tecnicosAsignadosIds, ["bea"])
    const saved = await db.reporte.findUnique({ where: { id: item.id }, include: { tecnicosAsignados: true } })
    assert.equal(saved.tecnicoAsignadoId, "bea")
    assert.deepEqual(saved.tecnicosAsignados.map((t) => t.id), ["bea"])
    const listing = await (await call("collection", "GET", undefined, "bea", "", "?tecnico=bea&q=Autoasignado al creador")).json()
    assert.deepEqual(listing.items.map((r) => r.id), [item.id])
    assert.equal((await buildRanking({ id: "admin", role: "admin" })).find((t) => t.id === "bea").asignados, antes + 1)
    assert.deepEqual(await notified(item.id), ["admin"])

    assert.equal((await call("report", "PATCH", { tecnicosAsignadosIds: ["carla"] }, "admin", item.id)).status, 200)
    const edited = await call("report", "PATCH", { descripcion: "Editado por su creador" }, "bea", item.id)
    assert.equal(edited.status, 200)
    assert.deepEqual((await edited.json()).item.tecnicosAsignadosIds, ["carla"])
  })

})
