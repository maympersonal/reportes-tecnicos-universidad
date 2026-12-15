import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import * as crypto from "node:crypto"
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { stripTypeScriptTypes } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { after, before } from "node:test"
import { SourceTextModule, SyntheticModule } from "node:vm"
import { PrismaClient } from "@prisma/client"

const root = new URL("../../", import.meta.url)
const sources = Object.fromEntries(await Promise.all(Object.entries({
  route: "src/app/api/auth/me/eliminar/route.ts",
  "@/lib/auth": "src/lib/auth.ts",
  "@/lib/constants": "src/lib/constants.ts",
}).map(async ([name, path]) => [name, stripTypeScriptTypes(await readFile(new URL(path, root), "utf8"))])))
let directory

before(async () => {
  directory = await mkdtemp(join(tmpdir(), "eliminar-cuenta-"))
  await writeFile(join(directory, "schema.db"), "")
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    cwd: root, env: { ...process.env, DATABASE_URL: `file:${join(directory, "schema.db")}` }, stdio: "pipe",
  })
})
after(async () => { if (directory) await rm(directory, { recursive: true, force: true }) })

async function load(db) {
  const mock = (exports) => new SyntheticModule(Object.keys(exports), function () {
    for (const [key, value] of Object.entries(exports)) this.setExport(key, value)
  })
  const modules = {
    "@/lib/db": mock({ db }),
    "next/server": mock({ NextRequest: Request, NextResponse: Response }),
    crypto: mock(crypto),
    ...Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, new SourceTextModule(source)])),
  }
  await modules.route.link((name) => {
    assert.ok(modules[name], `Unexpected import: ${name}`)
    return modules[name]
  })
  await modules.route.evaluate()
  return modules.route.namespace.DELETE
}

function request(actor = "admin-a", confirm = "ELIMINAR") {
  return new Request("http://localhost/api/auth/me/eliminar", {
    method: "DELETE", headers: { authorization: `Bearer ${actor}` }, body: JSON.stringify({ confirm }),
  })
}

async function fixture(t, others = []) {
  const dir = await mkdtemp(join(directory, "case-"))
  const path = join(dir, "test.db")
  await copyFile(join(directory, "schema.db"), path)
  const datasourceUrl = `file:${path}`
  const db = new PrismaClient({ datasourceUrl })
  t.after(() => db.$disconnect())
  for (const [id, role, activo] of [["admin-a", "admin", true], ...others]) {
    await db.user.create({ data: { id, username: id, email: `${id}@example.invalid`, name: id, role, activo, password: "hash" } })
    await db.session.create({ data: { token: id, userId: id, expiresAt: new Date(Date.now() + 60_000) } })
  }
  await db.area.create({ data: { id: "area", nombre: "Área" } })
  await db.tipoTarea.create({ data: { id: "tipo", codigo: "tipo", nombre: "Tipo" } })
  await db.reporte.create({ data: {
    id: "reporte", codigo: "RPT-2026-0001", tipoTareaId: "tipo", areaId: "area", descripcion: "Conservar",
    usuarioNombre: "Nombre", usuarioCorreo: "nombre@example.invalid", usuarioCargo: "Cargo",
    creadoPorId: "admin-a", tecnicoAsignadoId: "admin-a",
    tecnicosAsignados: { connect: { id: "admin-a" } },
    historial: { create: { id: "historial", estadoNuevo: "pendiente", usuarioId: "admin-a",
      responsableId: "admin-a", colaboradores: { connect: { id: "admin-a" } } } },
  } })
  await db.notificacion.create({ data: { usuarioId: "admin-a", tipo: "nuevo_reporte", titulo: "Aviso", mensaje: "Mensaje" } })
  const snapshot = () => Promise.all([
    db.user.findMany({ orderBy: { id: "asc" } }),
    db.reporte.findMany({ include: { tecnicosAsignados: true } }),
    db.historialEstado.findMany({ include: { colaboradores: true } }),
    db.session.findMany({ orderBy: { id: "asc" } }),
    db.notificacion.findMany(),
  ])
  return { db, datasourceUrl, snapshot, erase: await load(db) }
}

for (const [name, others] of [
  ["único administrador", []],
  ["otro administrador desactivado", [["admin-b", "admin", false]]],
  ["otros usuarios activos sin rol admin", [["tecnico", "tecnico", true], ["auditor", "auditor", true]]],
]) {
  test(`Impide eliminar al último administrador activo: ${name}`, async (t) => {
    const { erase, snapshot } = await fixture(t, others)
    const original = await snapshot()
    const response = await erase(request())
    assert.equal(response.status, 409)
    assert.match((await response.json()).error, /otro administrador activo/)
    assert.deepEqual(await snapshot(), original)
  })
}

