import { chmodSync, existsSync, mkdirSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { dirname, resolve } from "node:path"
import { loadEnvFile } from "node:process"
import { DatabaseSync } from "node:sqlite"
import { fileURLToPath } from "node:url"

// Migración puntual para instalaciones que usan db:push, sin reiniciar sus datos.
export function removeAreaClassification(target) {
  if (!existsSync(target)) throw new Error("La base no existe; para instalaciones nuevas usa db:push.")
  const db = new DatabaseSync(target)
  try {
    db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = OFF;")
    const columns = db.prepare('PRAGMA table_info("Area")').all().map((column) => column.name)
    if (!columns.length) throw new Error("No existe la tabla Area.")
    const hasType = !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'TipoArea'").get()
    if (!columns.includes("tipoAreaId") && !hasType) return { changed: false }
    const expected = ["id", "nombre", "tipoAreaId", "responsable", "activo"]
    if (!hasType || columns.length !== expected.length || expected.some((name) => !columns.includes(name))) {
      throw new Error("El esquema de Area no coincide con el esperado; no se modificó la base.")
    }
    if (db.prepare("PRAGMA foreign_key_check").all().length) {
      throw new Error("La base tiene referencias inválidas; no se modificó.")
    }

    const backupDirectory = resolve(dirname(target), "backups")
    mkdirSync(backupDirectory, { recursive: true, mode: 0o700 })
    const backupPath = resolve(backupDirectory, `antes-de-eliminar-tipo-area-${randomUUID()}.backup`)
    // VACUUM INTO produce una copia consistente, incluso si SQLite usa WAL.
    db.prepare("VACUUM INTO ?").run(backupPath)
    chmodSync(backupPath, 0o600)

    db.exec("BEGIN IMMEDIATE")
    try {
      db.exec(`
        CREATE TABLE "Area_sin_clasificacion" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "nombre" TEXT NOT NULL,
          "responsable" TEXT,
          "activo" BOOLEAN NOT NULL DEFAULT true
        );
        INSERT INTO "Area_sin_clasificacion" ("id", "nombre", "responsable", "activo")
          SELECT "id", "nombre", "responsable", "activo" FROM "Area";
        DROP TABLE "Area";
        ALTER TABLE "Area_sin_clasificacion" RENAME TO "Area";
        CREATE UNIQUE INDEX "Area_nombre_key" ON "Area"("nombre");
        DROP TABLE "TipoArea";
      `)
      if (db.prepare("PRAGMA foreign_key_check").all().length) {
        throw new Error("La migración dejaría referencias inválidas.")
      }
      db.exec("COMMIT")
    } catch (error) {
      db.exec("ROLLBACK")
      throw error
    }
    return { changed: true, backupPath }
  } finally {
    db.close()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const prismaDirectory = dirname(fileURLToPath(import.meta.url))
    const envFile = resolve(prismaDirectory, "../.env")
    if (existsSync(envFile)) loadEnvFile(envFile)
    const url = process.env.DATABASE_URL
    if (!url?.startsWith("file:") || /[?#%]/.test(url)) {
      throw new Error("DATABASE_URL debe ser una ruta SQLite local sin parámetros.")
    }
    const result = removeAreaClassification(resolve(prismaDirectory, url.slice(5)))
    console.log(result.changed
      ? `Clasificación eliminada; áreas y relaciones conservadas. Copia: ${result.backupPath}`
      : "La base ya no tiene clasificación de áreas.")
  } catch (error) {
    console.error("No se pudo eliminar la clasificación:", error)
    process.exitCode = 1
  }
}
