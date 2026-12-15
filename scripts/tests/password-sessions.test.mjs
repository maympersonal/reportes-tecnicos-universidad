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
const oldPassword = "Anterior2026!"
const newPassword = "Nueva2026!"
const sources = Object.fromEntries(await Promise.all(Object.entries({
  password: "src/app/api/auth/me/password/route.ts",
  edit: "src/app/api/usuarios/[id]/route.ts",
  me: "src/app/api/auth/me/route.ts",
  login: "src/app/api/auth/login/route.ts",
  "@/lib/auth": "src/lib/auth.ts",
  "@/lib/constants": "src/lib/constants.ts",
}).map(async ([name, path]) => [name, stripTypeScriptTypes(await readFile(new URL(path, root), "utf8"))])))
let directory

before(async () => {
  directory = await mkdtemp(join(tmpdir(), "password-sessions-"))
  await writeFile(join(directory, "schema.db"), "")
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    cwd: root, env: { ...process.env, DATABASE_URL: `file:${join(directory, "schema.db")}` }, stdio: "pipe",
  })
})
after(async () => { if (directory) await rm(directory, { recursive: true, force: true }) })

async function fixture(t) {
  const dir = await mkdtemp(join(directory, "case-"))
  const path = join(dir, "test.db")
  await copyFile(join(directory, "schema.db"), path)
  const db = new PrismaClient({ datasourceUrl: `file:${path}` })
  t.after(() => db.$disconnect())
  const mock = (exports) => new SyntheticModule(Object.keys(exports), function () {
    for (const [key, value] of Object.entries(exports)) this.setExport(key, value)
  })
  const modules = {
    "@/lib/db": mock({ db }),
    "@/lib/bootstrap": mock({ ensureBootstrap: async () => {} }),
    "next/server": mock({ NextRequest: Request, NextResponse: Response }),
    crypto: mock(crypto),
    ...Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, new SourceTextModule(source)])),
  }
  async function load(name) {
    const module = modules[name]
    if (module.status === "unlinked") await module.link((name) => {
      assert.ok(modules[name], `Unexpected import: ${name}`)
      return modules[name]
    })
    if (module.status === "linked") await module.evaluate()
    return module.namespace
  }
  const auth = await load("@/lib/auth")
  for (const [id, role] of [["account", "tecnico"], ["admin", "admin"]]) {
    await db.user.create({ data: { id, username: id, email: `${id}@example.invalid`, name: id,
      role, password: auth.hashPassword(oldPassword) } })
    for (const suffix of ["current", "other"]) {
      await db.session.create({ data: { token: `${id}-${suffix}`, userId: id, expiresAt: new Date(Date.now() + 60_000) } })
    }
  }
  async function call(name, body, token = "account-current", id = "account") {
    const method = name === "me" ? "GET" : name === "login" ? "POST" : "PATCH"
    return (await load(name))[method](new Request(`http://localhost/${name}`, {
      method, headers: { authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), { params: Promise.resolve({ id }) })
  }
  const snapshot = () => Promise.all([
    db.user.findMany({ orderBy: { id: "asc" } }),
    db.session.findMany({ orderBy: { id: "asc" } }),
  ])
  return { db, call, snapshot }
}

for (const route of ["password", "edit"]) {
  const body = route === "password" ? { actual: oldPassword, nueva: newPassword } : { password: newPassword }
  const actor = route === "password" ? "account-current" : "admin-current"

  test(`${route}: revoca todas las sesiones de la cuenta y exige la nueva contraseña`, async (t) => {
    const { db, call } = await fixture(t)
    const otherSessions = await db.session.findMany({ where: { userId: "admin" }, orderBy: { id: "asc" } })
    assert.equal((await call(route, body, actor)).status, 200)
    assert.equal(await db.session.count({ where: { userId: "account" } }), 0)
    for (const token of ["account-current", "account-other"]) {
      assert.equal((await call("me", undefined, token)).status, 401)
    }
    assert.deepEqual(await db.session.findMany({ where: { userId: "admin" }, orderBy: { id: "asc" } }), otherSessions)
    assert.equal((await call("me", undefined, "admin-current")).status, 200)
    assert.equal((await call("login", { username: "account", password: oldPassword })).status, 401)
    const login = await call("login", { username: "account", password: newPassword })
    assert.equal(login.status, 200)
    assert.equal((await call("me", undefined, (await login.json()).token)).status, 200)
  })

  for (const table of ["User", "Session"]) {
    test(`${route}: revierte todo si falla ${table === "User" ? "guardar la contraseña" : "revocar sesiones"}`, async (t) => {
      const { db, call, snapshot } = await fixture(t)
      const event = table === "User" ? "UPDATE" : "DELETE"
      await db.$executeRawUnsafe(`CREATE TRIGGER fail_password_change BEFORE ${event} ON "${table}"
        BEGIN SELECT RAISE(ABORT, 'fallo de prueba'); END`)
      const original = await snapshot()
      await assert.rejects(call(route, body, actor))
      assert.deepEqual(await snapshot(), original)
      assert.equal((await call("me")).status, 200)
    })
  }
}

test("Rechazos de autenticación y validación conservan contraseña y sesiones", async (t) => {
  const { call, snapshot } = await fixture(t)
  const original = await snapshot()
  for (const [route, body, actor, status] of [
    ["password", { actual: oldPassword, nueva: newPassword }, "missing", 401],
    ["password", { actual: "incorrecta", nueva: newPassword }, "account-current", 400],
    ["password", { actual: oldPassword, nueva: "debil" }, "account-current", 400],
    ["password", {}, "account-current", 400],
    ["edit", { password: "debil" }, "admin-current", 400],
    ["edit", { password: newPassword }, "account-current", 403],
  ]) {
    assert.equal((await call(route, body, actor)).status, status)
    assert.deepEqual(await snapshot(), original)
  }
})

test("Editar otros datos o enviar una contraseña vacía conserva las sesiones", async (t) => {
  const { db, call } = await fixture(t)
  const sessions = await db.session.findMany({ orderBy: { id: "asc" } })
  const original = await db.user.findUnique({ where: { id: "account" } })
  for (const body of [{ name: "Nuevo nombre" }, { password: "" }]) {
    assert.equal((await call("edit", body, "admin-current")).status, 200)
    assert.deepEqual(await db.session.findMany({ orderBy: { id: "asc" } }), sessions)
    assert.equal((await db.user.findUnique({ where: { id: "account" } })).password, original.password)
  }
})

test("El administrador que cambia su propia contraseña desde edición también pierde su sesión actual", async (t) => {
  const { db, call } = await fixture(t)
  assert.equal((await call("edit", { password: newPassword }, "admin-current", "admin")).status, 200)
  assert.equal(await db.session.count({ where: { userId: "admin" } }), 0)
  assert.equal((await call("me", undefined, "admin-current")).status, 401)
  assert.equal((await call("me", undefined, "account-current")).status, 200)
})