test("Elimina y anonimiza solo cuando existe otro administrador activo", async (t) => {
  const { db, erase } = await fixture(t, [["admin-b", "admin", true]])
  const remaining = await db.user.findUnique({ where: { id: "admin-b" } })
  assert.equal((await erase(request())).status, 200)
  const deleted = await db.user.findUnique({ where: { id: "admin-a" } })
  assert.equal(deleted.activo, false)
  assert.equal(deleted.name, "Usuario eliminado")
  assert.equal(deleted.password, "INACTIVO")
  assert.equal(deleted.email, "eliminado-admin-a@olvido.local")
  assert.deepEqual(await db.user.findUnique({ where: { id: "admin-b" } }), remaining)
  const report = await db.reporte.findUnique({ where: { id: "reporte" }, include: { tecnicosAsignados: true } })
  assert.equal(report.usuarioNombre, "Anonimizado")
  assert.equal(report.usuarioCorreo, "anonimizado@olvido.local")
  assert.equal(report.usuarioCargo, "Anonimizado")
  assert.equal(report.tecnicoAsignadoId, null)
  assert.deepEqual(report.tecnicosAsignados, [])
  const history = await db.historialEstado.findUnique({ where: { id: "historial" }, include: { colaboradores: true } })
  assert.equal(history.usuarioId, null)
  assert.equal(history.responsableId, null)
  assert.deepEqual(history.colaboradores, [])
  assert.equal(await db.session.count({ where: { userId: "admin-a" } }), 0)
  assert.equal(await db.notificacion.count({ where: { usuarioId: "admin-a" } }), 0)
  assert.equal(await db.session.count({ where: { userId: "admin-b" } }), 1)
  assert.equal((await erase(request("admin-b"))).status, 409)
  assert.equal((await erase(request())).status, 401)
})

test("Conserva autenticación, permisos y confirmación antes de eliminar", async (t) => {
  const { erase, snapshot } = await fixture(t, [["admin-b", "admin", true], ["tecnico", "tecnico", true]])
  const original = await snapshot()
  assert.equal((await erase(request("sin-sesion"))).status, 401)
  assert.equal((await erase(request("tecnico"))).status, 403)
  assert.equal((await erase(request("admin-a", ""))).status, 400)
  assert.deepEqual(await snapshot(), original)
})

test("Revierte desactivación, anonimización y borrados si falla la operación final", async (t) => {
  const { db, erase, snapshot } = await fixture(t, [["admin-b", "admin", true]])
  // Fallo real de SQLite después de borrar sesiones y notificaciones.
  await db.$executeRawUnsafe(`CREATE TRIGGER fail_anonymization BEFORE UPDATE ON "User"
    WHEN NEW.name = 'Usuario eliminado'
    BEGIN SELECT RAISE(ABORT, 'fallo de prueba'); END`)
  const original = await snapshot()
  await assert.rejects(erase(request()))
  assert.deepEqual(await snapshot(), original)
})

for (const sameAccount of [false, true]) {
  test(`Solicitudes simultáneas con conexiones independientes: ${sameAccount ? "misma cuenta" : "dos administradores"}`, async (t) => {
    const { db, datasourceUrl, erase } = await fixture(t, [["admin-b", "admin", true]])
    const secondDb = new PrismaClient({ datasourceUrl })
    t.after(() => secondDb.$disconnect())
    const secondErase = await load(secondDb)
    let arrived = 0
    let release
    const ready = new Promise((resolve) => { release = resolve })
    // Ambas solicitudes deben haber autenticado antes de iniciar las transacciones.
    const synchronized = (actor) => {
      const req = request(actor)
      const json = req.json.bind(req)
      req.json = async () => {
        const body = await json()
        if (++arrived === 2) release()
        await ready
        return body
      }
      return req
    }
    const responses = await Promise.all([
      erase(synchronized("admin-a")),
      secondErase(synchronized(sameAccount ? "admin-a" : "admin-b")),
    ])
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409])
    const active = await db.user.findMany({ where: { role: "admin", activo: true } })
    assert.equal(active.length, 1)
    assert.equal(active[0].name, active[0].id)
    assert.equal(active[0].password, "hash")
    assert.equal(await db.session.count({ where: { userId: active[0].id } }), 1)
  })
}
