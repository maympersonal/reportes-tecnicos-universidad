import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import test from "node:test"
import { removeAreaClassification } from "../../prisma/remove-area-classification.mjs"

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "area-classification-"))
  const target = join(dir, "test.db")
  const db = new DatabaseSync(target)
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE "TipoArea" ("id" TEXT PRIMARY KEY, "nombre" TEXT UNIQUE, "descripcion" TEXT);
    CREATE TABLE "Area" (
      "id" TEXT NOT NULL PRIMARY KEY, "nombre" TEXT NOT NULL, "tipoAreaId" TEXT NOT NULL,
      "responsable" TEXT, "activo" BOOLEAN NOT NULL DEFAULT true,
      FOREIGN KEY ("tipoAreaId") REFERENCES "TipoArea"("id") ON DELETE RESTRICT ON UPDATE CASCADE
    );
    CREATE UNIQUE INDEX "Area_nombre_key" ON "Area"("nombre");
    CREATE TABLE "User" ("id" TEXT PRIMARY KEY, "areaId" TEXT REFERENCES "Area"("id") ON DELETE SET NULL);
    CREATE TABLE "Reporte" ("id" TEXT PRIMARY KEY, "areaId" TEXT NOT NULL REFERENCES "Area"("id") ON DELETE RESTRICT);
    CREATE TABLE "Ubicacion" ("id" TEXT PRIMARY KEY, "areaId" TEXT NOT NULL REFERENCES "Area"("id") ON DELETE CASCADE);
    INSERT INTO "TipoArea" VALUES ('tipo', 'TI', 'Clasificación anterior');
    INSERT INTO "Area" VALUES ('a1', 'Área activa', 'tipo', 'Ana', 1), ('a2', 'Área inactiva', 'tipo', NULL, 0);
    INSERT INTO "User" VALUES ('u1', 'a1'), ('u2', NULL);
    INSERT INTO "Reporte" VALUES ('r1', 'a1'), ('r2', 'a2');
    INSERT INTO "Ubicacion" VALUES ('l1', 'a1');
  `)
  return { db, target }
}

test("eliminar clasificación conserva áreas, relaciones y copia recuperable; repetir no cambia datos", (t) => {
  const { db, target } = fixture(t)
  const areas = db.prepare('SELECT id, nombre, responsable, activo FROM "Area" ORDER BY id').all()
  const children = Object.fromEntries(["User", "Reporte", "Ubicacion"].map((name) => [
    name, db.prepare(`SELECT * FROM "${name}" ORDER BY id`).all(),
  ]))
  const result = removeAreaClassification(target)
  assert.equal(result.changed, true)
  assert.deepEqual(db.prepare('SELECT * FROM "Area" ORDER BY id').all(), areas)
  for (const [name, rows] of Object.entries(children)) {
    assert.deepEqual(db.prepare(`SELECT * FROM "${name}" ORDER BY id`).all(), rows)
  }
  assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'TipoArea'").get(), undefined)
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), [])
  assert.throws(() => db.exec(`INSERT INTO "Area" (id, nombre) VALUES ('duplicate', 'Área activa')`), /UNIQUE/)
  db.exec(`INSERT INTO "Area" (id, nombre) VALUES ('new', 'Nueva área')`)
  assert.equal(db.prepare('SELECT activo FROM "Area" WHERE id = ?').get("new").activo, 1)
  assert.throws(() => db.exec(`DELETE FROM "Area" WHERE id = 'a1'`), /FOREIGN KEY/)
  assert.deepEqual(removeAreaClassification(target), { changed: false })

  const backup = new DatabaseSync(result.backupPath, { readOnly: true })
  try {
    assert.equal(backup.prepare('SELECT count(*) AS n FROM "Area"').get().n, 2)
    assert.equal(backup.prepare('SELECT tipoAreaId FROM "Area" WHERE id = ?').get("a1").tipoAreaId, "tipo")
    assert.equal(backup.prepare('SELECT nombre FROM "TipoArea"').get().nombre, "TI")
  } finally { backup.close() }
})

test("la migración revierte si otra tabla todavía depende del catálogo", (t) => {
  const { db, target } = fixture(t)
  db.exec(`
    CREATE TABLE "OtraClasificacion" ("tipoId" TEXT REFERENCES "TipoArea"("id"));
    INSERT INTO "OtraClasificacion" VALUES ('tipo');
  `)
  assert.throws(() => removeAreaClassification(target), /referencias inválidas|no such table/)
  assert.equal(db.prepare('SELECT tipoAreaId FROM "Area" WHERE id = ?').get("a1").tipoAreaId, "tipo")
  assert.equal(db.prepare('SELECT count(*) AS n FROM "TipoArea"').get().n, 1)
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), [])
})
